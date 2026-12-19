/**
 * Memory architecture phase 1: the resident's private experience graph projection.
 *
 * Pure and rebuildable: one wake builds (or reuses) one graph from the resident's own append-only
 * memory log plus the authorized world-fact projection produced by the world read side. Source
 * fragments are the centre of the graph; edges only hang off the fragment they came from (never a
 * Cartesian product of everyone/everything seen in one wake). Text enters only the term index, not
 * fact edges. Entity alignment uses explicit tool arguments/receipts/seen ids first, then unique
 * personally-seen aliases; duplicate names stay ambiguous.
 */
import type {
  AuthorizedFact,
  AuthorizedFactProjection,
  MemoryCandidateCue,
  MemoryCandidateLifeNode,
  MemoryCandidatePersonCard,
  MemoryCandidateTemperamentChange,
  MemoryFamiliarity,
  MemoryGraph,
  MemoryGraphCandidate,
  MemoryGraphQuery,
  MemoryGraphQueryResult,
  MemoryLookupBasis,
  MemoryProvenanceGrade,
  MemoryQueryRole,
  MemorySceneCues,
  MemorySourceKey,
  MemorySourceNature,
  MemorySourceType,
  MemoryWakeSnapshot,
} from '@aivilization/memory';
import { associativeTextCues } from './associativeMetadata';
import { detectProvenance, type MemoryProvenance } from './provenance';
import {
  episodeLine,
  projectWorkingMemory,
  type Consolidation,
  type Episode,
  type Intention,
  type IntentionEvent,
  type Jot,
  type MemoryEvent,
  type TemperamentChange,
  type WorkingMemory,
} from './workingMemory';

export const EXPERIENCE_GRAPH_VERSION = 'experience-graph-projection-v1' as const;
export const EXPERIENCE_GRAPH_QUERY_VERSION = 'memory-graph-query-result-v1' as const;

export type ExperienceGraphEntityKind =
  | 'person'
  | 'organization'
  | 'place'
  | 'time'
  | 'activity'
  | 'goods'
  | 'life-node'
  | 'event';

export type ExperienceGraphRecordKind =
  | 'episode'
  | 'jot'
  | 'self'
  | 'person-card'
  | 'door'
  | 'worry'
  | 'intention'
  | 'temperament'
  | 'authorized-fact'
  | 'life-node';

export type ExperienceGraphNode = {
  readonly id: string;
  readonly type: 'source' | 'entity' | 'cognition' | 'authorized-fact' | 'ambiguous';
  readonly label: string;
  readonly entityKind?: ExperienceGraphEntityKind;
  readonly sourceKey?: MemorySourceKey;
  readonly sourceKind?: ExperienceGraphRecordKind;
  readonly ambiguous?: true;
  readonly candidateIds?: readonly string[];
  readonly properties?: Readonly<Record<string, string>>;
};

export type ExperienceGraphEdgeType =
  | 'source-to-entity'
  | 'source-to-source'
  | 'version-of'
  | 'cites'
  | 'revises'
  | 'authorized-from';

export type ExperienceGraphEdge = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly type: ExperienceGraphEdgeType;
  readonly role?: MemoryQueryRole;
  readonly sourceKey: MemorySourceKey;
  readonly nature: MemorySourceNature;
  readonly occurredAt?: number;
  readonly learnedAt?: number;
  readonly validFrom?: number;
  readonly validUntil?: number;
  readonly sequence?: number;
};

export type ExperienceGraphData = {
  readonly version: typeof EXPERIENCE_GRAPH_VERSION;
  readonly townId: string;
  readonly residentId: string;
  readonly policyVersion: string;
  readonly snapshot: MemoryWakeSnapshot;
  readonly nodes: readonly ExperienceGraphNode[];
  readonly edges: readonly ExperienceGraphEdge[];
  readonly terms: readonly (readonly [string, readonly string[]])[];
  readonly aliases: readonly (readonly [string, readonly string[]])[];
};

export type ExperienceGraphIdempotencyParts = {
  readonly townId: string;
  readonly residentId: string;
  /** The wake/turn whose fragment this is. */
  readonly wakeId: string;
  /** Tool call id when a fragment comes from a tool call. */
  readonly toolCallId?: string;
  /** World commit sequence when a fragment comes from a committed world fact. */
  readonly commitSequence?: number;
  readonly sourceType: MemorySourceType;
  readonly sourceId: string;
  readonly fragmentPosition: number;
  /** Type of the piece within the fragment (episode, jot, self, person-card, ...). */
  readonly pieceType: string;
};

/** Stable idempotency key: town, resident, wake, tool call/commit, source fragment and piece type. */
export function experienceGraphIdempotencyKey(parts: ExperienceGraphIdempotencyParts): string {
  return [
    parts.townId,
    parts.residentId,
    parts.wakeId,
    parts.toolCallId ?? '',
    parts.commitSequence === undefined ? '' : String(parts.commitSequence),
    parts.sourceType,
    parts.sourceId,
    String(parts.fragmentPosition),
    parts.pieceType,
  ].join('|');
}

export function memorySourceKeyString(key: MemorySourceKey): string {
  return `${key.townId}|${key.residentId}|${key.sourceType}|${key.sourceId}|${key.fragmentPosition}`;
}

export type ExperienceGraphAlias = { readonly id: string; readonly name: string };

type RawEntityRef = {
  readonly kind: ExperienceGraphEntityKind;
  readonly id?: string;
  readonly name?: string;
  readonly role?: MemoryQueryRole;
  /** Explicit structured identity (tool arg/receipt/seen id) rather than a textual mention. */
  readonly explicit: boolean;
  readonly goods?: {
    readonly category?: string;
    readonly subcategory?: string;
    readonly product?: string;
    readonly experience?: string;
    readonly place?: string;
  };
};

type RawGraphRecord = {
  readonly key: string;
  readonly sourceKey: MemorySourceKey;
  readonly kind: ExperienceGraphRecordKind;
  readonly role: MemoryQueryRole;
  readonly occurredAt: number;
  readonly learnedAt?: number;
  readonly validFrom?: number;
  readonly validUntil?: number;
  readonly nature: MemorySourceNature;
  readonly summary: string;
  readonly searchText: string;
  readonly lookupBasis: MemoryLookupBasis;
  readonly provenance?: MemoryProvenance;
  readonly privateOrder?: number;
  readonly entities: readonly RawEntityRef[];
  readonly citations: readonly string[];
  readonly aliases: readonly ExperienceGraphAlias[];
  readonly sourceId?: string;
  readonly originalRef?: string;
  readonly supersedes?: string;
  readonly supersededBy?: string;
  readonly revision?: number;
  readonly targetVersion?: string;
  readonly intentStatus?: string;
  readonly turningPoint?: true;
  readonly structured?: {
    readonly goods?: readonly string[];
    readonly category?: readonly string[];
    readonly subcategory?: readonly string[];
    readonly experience?: readonly string[];
    readonly activity?: readonly string[];
    readonly time?: readonly string[];
    readonly season?: string;
    readonly festival?: string;
    readonly weather?: string;
    readonly date?: string;
    readonly organization?: string;
    readonly emotion?: string;
    readonly turningPoint?: true;
  };
  readonly intention?: Intention;
  readonly lifeNode?: MemoryCandidateLifeNode;
  readonly temperamentChange?: MemoryCandidateTemperamentChange;
  readonly personCard?: MemoryCandidatePersonCard;
  /** Authorized-fact projection commit and viewer, checked again at query time. */
  readonly factCommit?: number;
  readonly factViewer?: string;
  readonly factId?: string;
  /** Order of the private/world contribution for deterministic supersession. */
  readonly order?: number;
  readonly consolidationEventKey?: string;
};

export type ExperienceGraphLifeNodeInput = {
  readonly seq: number;
  readonly occurredAt: number;
  readonly learnedAt?: number;
  readonly invalidatedAt?: number;
  readonly text: string;
  readonly peerIds?: readonly string[];
  readonly eventId?: string;
  readonly category?: string;
};

export type BuildExperienceGraphInput = {
  readonly snapshot: MemoryWakeSnapshot;
  /** Projected private memory; used when `events` is absent or alongside it. */
  readonly memory?: WorkingMemory;
  /** Raw append-only private log events. Preferred because versions stay explicit. */
  readonly events?: readonly MemoryEvent[];
  /** Lane A full authorized projection (already generated before presentation truncation). */
  readonly authorizedFacts?: AuthorizedFactProjection;
  /** Visible life-spine projection slice; graph owns the life-node representation from here. */
  readonly lifeSpine?: readonly ExperienceGraphLifeNodeInput[];
  /** Personally seen id -> name aliases (duplicate names stay ambiguous). */
  readonly roster?: ReadonlyMap<string, string>;
  readonly observedAliases?: readonly ExperienceGraphAlias[];
};

export type UpdateExperienceGraphInput = {
  readonly snapshot?: MemoryWakeSnapshot;
  readonly memory?: WorkingMemory;
  /** Only the new events/changes since the previous graph, for real incremental updates. */
  readonly events?: readonly MemoryEvent[];
  readonly authorizedFacts?: AuthorizedFactProjection;
  readonly lifeSpine?: readonly ExperienceGraphLifeNodeInput[];
  readonly roster?: ReadonlyMap<string, string>;
  readonly observedAliases?: readonly ExperienceGraphAlias[];
};

const PERSON_ID = /^[a-z][a-z0-9:]*(?:-[a-z0-9]+)*-r\d+$/u;
const RECORD_TOKEN = /\[(E\d+|J\d+|[a-z][a-z0-9]*(?:-[a-z0-9]+)*-[0-9a-f]{6,})\]/gu;
const PERSON_ARG_KEYS =
  /^(?:to|from|person|peer|target|resident|recipient|sender|buyer|seller|counterparty|owner|employee|employer|member|other|with|actor|about|subject|guest|host)$/iu;
const PLACE_ARG_KEYS = /^(?:place|location|toLocation|destination|at|placeId|toPlace|origin)$/iu;
const GOODS_ARG_KEYS = /^(?:goods|product|item|category|subcategory|experience)$/iu;
const ACTIVITY_ARG_KEYS = /^(?:activity|pursuit|occupation)$/iu;

const sourceKeyOf = (
  townId: string,
  residentId: string,
  sourceType: MemorySourceType,
  sourceId: string,
  fragmentPosition = 0,
): MemorySourceKey => ({ townId, residentId, sourceType, sourceId, fragmentPosition });

function citationsIn(text: string): string[] {
  const out: string[] = [];
  const add = (token: string | undefined) => {
    if (token !== undefined && !out.includes(token)) out.push(token);
  };
  for (const match of text.matchAll(RECORD_TOKEN)) add(match[1]);
  for (const match of text.matchAll(/[〔【](?:我的)?随手记\s*(\d+)[〕】]/gu)) add(`J${match[1]}`);
  for (const match of text.matchAll(/[〔【](?:我的)?经历\s*(\d+)[〕】]/gu)) add(`E${match[1]}`);
  return out;
}

function natureOfProvenance(
  provenance: MemoryProvenance | undefined,
  fallback: MemorySourceNature,
): MemorySourceNature {
  if (provenance === 'hearsay') return 'hearsay';
  if (provenance === 'guess') return 'inference';
  if (provenance === 'witnessed' || provenance === 'told') return 'firsthand';
  return fallback;
}

