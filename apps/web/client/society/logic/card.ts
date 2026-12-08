/**
 * Resident day-card mapping.
 *
 * The card is built only from the resident's committed day: the fact timeline, the ledger, the
 * relationships and the quotes. Activity spans are read off replay keyframes and marked
 * `approximate` because keyframes sample the body rather than record every transition.
 *
 * Original words are treated as evidence: every quote must carry `resident-original-words` and its
 * fact id, or the card refuses to exist. A paraphrase is not a quote, and a quote is never merged
 * into the system-fact lane.
 */
import type {
  SocietyCard,
  SocietyDocument,
  SocietyFrame,
  SocietyPerson,
  SocietyQuoteView,
  SocietyRelationshipView,
} from '../model';
import { formatAmount, simClock } from './format';
import { activitySpans } from './timelineSpans';
import { factLabel, factTone, stageLabel, stageView } from './stage';
import { humanizeResidentId, initialOf, personTone } from './layout';

export const QUOTE_ATTRIBUTION = 'resident-original-words' as const;
export const QUOTE_BADGE = '居民原话' as const;

const RELATIONSHIP_LABELS: Record<SocietyRelationshipView['kind'], string> = {
  partner: '伴侣',
  kin: '亲属',
  employer: '雇主',
  employee: '雇员',
  customer: '客户',
  counterparty: '交易对方',
  message: '私信往来',
  review: '评价',
  follow: '关注',
  other: '其他',
};

export function relationshipLabel(kind: SocietyRelationshipView['kind']): string {
  return RELATIONSHIP_LABELS[kind];
}

const CHANNEL_LABELS: Record<SocietyQuoteView['channel'], string> = {
  'in-person': '当面',
  'direct-message': '私信',
  'public-post': '公开发言',
  review: '评价原文',
};

export function channelLabel(channel: SocietyQuoteView['channel']): string {
  return CHANNEL_LABELS[channel];
}

export function displayNameFor(id: string, name?: string): string {
  return name ?? humanizeResidentId(id);
}

/** A quote is acceptable only when it is attributed and names the fact it came from. */
export function assertQuoteAttribution(quote: SocietyQuoteView): void {
  if (quote.attribution !== QUOTE_ATTRIBUTION) {
    throw new Error(
      `resident-card:quote:${quote.factId || 'unknown'}:expected-${String(QUOTE_ATTRIBUTION)}`,
    );
  }
  if (!quote.factId) throw new Error('resident-card:quote:missing-fact-id');
  if (!quote.authorId) throw new Error('resident-card:quote:missing-author');
}

export type QuoteViolation = {
  readonly residentId: string;
  readonly factId: string;
  readonly reason: string;
};

export function quoteViolations(cards: readonly SocietyCard[]): QuoteViolation[] {
  const violations: QuoteViolation[] = [];
  for (const card of cards)
    for (const quote of card.day.quotes) {
      if (quote.attribution !== QUOTE_ATTRIBUTION)
        violations.push({
          residentId: card.residentId,
          factId: quote.factId,
          reason: `expected-${String(QUOTE_ATTRIBUTION)}`,
        });
      else if (!quote.factId)
        violations.push({ residentId: card.residentId, factId: '', reason: 'missing-fact-id' });
    }
  return violations;
}

/** Defense in depth: the contract already rejects anonymous text, and so does the viewer. */
export function assertDocumentQuotes(cards: readonly SocietyCard[]): void {
  const violations = quoteViolations(cards);
  if (violations.length > 0) {
    const first = violations[0]!;
    throw new Error(`resident-card:quote:${first.residentId}:${first.reason}`);
  }
}

export type TimelineRow = {
  readonly key: string;
  readonly at: number;
  readonly until?: number;
  readonly lane: 'activity' | 'fact';
  readonly tone: string;
  readonly label: string;
  readonly rawLabel?: string;
  readonly factId?: string;
  readonly locationId?: string;
  readonly approximate?: boolean;
};

/** Merge committed fact entries with keyframe-derived activity spans, oldest first. */
export function residentTimeline(
  card: SocietyCard,
  frames: readonly SocietyFrame[],
): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const spans = activitySpans(frames, card.residentId);
  spans.forEach((span, index) => {
    rows.push({
      key: `activity:${index}:${span.from}`,
      at: span.from,
      until: span.to,
      lane: 'activity',
      tone: stageView(span.stage).tone,
      label: stageLabel(span.stage),
      approximate: true,
      ...(span.locationId === undefined ? {} : { locationId: span.locationId }),
      ...(span.detail === undefined ? {} : { rawLabel: span.detail }),
    });
  });
  card.day.timeline.forEach((entry, index) => {
    rows.push({
      key: `fact:${index}:${entry.at}`,
      at: entry.at,
      lane: 'fact',
      tone: factTone(entry.label),
      label: factLabel(entry.label),
      rawLabel: entry.label,
      ...(entry.factId === undefined ? {} : { factId: entry.factId }),
      ...(entry.locationId === undefined ? {} : { locationId: entry.locationId }),
    });
  });
  return rows.sort(
    (a, b) => a.at - b.at || a.lane.localeCompare(b.lane) || a.key.localeCompare(b.key),
  );
}

