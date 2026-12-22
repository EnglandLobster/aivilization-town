/**
 * Lane C (phase 1): active `recall` through the shared `MemoryGraph` voluntary port.
 *
 * The fixture below is deliberately fixed in this test file: lane B's production graph projection
 * has not landed yet. It implements the shared port contract only (visibility by wake snapshot,
 * stable sort/paging, correction unfolding, graph-side filters) and never reads the resident's raw
 * log on behalf of recall. Cross-validation cases load lane D's independent acceptance fixtures.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  MEMORY_GRAPH_QUERY_RESULT_VERSION,
  MEMORY_WAKE_SNAPSHOT_VERSION,
  type MemoryCandidateCue,
  type MemoryFamiliarity,
  type MemoryGraph,
  type MemoryGraphCandidate,
  type MemoryGraphQuery,
  type MemoryGraphQueryResult,
  type MemoryLookupBasis,
  type MemoryQueryRole,
  type MemorySourceKey,
  type MemorySourceNature,
  type MemorySourceType,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import { buildExperienceGraph } from './experienceGraph';
import { createResidentMemorySession } from './memorySession';
import { projectWorkingMemory, type MemoryEvent } from './workingMemory';

const here = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;
const TOWN = 'county-town-2024-g2';
const ACTOR = 'r1';

const wakeSnapshot = (overrides: Partial<MemoryWakeSnapshot> = {}): MemoryWakeSnapshot => ({
  version: MEMORY_WAKE_SNAPSHOT_VERSION,
  townId: TOWN,
  residentId: ACTOR,
  simTime: 200_000,
  worldCommitSequence: 100,
  privateSequence: 10,
  policyVersion: 'resident-memory-v2',
  wakeId: 'turn-graph',
  ...overrides,
});

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: ACTOR, displayName: '周宁' },
  townId: TOWN,
  wakeReason: 'free-activity',
  simulationTime: 200_000,
  revision: 1,
  clock: { now: '第 1 天 00:00', nowMs: 200_000, dayLengthMs: DAY },
  ...extra,
});

const GRAPH_CORRECTION_QUERY =
  /(更正|纠正|修正|核实|证实|改口|说错|原以为|之前以为|以前以为|后来得知|后来才知|才知道|其实已经|其实并不|其实并非|并不是|已经结束|不再|已辞职|已离职|已停业|已取消|已还清|旧版本|correction|corrected|superseded)/iu;

type FixtureTags = {
  readonly people?: readonly { readonly id: string; readonly name: string }[];
  readonly places?: readonly { readonly id: string; readonly name: string }[];
  readonly about?: readonly string[];
  readonly goods?: readonly string[];
  readonly category?: readonly string[];
  readonly subcategory?: readonly string[];
  readonly experience?: readonly string[];
  readonly time?: readonly string[];
  readonly activity?: readonly string[];
  readonly text?: readonly string[];
  readonly provenance?: 'witnessed' | 'told' | 'hearsay' | 'guess';
  readonly correction?: boolean;
};

type FixtureDoc = {
  readonly candidate: MemoryGraphCandidate;
  readonly tags: FixtureTags;
  readonly visible: boolean;
  readonly supersededBy?: string;
};

type DocInput = {
  readonly sourceType: MemorySourceType;
  readonly sourceId: string;
  readonly sourceTownId?: string;
  readonly sourceResidentId?: string;
  readonly fragmentPosition?: number;
  readonly role?: MemoryQueryRole;
  readonly occurredAt: number;
  readonly learnedAt?: number;
  readonly validFrom?: number;
  readonly validUntil?: number;
  readonly nature: MemorySourceNature;
  readonly summary: string;
  readonly lookupBasis: MemoryLookupBasis;
  readonly cue?: MemoryCandidateCue;
  readonly familiarity?: MemoryFamiliarity;
  readonly tags?: FixtureTags;
  readonly visible?: boolean;
  readonly supersededBy?: string;
};

const makeDoc = (input: DocInput): FixtureDoc => {
  const sourceKey: MemorySourceKey = {
    townId: input.sourceTownId ?? TOWN,
    residentId: input.sourceResidentId ?? ACTOR,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    fragmentPosition: input.fragmentPosition ?? 0,
  };
  const candidate: MemoryGraphCandidate = {
    sourceKey,
    role: input.role ?? 'self',
    occurredAt: input.occurredAt,
    ...(input.learnedAt === undefined ? {} : { learnedAt: input.learnedAt }),
    ...(input.validFrom === undefined ? {} : { validFrom: input.validFrom }),
    ...(input.validUntil === undefined ? {} : { validUntil: input.validUntil }),
    nature: input.nature,
    summary: input.summary,
    lookupBasis: input.lookupBasis,
    ...(input.cue === undefined ? {} : { cue: input.cue }),
    ...(input.familiarity === undefined ? {} : { familiarity: input.familiarity }),
  };
  return {
    candidate,
    tags: input.tags ?? {},
    visible: input.visible !== false,
    ...(input.supersededBy === undefined ? {} : { supersededBy: input.supersededBy }),
  };
};

const splitTerms = (text: string): string[] => {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of text.split(/[\s,，、;；/／|｜。.!！?？:：()（）]+/u)) {
    const word = raw.trim();
    if (word === '') continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(word);
  }
  return terms;
};

const lookupTerms = (basis: MemoryLookupBasis): string[] => {
  if (basis.kind === 'authorized-fact-detail')
    return [basis.originalRef, ...(basis.recordKind === undefined ? [] : [basis.recordKind])];
  if (basis.kind === 'source-fragment')
    return [basis.sourceId, ...(basis.originalRef === undefined ? [] : [basis.originalRef])];
  if (basis.kind === 'world-record') return [basis.originalRef];
  return [];
};

const provenanceOf = (doc: FixtureDoc): 'witnessed' | 'told' | 'hearsay' | 'guess' => {
  if (doc.tags.provenance !== undefined) return doc.tags.provenance;
  if (doc.candidate.nature === 'hearsay') return 'hearsay';
  if (doc.candidate.nature === 'inference') return 'guess';
  return 'witnessed';
};

const sameSourceKey = (a: MemorySourceKey, b: MemorySourceKey): boolean =>
  a.townId === b.townId &&
  a.residentId === b.residentId &&
  a.sourceType === b.sourceType &&
  a.sourceId === b.sourceId &&
  a.fragmentPosition === b.fragmentPosition;

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

class FixtureGraph implements MemoryGraph {
  readonly docs: FixtureDoc[];
  readonly requests: MemoryGraphQuery[] = [];
  readonly roster: Map<string, string>;

  constructor(docs: FixtureDoc[] = [], roster: Readonly<Record<string, string>> = {}) {
    this.docs = docs;
    this.roster = new Map(Object.entries(roster));
  }

  add(doc: FixtureDoc): FixtureDoc {
    this.docs.push(doc);
    return doc;
  }

  setVisible(sourceId: string, visible: boolean): void {
    this.docs.forEach((doc, index) => {
      if (doc.candidate.sourceKey.sourceId === sourceId) this.docs[index] = { ...doc, visible };
    });
  }

  private haystackOf(doc: FixtureDoc): string {
    const tags = doc.tags;
    return [
      doc.candidate.summary,
      doc.candidate.sourceKey.sourceId,
      ...lookupTerms(doc.candidate.lookupBasis),
      ...(tags.text ?? []),
      ...(tags.about ?? []),
      ...(tags.people ?? []).flatMap((person) => [person.id, person.name]),
      ...(tags.places ?? []).flatMap((place) => [place.id, place.name]),
      ...(tags.goods ?? []),
      ...(tags.category ?? []),
      ...(tags.subcategory ?? []),
      ...(tags.experience ?? []),
      ...(tags.time ?? []),
      ...(tags.activity ?? []),
    ]
      .join('\n')
      .toLowerCase();
  }

  private matchesText(doc: FixtureDoc, term: string, haystack: string): boolean {
    const clean = term
      .trim()
      .replace(/^\s*\[|\]\s*$/gu, '')
      .toLowerCase();
    if (clean === '') return false;
    if (haystack.includes(clean)) return true;
    if (/^[ejl]\d+$/iu.test(clean)) {
      const refs = [doc.candidate.sourceKey.sourceId, ...lookupTerms(doc.candidate.lookupBasis)];
      return refs.some((ref) => ref.replace(/^\s*\[|\]\s*$/gu, '').toLowerCase() === clean);
    }
    return false;
  }

  private matchesPerson(doc: FixtureDoc, raw: string): boolean {
    const query = raw.trim();
    if (query === '') return true;
    const people = doc.tags.people ?? [];
    // An ID is an exact person; a display name can match several distinct IDs and stays ambiguous.
    if (this.roster.has(query)) return people.some((person) => person.id === query);
    const idsByName = [...this.roster].filter(([, name]) => name === query).map(([id]) => id);
    return people.some(
      (person) => idsByName.includes(person.id) || person.id === query || person.name === query,
    );
  }

  private matchesPlace(doc: FixtureDoc, raw: string): boolean {
    const query = raw.trim().toLowerCase();
    if (query === '') return true;
    return (doc.tags.places ?? []).some(
      (place) =>
        place.id.toLowerCase() === query ||
        place.name.toLowerCase() === query ||
        place.id.toLowerCase().includes(query) ||
        place.name.toLowerCase().includes(query),
    );
  }

  private matchesFacet(values: readonly string[] | undefined, raw: string): boolean {
    const query = raw.trim().toLowerCase();
    if (query === '') return true;
    const terms = splitTerms(raw).map((term) => term.toLowerCase());
    return (values ?? []).some((value) => {
      const lower = value.toLowerCase();
      return (
        lower.includes(query) ||
        query.includes(lower) ||
        terms.some((term) => lower.includes(term) || term.includes(lower))
      );
    });
  }

  query(request: MemoryGraphQuery): MemoryGraphQueryResult {
    this.requests.push(request);
    const snapshot = request.snapshot;
    const empty = (): MemoryGraphQueryResult => ({
      version: MEMORY_GRAPH_QUERY_RESULT_VERSION,
      lane: request.lane,
      snapshot,
      items: [],
      remaining: 0,
    });
    if (request.lane !== 'voluntary' || snapshot.version !== MEMORY_WAKE_SNAPSHOT_VERSION)
      return empty();

    const correctionRequested =
      request.correction === true ||
      request.provenance === 'correction' ||
      request.provenance === 'stale' ||
      (request.text !== undefined && GRAPH_CORRECTION_QUERY.test(request.text));
    const textTerms = [
      ...(request.text === undefined ? [] : splitTerms(request.text)),
      ...(request.terms ?? []),
    ];
    const substantiveTerms = textTerms.filter((term) => !GRAPH_CORRECTION_QUERY.test(term));
    const fromAt =
      request.fromMs ?? (request.fromDay === undefined ? undefined : (request.fromDay - 1) * DAY);
    const toAt = request.toMs;
    const excluded = request.excludeSourceKeys ?? [];

    const matched = this.docs.filter((doc) => {
      if (!doc.visible) return false;
      if (doc.supersededBy !== undefined && !correctionRequested) return false;
      if (request.includeLifeSpine === false && doc.candidate.sourceKey.sourceType === 'life-node')
        return false;
      if (
        doc.candidate.sourceKey.townId !== snapshot.townId ||
        doc.candidate.sourceKey.residentId !== snapshot.residentId
      )
        return false;
      if (excluded.some((key) => sameSourceKey(key, doc.candidate.sourceKey))) return false;
      const knownAt = doc.candidate.learnedAt ?? doc.candidate.occurredAt;
      if (knownAt > snapshot.simTime) return false;
      if (fromAt !== undefined && doc.candidate.occurredAt < fromAt) return false;
      if (toAt !== undefined && doc.candidate.occurredAt > toAt) return false;
      if (request.fromDay !== undefined || request.toDay !== undefined) {
        const dayIndex = Math.floor(doc.candidate.occurredAt / DAY) + 1;
        if (request.fromDay !== undefined && dayIndex < request.fromDay) return false;
        if (request.toDay !== undefined && dayIndex > request.toDay) return false;
      }

      const haystack = this.haystackOf(doc);
      const hasContentTerms =
        (request.text !== undefined && request.text.trim() !== '') ||
        (request.terms?.some((term) => term.trim() !== '') ?? false);
      if (hasContentTerms) {
        if (substantiveTerms.length > 0) {
          if (!substantiveTerms.some((term) => this.matchesText(doc, term, haystack))) return false;
        } else if (correctionRequested) {
          const isCorrection =
            doc.supersededBy !== undefined ||
            doc.tags.correction === true ||
            doc.candidate.cue?.kind === 'correction' ||
            GRAPH_CORRECTION_QUERY.test(doc.candidate.summary);
          if (!isCorrection) return false;
        }
      } else if (correctionRequested) {
        const isCorrection =
          doc.supersededBy !== undefined ||
          doc.tags.correction === true ||
          doc.candidate.cue?.kind === 'correction' ||
          GRAPH_CORRECTION_QUERY.test(doc.candidate.summary);
        if (!isCorrection) return false;
      }
      if (request.person !== undefined && !this.matchesPerson(doc, request.person)) return false;
      if (request.place !== undefined && !this.matchesPlace(doc, request.place)) return false;
      if (request.about !== undefined) {
        const about = request.about.toLowerCase();
        const aboutMatch = [
          ...(doc.tags.about ?? []),
          ...lookupTerms(doc.candidate.lookupBasis),
          doc.candidate.summary,
        ].some((value) => value.toLowerCase().includes(about));
        if (!aboutMatch) return false;
      }
      if (request.goods !== undefined && !this.matchesFacet(doc.tags.goods, request.goods))
        return false;
      if (request.category !== undefined && !this.matchesFacet(doc.tags.category, request.category))
        return false;
      if (
        request.subcategory !== undefined &&
        !this.matchesFacet(doc.tags.subcategory, request.subcategory)
      )
        return false;
      if (
        request.experience !== undefined &&
        !this.matchesFacet(doc.tags.experience, request.experience)
      )
        return false;
      if (request.time !== undefined && !this.matchesFacet(doc.tags.time, request.time))
        return false;
      if (request.activity !== undefined && !this.matchesFacet(doc.tags.activity, request.activity))
        return false;
      if (request.provenance !== undefined && request.provenance.trim() !== '') {
        const value = request.provenance.trim().toLowerCase();
        if (value !== 'correction' && value !== 'stale') {
          const provenance = provenanceOf(doc).toLowerCase();
          const nature = doc.candidate.nature.toLowerCase();
          const matches =
            value === provenance ||
            (value === 'firsthand' && nature === 'firsthand') ||
            (value === 'own-note' && nature === 'own-note');
          if (!matches) return false;
        }
      }
      return true;
    });

    const sourceTypeOrder = (sourceType: string): number => {
      const order: readonly string[] = [
        'authorized-world-fact',
        'experience',
        'own-note',
        'heard',
        'message',
        'encounter',
        'life-node',
        'peer-fact',
        'consolidation',
        'intention',
        'temperament',
        'perception',
        'world-projection',
      ];
      const index = order.indexOf(sourceType);
      return index < 0 ? order.length : index;
    };
    matched.sort((a, b) => {
      const ac = a.candidate;
      const bc = b.candidate;
      return (
        bc.occurredAt - ac.occurredAt ||
        sourceTypeOrder(ac.sourceKey.sourceType) - sourceTypeOrder(bc.sourceKey.sourceType) ||
        cmpStr(ac.sourceKey.sourceId, bc.sourceKey.sourceId) ||
        ac.sourceKey.fragmentPosition - bc.sourceKey.fragmentPosition
      );
    });

    const offset =
      request.offset !== undefined && Number.isInteger(request.offset) && request.offset > 0
        ? request.offset
        : 0;
    const limit =
      request.limit !== undefined && Number.isInteger(request.limit) && request.limit > 0
        ? request.limit
        : undefined;
    const items = (
      limit === undefined ? matched.slice(offset) : matched.slice(offset, offset + limit)
    ).map((doc) => doc.candidate);
    const remaining = Math.max(0, matched.length - offset - items.length);
    const nextOffset = remaining > 0 && items.length > 0 ? offset + items.length : undefined;
    return {
      version: MEMORY_GRAPH_QUERY_RESULT_VERSION,
      lane: request.lane,
      snapshot,
      items,
      remaining,
      ...(nextOffset === undefined ? {} : { nextOffset }),
    };
  }
}

const episode = (
  seq: number,
  at: number,
  text: string,
  extra: Record<string, unknown> = {},
): MemoryEvent => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at,
  atLabel: `第 1 天 0${seq}:00`,
  end: 'reply',
  text,
  acts: [],
  people: [],
  names: {},
  sources: [],
  tier: 'dossier',
  ...extra,
});

const jot = (
  seq: number,
  at: number,
  text: string,
  extra: Record<string, unknown> = {},
): MemoryEvent => ({
  type: 'jot',
  seq,
  turnId: `t-${seq}`,
  at,
  atLabel: `第 1 天 0${seq}:00`,
  text,
  ...extra,
});

const parseRecall = (content: string) =>
  JSON.parse(content) as {
    ok: boolean;
    items: Record<string, unknown>[];
    total: number;
    returned: number;
    more?: number;
    remaining: number;
    nextOffset?: number;
    offset: number;
    limit: number;
    hint?: string;
    peerFacts?: unknown;
  };

type ScenarioFixture = {
  readonly id: string;
  readonly names?: Record<string, string>;
  readonly wake: {
    readonly turnId: string;
    readonly actorId: string;
    readonly at: number;
  };
  readonly committedRecords?: readonly Record<string, unknown>[];
  readonly handAnnotations?: {
    readonly items?: readonly Record<string, unknown>[];
  };
  readonly expected?: {
    readonly items?: Record<string, string>;
    readonly absentItemIds?: readonly string[];
  };
};

const loadScenario = (name: string): ScenarioFixture =>
  JSON.parse(
    readFileSync(resolve(here, '../../test-fixtures/memory-arch/scenarios', name), 'utf8'),
  ) as ScenarioFixture;

const recordsOf = (fixture: ScenarioFixture): readonly Record<string, unknown>[] =>
  fixture.committedRecords ?? [];

const agreementsOf = (fixture: ScenarioFixture): readonly Record<string, unknown>[] =>
  recordsOf(fixture).flatMap((record) =>
    Array.isArray(record.agreementEvents)
      ? (record.agreementEvents as Record<string, unknown>[])
      : [],
  );

const messagesOf = (fixture: ScenarioFixture): readonly Record<string, unknown>[] =>
  recordsOf(fixture).flatMap((record) =>
    Array.isArray(record.informationEvents)
      ? (record.informationEvents as Record<string, unknown>[])
          .filter((event) => event.type === 'MessageSent')
          .map((event) => event.message as Record<string, unknown>)
      : [],
  );

const scenario02Docs = (fixture: ScenarioFixture): FixtureDoc[] => {
  const names = fixture.names ?? {};
  const records = recordsOf(fixture);
  const docs: FixtureDoc[] = [];
  let breachNumber = 0;
  for (const record of records) {
    const at = Number(record.at ?? 0);
    for (const event of agreementsOf({ ...fixture, committedRecords: [record] })) {
      if (event.type !== 'ObligationChanged') continue;
      const obligation = event.obligation as Record<string, unknown>;
      const id = String(obligation.id);
      const debtorId = String(obligation.debtorId);
      const creditorId = String(obligation.creditorId);
      const source = obligation.source as Record<string, unknown> | undefined;
      const agreementId = typeof source?.id === 'string' ? source.id : '';
      const content = obligation.content as Record<string, unknown> | undefined;
      const amountCents = Number(content?.amountCents ?? 0);
      const creditorName = names[creditorId] ?? creditorId;
      const debtorName = names[debtorId] ?? debtorId;
      if (event.change === 'defaulted') {
        breachNumber += 1;
        const ordinal =
          ['第一', '第二', '第三', '第四', '第五'][breachNumber - 1] ?? `第${breachNumber}`;
        docs.push(
          makeDoc({
            sourceType: 'authorized-world-fact',
            sourceId: `obligation:${id}`,
            sourceResidentId: fixture.wake.actorId,
            role: 'debtor',
            occurredAt: at,
            learnedAt: at,
            nature: 'world-fact',
            summary: `${creditorName}（${creditorId}）的${ordinal}笔约定 ${id}（约定 ${agreementId}）曾违约，迟交两天，${amountCents / 100} 元。`,
            lookupBasis: {
              kind: 'authorized-fact-detail',
              originalRef: `obligation:${id}`,
              recordKind: 'obligation',
            },
            tags: {
              people: [
                { id: creditorId, name: creditorName },
                { id: debtorId, name: debtorName },
              ],
              about: [id, agreementId, '违约', '补救'],
            },
          }),
        );
      } else if (event.change === 'fulfilled') {
        docs.push(
          makeDoc({
            sourceType: 'authorized-world-fact',
            sourceId: `remedy:${id}`,
            sourceResidentId: fixture.wake.actorId,
            role: 'debtor',
            occurredAt: at,
            learnedAt: at,
            nature: 'world-fact',
            summary: `${creditorName}（${creditorId}）的约定 ${agreementId}（${id}）后来已补齐，${amountCents / 100} 元。`,
            lookupBasis: {
              kind: 'authorized-fact-detail',
              originalRef: `obligation:${id}`,
              recordKind: 'obligation',
            },
            tags: {
              people: [
                { id: creditorId, name: creditorName },
                { id: debtorId, name: debtorName },
              ],
              about: [id, agreementId, '违约', '补救', '补齐'],
            },
          }),
        );
      }
    }
  }
  return docs;
};

describe('lane C: active recall through the shared MemoryGraph voluntary port', () => {
  test('no-arg overview and person pagination recover all pages, the fifth breach and its remedy', () => {
    const scenario = loadScenario('02-fifth-breach-and-remedy.json');
    const docs = scenario02Docs(scenario);
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({
      residentId: scenario.wake.actorId,
      simTime: scenario.wake.at,
      wakeId: scenario.wake.turnId,
    });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ identity: { id: scenario.wake.actorId, displayName: '周宁' } }),
      memory: projectWorkingMemory([]),
      turnId: scenario.wake.turnId,
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });

    // No arguments: recent overview through the graph, still a single paged result.
    const overview = parseRecall(session.recall({}).content);
    expect(overview.ok).toBe(true);
    expect(overview.items).toHaveLength(5);
    expect(overview.returned).toBe(5);
    expect(overview.total).toBe(6);
    expect(overview.remaining).toBe(1);
    expect(overview.nextOffset).toBe(5);
    expect(overview.hint).toContain(
      '可再按人（person）、地点（place）、事由（about）或关键词（query）细查',
    );
    expect(overview.items[0]?.ref).toBe('obligation:O5'); // remedy shares O5's original ref
    expect(overview.items[0]?.summary).toContain('后来已补齐');
    expect(overview.peerFacts).toBeUndefined();
    expect(graph.requests[0]).toMatchObject({
      lane: 'voluntary',
      offset: 0,
      limit: 5,
      snapshot,
    });
    expect(graph.requests[0]?.text).toBeUndefined();
    expect(graph.requests[0]?.person).toBeUndefined();

    // Paginate by person with a small page; collect every page until nextOffset is absent.
    const collected: Record<string, unknown>[] = [];
    const offsets: number[] = [];
    let offset: number | undefined = 0;
    let guard = 0;
    while (offset !== undefined && guard < 10) {
      const page = parseRecall(session.recall({ person: '陈师傅', offset, limit: 2 }).content);
      offsets.push(page.offset);
      expect(page.returned).toBe(page.items.length);
      expect(page.remaining).toBeGreaterThanOrEqual(0);
      collected.push(...page.items);
      offset = page.nextOffset;
      guard += 1;
    }
    expect(offsets).toEqual([0, 2, 4]);
    expect(collected).toHaveLength(6);
    expect(new Set(collected.map((item) => JSON.stringify(item.sourceKey))).size).toBe(6);
    const summaries = collected.map((item) => String(item.summary));
    expect(summaries.some((text) => text.includes('第五笔') && text.includes('O5'))).toBe(true);
    expect(summaries.some((text) => text.includes('后来已补齐'))).toBe(true);
    for (const id of ['O1', 'O2', 'O3', 'O4', 'O5']) {
      expect(summaries.some((text) => text.includes(`约定 ${id}`))).toBe(true);
    }
    const times = collected.map((item) => Number(item.occurredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    // Every page is a fresh graph query with the frozen wake snapshot; no long-lived cursor.
    const personRequests = graph.requests.filter((request) => request.person === '陈师傅');
    expect(personRequests.map((request) => request.offset)).toEqual([0, 2, 4]);
    expect(personRequests.every((request) => request.snapshot === snapshot)).toBe(true);
    expect(personRequests.every((request) => request.lane === 'voluntary')).toBe(true);

    // Lane D expected labels: earlier four are explicit-overflow reachable via recall; O5 is full.
    expect(scenario.expected?.items?.['obligation:O5']).toBe('full');
    expect(scenario.expected?.items?.['obligation:O1']).toBe('explicit-overflow');
  });

  test('explicit person paging is not capped by overview peer-fact limits (7 x 4) or candidate caps', () => {
    const docs = Array.from({ length: 35 }, (_, index) => {
      const id = `F${String(index + 1).padStart(2, '0')}`;
      return makeDoc({
        sourceType: 'authorized-world-fact',
        sourceId: `fact:${id}`,
        occurredAt: 1_000 + index,
        learnedAt: 1_000 + index,
        nature: 'world-fact',
        summary: `陈师傅（res-supplier）的第 ${index + 1} 条往来事实 ${id}。`,
        lookupBasis: {
          kind: 'authorized-fact-detail',
          originalRef: `fact:${id}`,
          recordKind: 'fact',
        },
        tags: {
          people: [{ id: 'res-supplier', name: '陈师傅' }],
          about: [id],
        },
      });
    });
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({ simTime: 50_000 });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: snapshot.simTime }),
      memory: projectWorkingMemory([]),
      turnId: 'turn-unbounded',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const refs: unknown[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined && pages < 20) {
      const page = parseRecall(session.recall({ person: '陈师傅', offset, limit: 10 }).content);
      refs.push(...page.items.map((item) => item.ref));
      expect(page.returned).toBe(page.items.length);
      expect(page.remaining).toBe(35 - refs.length);
      offset = page.nextOffset;
      pages += 1;
    }
    expect(pages).toBe(4);
    expect(refs).toHaveLength(35);
    expect(new Set(refs).size).toBe(35);
    expect(refs[0]).toBe('fact:F35');
    expect(refs[34]).toBe('fact:F01');
    expect(graph.requests.map((request) => request.offset)).toEqual([0, 10, 20, 30]);
    expect(graph.requests.every((request) => request.limit === 10)).toBe(true);
    expect(graph.requests.every((request) => request.person === '陈师傅')).toBe(true);
  });

  test('derives the wake snapshot from the wake context when no explicit snapshot is supplied', () => {
    const graph = new FixtureGraph([
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E1',
        occurredAt: 100_000,
        nature: 'firsthand',
        summary: '醒来时记得的一件小事。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E1', originalRef: 'E1' },
      }),
    ]);
    const memory = projectWorkingMemory([
      episode(1, 100_000, '第一件事。'),
      episode(2, 110_000, '第二件事。'),
    ]);
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: 200_000, revision: 9 }),
      memory,
      turnId: 'turn-derived',
      experienceGraph: true,
      memoryGraph: graph,
    });
    const result = parseRecall(session.recall({ query: '小事' }).content);
    expect(result.items.map((item) => item.ref)).toEqual(['E1']);
    expect(graph.requests[0]?.snapshot).toEqual({
      version: MEMORY_WAKE_SNAPSHOT_VERSION,
      townId: TOWN,
      residentId: ACTOR,
      simTime: 200_000,
      worldCommitSequence: 9,
      privateSequence: 2,
      policyVersion: 'resident-memory-v2',
      wakeId: 'turn-derived',
    });
  });

  test('Chinese multi-word, time range, goods/category/subcategory/experience/time/activity, life spine toggle', () => {
    const docs = [
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E1',
        occurredAt: 100_000,
        nature: 'firsthand',
        summary: '在合作社帮忙记账。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E1', originalRef: 'E1' },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E2',
        occurredAt: 110_000,
        nature: 'firsthand',
        summary: '生产队组织工人去修渠。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E2', originalRef: 'E2' },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E3',
        occurredAt: 105_000,
        nature: 'firsthand',
        summary: '去北山砍柴。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E3', originalRef: 'E3' },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E4',
        occurredAt: DAY + 8 * 3_600_000,
        nature: 'firsthand',
        summary: '冬天圣诞节下雪，走路去白鹭咖啡馆，第一次喝黄油拿铁。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E4', originalRef: 'E4' },
        tags: {
          places: [{ id: 'bai-lu', name: '白鹭咖啡馆' }],
          goods: ['黄油拿铁'],
          category: ['食物', 'food'],
          subcategory: ['meal'],
          experience: ['第一次喝黄油拿铁'],
          time: ['冬天', '下雪', '圣诞节'],
          activity: ['走路'],
        },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E5',
        occurredAt: DAY + 9 * 3_600_000,
        nature: 'firsthand',
        summary: '在云朵咖啡馆也喝了黄油拿铁。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E5', originalRef: 'E5' },
        tags: {
          places: [{ id: 'yun-duo', name: '云朵咖啡馆' }],
          goods: ['黄油拿铁'],
          category: ['食物', 'food'],
          subcategory: ['meal'],
          experience: ['在云朵咖啡馆喝黄油拿铁'],
          time: ['冬天'],
          activity: ['坐着'],
        },
      }),
      makeDoc({
        sourceType: 'life-node',
        sourceId: 'L1',
        fragmentPosition: 0,
        occurredAt: DAY + 10 * 3_600_000,
        nature: 'world-fact',
        summary: '被安排做教师。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'L1', originalRef: 'L1' },
      }),
    ];
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({ simTime: 2 * DAY });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: snapshot.simTime }),
      memory: projectWorkingMemory([]),
      turnId: 'turn-extended',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
      associativeRecall: false,
    });
    const recall = (args: Record<string, unknown>) => parseRecall(session.recall(args).content);

    // Chinese multi-word query: split terms, match partial coverage, deterministic time order.
    const multi = recall({ query: '合作社 工人 生产', includeLifeSpine: false });
    expect(multi.items.map((item) => item.ref)).toEqual(['E2', 'E1']);
    expect(multi.remaining).toBe(0);

    // Date parsing: fromDay/toDay (toDay exclusive) compiles into the graph query window.
    const day2 = recall({ fromDay: 2, toDay: 2, includeLifeSpine: false });
    expect(day2.items.map((item) => item.ref)).toEqual(['E5', 'E4']);
    const ms = recall({ fromMs: 100_000, toMs: 111_000, includeLifeSpine: false });
    expect(ms.items.map((item) => item.ref)).toEqual(['E2', 'E3', 'E1']);
    const graphDayRequest = graph.requests.find(
      (request) => request.fromMs === DAY && request.toMs === 2 * DAY - 1,
    );
    expect(graphDayRequest).toMatchObject({ fromMs: DAY, toMs: 2 * DAY - 1 });
    expect(graphDayRequest?.fromDay).toBeUndefined();
    expect(graphDayRequest?.toDay).toBeUndefined();
    expect(session.recall({ provenance: 'rumor' })).toMatchObject({
      ok: false,
      content: JSON.stringify({
        ok: false,
        error: 'recall: provenance must be witnessed, told, hearsay or guess',
      }),
    });
    const witnessed = recall({ provenance: 'witnessed', includeLifeSpine: false });
    expect(witnessed.items.map((item) => item.ref)).toEqual(['E5', 'E4', 'E2', 'E3', 'E1']);
    expect(witnessed.items.every((item) => item.provenance === 'witnessed')).toBe(true);
    // The query carries the raw legacy provenance grade; the graph no longer folds it away.
    expect(graph.requests.at(-1)?.provenance).toBe('witnessed');
    expect(recall({ provenance: 'guess' }).items).toEqual([]);

    // Generic recency words remain an overview request, not a literal text search.
    const recent = recall({ query: '最近', includeLifeSpine: false });
    expect(recent.items.map((item) => item.ref)).toEqual(['E5', 'E4', 'E2', 'E3', 'E1']);
    expect(recent.hint).toContain(
      '可再按人（person）、地点（place）、事由（about）或关键词（query）细查',
    );
    expect(graph.requests.at(-1)?.text).toBeUndefined();

    // Extended active recall works with the graph switch on and spontaneous recall off.
    expect(session.recall({ goods: '黄油拿铁' }).ok).toBe(true);
    const goods = recall({ goods: '黄油拿铁', includeLifeSpine: false });
    expect(goods.items.map((item) => item.ref)).toEqual(['E5', 'E4']);
    const category = recall({ category: '食物', includeLifeSpine: false });
    expect(category.items.map((item) => item.ref)).toEqual(['E5', 'E4']);
    expect(
      recall({ subcategory: 'meal', includeLifeSpine: false }).items.map((item) => item.ref),
    ).toEqual(['E5', 'E4']);
    expect(
      recall({ experience: '第一次喝黄油拿铁', includeLifeSpine: false }).items.map(
        (item) => item.ref,
      ),
    ).toEqual(['E4']);
    expect(recall({ time: '冬天', includeLifeSpine: false }).items.map((item) => item.ref)).toEqual(
      ['E5', 'E4'],
    );
    expect(
      recall({ activity: '走路', includeLifeSpine: false }).items.map((item) => item.ref),
    ).toEqual(['E4']);

    // Direct original-reference lookup compiles to the graph's record reference filter.
    const byRef = recall({ ref: 'E4', includeLifeSpine: false });
    expect(byRef.items.map((item) => item.ref)).toEqual(['E4']);
    expect(graph.requests.at(-1)?.about).toBe('E4');
    expect(graph.requests.at(-1)?.text).toBeUndefined();
    const byReference = recall({ reference: 'E4', includeLifeSpine: false });
    expect(byReference.items.map((item) => item.ref)).toEqual(['E4']);
    expect(graph.requests.at(-1)?.about).toBe('E4');

    // Same goods sold at another shop stays two distinct experiences; place narrows to one.
    const otherShop = recall({
      goods: '黄油拿铁',
      includeLifeSpine: false,
    }).items.find((item) => item.ref === 'E5');
    expect(otherShop?.summary).toContain('云朵咖啡馆');
    const onlyShop = recall({ goods: '黄油拿铁', place: '白鹭咖啡馆' });
    expect(onlyShop.items.map((item) => item.ref)).toEqual(['E4']);

    // Life spine is included by default and excluded/filtered over graph pages when asked.
    const teacher = recall({ query: '教师' });
    expect(teacher.items.map((item) => item.ref)).toEqual(['L1']);
    const withoutSpine = recall({ query: '教师', includeLifeSpine: false });
    expect(withoutSpine.items).toEqual([]);
    const firstPageWithoutSpine = recall({ includeLifeSpine: false, limit: 1 });
    expect(firstPageWithoutSpine.items.map((item) => item.ref)).toEqual(['E5']);
    expect(firstPageWithoutSpine.nextOffset).toBe(1);
    expect(firstPageWithoutSpine.remaining).toBe(4);
  });

  test('same-name people are returned as distinct records and ID lookup never guesses', () => {
    const scenario = loadScenario('03-same-name-two-people.json');
    const names = scenario.names ?? {};
    const docs = agreementsOf(scenario)
      .filter((event) => event.type === 'AgreementChanged' && event.change === 'open')
      .map((event) => {
        const agreement = event.agreement as Record<string, unknown>;
        const proposerId = String(agreement.proposerId);
        const counterpartyId = String(agreement.counterpartyId);
        const proposerName = names[proposerId] ?? proposerId;
        const counterpartyName = names[counterpartyId] ?? counterpartyId;
        const id = String(agreement.id);
        const proposedAt = Number(agreement.proposedAt ?? 0);
        return makeDoc({
          sourceType: 'authorized-world-fact',
          sourceId: `agreement:${id}`,
          sourceResidentId: scenario.wake.actorId,
          role: 'counterparty',
          occurredAt: proposedAt,
          learnedAt: proposedAt,
          nature: 'world-fact',
          summary: `${proposerName}（${proposerId}）发来约定 ${id}：${typeof agreement.text === 'string' ? agreement.text : ''}`,
          lookupBasis: {
            kind: 'authorized-fact-detail',
            originalRef: `agreement:${id}`,
            recordKind: 'agreement',
          },
          tags: {
            people: [
              { id: proposerId, name: proposerName },
              { id: counterpartyId, name: counterpartyName },
            ],
            about: [id],
          },
        });
      });
    expect(docs).toHaveLength(2);
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({
      residentId: scenario.wake.actorId,
      simTime: scenario.wake.at,
      wakeId: scenario.wake.turnId,
    });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory: projectWorkingMemory([]),
      turnId: scenario.wake.turnId,
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const byName = parseRecall(session.recall({ person: '张伟' }).content);
    expect(byName.items).toHaveLength(2);
    expect(new Set(byName.items.map((item) => item.ref))).toEqual(
      new Set(['agreement:A-Z1', 'agreement:A-Z2']),
    );
    expect(byName.items.every((item) => String(item.summary).includes('张伟'))).toBe(true);
    expect(byName.items.some((item) => String(item.summary).includes('res-zw-1'))).toBe(true);
    expect(byName.items.some((item) => String(item.summary).includes('res-zw-2'))).toBe(true);

    const byId = parseRecall(session.recall({ person: 'res-zw-1' }).content);
    expect(byId.items.map((item) => item.ref)).toEqual(['agreement:A-Z1']);
    const byOtherId = parseRecall(session.recall({ person: 'res-zw-2' }).content);
    expect(byOtherId.items.map((item) => item.ref)).toEqual(['agreement:A-Z2']);
    const narrowed = parseRecall(session.recall({ person: '张伟', about: 'A-Z2' }).content);
    expect(narrowed.items.map((item) => item.ref)).toEqual(['agreement:A-Z2']);
    expect(scenario.expected?.items?.['agreement:A-Z1']).toBe('full');
    expect(scenario.expected?.items?.['agreement:A-Z2']).toBe('silent-omission');
  });

  test('old versions unfold only for correction queries and hearsay never becomes a world fact', () => {
    const scenario = loadScenario('09-rumor-and-correction.json');
    const names = scenario.names ?? {};
    const messages = messagesOf(scenario);
    expect(messages.map((message) => message.id)).toEqual(['msg-rumor', 'msg-correction']);
    const docs = messages.map((message) => {
      const id = String(message.id);
      const senderId = String(message.senderId);
      const recipientId = String(message.recipientId);
      const sentAt = Number(message.sentAt ?? 0);
      const content = typeof message.content === 'string' ? message.content : '';
      const isCorrection = GRAPH_CORRECTION_QUERY.test(content);
      return makeDoc({
        sourceType: 'message',
        sourceId: id,
        sourceResidentId: scenario.wake.actorId,
        role: 'recipient',
        occurredAt: sentAt,
        learnedAt: sentAt,
        nature: 'hearsay',
        summary: `${names[senderId] ?? senderId}（${senderId}）私下说：${content}`,
        lookupBasis: {
          kind: 'source-fragment',
          sourceId: id,
          originalRef: `message:${id}`,
        },
        ...(isCorrection
          ? {
              cue: { kind: 'correction' as const, value: 'corrected' },
              tags: {
                provenance: 'hearsay' as const,
                correction: true,
                people: [
                  { id: senderId, name: names[senderId] ?? senderId },
                  { id: recipientId, name: names[recipientId] ?? recipientId },
                  { id: 'res-c', name: names['res-c'] ?? 'res-c' },
                ],
                text: ['丙', '辞工', '改口', '说错', '更正'],
              },
            }
          : {
              cue: { kind: 'correction' as const, value: 'superseded' },
              supersededBy: 'msg-correction',
              tags: {
                provenance: 'hearsay' as const,
                correction: true,
                people: [
                  { id: senderId, name: names[senderId] ?? senderId },
                  { id: recipientId, name: names[recipientId] ?? recipientId },
                  { id: 'res-c', name: names['res-c'] ?? 'res-c' },
                ],
                text: ['丙', '辞工', '听说'],
              },
            }),
      });
    });
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({
      residentId: scenario.wake.actorId,
      simTime: scenario.wake.at,
      wakeId: scenario.wake.turnId,
    });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory: projectWorkingMemory([]),
      turnId: scenario.wake.turnId,
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const recall = (args: Record<string, unknown>) => parseRecall(session.recall(args).content);

    const normal = recall({ query: '丙 辞工' });
    expect(normal.items.map((item) => item.ref)).toEqual(['message:msg-correction']);
    expect(normal.items[0]).toMatchObject({
      nature: 'hearsay',
      provenance: 'hearsay',
    });

    const corrected = recall({ query: '丙 辞工 更正' });
    expect(corrected.items.map((item) => item.ref)).toEqual([
      'message:msg-correction',
      'message:msg-rumor',
    ]);
    expect(corrected.items.every((item) => item.nature === 'hearsay')).toBe(true);
    expect(corrected.items.every((item) => item.provenance === 'hearsay')).toBe(true);
    expect(corrected.items.some((item) => item.nature === 'world-fact')).toBe(false);
    expect(corrected.items[1]?.cue).toMatchObject({ kind: 'correction', value: 'superseded' });

    // Explicit correction flag without a correction word still compiles a correction query.
    const flagged = recall({ query: '丙', correction: true });
    expect(flagged.items.map((item) => item.ref)).toEqual([
      'message:msg-correction',
      'message:msg-rumor',
    ]);
    expect(graph.requests.at(-1)?.text).toBe('丙');
    expect(graph.requests.at(-1)?.correction).toBe(true);
    const correctionOnly = recall({ correction: true });
    expect(correctionOnly.items.map((item) => item.ref)).toEqual([
      'message:msg-correction',
      'message:msg-rumor',
    ]);
    expect(graph.requests.at(-1)?.text).toBeUndefined();
    expect(graph.requests.at(-1)?.terms).toBeUndefined();
    expect(graph.requests.at(-1)?.correction).toBe(true);
    expect(graph.requests.at(-1)?.offset).toBe(0);
    const withoutFlag = recall({ query: '丙' });
    expect(withoutFlag.items.map((item) => item.ref)).toEqual(['message:msg-correction']);

    // A correction word in the natural query also unfolds old versions.
    const natural = recall({ query: '改口' });
    expect(natural.items.map((item) => item.ref)).toEqual([
      'message:msg-correction',
      'message:msg-rumor',
    ]);
    expect(scenario.expected?.items?.['memory:rumor-correction-c']).toBe('full');
  });

  test('each wake re-queries with its own snapshot and permission changes are not cached', () => {
    const supplier = { id: 'res-supplier', name: '陈师傅' };
    const makeAgreementDoc = (id: string, at: number) =>
      makeDoc({
        sourceType: 'authorized-world-fact',
        sourceId: `agreement:${id}`,
        occurredAt: at,
        learnedAt: at,
        nature: 'world-fact',
        summary: `陈师傅（res-supplier）的约定 ${id}。`,
        lookupBasis: {
          kind: 'authorized-fact-detail',
          originalRef: `agreement:${id}`,
          recordKind: 'agreement',
        },
        tags: { people: [supplier], about: [id] },
      });
    const graph = new FixtureGraph([makeAgreementDoc('A1', 1_000), makeAgreementDoc('A2', 2_000)]);
    const snapshot = wakeSnapshot({ simTime: 5_000, wakeId: 'turn-1' });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: snapshot.simTime }),
      memory: projectWorkingMemory([]),
      turnId: 'turn-1',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const first = parseRecall(session.recall({ person: '陈师傅' }).content);
    expect(first.items.map((item) => item.ref)).toEqual(['agreement:A2', 'agreement:A1']);
    expect(first.remaining).toBe(0);
    expect(graph.requests).toHaveLength(1);

    // Revoke one source: the same wake asks the graph again instead of serving a cached page.
    graph.setVisible('agreement:A2', false);
    const second = parseRecall(session.recall({ person: '陈师傅' }).content);
    expect(second.items.map((item) => item.ref)).toEqual(['agreement:A1']);
    expect(graph.requests).toHaveLength(2);
    expect(graph.requests[1]?.snapshot).toBe(snapshot);

    // A new wake sends its own frozen snapshot (including a later private sequence / sim time).
    const later = wakeSnapshot({ simTime: 9_000, privateSequence: 20, wakeId: 'turn-2' });
    const nextSession = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: later.simTime }),
      memory: projectWorkingMemory([]),
      turnId: 'turn-2',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: later,
    });
    const third = parseRecall(nextSession.recall({ person: '陈师傅' }).content);
    expect(third.items.map((item) => item.ref)).toEqual(['agreement:A1']);
    expect(graph.requests).toHaveLength(3);
    expect(graph.requests[2]?.snapshot).toBe(later);
    expect(graph.requests[2]?.snapshot).not.toBe(snapshot);
  });

  test('empty graph returns nothing and never rescans logs; full-text-only decoys never appear', () => {
    const memory = projectWorkingMemory([
      episode(1, 100_000, '诱饵：王二在茶馆偷了东西。', {
        people: ['r2'],
        places: ['county-teahouse'],
      }),
      jot(1, 110_000, '诱饵随手记：王二欠我一百元。', {
        people: ['r2'],
        about: { kind: 'person', id: 'r2', name: '王二' },
      }),
    ]);
    const peerFacts = {
      version: 'peer-fact-ledger-v1',
      viewerId: ACTOR,
      peers: [
        {
          peerId: 'r2',
          peerName: '王二',
          relationTags: ['邻居'],
          interactionCount: 1,
          facts: [
            {
              sourceId: 'legacy-only',
              channel: 'credit',
              occurredAt: 90_000,
              learnedAt: 90_000,
              summary: '旧人物切片里的王二借款',
            },
          ],
        },
      ],
    };
    const emptyGraph = new FixtureGraph([]);
    const snapshot = wakeSnapshot();
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ peerFacts }),
      memory,
      turnId: 'turn-empty',
      experienceGraph: true,
      memoryGraph: emptyGraph,
      wakeSnapshot: snapshot,
    });
    const query = parseRecall(session.recall({ query: '诱饵' }).content);
    expect(query).toMatchObject({
      ok: true,
      items: [],
      total: 0,
      returned: 0,
      remaining: 0,
    });
    expect(query.peerFacts).toBeUndefined();
    const overview = parseRecall(session.recall({}).content);
    expect(overview.items).toEqual([]);
    expect(overview.remaining).toBe(0);
    expect(overview.hint).toBeDefined();
    const byPerson = parseRecall(session.recall({ person: '王二' }).content);
    expect(byPerson.items).toEqual([]);
    expect(byPerson.peerFacts).toBeUndefined();
    expect(emptyGraph.requests).toHaveLength(3);
    expect(emptyGraph.requests.every((request) => request.lane === 'voluntary')).toBe(true);

    // Missing graph means the shared no-op graph: still empty, still no legacy log scan.
    const noGraph = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ peerFacts }),
      memory,
      turnId: 'turn-noop',
      experienceGraph: true,
      wakeSnapshot: snapshot,
    });
    expect(parseRecall(noGraph.recall({ query: '王二' }).content).items).toEqual([]);

    // An empty graph never falls back to scanning the snapshot's log-shaped arrays.
    const baseMemory = projectWorkingMemory([
      episode(1, 100_000, '还在日志里的诱饵。'),
      jot(1, 110_000, '随手记诱饵。', {}),
    ]);
    const touched: string[] = [];
    const poisonedMemory = new Proxy(baseMemory, {
      get(target, prop, receiver) {
        if (
          prop === 'episodes' ||
          prop === 'jots' ||
          prop === 'consolidation' ||
          prop === 'checkpoint'
        ) {
          touched.push(String(prop));
          throw new Error(`recall scanned legacy snapshot array: ${String(prop)}`);
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const poisonedSession = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory: poisonedMemory,
      turnId: 'turn-poisoned',
      experienceGraph: true,
      memoryGraph: new FixtureGraph([]),
      wakeSnapshot: snapshot,
    });
    for (const args of [{}, { query: '诱饵' }, { person: '王二' }]) {
      const result = parseRecall(poisonedSession.recall(args).content);
      expect(result.items).toEqual([]);
      expect(result.remaining).toBe(0);
    }
    expect(touched).toEqual([]);

    // A decoy that exists only in the raw log is absent even when the graph has another item.
    const legit = makeDoc({
      sourceType: 'experience',
      sourceId: 'E9',
      occurredAt: 150_000,
      nature: 'firsthand',
      summary: '茶馆里王二答应明天还钱。',
      lookupBasis: { kind: 'source-fragment', sourceId: 'E9', originalRef: 'E9' },
      tags: { text: ['王二', '茶馆', '还钱'] },
    });
    const graph = new FixtureGraph([legit]);
    const decoySession = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory,
      turnId: 'turn-decoy',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const decoyQuery = parseRecall(decoySession.recall({ query: '诱饵 偷' }).content);
    expect(decoyQuery.items).toEqual([]);
    const legitQuery = parseRecall(decoySession.recall({ query: '王二' }).content);
    expect(legitQuery.items.map((item) => item.ref)).toEqual(['E9']);
    expect(legitQuery.items.every((item) => !String(item.text).includes('诱饵'))).toBe(true);
  });

  test('detail dereference returns original only when received, otherwise states summary remains', () => {
    const memory = projectWorkingMemory([
      episode(1, 100_000, '原文：在茶馆和王二喝茶。', { learnedAt: 100_000 }),
      episode(3, 100_000, '当时还没学到的原文。', { learnedAt: 500_000 }),
      jot(1, 95_000, '随手记原文：明天还工具。', { learnedAt: 95_000 }),
    ]);
    const lifeSpine = [
      {
        eventId: 'ev-craft',
        seq: 1,
        occurredAt: 90_000,
        learnedAt: 90_000,
        category: 'employment',
        text: '人生原文：学会木工。',
        peerIds: [],
      },
    ];
    const docs = [
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E1',
        occurredAt: 100_000,
        learnedAt: 100_000,
        nature: 'firsthand',
        summary: '和王二在茶馆喝茶。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E1', originalRef: 'E1' },
        tags: { text: ['茶', '原文'] },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E3',
        occurredAt: 100_000,
        learnedAt: 100_000,
        nature: 'firsthand',
        summary: '只有摘要的片段。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'E3', originalRef: 'E3' },
        tags: { text: ['片段'] },
      }),
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E2',
        occurredAt: 90_000,
        learnedAt: 90_000,
        nature: 'firsthand',
        summary: '摘要还在，但原文没有留下。',
        lookupBasis: { kind: 'none', reason: '原文已丢失' },
        tags: { text: ['丢失'] },
      }),
      makeDoc({
        sourceType: 'own-note',
        sourceId: 'J1',
        occurredAt: 95_000,
        learnedAt: 95_000,
        nature: 'own-note',
        summary: '记着明天还工具。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'J1', originalRef: 'J1' },
        tags: { text: ['还工具'] },
      }),
      makeDoc({
        sourceType: 'life-node',
        sourceId: 'L1',
        occurredAt: 90_000,
        learnedAt: 90_000,
        nature: 'world-fact',
        summary: '学会了木工。',
        lookupBasis: { kind: 'source-fragment', sourceId: 'L1', originalRef: 'L1' },
        tags: { text: ['木工'] },
      }),
      makeDoc({
        sourceType: 'authorized-world-fact',
        sourceId: 'agreement:A-Z1',
        occurredAt: 80_000,
        learnedAt: 80_000,
        nature: 'world-fact',
        summary: '约定 A-Z1：借 300 元，明天还。',
        lookupBasis: {
          kind: 'authorized-fact-detail',
          originalRef: 'agreement:A-Z1',
          recordKind: 'agreement',
        },
        tags: { text: ['A-Z1'] },
      }),
      makeDoc({
        sourceType: 'authorized-world-fact',
        sourceId: 'agreement:A-Z2',
        occurredAt: 70_000,
        learnedAt: 70_000,
        nature: 'world-fact',
        summary: '约定 A-Z2：借 900 元。',
        lookupBasis: {
          kind: 'authorized-fact-detail',
          originalRef: 'agreement:A-Z2',
          recordKind: 'agreement',
        },
        tags: { text: ['A-Z2'] },
      }),
      makeDoc({
        sourceType: 'authorized-world-fact',
        sourceId: 'agreement:A-Z3',
        occurredAt: 60_000,
        learnedAt: 60_000,
        nature: 'world-fact',
        summary: '约定 A-Z3：只收到过摘要。',
        lookupBasis: {
          kind: 'authorized-fact-detail',
          originalRef: 'agreement:A-Z3',
          recordKind: 'agreement',
        },
        tags: { text: ['A-Z3'] },
      }),
    ];
    const graph = new FixtureGraph(docs);
    const snapshot = wakeSnapshot({ simTime: 200_000 });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: snapshot.simTime, lifeSpine }),
      memory,
      turnId: 'turn-detail',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
      recallDetailLookup: ({ lookupBasis }) => {
        if (lookupBasis.kind !== 'authorized-fact-detail') return undefined;
        if (lookupBasis.originalRef === 'agreement:A-Z1')
          return { access: 'full', originalText: '约定原文：周宁向张伟借 300 元，明天还。' };
        if (lookupBasis.originalRef === 'agreement:A-Z2')
          return { access: 'learned-only', reason: 'permission-revoked' };
        return undefined;
      },
    });
    const recall = (args: Record<string, unknown>) => parseRecall(session.recall(args).content);

    const tea = recall({ query: '茶 原文' }).items.find((item) => item.ref === 'E1');
    expect(tea).toMatchObject({
      detailAccess: 'full',
      text: '原文：在茶馆和王二喝茶。',
      originalText: '原文：在茶馆和王二喝茶。',
      at: '第 1 天 01:00',
      atLabel: '第 1 天 01:00',
    });

    const note = recall({ query: '还工具' }).items.find((item) => item.ref === 'J1');
    expect(note).toMatchObject({
      detailAccess: 'full',
      text: '随手记原文：明天还工具。',
    });
    const milestone = recall({ query: '木工' }).items.find((item) => item.ref === 'L1');
    expect(milestone).toMatchObject({
      detailAccess: 'full',
      text: '人生原文：学会木工。',
    });

    const unavailableFragment = recall({ query: '片段' }).items.find((item) => item.ref === 'E3');
    expect(unavailableFragment).toMatchObject({
      detailAccess: 'summary-only',
      text: '只有摘要的片段。',
    });
    expect(unavailableFragment?.originalText).toBeUndefined();
    expect(String(unavailableFragment?.detailNote)).toContain('只剩摘要');

    const noOriginal = recall({ query: '丢失' }).items.find((item) => item.ref === 'E2');
    expect(noOriginal).toMatchObject({
      detailAccess: 'summary-only',
      text: '摘要还在，但原文没有留下。',
    });
    expect(String(noOriginal?.detailNote)).toContain('只剩摘要');
    expect(String(noOriginal?.detailNote)).toContain('原文已丢失');

    const fullFact = recall({ query: 'A-Z1' }).items[0];
    expect(fullFact).toMatchObject({
      detailAccess: 'full',
      text: '约定原文：周宁向张伟借 300 元，明天还。',
      originalText: '约定原文：周宁向张伟借 300 元，明天还。',
    });
    const revokedFact = recall({ query: 'A-Z2' }).items[0];
    expect(revokedFact).toMatchObject({
      detailAccess: 'summary-only',
      text: '约定 A-Z2：借 900 元。',
    });
    expect(revokedFact?.originalText).toBeUndefined();
    expect(String(revokedFact?.detailNote)).toContain('只剩摘要');
    expect(String(revokedFact?.detailNote)).toContain('permission-revoked');
    const neverReceived = recall({ query: 'A-Z3' }).items[0];
    expect(neverReceived).toMatchObject({
      detailAccess: 'summary-only',
      text: '约定 A-Z3：只收到过摘要。',
    });
    expect(neverReceived?.originalText).toBeUndefined();
    expect(String(neverReceived?.detailNote)).toContain('只剩摘要');
    expect(String(neverReceived?.detailNote)).toContain('当时没有收到原文');
  });

  test('works against the production ExperienceGraphProjection for multi-word, range, corrections and detail', () => {
    const events: MemoryEvent[] = [
      episode(1, 100_000, '在合作社帮忙记账，王二也在。', {
        people: ['r2'],
        names: { r2: '王二' },
      }),
      episode(2, 110_000, '生产队组织工人去修渠。'),
      jot(1, DAY + 8 * 3_600_000, '旧说法：王二还没还钱。'),
      jot(2, DAY + 9 * 3_600_000, '更正旧说法：王二已经还钱了。', { supersedes: 'J1' }),
    ];
    const snapshot = wakeSnapshot({ simTime: 2 * DAY, privateSequence: 10 });
    const memory = projectWorkingMemory(events);
    const graph = buildExperienceGraph({ snapshot, events, memory });
    const session = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context({ simulationTime: snapshot.simTime }),
      memory,
      turnId: snapshot.wakeId ?? 'turn-production',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: snapshot,
    });
    const recall = (args: Record<string, unknown>) => parseRecall(session.recall(args).content);

    const overview = recall({});
    expect(overview.items.map((item) => item.ref)).toEqual(['J2', 'E2', 'E1']);

    const multi = recall({ query: '合作社 工人 生产' });
    expect(multi.items.map((item) => item.ref)).toEqual(['E2', 'E1']);

    const day2 = recall({ fromDay: 2, toDay: 2 });
    expect(day2.items.map((item) => item.ref)).toEqual(['J2']);

    const boundary = recall({ fromMs: 100_000, toMs: 110_000 });
    expect(boundary.items.map((item) => item.ref)).toEqual(['E1']);

    const correct = recall({ query: '旧说法 更正' });
    expect(correct.items.map((item) => item.ref)).toEqual(['J2', 'J1']);
    expect(correct.items[1]?.stale).toBeTruthy();
    expect(correct.items[1]?.detailAccess).toBe('full');
    expect(correct.items[1]?.originalText).toContain('旧说法');
  });

  test('cross-validates lane D audit fixtures for late resignation knowledge cutoffs', () => {
    const day3 = loadScenario('10-late-resignation-day3.json');
    const day5 = loadScenario('11-late-resignation-day5.json');
    const item = day5.handAnnotations?.items?.[0];
    expect(item).toBeDefined();
    const evidence = item?.evidence as Record<string, unknown> | undefined;
    const source = item?.source as Record<string, unknown> | undefined;
    const knownFromAt = Number(evidence?.knownFromAt ?? source?.rawAt ?? 0);
    const actorId = day5.wake.actorId;
    const doc = makeDoc({
      sourceType: 'heard',
      sourceId: 'spk-bbecda34a843ecbcf5c2bc37',
      sourceResidentId: actorId,
      role: 'witness',
      occurredAt: knownFromAt,
      learnedAt: knownFromAt,
      nature: 'firsthand',
      summary: typeof item?.text === 'string' ? item.text : '',
      lookupBasis: {
        kind: 'world-record',
        originalRef: 'nearby.speak:spk-bbecda34a843ecbcf5c2bc37',
      },
      tags: {
        people: [
          { id: 'ctv2-r097', name: day5.names?.['ctv2-r097'] ?? 'ctv2-r097' },
          { id: 'ctv2-r100', name: day5.names?.['ctv2-r100'] ?? 'ctv2-r100' },
        ],
        text: ['孙小军', '把这边的工辞了', '辞工'],
      },
    });
    const graph = new FixtureGraph([doc]);

    const sessionAt = (fixture: ScenarioFixture) => {
      const snapshot = wakeSnapshot({
        residentId: fixture.wake.actorId,
        simTime: fixture.wake.at,
        wakeId: fixture.wake.turnId,
      });
      return createResidentMemorySession({
        directory: '/tmp/memarch-lane-c-not-used',
        context: context({
          identity: { id: fixture.wake.actorId, displayName: '黄秀兰' },
          simulationTime: fixture.wake.at,
        }),
        memory: projectWorkingMemory([]),
        turnId: fixture.wake.turnId,
        experienceGraph: true,
        memoryGraph: graph,
        wakeSnapshot: snapshot,
      });
    };

    const early = parseRecall(sessionAt(day3).recall({ query: '孙小军 辞工' }).content);
    expect(early.items).toEqual([]);
    expect(day3.expected?.absentItemIds).toContain('known_fact:r097-resignation');

    const later = parseRecall(sessionAt(day5).recall({ query: '孙小军 辞工' }).content);
    expect(later.items).toHaveLength(1);
    expect(later.items[0]?.summary).toContain('把这边的工辞了');
    expect(day5.expected?.items?.['known_fact:r097-resignation']).toBe('full');
    expect([...new Set(graph.requests.map((request) => request.snapshot.wakeId))]).toEqual([
      day3.wake.turnId,
      day5.wake.turnId,
    ]);
  });

  test('graph switch off stays byte-identical to legacy recall even when a graph is supplied', () => {
    const memory = projectWorkingMemory([
      episode(1, 100_000, '在茶馆和王二喝茶。', { people: ['r2'] }),
      jot(1, 110_000, '王二答应明天还钱。', {
        people: ['r2'],
        about: { kind: 'person', id: 'r2', name: '王二' },
      }),
    ]);
    const legacy = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory,
      turnId: 'turn-off',
    });
    const graph = new FixtureGraph([
      makeDoc({
        sourceType: 'experience',
        sourceId: 'E99',
        occurredAt: 180_000,
        nature: 'firsthand',
        summary: '图上独有的条目',
        lookupBasis: { kind: 'none', reason: 'unused' },
      }),
    ]);
    const offWithGraph = createResidentMemorySession({
      directory: '/tmp/memarch-lane-c-not-used',
      context: context(),
      memory,
      turnId: 'turn-off',
      experienceGraph: false,
      memoryGraph: graph,
      wakeSnapshot: wakeSnapshot({ simTime: 200_000 }),
    });
    expect(offWithGraph.recall({ query: '王二' }).content).toBe(
      legacy.recall({ query: '王二' }).content,
    );
    expect(offWithGraph.recall({}).content).toBe(legacy.recall({}).content);
    expect(graph.requests).toEqual([]);
  });
});