/** Legacy four-grade provenance of a raw graph record; never upgrades uncertainty. */
function provenanceGradeOfRecord(record: RawGraphRecord): MemoryProvenanceGrade {
  if (record.provenance !== undefined) return record.provenance;
  if (record.nature === 'hearsay') return 'hearsay';
  if (record.nature === 'inference') return detectProvenance(record.summary) ?? 'guess';
  if (record.nature === 'world-fact') return 'witnessed';
  return detectProvenance(record.summary) ?? 'witnessed';
}

const GRAPH_CORRECTION_TEXT =
  /(?:更正|纠正|修正|核实|证实|改口|说错|原以为|之前以为|以前以为|后来得知|后来才知|才知道|其实已经|其实并不|其实并非|并不是|已经结束|不再|已辞职|已离职|已停业|已取消|已还清|旧版本|correction|corrected|superseded)/iu;

function structuredCuesOfText(
  text: string,
  turningPoint?: boolean,
): NonNullable<RawGraphRecord['structured']> | undefined {
  const cues = associativeTextCues(text);
  const has =
    cues.season !== undefined ||
    cues.festival !== undefined ||
    cues.weather !== undefined ||
    cues.activity !== undefined ||
    turningPoint === true;
  if (!has) return undefined;
  return {
    ...(cues.season === undefined ? {} : { season: cues.season }),
    ...(cues.festival === undefined ? {} : { festival: cues.festival }),
    ...(cues.weather === undefined ? {} : { weather: cues.weather }),
    ...(cues.activity === undefined ? {} : { activity: [cues.activity] }),
    ...(turningPoint === true ? { turningPoint: true as const } : {}),
  };
}

function provenanceOfEpisode(episode: Episode): MemoryProvenance | undefined {
  return episode.provenance ?? detectProvenance(episode.text);
}

function provenanceOfJot(jot: Jot): MemoryProvenance | undefined {
  return jot.provenance ?? (jot.stance === 'guess' ? 'guess' : detectProvenance(jot.text));
}

function parseArgsFromAct(act: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const colon = act.indexOf(' ');
  const body = colon < 0 ? '' : (act.slice(colon + 1).split('→')[0] ?? '');
  for (const match of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=([^\s]+)/gu)) {
    out.push({ key: match[1]!, value: match[2]! });
  }
  return out;
}

function goodsFields(
  values: Readonly<Record<string, string>>,
): NonNullable<RawEntityRef['goods']> | undefined {
  const category = values.category;
  const subcategory = values.subcategory;
  const product = values.product ?? values.goods ?? values.item;
  const experience = values.experience;
  const place = values.place;
  const any = category ?? subcategory ?? product ?? experience;
  if (any === undefined) return undefined;
  return {
    ...(category === undefined ? {} : { category }),
    ...(subcategory === undefined ? {} : { subcategory }),
    ...(product === undefined ? {} : { product }),
    ...(experience === undefined ? {} : { experience }),
    ...(place === undefined ? {} : { place }),
  };
}

function entityRefsFromAct(act: string): RawEntityRef[] {
  const out: RawEntityRef[] = [];
  const args = parseArgsFromAct(act);
  const goodsValues: Record<string, string> = {};
  for (const { key, value } of args) {
    if (PERSON_ID.test(value)) {
      out.push({ kind: 'person', id: value, explicit: true, role: 'subject' });
      continue;
    }
    if (PERSON_ARG_KEYS.test(key)) {
      out.push({ kind: 'person', name: value, explicit: true, role: 'subject' });
    } else if (PLACE_ARG_KEYS.test(key)) {
      out.push({ kind: 'place', name: value, explicit: true, role: 'place' });
    } else if (GOODS_ARG_KEYS.test(key)) {
      goodsValues[key] = value;
    } else if (ACTIVITY_ARG_KEYS.test(key)) {
      out.push({ kind: 'activity', name: value, explicit: true, role: 'activity' });
    }
  }
  if (Object.keys(goodsValues).length > 0) {
    const fields = goodsFields(goodsValues);
    if (fields !== undefined) {
      const primary = fields.product ?? fields.experience ?? fields.subcategory ?? fields.category!;
      out.push({
        kind: 'goods',
        name: primary,
        explicit: true,
        role: 'goods',
        goods: fields,
      });
    }
  }
  return out;
}

function entityRefsFromEpisode(
  episode: Episode,
  roster?: ReadonlyMap<string, string>,
): RawEntityRef[] {
  const out: RawEntityRef[] = [];
  const names = episode.names ?? {};
  for (const id of episode.people) {
    const name = names[id] ?? roster?.get(id);
    out.push({
      kind: 'person',
      id,
      ...(name === undefined ? {} : { name }),
      explicit: true,
      role: 'subject',
    });
  }
  for (const place of episode.places ?? []) {
    const looksId =
      /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(place) && !/\p{Script=Han}/u.test(place);
    out.push({
      kind: 'place',
      ...(looksId ? { id: place } : { name: place }),
      explicit: true,
      role: 'place',
    });
  }
  for (const act of episode.acts) out.push(...entityRefsFromAct(act));
  return out;
}

function stripBracket(value: string): string {
  return value.replace(/^\s*\[|\]\s*$/gu, '').trim();
}

function rawRecordsFromEpisode(
  snapshot: MemoryWakeSnapshot,
  episode: Episode,
  order: number,
  roster: ReadonlyMap<string, string> | undefined,
  observedAliases: readonly ExperienceGraphAlias[] | undefined,
): RawGraphRecord[] {
  const province = provenanceOfEpisode(episode);
  const sourceKey = sourceKeyOf(
    snapshot.townId,
    snapshot.residentId,
    'experience',
    `E${episode.seq}`,
    0,
  );
  const key = experienceGraphIdempotencyKey({
    townId: snapshot.townId,
    residentId: snapshot.residentId,
    wakeId: episode.turnId,
    sourceType: sourceKey.sourceType,
    sourceId: sourceKey.sourceId,
    fragmentPosition: 0,
    pieceType: 'episode',
  });
  const aliases: ExperienceGraphAlias[] = [];
  for (const [id, name] of Object.entries(episode.names ?? {}))
    if (name !== '' && name !== id) aliases.push({ id, name });
  if (roster !== undefined)
    for (const [id, name] of roster)
      if (name !== '' && name !== id && !aliases.some((a) => a.id === id && a.name === name))
        aliases.push({ id, name });
  for (const alias of observedAliases ?? []) aliases.push(alias);
  const summary = episode.text.trim() === '' ? episode.acts.join('；') : episode.text.trim();
  const searchText = episodeLine(episode, (id) => episode.names?.[id] ?? roster?.get(id) ?? id);
  const occurredAt = episode.occurredAt ?? episode.at;
  const learnedAt = episode.learnedAt ?? episode.at;
  const refs = entityRefsFromEpisode(episode, roster);
  for (const seq of episode.relatedSeqs ?? []) {
    // relatedSeqs are explicit [E#] links from the resident's own recall/relationship metadata.
    refs.push({ kind: 'event', id: `E${seq}`, explicit: true, role: 'event' });
  }
  return [
    {
      key,
      sourceKey,
      kind: 'episode',
      role: 'self',
      occurredAt,
      learnedAt,
      ...(episode.validUntil === undefined ? {} : { validUntil: episode.validUntil }),
      nature: natureOfProvenance(province, 'firsthand'),
      summary,
      searchText,
      lookupBasis: {
        kind: 'source-fragment',
        sourceId: sourceKey.sourceId,
        originalRef: episode.turnId,
      },
      ...(province === undefined ? {} : { provenance: province }),
      privateOrder: order,
      entities: refs,
      citations: [
        ...new Set([
          ...citationsIn(`${episode.text}\n${episode.acts.join('\n')}`),
          ...(episode.relatedSeqs ?? []).map((seq) => `E${seq}`),
        ]),
      ],
      aliases,
      sourceId: sourceKey.sourceId,
      originalRef: episode.turnId,
      ...(episode.supersededBy === undefined ? {} : { supersededBy: episode.supersededBy }),
      ...(episode.revisedAt === undefined ? {} : { revision: episode.revisedAt }),
      ...(() => {
        const structured = structuredCuesOfText(`${summary} ${searchText}`, episode.turningPoint);
        return structured === undefined ? {} : { structured };
      })(),
      ...(episode.turningPoint === true ? { turningPoint: true as const } : {}),
      order,
    },
  ];
}

function rawRecordsFromJot(
  snapshot: MemoryWakeSnapshot,
  jot: Jot,
  order: number,
  roster: ReadonlyMap<string, string> | undefined,
  observedAliases: readonly ExperienceGraphAlias[] | undefined,
): RawGraphRecord[] {
  const province = provenanceOfJot(jot);
  const sourceKey = sourceKeyOf(snapshot.townId, snapshot.residentId, 'own-note', `J${jot.seq}`, 0);
  const key = experienceGraphIdempotencyKey({
    townId: snapshot.townId,
    residentId: snapshot.residentId,
    wakeId: jot.turnId,
    sourceType: sourceKey.sourceType,
    sourceId: sourceKey.sourceId,
    fragmentPosition: 0,
    pieceType: 'jot',
  });
  const refs: RawEntityRef[] = [];
  for (const id of jot.people ?? []) {
    const name = roster?.get(id);
    refs.push({
      kind: 'person',
      id,
      ...(name === undefined ? {} : { name }),
      explicit: true,
      role: 'subject',
    });
  }
  if (jot.about?.kind === 'person') {
    if (jot.about.id !== undefined)
      refs.push({
        kind: 'person',
        id: jot.about.id,
        ...(jot.about.name === undefined ? {} : { name: jot.about.name }),
        explicit: true,
        role: 'subject',
      });
    else if (jot.about.name !== undefined)
      refs.push({ kind: 'person', name: jot.about.name, explicit: true, role: 'subject' });
  }
  for (const place of jot.places ?? [])
    refs.push({ kind: 'place', name: place, explicit: true, role: 'place' });
  if (jot.about?.kind === 'place') {
    if (jot.about.id !== undefined)
      refs.push({
        kind: 'place',
        id: jot.about.id,
        ...(jot.about.name === undefined ? {} : { name: jot.about.name }),
        explicit: true,
        role: 'place',
      });
    else if (jot.about.name !== undefined)
      refs.push({ kind: 'place', name: jot.about.name, explicit: true, role: 'place' });
  }
  const aliases: ExperienceGraphAlias[] = [];
  if (jot.about?.kind === 'person' && jot.about.id !== undefined && jot.about.name !== undefined)
    aliases.push({ id: jot.about.id, name: jot.about.name });
  if (roster !== undefined)
    for (const [id, name] of roster)
      if (name !== '' && name !== id && !aliases.some((a) => a.id === id && a.name === name))
        aliases.push({ id, name });
  for (const alias of observedAliases ?? []) aliases.push(alias);
  const occurredAt = jot.occurredAt ?? jot.at;
  const learnedAt = jot.learnedAt ?? jot.at;
  const citations = citationsIn(jot.text);
  for (const seq of jot.relatedSeqs ?? []) {
    const ref = `E${seq}`;
    if (!citations.includes(ref)) citations.push(ref);
  }
  if (jot.supersedes !== undefined) {
    const clean = stripBracket(jot.supersedes);
    if (clean !== '' && !citations.includes(clean)) citations.push(clean);
  }
  return [
    {
      key,
      sourceKey,
      kind: 'jot',
      role: 'self',
      occurredAt,
      learnedAt,
      ...(jot.validUntil === undefined ? {} : { validUntil: jot.validUntil }),
      nature: natureOfProvenance(province, 'own-note'),
      summary: jot.text,
      searchText: `${jot.text}${jot.when === undefined ? '' : ` ${jot.when}`}${jot.about?.name === undefined ? '' : ` ${jot.about.name}`}`,
      lookupBasis: {
        kind: 'source-fragment',
        sourceId: sourceKey.sourceId,
        originalRef: jot.turnId,
      },
      ...(province === undefined ? {} : { provenance: province }),
      privateOrder: order,
      entities: refs,
      citations,
      aliases,
      sourceId: sourceKey.sourceId,
      originalRef: jot.turnId,
      ...(jot.supersedes === undefined ? {} : { supersedes: jot.supersedes }),
      ...(jot.supersededBy === undefined ? {} : { supersededBy: jot.supersededBy }),
      ...(jot.revisedAt === undefined ? {} : { revision: jot.revisedAt }),
      ...(() => {
        const structured = {
          ...(structuredCuesOfText(
            `${jot.text} ${jot.when ?? ''} ${jot.about?.name ?? ''}`,
            jot.turningPoint,
          ) ?? {}),
          ...(jot.when === undefined ? {} : { time: [jot.when] }),
          ...(jot.turningPoint === true ? { turningPoint: true as const } : {}),
        };
        return Object.keys(structured).length === 0 ? {} : { structured };
      })(),
      ...(jot.turningPoint === true ? { turningPoint: true as const } : {}),
      order,
    },
  ];
}