export type LedgerRow = {
  readonly key: string;
  readonly at: number;
  readonly direction: 'in' | 'out';
  readonly amountLabel: string;
  readonly description: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
  readonly factId?: string;
};

export type LedgerSummary = {
  readonly rows: readonly LedgerRow[];
  readonly inflow: number;
  readonly outflow: number;
  readonly net: number;
  readonly currency: string;
  readonly count: number;
};

const SECTOR_LABELS: Record<string, string> = {
  household: '家庭',
  enterprise: '企业',
  treasury: '国库',
  bank: '银行',
  outside: '外部',
  'public-service': '公共服务',
  collective: '集体',
  estate: '遗产',
  'monetary-authority': '货币当局',
  unknown: '未识别对手方',
};

export function sectorLabel(sector: string): string {
  return SECTOR_LABELS[sector] ?? sector;
}

export function ledgerSummary(
  card: SocietyCard,
  names: ReadonlyMap<string, string>,
): LedgerSummary {
  const currency = card.day.ledger[0]?.currency ?? '';
  let inflow = 0;
  let outflow = 0;
  const rows: LedgerRow[] = card.day.ledger.map((line, index) => {
    if (line.direction === 'in') inflow += line.amount;
    else outflow += line.amount;
    const counterpartyId = line.counterparty.id;
    const counterpartyName = counterpartyId ? names.get(counterpartyId) : undefined;
    return {
      key: `ledger:${index}:${line.at}`,
      at: line.at,
      direction: line.direction,
      amountLabel: formatAmount(line.amount, line.currency),
      description: line.description ?? (line.direction === 'in' ? '收入' : '支出'),
      counterparty: counterpartyName ?? counterpartyId ?? sectorLabel(line.counterparty.sector),
      ...(counterpartyId === undefined ? {} : { counterpartyId }),
      ...(line.factId === undefined ? {} : { factId: line.factId }),
    };
  });
  rows.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  return {
    rows,
    inflow,
    outflow,
    net: inflow - outflow,
    currency,
    count: card.day.ledger.length,
  };
}

export type RelationshipRow = {
  readonly key: string;
  readonly otherId: string;
  readonly otherName: string;
  readonly kind: SocietyRelationshipView['kind'];
  readonly label: string;
  readonly count: number;
  readonly factIds: readonly string[];
};

export function relationshipRows(
  card: SocietyCard,
  names: ReadonlyMap<string, string>,
): RelationshipRow[] {
  return card.day.relationships
    .map((relationship, index) => ({
      key: `relationship:${index}:${relationship.otherId}:${relationship.kind}`,
      otherId: relationship.otherId,
      otherName: names.get(relationship.otherId) ?? humanizeResidentId(relationship.otherId),
      kind: relationship.kind,
      label: relationshipLabel(relationship.kind),
      count: relationship.count,
      factIds: relationship.factIds,
    }))
    .sort((a, b) => b.count - a.count || a.otherId.localeCompare(b.otherId));
}

export type QuoteRow = {
  readonly key: string;
  readonly text: string;
  readonly atLabel: string;
  readonly at: number;
  readonly channel: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly factId: string;
  readonly badge: typeof QUOTE_BADGE;
};