function consolidationSourceId(consolidation: Consolidation, entryId: string): string {
  return `cons:${consolidation.turnId}:${entryId}`;
}

function consolidationOrder(consolidation: Consolidation, index: number): number {
  return Math.max(1, consolidation.at) * 1000 + index;
}

function rawRecordsFromConsolidation(
  snapshot: MemoryWakeSnapshot,
  consolidation: Consolidation,
  order: number,
): RawGraphRecord[] {
  if (!consolidation.accepted) return [];
  const blocks = consolidation.blocks;
  const stamps = consolidation.entryStamps;
  const out: RawGraphRecord[] = [];
  const eventOrder = consolidationOrder(consolidation, order);
  const add = (
    entryId: string,
    version: number,
    kind: ExperienceGraphRecordKind,
    sourceType: MemorySourceType,
    fragmentPosition: number,
    summary: string,
    role: MemoryQueryRole,
    extra: {
      readonly entities?: readonly RawEntityRef[];
      readonly aliases?: readonly ExperienceGraphAlias[];
      readonly provenance?: MemoryProvenance;
      readonly targetVersion?: string;
      readonly citations?: readonly string[];
      readonly personCard?: MemoryCandidatePersonCard;
    } = {},
  ) => {
    const sourceKey = sourceKeyOf(
      snapshot.townId,
      snapshot.residentId,
      sourceType,
      consolidationSourceId(consolidation, entryId),
      fragmentPosition,
    );
    const key = experienceGraphIdempotencyKey({
      townId: snapshot.townId,
      residentId: snapshot.residentId,
      wakeId: consolidation.turnId,
      sourceType,
      sourceId: sourceKey.sourceId,
      fragmentPosition,
      pieceType: kind,
    });
    out.push({
      key,
      sourceKey,
      kind,
      role,
      occurredAt: consolidation.at,
      learnedAt: consolidation.at,
      nature: natureOfProvenance(extra.provenance, 'consolidation'),
      summary,
      searchText: summary,
      lookupBasis: {
        kind: 'source-fragment',
        sourceId: sourceKey.sourceId,
        originalRef: consolidation.turnId,
      },
      ...(extra.provenance === undefined ? {} : { provenance: extra.provenance }),
      privateOrder: order,
      entities: extra.entities ?? [],
      citations: extra.citations ?? citationsIn(summary),
      aliases: extra.aliases ?? [],
      sourceId: sourceKey.sourceId,
      originalRef: consolidation.turnId,
      ...(entryId === '' ? {} : { supersedes: entryId }),
      ...(version > 1 ? { revision: version } : {}),
      ...(extra.targetVersion === undefined ? {} : { targetVersion: extra.targetVersion }),
      ...(extra.personCard === undefined ? {} : { personCard: extra.personCard }),
      order: eventOrder,
      consolidationEventKey: experienceGraphIdempotencyKey({
        townId: snapshot.townId,
        residentId: snapshot.residentId,
        wakeId: consolidation.turnId,
        sourceType: 'consolidation',
        sourceId: `cons:${consolidation.turnId}`,
        fragmentPosition: 0,
        pieceType: 'consolidation-event',
      }),
    });
  };
  if (blocks.self !== '') {
    const stamp = stamps?.self[0] ?? { id: '我1', version: 1 };
    add(stamp.id, stamp.version, 'self', 'consolidation', 0, blocks.self, 'self');
  }
  blocks.people.forEach((card, index) => {
    const stamp = stamps?.people[index] ?? { id: `人${index + 1}`, version: 1 };
    const entities: RawEntityRef[] = [];
    if (card.id !== undefined)
      entities.push({
        kind: 'person',
        id: card.id,
        name: card.name,
        explicit: true,
        role: 'subject',
      });
    else if (card.name !== '')
      entities.push({ kind: 'person', name: card.name, explicit: true, role: 'subject' });
    for (const place of card.places ?? [])
      entities.push({ kind: 'place', name: place, explicit: true, role: 'place' });
    add(stamp.id, stamp.version, 'person-card', 'consolidation', 1 + index, card.text, 'subject', {
      entities,
      aliases: card.id === undefined ? [] : [{ id: card.id, name: card.name }],
      ...(card.provenance === undefined ? {} : { provenance: card.provenance }),
      personCard: {
        ...(card.id === undefined ? {} : { id: card.id }),
        name: card.name,
        text: card.text,
        ...(card.guess === undefined ? {} : { guess: card.guess }),
        ...(card.provenance === undefined ? {} : { provenance: card.provenance }),
        ...(card.relatedSeqs === undefined ? {} : { relatedSeqs: card.relatedSeqs }),
      },
      citations: [
        ...new Set([
          ...citationsIn(card.text),
          ...(card.relatedSeqs ?? []).map((seq) => `E${seq}`),
        ]),
      ],
    });
  });
  blocks.doors.forEach((line, index) => {
    const stamp = stamps?.doors[index] ?? { id: `门${index + 1}`, version: 1 };
    add(
      stamp.id,
      stamp.version,
      'door',
      'consolidation',
      1 + blocks.people.length + index,
      line,
      'topic',
    );
  });
  blocks.worries.forEach((line, index) => {
    const stamp = stamps?.worries[index] ?? { id: `心${index + 1}`, version: 1 };
    add(
      stamp.id,
      stamp.version,
      'worry',
      'consolidation',
      1 + blocks.people.length + blocks.doors.length + index,
      line,
      'topic',
    );
  });
  return out;
}

function rawRecordsFromIntentions(
  snapshot: MemoryWakeSnapshot,
  memory: WorkingMemory,
  events: readonly MemoryEvent[] | undefined,
  baseOrder: number,
): RawGraphRecord[] {
  const out: RawGraphRecord[] = [];
  const versionByIntent = new Map<string, number>();
  let localOrder = baseOrder;
  if (events !== undefined) {
    for (const event of events) {
      if (event.type !== 'intention') continue;
      localOrder++;
      const intention = event.intention;
      const key = experienceGraphIdempotencyKey({
        townId: snapshot.townId,
        residentId: snapshot.residentId,
        wakeId: event.turnId,
        sourceType: 'intention',
        sourceId: intention.id,
        fragmentPosition: intention.seq,
        pieceType: 'intention',
      });
      const version = (versionByIntent.get(intention.id) ?? 0) + 1;
      versionByIntent.set(intention.id, version);
      out.push(rawIntentionRecord(snapshot, event, intention, key, version, localOrder));
    }
    return out;
  }
  for (const intention of memory.intentions ?? []) {
    localOrder++;
    const key = experienceGraphIdempotencyKey({
      townId: snapshot.townId,
      residentId: snapshot.residentId,
      wakeId: intention.id,
      sourceType: 'intention',
      sourceId: intention.id,
      fragmentPosition: intention.seq,
      pieceType: 'intention',
    });
    out.push(
      rawIntentionRecord(
        snapshot,
        {
          type: 'intention',
          turnId: intention.id,
          at: intention.updatedAt,
          action: 'revise',
          intention,
        },
        intention,
        key,
        1,
        localOrder,
      ),
    );
  }
  return out;
}

function rawIntentionRecord(
  snapshot: MemoryWakeSnapshot,
  event: IntentionEvent,
  intention: Intention,
  key: string,
  version: number,
  order: number,
): RawGraphRecord {
  const sourceKey = sourceKeyOf(
    snapshot.townId,
    snapshot.residentId,
    'intention',
    intention.id,
    version - 1,
  );
  const refs: RawEntityRef[] = [];
  for (const person of intention.cues?.people ?? [])
    refs.push({
      kind: 'person',
      ...(PERSON_ID.test(person) ? { id: person } : { name: person }),
      explicit: true,
      role: 'subject',
    });
  if (intention.cues?.place !== undefined)
    refs.push({ kind: 'place', name: intention.cues.place, explicit: true, role: 'place' });
  if (intention.cues?.time !== undefined)
    refs.push({ kind: 'time', name: intention.cues.time, explicit: true, role: 'topic' });
  return {
    key,
    sourceKey,
    kind: 'intention',
    role: 'topic',
    occurredAt: event.at,
    learnedAt: event.at,
    nature: 'own-note',
    summary: `${intention.text}（${intention.horizon}/${intention.status}）`,
    searchText: `${intention.text} ${intention.horizon} ${intention.status} ${intention.cues?.opportunity ?? ''}`,
    lookupBasis: {
      kind: 'source-fragment',
      sourceId: sourceKey.sourceId,
      originalRef: event.turnId,
    },
    privateOrder: order,
    entities: refs,
    citations: [],
    aliases: [],
    sourceId: sourceKey.sourceId,
    originalRef: event.turnId,
    revision: version,
    intentStatus: intention.status,
    intention,
    order,
  };
}

function rawRecordsFromTemperament(
  snapshot: MemoryWakeSnapshot,
  memory: WorkingMemory,
  events: readonly MemoryEvent[] | undefined,
  baseOrder: number,
): RawGraphRecord[] {
  const changes: { readonly change: TemperamentChange; readonly order: number }[] = [];
  let localOrder = baseOrder;
  if (events !== undefined) {
    for (const event of events) {
      if (event.type !== 'temperament') continue;
      localOrder++;
      changes.push({ change: event, order: localOrder });
    }
  } else {
    for (const change of memory.temperamentChanges ?? []) {
      localOrder++;
      changes.push({ change, order: localOrder });
    }
  }
  const versionByDimension = new Map<string, number>();
  return changes.map(({ change, order }) => {
    const version = (versionByDimension.get(change.dimension) ?? 0) + 1;
    versionByDimension.set(change.dimension, version);
    const sourceKey = sourceKeyOf(
      snapshot.townId,
      snapshot.residentId,
      'temperament',
      `${change.dimension}`,
      version - 1,
    );
    const key = experienceGraphIdempotencyKey({
      townId: snapshot.townId,
      residentId: snapshot.residentId,
      wakeId: change.turnId,
      sourceType: 'temperament',
      sourceId: sourceKey.sourceId,
      fragmentPosition: sourceKey.fragmentPosition,
      pieceType: `temperament:${change.dimension}`,
    });
    return {
      key,
      sourceKey,
      kind: 'temperament' as const,
      role: 'subject' as const,
      occurredAt: change.at,
      learnedAt: change.at,
      nature: 'own-note' as const,
      summary: `${change.dimension}: ${change.wording}`,
      searchText: `${change.dimension} ${change.wording}`,
      lookupBasis: {
        kind: 'source-fragment' as const,
        sourceId: sourceKey.sourceId,
        originalRef: change.turnId,
      },
      privateOrder: order,
      entities: [],
      citations: [],
      aliases: [],
      sourceId: sourceKey.sourceId,
      originalRef: change.turnId,
      revision: version,
      temperamentChange: {
        dimension: change.dimension,
        wording: change.wording,
        at: change.at,
        turnId: change.turnId,
      },
      order,
    };
  });
}

function rawRecordsFromAuthorizedFacts(
  snapshot: MemoryWakeSnapshot,
  projection: AuthorizedFactProjection | undefined,
): RawGraphRecord[] {
  if (projection === undefined) return [];
  if (projection.version !== 'authorized-fact-projection-v1') return [];
  // A projection is owned by its viewer; another resident's projection never enters this graph.
  if (projection.viewerId !== snapshot.residentId) return [];
  if (projection.commitSequence > snapshot.worldCommitSequence) return [];
  const out: RawGraphRecord[] = [];
  for (const fact of projection.facts) {
    // Defensive: an unexpected fact from another viewer is never represented.
    if (fact.viewerId !== snapshot.residentId) continue;
    out.push(rawRecordFromAuthorizedFact(snapshot, projection, fact));
  }
  return out;
}

function authorizedFactSourceKind(fact: AuthorizedFact): {
  readonly sourceType: MemorySourceType;
  readonly provenance: MemoryProvenance;
  readonly nature: MemorySourceNature;
} {
  const channel = fact.source.channel;
  if (channel === 'message-inbox' || channel === 'message-sent') {
    const provenance: MemoryProvenance =
      detectProvenance(fact.summary) ?? (channel === 'message-sent' ? 'witnessed' : 'told');
    return {
      sourceType: 'message',
      provenance,
      nature: natureOfProvenance(provenance, 'firsthand'),
    };
  }
  if (channel === 'inPerson') {
    // A speaker knows what they said, an addressee was told in person, and a bystander either
    // heard the public statement or saw a whisper without its text: never a world-fact grade.
    const provenance: MemoryProvenance =
      detectProvenance(fact.summary) ?? (fact.role === 'addressee' ? 'told' : 'witnessed');
    return {
      sourceType: 'heard',
      provenance,
      nature: natureOfProvenance(provenance, 'firsthand'),
    };
  }
  return { sourceType: 'authorized-world-fact', provenance: 'witnessed', nature: 'world-fact' };
}

function rawRecordFromAuthorizedFact(
  snapshot: MemoryWakeSnapshot,
  projection: AuthorizedFactProjection,
  fact: AuthorizedFact,
): RawGraphRecord {
  const kind = authorizedFactSourceKind(fact);
  const sourceKey = sourceKeyOf(
    snapshot.townId,
    snapshot.residentId,
    kind.sourceType,
    fact.factId,
    0,
  );
  const refs: RawEntityRef[] = [];
  const participants = new Set<string>([
    ...(fact.participantIds ?? []),
    ...(fact.peerId === undefined ? [] : [fact.peerId]),
  ]);
  for (const id of participants)
    refs.push({
      kind: 'person',
      id,
      ...(id === fact.peerId && fact.peerName !== undefined ? { name: fact.peerName } : {}),
      explicit: true,
      role: id === fact.viewerId ? 'self' : 'subject',
    });
  const aliases: ExperienceGraphAlias[] =
    fact.peerId !== undefined && fact.peerName !== undefined && fact.peerName !== ''
      ? [{ id: fact.peerId, name: fact.peerName }]
      : [];
  return {
    key: experienceGraphIdempotencyKey({
      townId: snapshot.townId,
      residentId: snapshot.residentId,
      wakeId: fact.source.recordId,
      commitSequence: projection.commitSequence,
      sourceType: sourceKey.sourceType,
      sourceId: sourceKey.sourceId,
      fragmentPosition: 0,
      pieceType: 'authorized-fact',
    }),
    sourceKey,
    kind: 'authorized-fact',
    role: fact.role,
    occurredAt: fact.occurredAt,
    learnedAt: fact.learnedAt,
    ...(fact.invalidatedAt === undefined ? {} : { validUntil: fact.invalidatedAt }),
    nature: kind.nature,
    summary: fact.summary,
    searchText: `${fact.summary}${fact.originalText === undefined ? '' : ` ${fact.originalText}`}`,
    lookupBasis: {
      kind: 'authorized-fact-detail',
      originalRef: fact.originalRef,
      recordKind: fact.source.recordKind,
    },
    provenance: kind.provenance,
    entities: refs,
    citations: [],
    aliases,
    sourceId: fact.originalRef,
    originalRef: fact.originalRef,
    factCommit: projection.commitSequence,
    factViewer: fact.viewerId,
    factId: fact.factId,
    order: projection.commitSequence,
  };
}

function temperamentRecord(
  snapshot: MemoryWakeSnapshot,
  change: TemperamentChange,
  version: number,
  order: number,
): RawGraphRecord {
  const sourceKey = sourceKeyOf(
    snapshot.townId,
    snapshot.residentId,
    'temperament',
    `${change.dimension}`,
    version - 1,
  );
  const key = experienceGraphIdempotencyKey({
    townId: snapshot.townId,
    residentId: snapshot.residentId,
    wakeId: change.turnId,
    sourceType: 'temperament',
    sourceId: sourceKey.sourceId,
    fragmentPosition: sourceKey.fragmentPosition,
    pieceType: `temperament:${change.dimension}`,
  });
  return {
    key,
    sourceKey,
    kind: 'temperament' as const,
    role: 'subject' as const,
    occurredAt: change.at,
    learnedAt: change.at,
    nature: 'own-note' as const,
    summary: `${change.dimension}: ${change.wording}`,
    searchText: `${change.dimension} ${change.wording}`,
    lookupBasis: {
      kind: 'source-fragment' as const,
      sourceId: sourceKey.sourceId,
      originalRef: change.turnId,
    },
    privateOrder: order,
    entities: [],
    citations: [],
    aliases: [],
    sourceId: sourceKey.sourceId,
    originalRef: change.turnId,
    revision: version,
    temperamentChange: {
      dimension: change.dimension,
      wording: change.wording,
      at: change.at,
      turnId: change.turnId,
    },
    order,
  };
}

function priorVersionCounts(
  previous: ReadonlyMap<string, RawGraphRecord> | undefined,
  kind: 'intention' | 'temperament',
): Map<string, number> {
  const counts = new Map<string, number>();
  if (previous === undefined) return counts;
  for (const record of previous.values()) {
    if (record.kind !== kind) continue;
    const sourceId = record.sourceKey.sourceId;
    counts.set(sourceId, Math.max(counts.get(sourceId) ?? 0, record.revision ?? 1));
  }
  return counts;
}

function rawRecordsFromLifeSpine(
  snapshot: MemoryWakeSnapshot,
  lifeSpine: readonly ExperienceGraphLifeNodeInput[],
  orderBase: number,
): RawGraphRecord[] {
  const out: RawGraphRecord[] = [];
  const sorted = [...lifeSpine].sort((a, b) => a.seq - b.seq);
  for (const [index, node] of sorted.entries()) {
    const text = node.text.trim();
    if (text === '') continue;
    const sourceId = `L${node.seq}`;
    const sourceKey = sourceKeyOf(snapshot.townId, snapshot.residentId, 'life-node', sourceId, 0);
    const key = experienceGraphIdempotencyKey({
      townId: snapshot.townId,
      residentId: snapshot.residentId,
      wakeId: node.eventId ?? sourceId,
      sourceType: 'life-node',
      sourceId,
      fragmentPosition: 0,
      pieceType: 'life-node',
    });
    const peerIds = [...(node.peerIds ?? [])].filter((id) => id !== '');
    const refs: RawEntityRef[] = peerIds.map((id) => ({
      kind: 'person' as const,
      id,
      explicit: true,
      role: 'subject' as const,
    }));
    const structured = structuredCuesOfText(text);
    const learnedAt = node.learnedAt ?? node.occurredAt;
    out.push({
      key,
      sourceKey,
      kind: 'life-node',
      role: 'topic',
      occurredAt: node.occurredAt,
      learnedAt,
      ...(node.invalidatedAt === undefined ? {} : { validUntil: node.invalidatedAt }),
      nature: 'world-fact',
      summary: text,
      searchText: text,
      lookupBasis: {
        kind: 'source-fragment',
        sourceId,
        originalRef: node.eventId ?? sourceId,
      },
      provenance: 'witnessed',
      entities: refs,
      citations: node.eventId === undefined ? [] : [node.eventId],
      aliases: [],
      sourceId,
      originalRef: node.eventId ?? sourceId,
      ...(structured === undefined ? {} : { structured }),
      lifeNode: {
        seq: node.seq,
        occurredAt: node.occurredAt,
        ...(node.learnedAt === undefined ? {} : { learnedAt: node.learnedAt }),
        ...(node.invalidatedAt === undefined ? {} : { invalidatedAt: node.invalidatedAt }),
        text,
        peerIds,
        ...(node.eventId === undefined ? {} : { eventId: node.eventId }),
        ...(node.category === undefined ? {} : { category: node.category }),
      },
      order: orderBase + index + 1,
    });
  }
  return out;
}