export function quoteRows(card: SocietyCard, names: ReadonlyMap<string, string>): QuoteRow[] {
  return card.day.quotes
    .map((quote, index) => {
      assertQuoteAttribution(quote);
      return {
        key: `quote:${index}:${quote.factId}`,
        text: quote.text,
        atLabel: simClock(quote.at).short,
        at: quote.at,
        channel: channelLabel(quote.channel),
        authorId: quote.authorId,
        authorName: names.get(quote.authorId) ?? humanizeResidentId(quote.authorId),
        factId: quote.factId,
        badge: QUOTE_BADGE,
      };
    })
    .sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

export type PhysiologyFact = {
  readonly key: 'energy' | 'satiety' | 'health' | 'mood' | 'stress';
  readonly label: string;
  readonly value: number;
  /** Progress scale for the bar; recorded ranges are 0-1 for mood and 0-100 otherwise. */
  readonly max: number;
};

export function physiologyFacts(person: SocietyPerson | undefined): PhysiologyFact[] {
  if (!person) return [];
  const facts: PhysiologyFact[] = [];
  if (person.physiology) {
    facts.push(
      { key: 'energy', label: '体力', value: person.physiology.energy, max: 100 },
      { key: 'satiety', label: '饱腹', value: person.physiology.satiety, max: 100 },
      { key: 'health', label: '健康', value: person.physiology.health, max: 100 },
    );
  }
  if (person.mood) {
    // The contract fixes the field, not the scale; recorded values in the golden fixture are
    // percentage points. Keep 0-1 values as fractions and 0-100 values as points.
    const max = Math.max(1, Math.abs(person.mood.mood), Math.abs(person.mood.stress));
    facts.push(
      { key: 'mood', label: '心情', value: person.mood.mood, max: max > 1 ? 100 : 1 },
      { key: 'stress', label: '压力', value: person.mood.stress, max: max > 1 ? 100 : 1 },
    );
  }
  return facts;
}

export type ResidentView = {
  readonly residentId: string;
  readonly name: string;
  readonly initial: string;
  readonly tone: number;
  readonly category: SocietyCard['category'];
  readonly hasCard: boolean;
  readonly present: boolean;
  readonly stage: string;
  readonly stageLabel: string;
  readonly stageSinceLabel: string;
  readonly locationId: string;
  readonly placeLabel: string;
  readonly physiology: readonly PhysiologyFact[];
  readonly timeline: readonly TimelineRow[];
  readonly ledger: LedgerSummary;
  readonly relationships: readonly RelationshipRow[];
  readonly quotes: readonly QuoteRow[];
  readonly windowLabel: string;
};

export function personAt(
  document: SocietyDocument,
  frame: SocietyFrame | undefined,
  residentId: string,
): SocietyPerson | undefined {
  return frame?.people.find((person) => person.residentId === residentId);
}

/**
 * The card for one resident at the cursor. Returns null when the document has no card and no frame
 * entry for that id; a visitor seen only in frames still gets a frame-only placeholder.
 */
export function buildResidentView(
  document: SocietyDocument,
  residentId: string,
  frame: SocietyFrame | undefined,
  placeLabels: ReadonlyMap<string, string>,
): ResidentView | null {
  const card = document.residents.find((entry) => entry.residentId === residentId);
  const person = personAt(document, frame, residentId);
  if (!card && !person) return null;

  const names = new Map<string, string>();
  for (const resident of document.residents)
    names.set(resident.residentId, displayNameFor(resident.residentId, resident.displayName));
  for (const entry of document.frames)
    for (const framePerson of entry.people)
      if (framePerson.displayName) names.set(framePerson.residentId, framePerson.displayName);
  if (person?.displayName) names.set(residentId, person.displayName);

  const name = displayNameFor(residentId, card?.displayName ?? person?.displayName);
  if (card) assertDocumentQuotes([card]);

  const ledger = card
    ? ledgerSummary(card, names)
    : { rows: [], inflow: 0, outflow: 0, net: 0, currency: '', count: 0 };
  return {
    residentId,
    name,
    initial: initialOf(name, residentId),
    tone: personTone(residentId),
    category: card?.category ?? person?.category ?? 'resident',
    hasCard: card !== undefined,
    present: person !== undefined,
    stage: person?.activity.stage ?? 'idle',
    stageLabel: person ? stageLabel(person.activity.stage) : '不在关键帧',
    stageSinceLabel: person ? simClock(person.activity.since).short : '—',
    locationId: person?.locationId ?? '',
    placeLabel: (person && placeLabels.get(person.locationId)) ?? (person ? person.locationId : ''),
    physiology: physiologyFacts(person),
    timeline: card ? residentTimeline(card, document.frames) : [],
    ledger,
    relationships: card ? relationshipRows(card, names) : [],
    quotes: card ? quoteRows(card, names) : [],
    windowLabel: card ? `${simClock(card.day.from).label} – ${simClock(card.day.to).short}` : '—',
  };
}

/** Every id the map/list can select: cards first, then frame-only residents. */
export function residentIds(document: SocietyDocument): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const card of document.residents) {
    seen.add(card.residentId);
    ids.push(card.residentId);
  }
  for (const frame of document.frames)
    for (const person of frame.people)
      if (!seen.has(person.residentId)) {
        seen.add(person.residentId);
        ids.push(person.residentId);
      }
  return ids;
}

export type ResidentListItem = {
  readonly residentId: string;
  readonly name: string;
  readonly initial: string;
  readonly tone: number;
  readonly category: SocietyCard['category'];
  readonly stage: string;
  readonly stageLabel: string;
  readonly placeLabel: string;
  readonly present: boolean;
};

/** The resident index shown above the stage; it selects the same card the map does. */
export function residentList(
  document: SocietyDocument,
  frame: SocietyFrame | undefined,
  placeLabels: ReadonlyMap<string, string>,
): ResidentListItem[] {
  return residentIds(document).map((residentId) => {
    const card = document.residents.find((entry) => entry.residentId === residentId);
    const person = personAt(document, frame, residentId);
    const name = displayNameFor(residentId, card?.displayName ?? person?.displayName);
    return {
      residentId,
      name,
      initial: initialOf(name, residentId),
      tone: personTone(residentId),
      category: card?.category ?? person?.category ?? 'resident',
      stage: person?.activity.stage ?? 'idle',
      stageLabel: person ? stageLabel(person.activity.stage) : '不在关键帧',
      placeLabel: person ? (placeLabels.get(person.locationId) ?? person.locationId) : '—',
      present: person !== undefined,
    };
  });
}