function rawRecordsFromWorkingMemory(
  snapshot: MemoryWakeSnapshot,
  memory: WorkingMemory,
  events: readonly MemoryEvent[] | undefined,
  previous?: ReadonlyMap<string, RawGraphRecord>,
): RawGraphRecord[] {
  const out: RawGraphRecord[] = [];
  let order = 0;
  if (events !== undefined) {
    const intentionVersions = priorVersionCounts(previous, 'intention');
    const temperamentVersions = priorVersionCounts(previous, 'temperament');
    for (const event of events) {
      order++;
      if (order > snapshot.privateSequence) break;
      if (event.type === 'episode') {
        out.push(...rawRecordsFromEpisode(snapshot, event, order, undefined, undefined));
      } else if (event.type === 'jot') {
        out.push(...rawRecordsFromJot(snapshot, event, order, undefined, undefined));
      } else if (event.type === 'consolidation') {
        out.push(...rawRecordsFromConsolidation(snapshot, event, order));
      } else if (event.type === 'intention') {
        const intention = event.intention;
        if (
          previous !== undefined &&
          [...previous.values()].some(
            (record) =>
              record.kind === 'intention' &&
              record.sourceId === intention.id &&
              record.originalRef === event.turnId &&
              record.occurredAt === event.at,
          )
        )
          continue;
        const version = (intentionVersions.get(intention.id) ?? 0) + 1;
        intentionVersions.set(intention.id, version);
        const key = experienceGraphIdempotencyKey({
          townId: snapshot.townId,
          residentId: snapshot.residentId,
          wakeId: event.turnId,
          sourceType: 'intention',
          sourceId: intention.id,
          fragmentPosition: intention.seq,
          pieceType: 'intention',
        });
        out.push(rawIntentionRecord(snapshot, event, intention, key, version, order));
      } else if (event.type === 'temperament') {
        if (
          previous !== undefined &&
          [...previous.values()].some(
            (record) =>
              record.kind === 'temperament' &&
              record.sourceId === event.dimension &&
              record.originalRef === event.turnId &&
              record.occurredAt === event.at,
          )
        )
          continue;
        const version = (temperamentVersions.get(event.dimension) ?? 0) + 1;
        temperamentVersions.set(event.dimension, version);
        out.push(temperamentRecord(snapshot, event, version, order));
      }
    }
    return out;
  }
  for (const episode of memory.episodes) {
    order++;
    out.push(...rawRecordsFromEpisode(snapshot, episode, order, undefined, undefined));
  }
  for (const jot of memory.jots) {
    order++;
    out.push(...rawRecordsFromJot(snapshot, jot, order, undefined, undefined));
  }
  if (memory.consolidation !== undefined) {
    order++;
    out.push(...rawRecordsFromConsolidation(snapshot, memory.consolidation, order));
  }
  const intentions = rawRecordsFromIntentions(snapshot, memory, undefined, order);
  out.push(...intentions.map((record, index) => ({ ...record, order: order + index + 1 })));
  const temperament = rawRecordsFromTemperament(snapshot, memory, undefined, order);
  const base = order + intentions.length;
  out.push(...temperament.map((record, index) => ({ ...record, order: base + index + 1 })));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Graph projection and querying.
// ---------------------------------------------------------------------------------------------

type FinalEntity = {
  readonly id: string;
  readonly kind: ExperienceGraphEntityKind | 'ambiguous';
  readonly label: string;
  readonly ambiguous: boolean;
  readonly candidateIds?: readonly string[];
  readonly goods?: NonNullable<RawEntityRef['goods']>;
  readonly role?: MemoryQueryRole;
};

type FinalRecord = {
  readonly raw: RawGraphRecord;
  readonly entities: readonly FinalEntity[];
};

const normalizeText = (text: string): string => text.trim().toLowerCase();

function tokenize(text: string): string[] {
  const out = new Set<string>();
  const lower = normalizeText(text);
  for (const chunk of lower.match(/[\p{Script=Han}]+|[a-z0-9][a-z0-9_-]*/gu) ?? []) {
    if (/^[a-z0-9]/u.test(chunk)) {
      if (chunk.length > 0) out.add(chunk);
      continue;
    }
    const chars = [...chunk];
    if (chars.length <= 4) out.add(chunk);
    for (let i = 0; i < chars.length - 1; i++) out.add(`${chars[i]}${chars[i + 1]}`);
    if (chars.length >= 2) out.add(chunk);
  }
  return [...out];
}

function aliasTableFrom(
  records: ReadonlyMap<string, RawGraphRecord>,
  external: readonly ExperienceGraphAlias[],
): Map<string, Set<string>> {
  const aliases = new Map<string, Set<string>>();
  const add = (id: string, name: string) => {
    const clean = name.trim();
    if (clean === '' || clean === id) return;
    const set = aliases.get(clean) ?? new Set<string>();
    set.add(id);
    aliases.set(clean, set);
  };
  for (const record of records.values())
    for (const alias of record.aliases) add(alias.id, alias.name);
  for (const alias of external) add(alias.id, alias.name);
  return aliases;
}

function resolveEntity(
  entity: RawEntityRef,
  aliases: ReadonlyMap<string, ReadonlySet<string>>,
): FinalEntity {
  const role = entity.role;
  const explicitId = entity.id;
  if (entity.kind === 'person') {
    if (explicitId !== undefined) {
      const label = entity.name ?? explicitId;
      return {
        id: `person:${explicitId}`,
        kind: 'person',
        label,
        ambiguous: false,
        ...(role === undefined ? {} : { role }),
      };
    }
    const name = (entity.name ?? '').trim();
    if (name !== '') {
      const ids = [...(aliases.get(name) ?? [])].sort();
      if (ids.length === 1) {
        return {
          id: `person:${ids[0]!}`,
          kind: 'person',
          label: name,
          ambiguous: false,
          ...(role === undefined ? {} : { role }),
        };
      }
      if (ids.length > 1) {
        return {
          id: `ambiguous:person:${name}`,
          kind: 'ambiguous',
          label: name,
          ambiguous: true,
          candidateIds: ids,
          ...(role === undefined ? {} : { role }),
        };
      }
      // A name with no personally-seen id stays a name-only person node, never guessed from a
      // town-wide roster.
      return {
        id: `person-name:${name}`,
        kind: 'person',
        label: name,
        ambiguous: false,
        ...(role === undefined ? {} : { role }),
      };
    }
  }
  if (entity.kind === 'goods') {
    const goods = entity.goods;
    const label =
      entity.name ??
      goods?.product ??
      goods?.experience ??
      goods?.subcategory ??
      goods?.category ??
      '';
    const parts = [
      goods?.category,
      goods?.subcategory,
      goods?.product ?? goods?.experience,
      goods?.place,
    ].filter((value): value is string => value !== undefined && value !== '');
    return {
      id: `goods:${parts.join('|') || label}`,
      kind: 'goods',
      label,
      ambiguous: false,
      ...(goods === undefined ? {} : { goods }),
      ...(role === undefined ? {} : { role }),
    };
  }
  const value = explicitId ?? (entity.name ?? '').trim();
  const label = entity.name ?? value;
  const idValue = entity.id !== undefined ? entity.id : value;
  return {
    id: `${entity.kind}:${idValue}`,
    kind: entity.kind,
    label,
    ambiguous: false,
    ...(role === undefined ? {} : { role }),
  };
}

function edgeRoleFor(entity: FinalEntity): MemoryQueryRole {
  if (entity.role !== undefined) return entity.role;
  if (entity.kind === 'place') return 'place';
  if (entity.kind === 'goods') return 'goods';
  if (entity.kind === 'activity') return 'activity';
  if (entity.kind === 'time') return 'topic';
  if (entity.kind === 'person') return 'subject';
  return 'topic';
}

function finalizeGraph(
  snapshot: MemoryWakeSnapshot,
  rawRecords: ReadonlyMap<string, RawGraphRecord>,
  externalAliases: readonly ExperienceGraphAlias[],
): ExperienceGraphProjection {
  const aliases = aliasTableFrom(rawRecords, externalAliases);
  const allRawRecords = [...rawRecords.values()];
  const consolidated = allRawRecords.filter((record) => record.consolidationEventKey !== undefined);
  const latestConsolidationKey =
    consolidated.length === 0
      ? undefined
      : consolidated
          .map((record) => record.consolidationEventKey!)
          .sort((a, b) => {
            const aOrder = Math.max(
              ...allRawRecords
                .filter((r) => r.consolidationEventKey === a)
                .map((r) => r.order ?? 0),
            );
            const bOrder = Math.max(
              ...allRawRecords
                .filter((r) => r.consolidationEventKey === b)
                .map((r) => r.order ?? 0),
            );
            return aOrder - bOrder || a.localeCompare(b);
          })
          .at(-1);
  // Explicit supersession links from jots (`supersedes: E#/J#`).
  const superseded = new Map<string, string>();
  for (const record of rawRecords.values()) {
    if (record.supersedes === undefined) continue;
    const target = stripBracket(record.supersedes);
    if (target === '') continue;
    const by =
      record.kind === 'jot' ? `J${record.sourceKey.sourceId.replace(/^J/u, '')}` : record.sourceId;
    for (const candidate of rawRecords.values()) {
      if (
        (candidate.kind === 'episode' && candidate.sourceId === target) ||
        (candidate.kind === 'jot' && candidate.sourceId === target)
      ) {
        if (
          candidate.learnedAt === undefined ||
          record.learnedAt === undefined ||
          candidate.learnedAt <= record.learnedAt
        ) {
          if (!superseded.has(candidate.key)) superseded.set(candidate.key, by ?? record.key);
        }
      }
    }
    void by;
  }
  for (const record of rawRecords.values()) {
    if (record.supersededBy !== undefined) superseded.set(record.key, record.supersededBy);
  }

  const finalRecords = new Map<string, FinalRecord>();
  const nodes = new Map<string, ExperienceGraphNode>();
  const edges: ExperienceGraphEdge[] = [];
  const terms = new Map<string, Set<string>>();
  const recordKeyByRef = new Map<string, string>();

  for (const record of rawRecords.values()) {
    if (
      record.consolidationEventKey !== undefined &&
      record.consolidationEventKey !== latestConsolidationKey
    ) {
      if (!superseded.has(record.key))
        superseded.set(record.key, latestConsolidationKey ?? record.key);
    }
    const refKey = record.sourceId;
    if (refKey !== undefined && !recordKeyByRef.has(refKey)) recordKeyByRef.set(refKey, record.key);
    if (record.originalRef !== undefined && !recordKeyByRef.has(record.originalRef))
      recordKeyByRef.set(record.originalRef, record.key);
  }

  for (const record of rawRecords.values()) {
    const resolved = record.entities.map((entity) => resolveEntity(entity, aliases));
    const dedup = new Map<string, FinalEntity>();
    for (const entity of resolved) {
      if (!dedup.has(entity.id)) dedup.set(entity.id, entity);
    }
    const final = [...dedup.values()].sort((a, b) => a.id.localeCompare(b.id));
    finalRecords.set(record.key, { raw: record, entities: final });

    const sourceNodeId = `source:${record.key}`;
    nodes.set(sourceNodeId, {
      id: sourceNodeId,
      type:
        record.kind === 'authorized-fact'
          ? 'authorized-fact'
          : record.kind === 'intention' ||
              record.kind === 'temperament' ||
              record.kind === 'person-card' ||
              record.kind === 'door' ||
              record.kind === 'worry' ||
              record.kind === 'self'
            ? 'cognition'
            : 'source',
      label: record.summary.slice(0, 120),
      sourceKey: record.sourceKey,
      sourceKind: record.kind,
      ...(record.provenance === undefined ? {} : { properties: { provenance: record.provenance } }),
    });
    for (const entity of final) {
      // resolveEntity returns a fully prefixed id.
      const actualNodeId = entity.id;
      if (!nodes.has(actualNodeId))
        nodes.set(actualNodeId, {
          id: actualNodeId,
          type: entity.ambiguous ? 'ambiguous' : 'entity',
          label: entity.label,
          ...(entity.kind === 'ambiguous' ? {} : { entityKind: entity.kind }),
          ...(entity.ambiguous ? { ambiguous: true as const } : {}),
          ...(entity.candidateIds === undefined ? {} : { candidateIds: entity.candidateIds }),
          ...(entity.goods === undefined
            ? {}
            : {
                properties: Object.fromEntries(
                  Object.entries(entity.goods).filter(
                    (entry): entry is [string, string] => entry[1] !== undefined,
                  ),
                ),
              }),
        });
      edges.push({
        id: `${record.key}|source-to-entity|${actualNodeId}|${edgeRoleFor(entity)}`,
        from: sourceNodeId,
        to: actualNodeId,
        type: 'source-to-entity',
        // The relation role belongs to the fragment, not to a cross-entity product.
        role: edgeRoleFor(entity),
        sourceKey: record.sourceKey,
        nature: record.nature,
        occurredAt: record.occurredAt,
        ...(record.learnedAt === undefined ? {} : { learnedAt: record.learnedAt }),
        ...(record.validUntil === undefined ? {} : { validUntil: record.validUntil }),
      });
    }
    // Text only goes into the term index.
    for (const term of tokenize(`${record.summary} ${record.searchText}`)) {
      const set = terms.get(term) ?? new Set<string>();
      set.add(record.key);
      terms.set(term, set);
    }
  }

  // Source-to-source citation/version edges, scoped to the citing fragment's source key.
  for (const record of rawRecords.values()) {
    const from = `source:${record.key}`;
    const addLink = (toKey: string, type: ExperienceGraphEdgeType, token: string) => {
      if (toKey === record.key) return;
      const target = rawRecords.get(toKey);
      if (target === undefined) return;
      const id = `${record.key}|${type}|${token}`;
      if (edges.some((edge) => edge.id === id)) return;
      edges.push({
        id,
        from,
        to: `source:${toKey}`,
        type,
        sourceKey: record.sourceKey,
        nature: record.nature,
        occurredAt: record.occurredAt,
        ...(record.learnedAt === undefined ? {} : { learnedAt: record.learnedAt }),
        ...(record.validUntil === undefined ? {} : { validUntil: record.validUntil }),
      });
    };
    for (const citation of record.citations) {
      const targetKey = recordKeyByRef.get(citation);
      if (targetKey === undefined) continue;
      addLink(targetKey, 'cites', citation);
    }
    // Intention/temperament versions keep their previous version linked.
    for (const other of rawRecords.values()) {
      if (other.key === record.key) continue;
      if (other.kind !== record.kind) continue;
      if (record.kind === 'temperament' && other.sourceId === record.sourceId) {
        if ((record.revision ?? 1) === (other.revision ?? 1) + 1)
          addLink(other.key, 'version-of', `${other.sourceKey.fragmentPosition}`);
      } else if (record.kind === 'intention' && other.sourceId === record.sourceId) {
        if ((record.revision ?? 1) === (other.revision ?? 1) + 1)
          addLink(other.key, 'version-of', `${other.sourceKey.fragmentPosition}`);
      }
    }
    // Explicit revision links (`supersedes` / `supersededBy`) become `revises` edges between
    // sources; older records stay queryable only for explicit correction queries.
    if (
      record.kind !== 'authorized-fact' &&
      record.kind !== 'intention' &&
      record.kind !== 'temperament'
    ) {
      if (
        record.supersedes !== undefined &&
        record.kind !== 'self' &&
        record.kind !== 'person-card' &&
        record.kind !== 'door' &&
        record.kind !== 'worry'
      ) {
        const clean = stripBracket(record.supersedes);
        const targetKey = recordKeyByRef.get(clean);
        if (targetKey !== undefined) addLink(targetKey, 'revises', `supersedes:${clean}`);
      }
      if (record.supersededBy !== undefined) {
        const clean = stripBracket(record.supersededBy);
        const targetKey = recordKeyByRef.get(clean);
        if (targetKey !== undefined) addLink(targetKey, 'revises', `supersededBy:${clean}`);
      }
    }
  }

  // Consolidation entries keep their short id across nights: consecutive versions of the same
  // short id are linked with `version-of` (their replacement validity is handled above).
  const consolidationChains = new Map<string, RawGraphRecord[]>();
  for (const record of rawRecords.values()) {
    if (record.consolidationEventKey === undefined || record.supersedes === undefined) continue;
    const chainKey = `${record.kind}:${record.supersedes}`;
    consolidationChains.set(chainKey, [...(consolidationChains.get(chainKey) ?? []), record]);
  }
  for (const chain of consolidationChains.values()) {
    chain.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.key.localeCompare(b.key));
    for (let index = 1; index < chain.length; index++) {
      const newer = chain[index]!;
      const older = chain[index - 1]!;
      const id = `${newer.key}|version-of|${older.key}`;
      if (edges.some((edge) => edge.id === id)) continue;
      edges.push({
        id,
        from: `source:${newer.key}`,
        to: `source:${older.key}`,
        type: 'version-of',
        sourceKey: newer.sourceKey,
        nature: newer.nature,
        occurredAt: newer.occurredAt,
        ...(newer.learnedAt === undefined ? {} : { learnedAt: newer.learnedAt }),
        ...(newer.validUntil === undefined ? {} : { validUntil: newer.validUntil }),
      });
    }
  }

  // Record supersession metadata is projected through source validity at query time; keep sorted
  // deterministic projections.
  const supersededMap = new Map(superseded);
  const sortedNodes = [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id));
  const sortedEdges = [...edges].sort((a, b) => a.id.localeCompare(b.id));
  const sortedTerms = [...terms]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([term, keys]) => [term, [...keys].sort()] as const);
  const sortedAliases = [...aliases]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, ids]) => [name, [...ids].sort()] as const);
  const data: ExperienceGraphData = {
    version: EXPERIENCE_GRAPH_VERSION,
    townId: snapshot.townId,
    residentId: snapshot.residentId,
    policyVersion: snapshot.policyVersion,
    snapshot,
    nodes: sortedNodes,
    edges: sortedEdges,
    terms: sortedTerms,
    aliases: sortedAliases,
  };
  return new ExperienceGraphProjection(data, rawRecords, finalRecords, supersededMap);
}

function recordMatchesFilters(
  record: RawGraphRecord,
  request: MemoryGraphQuery,
  termIndex: ReadonlyMap<string, ReadonlySet<string>>,
  entities: readonly FinalEntity[],
  aliasLookup: ReadonlyMap<string, ReadonlySet<string>>,
): { readonly ok: boolean; readonly cue?: MemoryCandidateCue } {
  if (
    request.sourceTypes !== undefined &&
    request.sourceTypes.length > 0 &&
    !request.sourceTypes.includes(record.sourceKey.sourceType)
  )
    return { ok: false };
  const textMatches = (raw: string): boolean => {
    const query = normalizeText(raw);
    if (query === '') return false;
    const tokens = tokenize(query);
    const haystack = normalizeText(`${record.summary} ${record.searchText}`);
    if (tokens.length > 0) {
      if (tokens.every((token) => termIndex.get(token)?.has(record.key) === true)) return true;
      const keys = tokens.flatMap((token) => [...(termIndex.get(token) ?? [])]);
      if (keys.some((key) => key === record.key) && haystack.includes(query)) return true;
    }
    return haystack.includes(query);
  };
  if (request.text !== undefined && request.text.trim() !== '') {
    if (!textMatches(request.text)) return { ok: false };
  }
  if (request.terms !== undefined) {
    const terms = request.terms.map((term) => term.trim()).filter((term) => term !== '');
    if (terms.length > 0 && !terms.some((term) => textMatches(term))) return { ok: false };
  }
  let cue: MemoryCandidateCue | undefined;
  if (request.person !== undefined && request.person.trim() !== '') {
    const raw = request.person.trim();
    const normalized = normalizeText(raw);
    const aliasIds = aliasLookup.get(raw);
    const candidates = entities.filter((entity) => {
      if (
        entity.kind !== 'person' &&
        !(entity.kind === 'ambiguous' && entity.id.includes('person'))
      )
        return false;
      if (normalizeText(entity.label) === normalized) return true;
      if (entity.id === `person:${raw}`) return true;
      if (aliasIds !== undefined) {
        if (aliasIds.size === 1 && entity.id === `person:${[...aliasIds][0]!}`) return true;
        if (aliasIds.size > 1 && entity.ambiguous && entity.label === raw) return true;
      }
      return false;
    });
    if (candidates.length === 0) return { ok: false };
    const ambiguous = candidates.find((candidate) => candidate.ambiguous);
    cue =
      ambiguous === undefined
        ? { kind: 'person', value: raw }
        : {
            kind: 'person',
            value: raw,
            reason: `重名：${(ambiguous.candidateIds ?? []).join('、')}`,
          };
  }
  if (request.place !== undefined && request.place.trim() !== '') {
    const raw = request.place.trim();
    const normalized = normalizeText(raw);
    const found = entities.some(
      (entity) =>
        entity.kind === 'place' &&
        (normalizeText(entity.label) === normalized ||
          normalizeText(entity.id) === normalized ||
          entity.id === `place:${raw}`),
    );
    if (!found) return { ok: false };
    cue ??= { kind: 'place', value: raw };
  }
  if (request.about !== undefined && request.about.trim() !== '') {
    const raw = request.about.trim();
    const normalized = normalizeText(raw);
    const found =
      record.sourceId === raw ||
      record.originalRef === raw ||
      normalizeText(`${record.summary} ${record.searchText}`).includes(normalized) ||
      entities.some(
        (entity) =>
          normalizeText(entity.label) === normalized || normalizeText(entity.id) === normalized,
      );
    if (!found) return { ok: false };
  }
  const goodsChecks: { readonly query: string; readonly kinds: readonly string[] }[] = [];
  if (request.goods !== undefined)
    goodsChecks.push({ query: request.goods, kinds: ['product', 'experience'] });
  if (request.category !== undefined)
    goodsChecks.push({ query: request.category, kinds: ['category'] });
  if (request.subcategory !== undefined)
    goodsChecks.push({ query: request.subcategory, kinds: ['subcategory'] });
  if (request.experience !== undefined)
    goodsChecks.push({ query: request.experience, kinds: ['experience'] });
  for (const check of goodsChecks) {
    if (check.query.trim() === '') continue;
    const normalized = normalizeText(check.query);
    const found = entities.some(
      (entity) =>
        entity.kind === 'goods' &&
        (normalizeText(entity.label) === normalized ||
          normalizeText(entity.label).includes(normalized) ||
          check.kinds.some((kind) => {
            const value = entity.goods?.[kind as keyof NonNullable<FinalEntity['goods']>];
            return value !== undefined && normalizeText(value) === normalized;
          })),
    );
    if (!found) return { ok: false };
    cue ??= { kind: 'goods', value: check.query };
  }
  if (request.activity !== undefined && request.activity.trim() !== '') {
    const normalized = normalizeText(request.activity);
    const found =
      entities.some(
        (entity) =>
          entity.kind === 'activity' &&
          (normalizeText(entity.label) === normalized || normalizeText(entity.id) === normalized),
      ) || normalizeText(record.searchText).includes(normalized);
    if (!found) return { ok: false };
    cue ??= { kind: 'activity', value: request.activity };
  }
  if (request.time !== undefined && request.time.trim() !== '') {
    const normalized = normalizeText(request.time);
    // Time entities plus explicit structured search text; labels like "Day 2 · 09:00" are text.
    const matched =
      normalizeText(record.searchText).includes(normalized) ||
      entities.some(
        (entity) => entity.kind === 'time' && normalizeText(entity.label).includes(normalized),
      );
    if (!matched) return { ok: false };
    cue ??= { kind: 'time', value: request.time };
  }
  if (request.provenance !== undefined && request.provenance.trim() !== '') {
    const value = request.provenance.trim().toLowerCase();
    // Explicit correction values stay compatibility spellings for `correction: true`; other
    // values filter by the legacy four-grade provenance natively (the folded `firsthand` nature
    // no longer forces readers to reconstruct witnessed vs told from the summary).
    if (value !== 'correction' && value !== 'stale') {
      const grade = provenanceGradeOfRecord(record).toLowerCase();
      const matches =
        value === grade ||
        (value === 'firsthand' && record.nature === 'firsthand') ||
        (value === 'own-note' && record.nature === 'own-note');
      if (!matches) return { ok: false };
    }
  }
  const occurredAt = record.occurredAt;
  if (request.fromMs !== undefined && occurredAt < request.fromMs) return { ok: false };
  if (request.toMs !== undefined && occurredAt > request.toMs) return { ok: false };
  if (request.fromDay !== undefined || request.toDay !== undefined) {
    const dayMs = 86_400_000;
    const day = Math.floor(occurredAt / dayMs);
    const dayIndex = day + 1;
    if (request.fromDay !== undefined && dayIndex < request.fromDay) return { ok: false };
    if (request.toDay !== undefined && dayIndex > request.toDay) return { ok: false };
  }
  return { ok: true, ...(cue === undefined ? {} : { cue }) };
}

function aliasesFromInput(input: {
  readonly roster?: ReadonlyMap<string, string>;
  readonly observedAliases?: readonly ExperienceGraphAlias[];
}): ExperienceGraphAlias[] {
  const out: ExperienceGraphAlias[] = [];
  if (input.roster !== undefined)
    for (const [id, name] of input.roster) if (name !== '' && name !== id) out.push({ id, name });
  for (const alias of input.observedAliases ?? [])
    if (alias.name !== '' && alias.name !== alias.id) out.push(alias);
  return out;
}

function scenePersonMatches(
  raw: string,
  entity: FinalEntity,
  aliasLookup: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const value = raw.trim();
  if (value === '') return false;
  const normalized = normalizeText(value);
  if (entity.kind === 'ambiguous' && entity.label === value) return true;
  if (entity.kind !== 'person') return false;
  if (entity.id === `person:${value}`) return true;
  if (normalizeText(entity.label) === normalized) return true;
  if (normalizeText(entity.id.replace(/^person:/u, '')) === normalized) return true;
  const ids = aliasLookup.get(value);
  if (ids !== undefined && ids.size === 1 && entity.id === `person:${[...ids][0]!}`) return true;
  return false;
}

function sceneGoodsMatches(
  cue: NonNullable<MemorySceneCues['goods']>[number],
  entity: FinalEntity,
): number {
  if (entity.kind !== 'goods') return 0;
  let score = 0;
  const equal = (query: string | undefined, actual: string | undefined): boolean =>
    query !== undefined &&
    query.trim() !== '' &&
    actual !== undefined &&
    normalizeText(query) === normalizeText(actual);
  if (equal(cue.category, entity.goods?.category)) score += 1;
  if (equal(cue.subcategory, entity.goods?.subcategory)) score += 2;
  if (equal(cue.product, entity.goods?.product)) score += 3;
  if (equal(cue.experience, entity.goods?.experience)) score += 3;
  if (equal(cue.place, entity.goods?.place)) score += 1;
  return score;
}

function sceneScore(
  record: RawGraphRecord,
  entities: readonly FinalEntity[],
  scene: MemorySceneCues,
  aliasLookup: ReadonlyMap<string, ReadonlySet<string>>,
): { readonly score: number; readonly cue?: MemoryCandidateCue } {
  let score = 0;
  let cue: MemoryCandidateCue | undefined;
  if (scene.people !== undefined) {
    for (const person of scene.people) {
      if (person.trim() === '') continue;
      const matched = entities.filter((entity) => scenePersonMatches(person, entity, aliasLookup));
      if (matched.length > 0) {
        score += 5;
        const ambiguous = matched.find((entity) => entity.ambiguous);
        cue ??=
          ambiguous === undefined
            ? { kind: 'person', value: person }
            : {
                kind: 'person',
                value: person,
                reason: `重名：${(ambiguous.candidateIds ?? []).join('、')}`,
              };
      }
    }
  }
  if (scene.place !== undefined) {
    const place = typeof scene.place === 'string' ? { name: scene.place } : scene.place;
    const id = place.id?.trim();
    const name = place.name?.trim();
    const matched = entities.some(
      (entity) =>
        entity.kind === 'place' &&
        ((id !== undefined &&
          (entity.id === `place:${id}` || normalizeText(entity.id) === normalizeText(id))) ||
          (name !== undefined &&
            (normalizeText(entity.label) === normalizeText(name) ||
              normalizeText(entity.id) === normalizeText(name)))),
    );
    if (matched) {
      score += 4;
      cue ??= { kind: 'place', value: name ?? id ?? '' };
    }
  }
  for (const goods of scene.goods ?? []) {
    let best = 0;
    for (const entity of entities) best = Math.max(best, sceneGoodsMatches(goods, entity));
    if (best === 0) {
      // Exact product or experience name named in the resident's own fragment text still matches
      // across shops ("别店同款") even when the source had no structured act goods argument.
      const hay = `${normalizeText(record.searchText)} ${normalizeText(record.summary)}`;
      const exactNames = [goods.product, goods.experience].filter(
        (value): value is string => value !== undefined && value.trim().length >= 2,
      );
      if (exactNames.some((value) => hay.includes(normalizeText(value)))) best = 3;
    }
    if (best > 0) {
      score += best;
      cue ??= {
        kind: 'goods',
        value: goods.product ?? goods.experience ?? goods.subcategory ?? goods.category ?? '',
      };
    }
  }
  const textualCues: readonly [MemoryCandidateCue['kind'], string | undefined][] = [
    ['activity', scene.activity],
    ['time', scene.date],
    ['event', scene.event],
    ['organization', scene.organization],
  ];
  for (const [kind, value] of textualCues) {
    if (value === undefined || value.trim() === '') continue;
    const normalized = normalizeText(value);
    const structuredActivityMatch =
      kind === 'activity' &&
      (record.structured?.activity ?? []).some((item) => normalizeText(item) === normalized);
    const eventEntityMatch =
      kind === 'event' &&
      entities.some((entity) => {
        if (
          entity.kind !== 'person' &&
          entity.kind !== 'place' &&
          entity.kind !== 'organization' &&
          entity.kind !== 'goods'
        )
          return false;
        const candidates: string[] = [];
        if (entity.kind === 'goods') {
          if (entity.goods?.product) candidates.push(entity.goods.product);
          if (entity.goods?.experience) candidates.push(entity.goods.experience);
        } else {
          const strippedId = entity.id.replace(/^(?:person|place|organization):/u, '');
          if (strippedId.length >= 2) candidates.push(strippedId);
          if (entity.label.length >= 2) candidates.push(entity.label);
        }
        return candidates.some((name) => {
          const n = normalizeText(name);
          return n.length >= 2 && normalized.includes(n);
        });
      });
    const matched =
      structuredActivityMatch ||
      eventEntityMatch ||
      normalizeText(record.searchText).includes(normalized) ||
      normalizeText(record.summary).includes(normalized) ||
      entities.some(
        (entity) =>
          (entity.kind === 'activity' || entity.kind === 'time') &&
          normalizeText(entity.label).includes(normalized),
      );
    if (matched) {
      score += 3;
      cue ??= { kind, value };
    }
  }
  for (const [kind, field, value] of [
    ['time', 'season', scene.season],
    ['time', 'festival', scene.festival],
    ['time', 'weather', scene.weather],
  ] as const) {
    if (value === undefined || value.trim() === '') continue;
    const normalized = normalizeText(value);
    const structuredValue = record.structured?.[field];
    const structuredMatch =
      structuredValue !== undefined && normalizeText(structuredValue) === normalized;
    if (
      structuredMatch ||
      normalizeText(record.searchText).includes(normalized) ||
      normalizeText(record.summary).includes(normalized)
    ) {
      score += 1;
      cue ??= { kind, value };
    }
  }
  return { score, ...(cue === undefined ? {} : { cue }) };
}

function emptyResultFor(request: MemoryGraphQuery): MemoryGraphQueryResult {
  return {
    version: EXPERIENCE_GRAPH_QUERY_VERSION,
    lane: request.lane,
    snapshot: request.snapshot,
    items: [],
    remaining: 0,
  };
}

function sourceTypeOrder(sourceType: MemorySourceType): number {
  const order: readonly MemorySourceType[] = [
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
}

export class ExperienceGraphProjection implements MemoryGraph {
  readonly data: ExperienceGraphData;
  /** Raw source fragments keyed by the stable idempotency key (used for incremental updates). */
  readonly sourceRecords: ReadonlyMap<string, RawGraphRecord>;
  private readonly finalRecords: ReadonlyMap<string, FinalRecord>;
  private readonly superseded: ReadonlyMap<string, string>;
  private readonly termIndex: ReadonlyMap<string, ReadonlySet<string>>;
  private readonly aliasLookup: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(
    data: ExperienceGraphData,
    sourceRecords: ReadonlyMap<string, RawGraphRecord>,
    finalRecords: ReadonlyMap<string, FinalRecord>,
    superseded: ReadonlyMap<string, string>,
  ) {
    this.data = data;
    this.sourceRecords = sourceRecords;
    this.finalRecords = finalRecords;
    this.superseded = superseded;
    this.termIndex = new Map(data.terms.map(([term, keys]) => [term, new Set(keys)]));
    this.aliasLookup = new Map(data.aliases.map(([name, ids]) => [name, new Set(ids)]));
  }

  toJSON(): ExperienceGraphData {
    return this.data;
  }

  query(request: MemoryGraphQuery): MemoryGraphQueryResult {
    const snapshot = request.snapshot;
    if (snapshot.townId !== this.data.townId || snapshot.residentId !== this.data.residentId)
      return emptyResultFor(request);

    const includeHistorical =
      request.correction === true ||
      request.provenance === 'correction' ||
      request.provenance === 'stale' ||
      (request.about?.includes('更正') ?? false) ||
      (request.about?.includes('纠正') ?? false) ||
      (request.text?.includes('更正') ?? false);
    const contentTerms = [
      ...(request.text === undefined || request.text.trim() === '' ? [] : [request.text]),
      ...(request.terms ?? []).filter((term) => term.trim() !== ''),
    ];
    const correctionOnly = request.correction === true && contentTerms.length === 0;
    const correctionKeys = correctionOnly
      ? new Set<string>([
          ...this.superseded.keys(),
          ...[...this.finalRecords.values()]
            .filter(
              (final) =>
                final.raw.supersedes !== undefined ||
                final.raw.supersededBy !== undefined ||
                GRAPH_CORRECTION_TEXT.test(final.raw.summary) ||
                GRAPH_CORRECTION_TEXT.test(final.raw.searchText),
            )
            .map((final) => final.raw.key),
          ...this.data.edges
            .filter((edge) => edge.type === 'revises')
            .flatMap((edge) => [
              edge.from.replace(/^source:/u, ''),
              edge.to.replace(/^source:/u, ''),
            ]),
        ])
      : undefined;
    const excluded = new Set(
      (request.excludeSourceKeys ?? []).map((key) => memorySourceKeyString(key)),
    );

    const active = (record: RawGraphRecord): boolean => {
      if (record.factViewer !== undefined && record.factViewer !== snapshot.residentId)
        return false;
      if (record.factCommit !== undefined && record.factCommit > snapshot.worldCommitSequence)
        return false;
      if (record.learnedAt !== undefined && record.learnedAt > snapshot.simTime) return false;
      if (!includeHistorical && this.superseded.has(record.key)) return false;
      if (correctionOnly && !correctionKeys?.has(record.key)) return false;
      if (request.includeLifeSpine === false && record.sourceKey.sourceType === 'life-node')
        return false;
      if (record.privateOrder !== undefined && record.privateOrder > snapshot.privateSequence)
        return false;
      if (excluded.has(memorySourceKeyString(record.sourceKey))) return false;
      return true;
    };

    type Ranked = {
      readonly record: RawGraphRecord;
      readonly entities: readonly FinalEntity[];
      readonly cue?: MemoryCandidateCue;
      readonly score?: number;
      readonly familiarity?: MemoryFamiliarity;
    };
    const ranked: Ranked[] = [];

    if (request.lane === 'voluntary') {
      for (const final of this.finalRecords.values()) {
        if (!active(final.raw)) continue;
        const matched = recordMatchesFilters(
          final.raw,
          request,
          this.termIndex,
          final.entities,
          this.aliasLookup,
        );
        if (!matched.ok) continue;
        ranked.push({
          record: final.raw,
          entities: final.entities,
          ...(matched.cue === undefined ? {} : { cue: matched.cue }),
        });
      }
      ranked.sort(
        (a, b) =>
          b.record.occurredAt - a.record.occurredAt ||
          sourceTypeOrder(a.record.sourceKey.sourceType) -
            sourceTypeOrder(b.record.sourceKey.sourceType) ||
          a.record.sourceKey.sourceId.localeCompare(b.record.sourceKey.sourceId) ||
          a.record.sourceKey.fragmentPosition - b.record.sourceKey.fragmentPosition ||
          a.record.key.localeCompare(b.record.key),
      );
    } else {
      const scene = request.scene ?? {};
      for (const final of this.finalRecords.values()) {
        if (!active(final.raw)) continue;
        if (
          !includeHistorical &&
          final.raw.validUntil !== undefined &&
          final.raw.validUntil <= snapshot.simTime
        )
          continue;
        // Optional explicit filters also narrow scene/spontaneous candidates when provided.
        const { scene: _ignoredScene, ...withoutScene } = request;
        void _ignoredScene;
        const filtered = recordMatchesFilters(
          final.raw,
          withoutScene,
          this.termIndex,
          final.entities,
          this.aliasLookup,
        );
        if (!filtered.ok) continue;
        const scored = sceneScore(final.raw, final.entities, scene, this.aliasLookup);
        if (scored.score <= 0) continue;
        ranked.push({
          record: final.raw,
          entities: final.entities,
          ...((scored.cue ?? filtered.cue === undefined)
            ? scored.cue === undefined
              ? {}
              : { cue: scored.cue }
            : { cue: filtered.cue }),
          score: scored.score,
          familiarity: scored.score >= 5 ? 'snippet' : 'familiarity',
        });
      }
      ranked.sort(
        (a, b) =>
          (b.score ?? 0) - (a.score ?? 0) ||
          b.record.occurredAt - a.record.occurredAt ||
          sourceTypeOrder(a.record.sourceKey.sourceType) -
            sourceTypeOrder(b.record.sourceKey.sourceType) ||
          a.record.sourceKey.sourceId.localeCompare(b.record.sourceKey.sourceId) ||
          a.record.key.localeCompare(b.record.key),
      );
    }

    const offset =
      request.offset !== undefined && Number.isFinite(request.offset)
        ? Math.max(0, Math.floor(request.offset))
        : 0;
    const limit =
      request.limit !== undefined && Number.isFinite(request.limit)
        ? Math.max(0, Math.floor(request.limit))
        : undefined;
    const page = limit === undefined ? ranked.slice(offset) : ranked.slice(offset, offset + limit);
    const remaining = Math.max(0, ranked.length - offset - page.length);
    const items: MemoryGraphCandidate[] = page.map((entry) => {
      const record = entry.record;
      return {
        sourceKey: record.sourceKey,
        role: record.role,
        occurredAt: record.occurredAt,
        ...(record.learnedAt === undefined ? {} : { learnedAt: record.learnedAt }),
        ...(record.validFrom === undefined ? {} : { validFrom: record.validFrom }),
        ...(record.validUntil === undefined ? {} : { validUntil: record.validUntil }),
        nature: record.nature,
        provenance: provenanceGradeOfRecord(record),
        summary: record.summary,
        lookupBasis: record.lookupBasis,
        ...(entry.cue === undefined ? {} : { cue: entry.cue }),
        ...(entry.familiarity === undefined ? {} : { familiarity: entry.familiarity }),
        recordKind: record.kind,
        ...(record.revision === undefined ? {} : { revision: record.revision }),
        ...(record.intentStatus === undefined ? {} : { intentStatus: record.intentStatus }),
        ...(record.turningPoint === true || record.structured?.turningPoint === true
          ? { turningPoint: true as const }
          : {}),
        ...(entry.entities.length === 0
          ? {}
          : {
              entities: entry.entities.map((entity) => ({
                kind: entity.kind === 'ambiguous' ? 'person' : entity.kind,
                id: entity.id,
                name: entity.label,
                ...(entity.goods === undefined ? {} : { goods: entity.goods }),
                ...(entity.ambiguous ? { ambiguous: true as const } : {}),
                ...(entity.candidateIds === undefined ? {} : { candidateIds: entity.candidateIds }),
              })),
            }),
        ...(record.intention === undefined ? {} : { intention: record.intention }),
        ...(record.lifeNode === undefined ? {} : { lifeNode: record.lifeNode }),
        ...(record.temperamentChange === undefined
          ? {}
          : { temperamentChange: record.temperamentChange }),
        ...(record.personCard === undefined ? {} : { personCard: record.personCard }),
      };
    });
    return {
      version: EXPERIENCE_GRAPH_QUERY_VERSION,
      lane: request.lane,
      snapshot,
      items,
      remaining,
      ...(remaining > 0 ? { nextOffset: offset + items.length } : {}),
    };
  }
}

function addRawRecords(
  target: Map<string, RawGraphRecord>,
  records: readonly RawGraphRecord[],
  orderBase = 0,
): void {
  for (const record of records) {
    const shifted =
      orderBase === 0 || record.kind === 'authorized-fact'
        ? record
        : {
            ...record,
            ...(record.privateOrder === undefined
              ? {}
              : { privateOrder: record.privateOrder + orderBase }),
            ...(record.order === undefined ? {} : { order: record.order + orderBase }),
          };
    target.set(record.key, shifted);
  }
}

/** Build one resident's private experience graph from their log and authorized projection. */
export function buildExperienceGraph(input: BuildExperienceGraphInput): ExperienceGraphProjection {
  const raw = new Map<string, RawGraphRecord>();
  const memory =
    input.memory ??
    (input.events === undefined ? projectWorkingMemory([]) : projectWorkingMemory(input.events));
  const records = rawRecordsFromWorkingMemory(input.snapshot, memory, input.events);
  addRawRecords(raw, records);
  addRawRecords(raw, rawRecordsFromAuthorizedFacts(input.snapshot, input.authorizedFacts));
  if (input.lifeSpine !== undefined) {
    let orderBase = 0;
    for (const record of raw.values()) {
      if (record.kind === 'authorized-fact' || record.kind === 'life-node') continue;
      orderBase = Math.max(orderBase, record.privateOrder ?? record.order ?? 0);
    }
    addRawRecords(raw, rawRecordsFromLifeSpine(input.snapshot, input.lifeSpine, orderBase));
  }
  return finalizeGraph(input.snapshot, raw, aliasesFromInput(input));
}

/**
 * Apply an incremental delta (new log events, a refreshed authorized projection or both) to an
 * existing graph. Fragment keys are idempotent, so repeating the same delta never duplicates a
 * node or an edge, and the finalized result equals a full rebuild over the merged input.
 */
export function updateExperienceGraph(
  previous: ExperienceGraphProjection,
  input: UpdateExperienceGraphInput,
): ExperienceGraphProjection {
  const snapshot = input.snapshot ?? previous.data.snapshot;
  if (
    snapshot.townId !== previous.data.townId ||
    snapshot.residentId !== previous.data.residentId
  ) {
    return buildExperienceGraph({
      snapshot,
      ...(input.memory === undefined ? {} : { memory: input.memory }),
      ...(input.events === undefined ? {} : { events: input.events }),
      ...(input.authorizedFacts === undefined ? {} : { authorizedFacts: input.authorizedFacts }),
      ...(input.lifeSpine === undefined ? {} : { lifeSpine: input.lifeSpine }),
      ...(input.roster === undefined ? {} : { roster: input.roster }),
      ...(input.observedAliases === undefined ? {} : { observedAliases: input.observedAliases }),
    });
  }
  const raw = new Map(previous.sourceRecords);
  let maxOrder = 0;
  for (const record of raw.values()) {
    if (record.kind === 'authorized-fact') continue;
    maxOrder = Math.max(maxOrder, record.privateOrder ?? record.order ?? 0);
  }
  if (input.authorizedFacts !== undefined) {
    for (const [key, record] of [...raw]) {
      if (record.kind === 'authorized-fact' && record.factViewer === snapshot.residentId)
        raw.delete(key);
    }
    addRawRecords(raw, rawRecordsFromAuthorizedFacts(snapshot, input.authorizedFacts));
  }
  if (input.lifeSpine !== undefined) {
    for (const [key, record] of [...raw]) {
      if (record.kind === 'life-node') raw.delete(key);
    }
    addRawRecords(raw, rawRecordsFromLifeSpine(snapshot, input.lifeSpine, maxOrder));
  }
  const deltaMemory =
    input.memory ?? (input.events === undefined ? undefined : projectWorkingMemory(input.events));
  if (input.events !== undefined || input.memory !== undefined) {
    const memory = deltaMemory ?? projectWorkingMemory([]);
    const records = rawRecordsFromWorkingMemory(snapshot, memory, input.events, raw);
    // Fragment keys are idempotent: a replayed event/tool call keeps its first projection
    // (and its original sequence position) instead of being re-shifted and duplicated.
    const fresh = records.filter((record) => !raw.has(record.key));
    addRawRecords(raw, fresh, input.events === undefined ? 0 : maxOrder);
  }
  const previousAliases: ExperienceGraphAlias[] = [];
  for (const [name, ids] of previous.data.aliases)
    for (const id of ids) previousAliases.push({ id, name });
  const aliases = [...previousAliases, ...aliasesFromInput(input)];
  return finalizeGraph(snapshot, raw, aliases);
}

/** Build once per wake and reuse the same projection for every path in that wake. */
export class ExperienceGraphWakeCache {
  private readonly byWake = new Map<string, ExperienceGraphProjection>();

  static wakeKey(snapshot: MemoryWakeSnapshot): string {
    return [
      snapshot.townId,
      snapshot.residentId,
      snapshot.wakeId ?? '',
      String(snapshot.simTime),
      String(snapshot.worldCommitSequence),
      String(snapshot.privateSequence),
      snapshot.policyVersion,
    ].join('|');
  }

  forWake(input: BuildExperienceGraphInput): ExperienceGraphProjection {
    const key = ExperienceGraphWakeCache.wakeKey(input.snapshot);
    const existing = this.byWake.get(key);
    if (existing !== undefined) return existing;
    const graph = buildExperienceGraph(input);
    this.byWake.set(key, graph);
    return graph;
  }

  clear(): void {
    this.byWake.clear();
  }
}
