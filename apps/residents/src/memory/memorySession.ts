import { randomUUID } from 'node:crypto';
import {
  MEMORY_WAKE_SNAPSHOT_VERSION,
  queryMemoryGraph,
  type MemoryGraph,
  type MemoryGraphCandidate,
  type MemoryGraphQuery,
  type MemoryGraphQueryResult,
  type MemoryLookupBasis,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import { standingOf, temperamentOf } from '../residentAgentBrief';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from '../residentAgentTools';
import type { TownConnection } from '../townConnection';
import { appendMemoryEvent, townRoster } from './memoryLog';
import {
  applyIntentionCall,
  INTENTION_HORIZON_LABELS,
  parseIntentionTemperament,
} from './intentions';
import {
  episodeWeight,
  JOT_TEXT_CHARS,
  jotWeight,
  recordStaleNote,
  recordVisibleAt,
  RESIDENT_INTENTIONS_VERSION,
  RESIDENT_MEMORY_V2_VERSION,
  type Intention,
  type TemperamentChange,
  type Jot,
  type JotAbout,
  type ResidentMemoryPolicy,
  type WorkingMemory,
} from './workingMemory';
import {
  detectNature,
  detectProvenance,
  isTurningPointLine,
  MEMORY_PROVENANCES,
  provenanceOfOwnMemory,
  provenanceTag,
  staleNote,
  type MemoryProvenance,
} from './provenance';
import { lifeSpineOfContext } from './lifeSpine';
import { peerFactsOfContext, peerFactsPeerFor } from './peerFacts';
import { associativeRecallMetadataTerms } from './associativeRecall';

/**
 * resident-memory-v2's per-wake memory session. The dossier and `recall` read the snapshot frozen
 * at wake start; `remember` appends one `jot` event to the resident's own memory log and never
 * echoes it back into this wake. The session is private state of one wake, not a town fact.
 */
export type ResidentMemorySession = {
  readonly policy: ResidentMemoryPolicy;
  readonly turnId: string;
  /** The snapshot frozen when the wake began (recall and the dossier read this). */
  readonly snapshot: WorkingMemory;
  remember(
    args: Readonly<Record<string, unknown>>,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<ResidentAgentToolOutcome>;
  recall(args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome;
};

/**
 * Result of dereferencing a graph candidate's `lookupBasis` for active recall. `full` returns the
 * original text only when the resident actually received it; `learned-only` / `summary-only` says
 * explicitly that only the summary remains.
 */
export type ResidentRecallDetailResolution =
  | { readonly access: 'full'; readonly originalText: string }
  | { readonly access: 'learned-only' | 'summary-only'; readonly reason?: string };

/** Optional original-detail port for graph lookup bases that live outside the private snapshot. */
export type ResidentRecallDetailLookup = (input: {
  readonly candidate: MemoryGraphCandidate;
  readonly lookupBasis: MemoryLookupBasis;
  readonly snapshot: MemoryWakeSnapshot;
}) => ResidentRecallDetailResolution | undefined;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

type PlaceName = { readonly id: string; readonly name: string };

function placesInContext(context: Readonly<Record<string, unknown>>): PlaceName[] {
  const places = new Map<string, PlaceName>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id !== 'string' || id === '') return;
    if (!places.has(id))
      places.set(id, { id, name: typeof name === 'string' && name !== '' ? name : id });
  };
  const standing = standingOf(context);
  if (standing !== undefined) {
    if (standing.place !== null) add(standing.place.id, standing.place.name);
    if (standing.residence !== null) add(standing.residence.id, standing.residence.name);
  }
  const action = isObject(context.action) ? context.action : undefined;
  const travel = action !== undefined && isObject(action.travel) ? action.travel : undefined;
  if (travel !== undefined) add(travel.toLocationId, travel.toLocationName ?? travel.toLocationId);
  const place = isObject(context.place) ? context.place : undefined;
  if (place !== undefined) add(place.id, place.name);
  if (typeof context.placeId === 'string') add(context.placeId, context.placeName);
  const appointments = isObject(context.appointments) ? context.appointments.items : undefined;
  if (Array.isArray(appointments))
    for (const item of appointments.filter(isObject))
      if (typeof item.placeId === 'string') add(item.placeId, item.placeName ?? item.placeId);
  const placesBlock = isObject(context.places) ? context.places.items : context.places;
  if (Array.isArray(placesBlock))
    for (const item of placesBlock.filter(isObject)) add(item.id, item.name);
  return [...places.values()];
}

/** Whether a `when` string names a town clock time (only those set a reminder). */
export function looksLikeTownTime(text: string): boolean {
  const trimmed = text.trim();
  if (/\d{1,2}\s*[:：]\s*\d{2}/u.test(trimmed)) return true;
  if (/\d{1,2}\s*[点时]/u.test(trimmed)) return true;
  if (/(?:第\s*\d+\s*天|明天|后天|今晚|明早|明晚|\d+\s*(?:小时|天)后)/u.test(trimmed)) return true;
  return false;
}

function resolveAbout(
  about: string,
  people: ReadonlyMap<string, string>,
  places: readonly PlaceName[],
): { readonly resolved: JotAbout; readonly personIds: string[]; readonly placeIds: string[] } {
  if (people.has(about)) {
    const name = people.get(about) ?? about;
    return {
      resolved: { kind: 'person', id: about, name },
      personIds: [about],
      placeIds: [],
    };
  }
  const person = [...people].find(([, name]) => name === about);
  if (person !== undefined)
    return {
      resolved: { kind: 'person', id: person[0], name: person[1] },
      personIds: [person[0]],
      placeIds: [],
    };
  const placeById = places.find((place) => place.id === about);
  const placeByName = places.find((place) => place.name === about);
  const place = placeById ?? placeByName;
  if (place !== undefined)
    return {
      resolved: { kind: 'place', id: place.id, name: place.name },
      personIds: [],
      placeIds: [place.id],
    };
  if (/^A\d+(?:\.\d+)?$/iu.test(about)) {
    const id = about.toUpperCase();
    return { resolved: { kind: 'agreement', id, name: id }, personIds: [], placeIds: [] };
  }
  return { resolved: { kind: 'other', name: about }, personIds: [], placeIds: [] };
}

const atOf = (context: Readonly<Record<string, unknown>>): number => {
  const clock = isObject(context.clock) ? context.clock : undefined;
  if (typeof context.simulationTime === 'number') return context.simulationTime;
  if (typeof clock?.nowMs === 'number') return clock.nowMs;
  return 0;
};
const atLabelOf = (context: Readonly<Record<string, unknown>>): string | undefined => {
  const clock = isObject(context.clock) ? context.clock : undefined;
  return typeof clock?.now === 'string' && clock.now !== '' ? clock.now : undefined;
};

function clampJotText(text: string): string {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  const chars = [...trimmed];
  return chars.length <= JOT_TEXT_CHARS ? trimmed : chars.slice(0, JOT_TEXT_CHARS).join('');
}

function matchTerms(haystack: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term.toLowerCase()));
}

const GENERIC_TIME_WORDS = new Set([
  '最近',
  '近来',
  '近期',
  '近日',
  '最近几天',
  '这几天',
  '这几日',
  '这些天',
  '今天',
  '今日',
  '昨天',
  '昨日',
  '前天',
  '刚才',
  '刚刚',
  '之前',
  '以前',
  '过去',
  '以往',
  '现在',
  '如今',
  '目前',
  'latest',
  'recent',
  'recently',
  'lately',
]);

const isGenericTimeWord = (word: string): boolean => GENERIC_TIME_WORDS.has(word.toLowerCase());

function queryTerms(value: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of value.split(/[\s,，、;；/／|｜。.!！?？:：()（）]+/u)) {
    const word = raw.trim();
    if (word === '') continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(word);
  }
  return terms;
}

function personTerms(
  value: string,
  roster: ReadonlyMap<string, string>,
): { readonly ids: string[]; readonly names: string[] } {
  const ids: string[] = [];
  const names: string[] = [value];
  if (roster.has(value)) {
    ids.push(value);
    const name = roster.get(value);
    if (name !== undefined && name !== value) names.push(name);
  } else {
    for (const [id, name] of roster)
      if (name === value) {
        ids.push(id);
        if (!names.includes(name)) names.push(name);
      }
  }
  return { ids, names };
}

function placeTerms(
  value: string,
  places: readonly PlaceName[],
): { readonly ids: string[]; readonly names: string[] } {
  const ids: string[] = [];
  const names: string[] = [value];
  for (const place of places) {
    if (place.id !== value && place.name !== value) continue;
    ids.push(place.id);
    if (!names.includes(place.name)) names.push(place.name);
  }
  return { ids, names };
}

type RecallEntry = {
  readonly at: number;
  readonly seq: number;
  value: Record<string, unknown>;
};

/** Earlier experiences related by person or place (newest first, at most three). */
function relatedSeqsFor(
  memory: WorkingMemory,
  people: readonly string[],
  places: readonly string[],
  names: readonly string[],
): number[] {
  const out: number[] = [];
  for (const episode of [...memory.episodes].reverse()) {
    if (out.length >= 3) break;
    const text = `${episode.text}\n${episode.acts.join('\n')}`;
    const samePerson = episode.people.some((id) => people.includes(id));
    const samePlace = (episode.places ?? []).some((place) => places.includes(place));
    const named =
      names.some((name) => name !== '' && text.includes(name)) ||
      (episode.names !== undefined &&
        Object.values(episode.names).some((name) => names.includes(name)));
    if (samePerson || samePlace || named) out.push(episode.seq);
  }
  return out;
}

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** A natural correction sentence ("原以为…，后来得知他1日已离职") names the same subject. */
const CORRECTION_TEXT =
  /(更正|纠正|修正|核实|证实|原以为|之前以为|以前以为|后来得知|后来才知|才知道|其实已经|其实并不|其实并非|并不是|已经结束|不再|已辞职|已离职|已停业|已取消|已还清)/u;

/** Active-recall cue words that ask for correction history rather than a literal keyword. */
const CORRECTION_QUERY_TEXT =
  /(?:更正|纠正|修正|核实|证实|改口|说错|原以为|之前以为|以前以为|后来得知|后来才知|才知道|其实已经|其实并不|其实并非|并不是|已经结束|不再|已辞职|已离职|已停业|已取消|已还清|旧版本|correction|corrected|superseded)/iu;

/** Stable source-type order shared with the phase-1 graph contract implementation. */
const GRAPH_SOURCE_TYPE_ORDER: readonly string[] = [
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

function derivedWakeSnapshot(input: {
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly turnId: string;
  readonly wakeSnapshot?: MemoryWakeSnapshot | undefined;
}): MemoryWakeSnapshot {
  if (input.wakeSnapshot !== undefined) return input.wakeSnapshot;
  const context = input.context;
  const memory = input.memory;
  const identity = isObject(context.identity) ? context.identity : undefined;
  const town = isObject(context.town) ? context.town : undefined;
  const townId = str(context.townId) ?? str(town?.id) ?? str(identity?.townId) ?? '';
  const residentId = str(identity?.id) ?? str(context.residentId) ?? str(context.actorId) ?? '';
  const simTime = atOf(context);
  const worldCommitSequence =
    finiteNumber(context.worldCommitSequence) ?? finiteNumber(context.revision) ?? 0;
  const intentSeq = (memory.intentions ?? []).reduce(
    (max, intention) => Math.max(max, intention.seq),
    0,
  );
  const privateSequence =
    finiteNumber(context.memoryPrivateSequence) ??
    finiteNumber(context.privateSequence) ??
    Math.max(
      0,
      memory.nextSeq - 1,
      memory.nextJotSeq - 1,
      intentSeq,
      memory.temperamentChanges?.length ?? 0,
    );
  const policyVersion =
    str(context.memoryPolicyVersion) ?? str(context.memoryVersion) ?? RESIDENT_MEMORY_V2_VERSION;
  return {
    version: MEMORY_WAKE_SNAPSHOT_VERSION,
    townId,
    residentId,
    simTime,
    worldCommitSequence,
    privateSequence,
    policyVersion,
    wakeId: input.turnId,
  };
}

function lookupRefOfBasis(basis: MemoryLookupBasis, fallback: string): string {
  if (basis.kind === 'authorized-fact-detail' || basis.kind === 'world-record')
    return basis.originalRef;
  if (basis.kind === 'source-fragment') {
    // Production source-fragments carry a stable E#/J#/L# sourceId and the writing turn id as
    // originalRef; active recall keeps the familiar anchor as `ref` while dereference can use both.
    const anchor = (value: string | undefined): string | undefined => {
      const clean = value?.trim().replace(/^\s*\[|\]\s*$/gu, '');
      return clean !== undefined && /^[EJL]\d+$/iu.test(clean) ? clean.toUpperCase() : undefined;
    };
    return (
      anchor(basis.originalRef) ?? anchor(basis.sourceId) ?? basis.originalRef ?? basis.sourceId
    );
  }
  return fallback;
}

function legacyKindOfSourceType(sourceType: string): string {
  if (sourceType === 'experience') return 'episode';
  if (sourceType === 'own-note') return 'jot';
  if (sourceType === 'life-node') return 'lifeSpine';
  if (sourceType === 'consolidation' || sourceType === 'temperament') return 'memory';
  return sourceType;
}

function candidateLegacyProvenance(candidate: MemoryGraphCandidate): MemoryProvenance {
  if (candidate.nature === 'hearsay') return 'hearsay';
  if (candidate.nature === 'inference') return detectProvenance(candidate.summary) ?? 'guess';
  if (candidate.nature === 'world-fact') return 'witnessed';
  // The graph's `firsthand` nature folds legacy witnessed/told; the summary carries the marker.
  return detectProvenance(candidate.summary) ?? 'witnessed';
}

/** Exact source-fragment metadata for a returned candidate (used only to label/hide stale rows). */
function sourceFragmentSupersession(
  memory: WorkingMemory,
  basis: MemoryLookupBasis,
): { readonly supersededBy?: string; readonly revisedAt?: number } | undefined {
  if (basis.kind !== 'source-fragment') return undefined;
  for (const raw of [basis.sourceId, basis.originalRef]) {
    if (raw === undefined || raw.trim() === '') continue;
    const ref = raw.trim().replace(/^\s*\[|\]\s*$/gu, '');
    const match = /^([EJ])(\d+)$/iu.exec(ref);
    if (match === null) continue;
    const seq = Number(match[2]);
    const record =
      match[1]!.toUpperCase() === 'E'
        ? memory.episodes.find((entry) => entry.seq === seq)
        : memory.jots.find((entry) => entry.seq === seq);
    if (record === undefined) continue;
    return {
      ...(record.supersededBy === undefined ? {} : { supersededBy: record.supersededBy }),
      ...(record.revisedAt === undefined ? {} : { revisedAt: record.revisedAt }),
    };
  }
  return undefined;
}

function compareGraphCandidates(a: MemoryGraphCandidate, b: MemoryGraphCandidate): number {
  const order = (type: string): number => {
    const index = GRAPH_SOURCE_TYPE_ORDER.indexOf(type);
    return index < 0 ? GRAPH_SOURCE_TYPE_ORDER.length : index;
  };
  return (
    b.occurredAt - a.occurredAt ||
    order(a.sourceKey.sourceType) - order(b.sourceKey.sourceType) ||
    a.sourceKey.sourceId.localeCompare(b.sourceKey.sourceId) ||
    a.sourceKey.fragmentPosition - b.sourceKey.fragmentPosition ||
    a.sourceKey.townId.localeCompare(b.sourceKey.townId) ||
    a.sourceKey.residentId.localeCompare(b.sourceKey.residentId)
  );
}

function candidateIdentity(candidate: MemoryGraphCandidate): string {
  const key = candidate.sourceKey;
  return [
    key.townId,
    key.residentId,
    key.sourceType,
    key.sourceId,
    String(key.fragmentPosition),
  ].join('|');
}

/** Exact original fragment dereference for a graph candidate that points at the private log. */
function originalFragmentText(
  memory: WorkingMemory,
  context: Readonly<Record<string, unknown>>,
  basis: MemoryLookupBasis,
  nowAt: number,
): string | undefined {
  if (basis.kind !== 'source-fragment') return undefined;
  const refs = [basis.originalRef, basis.sourceId].filter(
    (value): value is string => value !== undefined && value.trim() !== '',
  );
  for (const raw of refs) {
    const ref = raw.trim().replace(/^\s*\[|\]\s*$/gu, '');
    const match = /^([EJL])(\d+)$/iu.exec(ref);
    if (match === null) continue;
    const prefix = match[1]!.toUpperCase();
    const seq = Number(match[2]);
    if (prefix === 'E') {
      const episode = memory.episodes.find((entry) => entry.seq === seq);
      if (episode === undefined || !recordVisibleAt(episode, nowAt)) continue;
      const text = episode.text.trim() !== '' ? episode.text : episode.acts.join('；');
      if (text.trim() !== '') return text;
    }
    if (prefix === 'J') {
      const jot = memory.jots.find((entry) => entry.seq === seq);
      if (jot === undefined || !recordVisibleAt(jot, nowAt)) continue;
      if (jot.text.trim() !== '') return jot.text;
    }
    if (prefix === 'L') {
      const milestone = lifeSpineOfContext(context).find((entry) => entry.seq === seq);
      if (
        milestone !== undefined &&
        (milestone.learnedAt ?? milestone.occurredAt) <= nowAt &&
        milestone.text.trim() !== ''
      )
        return milestone.text;
    }
  }
  return undefined;
}

/** Display label for exact E/J dereference, keeping legacy recall's `at` wording when known. */
function originalFragmentAtLabel(
  memory: WorkingMemory,
  basis: MemoryLookupBasis,
  nowAt: number,
): string | undefined {
  if (basis.kind !== 'source-fragment') return undefined;
  for (const raw of [basis.originalRef, basis.sourceId]) {
    if (raw === undefined || raw.trim() === '') continue;
    const ref = raw.trim().replace(/^\s*\[|\]\s*$/gu, '');
    const match = /^([EJ])(\d+)$/iu.exec(ref);
    if (match === null) continue;
    const prefix = match[1]!.toUpperCase();
    const seq = Number(match[2]);
    const record =
      prefix === 'E'
        ? memory.episodes.find((entry) => entry.seq === seq)
        : memory.jots.find((entry) => entry.seq === seq);
    if (record === undefined || !recordVisibleAt(record, nowAt)) continue;
    if (record.atLabel !== undefined && record.atLabel.trim() !== '') return record.atLabel;
  }
  return undefined;
}

function matchesResolved(
  about: JotAbout | undefined,
  personIds: readonly string[],
  placeIds: readonly string[],
  text: string,
  people: readonly string[] | undefined,
  places: readonly string[] | undefined,
): boolean {
  if (about === undefined) return false;
  if (personIds.length > 0) {
    if ((people ?? []).some((id) => personIds.includes(id))) return true;
    if (about.name !== undefined && about.name !== '' && text.includes(about.name)) return true;
    return false;
  }
  if (placeIds.length > 0) {
    if ((places ?? []).some((id) => placeIds.includes(id))) return true;
    if (about.name !== undefined && about.name !== '' && text.includes(about.name)) return true;
    return false;
  }
  if (about.id !== undefined && about.id !== '' && text.includes(about.id)) return true;
  if (about.name !== undefined && about.name !== '' && text.includes(about.name)) return true;
  return false;
}

function naturalSupersedesTarget(
  memory: WorkingMemory,
  text: string,
  resolved: JotAbout | undefined,
  personIds: readonly string[],
  placeIds: readonly string[],
  extraNames: readonly string[],
): string | undefined {
  // A correction sentence names the same subject as the record it revises.
  if (!CORRECTION_TEXT.test(text)) return undefined;
  const subject = new Set<string>([
    ...personIds,
    ...placeIds,
    ...extraNames.filter((name) => name !== ''),
  ]);
  if (resolved?.id !== undefined && resolved.id !== '') subject.add(resolved.id);
  if (resolved?.name !== undefined && resolved.name !== '') subject.add(resolved.name);
  if (subject.size === 0) return undefined;
  const names = [...subject];
  const matches = (
    haystack: string,
    hayIds: readonly string[] | undefined,
    about: JotAbout | undefined,
  ): boolean => {
    if (resolved !== undefined)
      return (
        matchesResolved(resolved, personIds, placeIds, haystack, hayIds, undefined) ||
        (about?.id !== undefined && (personIds.includes(about.id) || placeIds.includes(about.id)))
      );
    if (about?.id !== undefined && subject.has(about.id)) return true;
    if (about?.name !== undefined && subject.has(about.name)) return true;
    if ((hayIds ?? []).some((id) => subject.has(id))) return true;
    return names.some((name) => haystack.includes(name));
  };
  const candidates: { readonly at: number; readonly ref: string }[] = [];
  for (const episode of memory.episodes) {
    if (matches(episode.text, episode.people, undefined))
      candidates.push({ at: episode.at, ref: `E${episode.seq}` });
  }
  for (const jot of memory.jots) {
    if (matches(jot.text, jot.people, jot.about))
      candidates.push({ at: jot.at, ref: `J${jot.seq}` });
  }
  candidates.sort((a, b) => b.at - a.at);
  return candidates[0]?.ref;
}

export function createResidentMemorySession(input: {
  readonly directory: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly turnId: string;
  /** `resident-associative-recall-v1`: enables the extended experience lookup fields. */
  readonly associativeRecall?: boolean;
  /**
   * `resident-experience-graph` (phase 1): route active `recall` through the shared `MemoryGraph`
   * voluntary port instead of scanning the frozen snapshot. Default off keeps the legacy path
   * byte-identical; spontaneous surfacing is a separate switch and is not needed here.
   */
  readonly experienceGraph?: boolean;
  /** Shared graph port used when `experienceGraph` is on (absent means the empty no-op graph). */
  readonly memoryGraph?: MemoryGraph;
  /** Frozen wake coordinates for graph queries; derived from context/memory when omitted. */
  readonly wakeSnapshot?: MemoryWakeSnapshot;
  /** Optional original-detail resolver for lookup bases outside the private snapshot. */
  readonly recallDetailLookup?: ResidentRecallDetailLookup;
}): ResidentMemorySession {
  // Freeze both the context-derived rosters and the memory at wake start: nothing written during
  // this wake changes what this wake sees.
  const context = input.context;
  const snapshot = input.memory;
  const graphRecallOn = input.experienceGraph === true;
  const graphWakeSnapshot = graphRecallOn
    ? derivedWakeSnapshot({
        context,
        memory: snapshot,
        turnId: input.turnId,
        ...(input.wakeSnapshot === undefined ? {} : { wakeSnapshot: input.wakeSnapshot }),
      })
    : undefined;
  const roster = townRoster(context);
  const places = placesInContext(context);
  const nowAt = atOf(context);
  const nowLabel = atLabelOf(context);
  const peerFacts = peerFactsOfContext(context);
  let nextJotSeq = snapshot.nextJotSeq;
  const remembered = new Map<string, string>();
  const intentionsOn = context.intentionsVersion === RESIDENT_INTENTIONS_VERSION;
  const temperamentOn = temperamentOf(context) !== undefined;
  const intentions: Intention[] = [...(snapshot.intentions ?? [])];
  let nextIntentionSeq = snapshot.nextIntentionSeq ?? 1;
  const temperamentChanges: TemperamentChange[] = [...(snapshot.temperamentChanges ?? [])];

  const remember = async (
    args: Readonly<Record<string, unknown>>,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<ResidentAgentToolOutcome> => {
    const intentionFields = [
      'intention',
      'intentionId',
      'horizon',
      'status',
      'cuePeople',
      'cuePlace',
      'cueOpportunity',
      'cueTime',
      'cues',
    ];
    const hasIntentionField = intentionFields.some(
      (key) => Object.hasOwn(args, key) && args[key] !== undefined,
    );
    const temperamentInput =
      args.temperament !== undefined
        ? args.temperament
        : args.temperamentDimension !== undefined || args.temperamentWording !== undefined
          ? { dimension: args.temperamentDimension, wording: args.temperamentWording }
          : undefined;
    const hasTemperamentField = temperamentInput !== undefined;
    if (intentionsOn && hasIntentionField) {
      if (temperamentOn && hasTemperamentField)
        return {
          capability: 'memory.remember',
          ok: false,
          content: JSON.stringify({
            ok: false,
            error:
              'remember: send either one intention change or one temperament revision per call',
          }),
        };
      const key = `intention:${JSON.stringify([
        args.intentionId ?? args.id ?? '',
        args.text ?? args.intention ?? '',
        args.horizon ?? '',
        args.status ?? '',
        args.cuePeople ?? '',
        args.cuePlace ?? '',
        args.cueOpportunity ?? '',
        args.cueTime ?? '',
      ])}`;
      const prior = remembered.get(key);
      if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };
      const result = applyIntentionCall({
        args,
        existing: intentions,
        nextSeq: nextIntentionSeq,
        at: nowAt,
        ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
        turnId: input.turnId,
      });
      if (!result.ok) {
        const content = JSON.stringify({ ok: false, error: result.error });
        return { capability: 'memory.remember', ok: false, content };
      }
      if (result.changed && result.event !== undefined) {
        appendMemoryEvent(input.directory, result.event);
        const index = intentions.findIndex((entry) => entry.id === result.intention.id);
        if (index === -1) {
          intentions.push(result.intention);
          nextIntentionSeq = Math.max(nextIntentionSeq, result.intention.seq + 1);
        } else intentions[index] = result.intention;
      }
      const cueTime = result.intention.cues?.time;
      if (
        result.changed &&
        cueTime !== undefined &&
        looksLikeTownTime(cueTime) &&
        result.intention.status === 'active'
      ) {
        try {
          await invoke(
            {
              name: 'schedule.remind',
              arguments: {
                atTime: cueTime,
                text: `${INTENTION_HORIZON_LABELS[result.intention.horizon]}：${result.intention.text}（${cueTime}）`,
              },
              requestId: randomUUID(),
            },
            connection,
          );
        } catch {
          // the intention stays; a reminder can be set again later
        }
      }
      const content = JSON.stringify({
        ok: true,
        message: '记下了',
        ref: result.intention.id,
      });
      remembered.set(key, content);
      return { capability: 'memory.remember', ok: true, content };
    }
    if (temperamentOn && hasTemperamentField) {
      const key = `temperament:${JSON.stringify(temperamentInput)}`;
      const prior = remembered.get(key);
      if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };
      const parsed = parseIntentionTemperament(temperamentInput);
      if ('error' in parsed) {
        return {
          capability: 'memory.remember',
          ok: false,
          content: JSON.stringify({ ok: false, error: parsed.error }),
        };
      }
      const change: TemperamentChange = {
        type: 'temperament',
        turnId: input.turnId,
        at: nowAt,
        ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
        dimension: parsed.dimension,
        wording: parsed.wording,
      };
      appendMemoryEvent(input.directory, change);
      temperamentChanges.push(change);
      const content = JSON.stringify({ ok: true, message: '记下了' });
      remembered.set(key, content);
      return { capability: 'memory.remember', ok: true, content };
    }
    const raw = typeof args.text === 'string' ? args.text : '';
    const text = clampJotText(raw);
    if (text === '') {
      return {
        capability: 'memory.remember',
        ok: false,
        content: JSON.stringify({ ok: false, error: 'remember: text is required' }),
      };
    }
    const aboutRaw = str(args.about);
    const whenRaw = str(args.when);
    const turningPoint = args.turningPoint === true;
    const stance = str(args.stance) === 'guess' ? ('guess' as const) : undefined;
    const occurredAt = finiteNumber(args.occurredAt);
    const learnedAtRaw = finiteNumber(args.learnedAt);
    const learnedAt = learnedAtRaw ?? (occurredAt === undefined ? undefined : nowAt);
    const validUntil = finiteNumber(args.validUntil);
    const supersedesRaw = str(args.supersedes);
    const key = JSON.stringify([
      text,
      aboutRaw ?? '',
      whenRaw ?? '',
      turningPoint,
      stance ?? '',
      occurredAt ?? '',
      learnedAt ?? '',
      validUntil ?? '',
      supersedesRaw ?? '',
    ]);
    const prior = remembered.get(key);
    if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };

    const resolved =
      aboutRaw === undefined
        ? { resolved: undefined, personIds: [], placeIds: [] }
        : resolveAbout(aboutRaw, roster, places);
    const provenance: MemoryProvenance = stance === 'guess' ? 'guess' : provenanceOfOwnMemory(text);
    const namedEntities = [
      ...[...roster.entries()].flatMap(([id, name]) =>
        text.includes(id) || text.includes(name) ? [id, name] : [],
      ),
      ...places.flatMap((place) =>
        text.includes(place.id) || text.includes(place.name) ? [place.id, place.name] : [],
      ),
    ];
    const supersedes =
      supersedesRaw ??
      naturalSupersedesTarget(
        snapshot,
        text,
        resolved.resolved,
        resolved.personIds,
        resolved.placeIds,
        namedEntities,
      );
    const nature = detectNature(text);
    const aboutNames =
      resolved.resolved === undefined
        ? []
        : [
            ...(resolved.resolved.name === undefined ? [] : [resolved.resolved.name]),
            ...resolved.personIds.map((id) => roster.get(id) ?? ''),
          ].filter((name) => name !== '');
    const namedPlaces = resolved.placeIds
      .map((id) => places.find((place) => place.id === id)?.name ?? id)
      .filter((name) => name !== '');
    const relatedSeqs = relatedSeqsFor(snapshot, resolved.personIds, resolved.placeIds, [
      ...aboutNames,
      ...namedPlaces,
    ]);
    const jot: Jot = {
      type: 'jot',
      seq: nextJotSeq++,
      turnId: input.turnId,
      at: nowAt,
      ...(nowLabel === undefined ? {} : { atLabel: nowLabel }),
      text,
      ...(resolved.resolved === undefined ? {} : { about: resolved.resolved }),
      ...(whenRaw === undefined ? {} : { when: whenRaw }),
      ...(resolved.personIds.length === 0 ? {} : { people: resolved.personIds }),
      ...(resolved.placeIds.length === 0 ? {} : { places: resolved.placeIds }),
      weight: jotWeight({ when: whenRaw, weight: undefined }),
      provenance,
      ...(nature === undefined ? {} : { nature }),
      ...(relatedSeqs.length === 0 ? {} : { relatedSeqs }),
      ...(turningPoint ? { turningPoint: true } : {}),
      ...(stance === undefined ? {} : { stance }),
      ...(supersedes === undefined ? {} : { supersedes }),
      ...(occurredAt === undefined ? {} : { occurredAt }),
      ...(learnedAt === undefined ? {} : { learnedAt }),
      ...(validUntil === undefined ? {} : { validUntil }),
    };
    appendMemoryEvent(input.directory, jot);

    if (whenRaw !== undefined && looksLikeTownTime(whenRaw)) {
      // The reminder is best-effort: a refused or failed reminder never undoes the jot. The
      // reply is only that it was noted, as the design says; the reminder is not echoed.
      try {
        await invoke(
          {
            name: 'schedule.remind',
            arguments: { atTime: whenRaw, text },
            requestId: randomUUID(),
          },
          connection,
        );
      } catch {
        // keep the jot; the reminder can be set again later
      }
    }

    const content = JSON.stringify({ ok: true, message: '记下了' });
    remembered.set(key, content);
    return { capability: 'memory.remember', ok: true, content };
  };

  const recallCache = new Map<string, string>();
  const dayLengthMsOf = (): number => {
    const clock = isObject(context.clock) ? context.clock : undefined;
    return typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
      ? clock.dayLengthMs
      : 86_400_000;
  };
  const dayLengthMs = dayLengthMsOf();

  const recallViaGraph = (
    args: Readonly<Record<string, unknown>>,
    graphSnapshot: MemoryWakeSnapshot,
  ): ResidentAgentToolOutcome => {
    const query = str(args.query);
    const personRaw = str(args.person);
    const placeRaw = str(args.place);
    const aboutRaw = str(args.about);
    // `resident-experience-graph` owns the extended active lookup fields even when the separate
    // spontaneous-surfacing switch (`associativeRecall`) is off.
    const goodsRaw = str(args.goods);
    const categoryRaw = str(args.category);
    const subcategoryRaw = str(args.subcategory);
    const experienceRaw = str(args.experience);
    const timeRaw = str(args.time);
    const activityRaw = str(args.activity);
    const extendedArgs =
      goodsRaw !== undefined ||
      categoryRaw !== undefined ||
      subcategoryRaw !== undefined ||
      experienceRaw !== undefined ||
      timeRaw !== undefined ||
      activityRaw !== undefined;
    const fromMs = finiteNumber(args.fromMs);
    const toMs = finiteNumber(args.toMs);
    const fromDay = finiteNumber(args.fromDay);
    const toDay = finiteNumber(args.toDay);
    const provenanceRaw = str(args.provenance);
    const includeLifeSpineArg = args.includeLifeSpine;
    const includeLifeSpine = includeLifeSpineArg !== false;
    const refRaw = str(args.ref) ?? str(args.reference);
    const correctionFlag =
      args.correction === true || args.corrections === true || args.includeCorrections === true;
    const correctionRequested =
      correctionFlag || (query !== undefined && CORRECTION_QUERY_TEXT.test(query));
    // The contract has no separate ref field: a direct original-reference lookup compiles to
    // `about` (the existing record/agreement reference lookup) and keeps `text` for words.
    const aboutQuery = aboutRaw ?? refRaw;
    const hasNewArgs =
      fromMs !== undefined ||
      toMs !== undefined ||
      fromDay !== undefined ||
      toDay !== undefined ||
      provenanceRaw !== undefined ||
      includeLifeSpineArg !== undefined ||
      extendedArgs ||
      refRaw !== undefined ||
      correctionFlag;
    if (
      provenanceRaw !== undefined &&
      !(MEMORY_PROVENANCES as readonly string[]).includes(provenanceRaw)
    )
      return {
        capability: 'memory.recall',
        ok: false,
        content: JSON.stringify({
          ok: false,
          error: 'recall: provenance must be witnessed, told, hearsay or guess',
        }),
      };

    const rawQueryWords = query === undefined ? [] : queryTerms(query);
    const substantiveQueryWords = rawQueryWords.filter((word) => !isGenericTimeWord(word));
    const genericTimeQuery =
      query !== undefined && rawQueryWords.length > 0 && substantiveQueryWords.length === 0;
    const browse =
      query === undefined &&
      personRaw === undefined &&
      placeRaw === undefined &&
      aboutRaw === undefined &&
      !extendedArgs &&
      !hasNewArgs;
    const overview = (browse || genericTimeQuery) && !correctionRequested;
    const textParts = overview ? [] : [...substantiveQueryWords];
    if (
      !overview &&
      refRaw !== undefined &&
      aboutRaw !== undefined &&
      !textParts.some((term) => term.toLowerCase() === refRaw.toLowerCase())
    )
      textParts.push(refRaw);
    // Correction cues widen historical visibility through graph `provenance: 'correction'`;
    // they are not subject keywords to AND/OR against record text.
    const queryTermsForGraph = correctionRequested
      ? textParts.filter((term) => !CORRECTION_QUERY_TEXT.test(term))
      : textParts;
    const fromAt = fromMs ?? (fromDay === undefined ? undefined : (fromDay - 1) * dayLengthMs);
    const toAt = toMs ?? (toDay === undefined ? undefined : toDay * dayLengthMs);
    const offsetRaw = finiteNumber(args.offset);
    const offset =
      offsetRaw !== undefined && Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
    const limitRaw = finiteNumber(args.limit);
    const DEFAULT_GRAPH_PAGE = 5;
    const limit =
      limitRaw !== undefined && Number.isInteger(limitRaw) && limitRaw > 0
        ? limitRaw
        : DEFAULT_GRAPH_PAGE;
    // Active recall's legacy upper bounds are exclusive (`at < toAt`); the production graph
    // compares `toMs` inclusively (`occurredAt <= toMs`). For integer simulation instants,
    // `ceil(toAt) - 1` is the exact largest accepted millisecond. Day arguments are converted
    // here with the wake clock's day length, so a town's calendar policy is not bypassed.
    const graphToMs = toAt === undefined ? undefined : Math.ceil(toAt) - 1;
    const graphProvenance = correctionRequested
      ? 'correction'
      : provenanceRaw === 'witnessed'
        ? 'firsthand'
        : provenanceRaw;

    const baseRequest = {
      snapshot: graphSnapshot,
      lane: 'voluntary' as const,
      ...(personRaw === undefined ? {} : { person: personRaw }),
      ...(placeRaw === undefined ? {} : { place: placeRaw }),
      ...(aboutQuery === undefined ? {} : { about: aboutQuery }),
      ...(goodsRaw === undefined ? {} : { goods: goodsRaw }),
      ...(categoryRaw === undefined ? {} : { category: categoryRaw }),
      ...(subcategoryRaw === undefined ? {} : { subcategory: subcategoryRaw }),
      ...(experienceRaw === undefined ? {} : { experience: experienceRaw }),
      ...(timeRaw === undefined ? {} : { time: timeRaw }),
      ...(activityRaw === undefined ? {} : { activity: activityRaw }),
      ...(graphProvenance === undefined ? {} : { provenance: graphProvenance }),
      ...(fromAt === undefined ? {} : { fromMs: fromAt }),
      ...(graphToMs === undefined ? {} : { toMs: graphToMs }),
    };
    const graph = input.memoryGraph;

    const detailFor = (
      candidate: MemoryGraphCandidate,
    ):
      | { readonly access: 'full'; readonly text: string }
      | { readonly access: 'summary-only'; readonly note: string } => {
      const basis = candidate.lookupBasis;
      const exact = originalFragmentText(snapshot, context, basis, graphSnapshot.simTime);
      if (exact !== undefined) return { access: 'full', text: exact };
      if (basis.kind !== 'none') {
        const resolved = input.recallDetailLookup?.({
          candidate,
          lookupBasis: basis,
          snapshot: graphSnapshot,
        });
        if (resolved?.access === 'full' && resolved.originalText.trim() !== '')
          return { access: 'full', text: resolved.originalText };
        if (resolved !== undefined && resolved.access !== 'full') {
          const reason = resolved.reason;
          const note = reason === undefined || reason === '' ? '只剩摘要' : `只剩摘要（${reason}）`;
          return { access: 'summary-only', note };
        }
      }
      if (basis.kind === 'none') {
        const reason = basis.reason.trim();
        return {
          access: 'summary-only',
          note: reason === '' ? '只剩摘要' : `只剩摘要（${reason}）`,
        };
      }
      if (basis.kind === 'source-fragment')
        return { access: 'summary-only', note: '只剩摘要（原始片段不可用）' };
      if (basis.kind === 'authorized-fact-detail' || basis.kind === 'world-record')
        return { access: 'summary-only', note: '只剩摘要（当时没有收到原文）' };
      return { access: 'summary-only', note: '只剩摘要' };
    };

    const mapCandidate = (candidate: MemoryGraphCandidate): Record<string, unknown> => {
      const basis = candidate.lookupBasis;
      const sourceKey = candidate.sourceKey;
      const detail = detailFor(candidate);
      const atLabel = originalFragmentAtLabel(snapshot, basis, graphSnapshot.simTime);
      const provenance = candidateLegacyProvenance(candidate);
      const cueSuperseded =
        candidate.cue?.kind === 'correction' &&
        candidate.cue.value !== undefined &&
        /superseded|过时|旧版本/iu.test(candidate.cue.value)
          ? candidate.cue.value
          : undefined;
      const fragmentMeta = sourceFragmentSupersession(snapshot, basis);
      const supersededCue = cueSuperseded ?? fragmentMeta?.supersededBy;
      const stale =
        supersededCue !== undefined ||
        fragmentMeta?.revisedAt !== undefined ||
        (candidate.validUntil !== undefined && candidate.validUntil <= graphSnapshot.simTime)
          ? staleNote({
              ...(supersededCue === undefined ? {} : { supersededBy: supersededCue }),
              ...(fragmentMeta?.revisedAt === undefined
                ? {}
                : { revisedAt: fragmentMeta.revisedAt }),
              ...(candidate.validUntil === undefined ? {} : { validUntil: candidate.validUntil }),
              now: graphSnapshot.simTime,
              dayLengthMs,
            })
          : '';
      return {
        kind: legacyKindOfSourceType(sourceKey.sourceType),
        ref: lookupRefOfBasis(basis, sourceKey.sourceId),
        sourceType: sourceKey.sourceType,
        sourceKey,
        role: candidate.role,
        nature: candidate.nature,
        summary: candidate.summary,
        text: detail.access === 'full' ? detail.text : candidate.summary,
        at: atLabel ?? candidate.occurredAt,
        ...(atLabel === undefined ? {} : { atLabel }),
        occurredAt: candidate.occurredAt,
        learnedAt: candidate.learnedAt ?? candidate.occurredAt,
        ...(candidate.validFrom === undefined ? {} : { validFrom: candidate.validFrom }),
        ...(candidate.validUntil === undefined ? {} : { validUntil: candidate.validUntil }),
        provenance,
        provenanceLabel: provenanceTag(provenance),
        ...(stale === '' ? {} : { stale }),
        lookupBasis: basis,
        detailAccess: detail.access,
        ...(detail.access === 'full' ? { originalText: detail.text } : { detailNote: detail.note }),
        ...(candidate.cue === undefined ? {} : { cue: candidate.cue }),
        ...(candidate.familiarity === undefined ? {} : { familiarity: candidate.familiarity }),
      };
    };

    const matchesAdapterFilters = (candidate: MemoryGraphCandidate): boolean => {
      if (fromAt !== undefined && candidate.occurredAt < fromAt) return false;
      if (toAt !== undefined && candidate.occurredAt >= toAt) return false;
      if (provenanceRaw !== undefined && candidateLegacyProvenance(candidate) !== provenanceRaw)
        return false;
      if (!includeLifeSpine && candidate.sourceKey.sourceType === 'life-node') return false;
      if (correctionRequested && queryTermsForGraph.length === 0) {
        const meta = sourceFragmentSupersession(snapshot, candidate.lookupBasis);
        const isCorrection =
          candidate.cue?.kind === 'correction' ||
          CORRECTION_QUERY_TEXT.test(candidate.summary) ||
          meta?.supersededBy !== undefined;
        if (!isCorrection) return false;
      }
      return true;
    };

    const fetchGraphPages = (request: MemoryGraphQuery): MemoryGraphCandidate[] => {
      const all: MemoryGraphCandidate[] = [];
      let cursor = 0;
      const seen = new Set<string>();
      for (let guard = 0; guard < 100_000; guard++) {
        const chunk: MemoryGraphQueryResult = queryMemoryGraph(graph, {
          ...request,
          offset: cursor,
          limit: 200,
        });
        for (const candidate of chunk.items) {
          const identity = candidateIdentity(candidate);
          if (seen.has(identity)) continue;
          seen.add(identity);
          all.push(candidate);
        }
        if (chunk.remaining <= 0 || chunk.items.length === 0) break;
        const next = chunk.nextOffset ?? cursor + chunk.items.length;
        if (next <= cursor) break;
        cursor = next;
      }
      return all;
    };

    const pageFromFullSet = (
      all: readonly MemoryGraphCandidate[],
    ): {
      readonly pageCandidates: readonly MemoryGraphCandidate[];
      readonly total: number;
      readonly remaining: number;
      readonly nextOffset: number | undefined;
    } => {
      const sorted = [...all].sort(compareGraphCandidates);
      const page = sorted.slice(offset, offset + limit);
      const left = Math.max(0, sorted.length - offset - page.length);
      return {
        pageCandidates: page,
        total: sorted.length,
        remaining: left,
        nextOffset: left > 0 && page.length > 0 ? offset + page.length : undefined,
      };
    };

    // The production graph requires every token in `text` (AND). Legacy active recall splits
    // Chinese multi-word queries and admits partial coverage (any substantive term), so compile
    // each term as its own graph query, then merge/dedupe in the graph's stable order. The same
    // read-only full-set path handles adapter-side provenance/day filtering and life-spine
    // exclusion, all without touching the raw log.
    const needsFullFetch =
      queryTermsForGraph.length > 1 ||
      !includeLifeSpine ||
      provenanceRaw !== undefined ||
      (correctionRequested && queryTermsForGraph.length === 0);

    let pageCandidates: readonly MemoryGraphCandidate[];
    let total: number;
    let remaining: number;
    let nextOffset: number | undefined;
    if (needsFullFetch) {
      const merged: MemoryGraphCandidate[] = [];
      const seen = new Set<string>();
      const terms: readonly (string | undefined)[] =
        queryTermsForGraph.length === 0 ? [undefined] : queryTermsForGraph;
      for (const term of terms) {
        const candidates = fetchGraphPages({
          ...baseRequest,
          ...(term === undefined ? {} : { text: term }),
        });
        for (const candidate of candidates) {
          if (!matchesAdapterFilters(candidate)) continue;
          const identity = candidateIdentity(candidate);
          if (seen.has(identity)) continue;
          seen.add(identity);
          merged.push(candidate);
        }
      }
      const paged = pageFromFullSet(merged);
      pageCandidates = paged.pageCandidates;
      total = paged.total;
      remaining = paged.remaining;
      nextOffset = paged.nextOffset;
    } else {
      const request: MemoryGraphQuery = {
        ...baseRequest,
        ...(queryTermsForGraph[0] === undefined ? {} : { text: queryTermsForGraph[0] }),
        offset,
        limit,
      };
      const result = queryMemoryGraph(graph, request);
      pageCandidates = result.items;
      remaining = Math.max(0, result.remaining);
      total = offset + pageCandidates.length + remaining;
      const graphNext = result.nextOffset;
      nextOffset =
        remaining > 0 && pageCandidates.length > 0
          ? graphNext !== undefined && graphNext > offset
            ? graphNext
            : offset + pageCandidates.length
          : undefined;
    }
    const items = pageCandidates.map(mapCandidate);
    const hint = overview
      ? extendedArgs
        ? '可再按人、地点、商品、时间、活动或关键词细查（person / place / goods / time / activity / query）'
        : '可再按人、地点或关键词细查（person / place / query）'
      : undefined;
    const content = JSON.stringify({
      ok: true,
      items,
      total,
      returned: items.length,
      ...(remaining > 0 ? { more: remaining } : {}),
      remaining,
      ...(nextOffset === undefined ? {} : { nextOffset }),
      offset,
      limit,
      ...(hint === undefined ? {} : { hint }),
    });
    return { capability: 'memory.recall', ok: true, content };
  };

  const recall = (args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome => {
    if (graphRecallOn && graphWakeSnapshot !== undefined)
      return recallViaGraph(args, graphWakeSnapshot);
    const query = str(args.query);
    const personRaw = str(args.person);
    const placeRaw = str(args.place);
    const aboutRaw = str(args.about);
    // Memory P1: place/goods/time/activity lookup reuses the existing recall tool name and
    // result shape. Category/subcategory/experience/product are separate optional terms, never
    // merged into a single "all goods" bucket; time/activity are plain terms matched against the
    // resident's own experiences and metadata. Only the gated associative variant accepts them;
    // with the switch off the old tool schema and behavior stay byte-identical.
    const extendedOn = input.associativeRecall === true;
    const goodsRaw = extendedOn ? str(args.goods) : undefined;
    const categoryRaw = extendedOn ? str(args.category) : undefined;
    const subcategoryRaw = extendedOn ? str(args.subcategory) : undefined;
    const experienceRaw = extendedOn ? str(args.experience) : undefined;
    const timeRaw = extendedOn ? str(args.time) : undefined;
    const activityRaw = extendedOn ? str(args.activity) : undefined;
    const extendedArgs =
      goodsRaw !== undefined ||
      categoryRaw !== undefined ||
      subcategoryRaw !== undefined ||
      experienceRaw !== undefined ||
      timeRaw !== undefined ||
      activityRaw !== undefined;
    const fromMs = finiteNumber(args.fromMs);
    const toMs = finiteNumber(args.toMs);
    const fromDay = finiteNumber(args.fromDay);
    const toDay = finiteNumber(args.toDay);
    const provenanceRaw = str(args.provenance);
    const includeLifeSpineArg = args.includeLifeSpine;
    const hasNewArgs =
      fromMs !== undefined ||
      toMs !== undefined ||
      fromDay !== undefined ||
      toDay !== undefined ||
      provenanceRaw !== undefined ||
      includeLifeSpineArg !== undefined ||
      (extendedOn && extendedArgs);
    // A model may call recall with no arguments just to look over what it has recently kept.
    // That is a deterministic overview of the frozen snapshot (bounded to five), not an error;
    // optional filters still narrow the same snapshot when supplied.
    const browse =
      query === undefined &&
      personRaw === undefined &&
      placeRaw === undefined &&
      aboutRaw === undefined &&
      !extendedArgs &&
      !hasNewArgs;
    if (
      provenanceRaw !== undefined &&
      !(MEMORY_PROVENANCES as readonly string[]).includes(provenanceRaw)
    )
      return {
        capability: 'memory.recall',
        ok: false,
        content: JSON.stringify({
          ok: false,
          error: 'recall: provenance must be witnessed, told, hearsay or guess',
        }),
      };
    const cacheKey = JSON.stringify([
      query ?? '',
      personRaw ?? '',
      placeRaw ?? '',
      aboutRaw ?? '',
      goodsRaw ?? '',
      categoryRaw ?? '',
      subcategoryRaw ?? '',
      experienceRaw ?? '',
      timeRaw ?? '',
      activityRaw ?? '',
      fromMs ?? '',
      toMs ?? '',
      fromDay ?? '',
      toDay ?? '',
      provenanceRaw ?? '',
      includeLifeSpineArg === undefined ? '' : includeLifeSpineArg === true,
    ]);
    const cached = recallCache.get(cacheKey);
    if (cached !== undefined) return { capability: 'memory.recall', ok: true, content: cached };

    const rawQueryWords = query === undefined ? [] : queryTerms(query);
    // Models often pass natural multi-word queries such as "合作社 工人 生产" or a generic
    // "最近" want-to-see-recent-things query. Split on whitespace/punctuation, search each
    // substantive term, and treat a pure recency word as an overview request, never a literal
    // substring search that would return nothing.
    const substantiveQueryWords = rawQueryWords.filter((word) => !isGenericTimeWord(word));
    const genericTimeQuery =
      query !== undefined && rawQueryWords.length > 0 && substantiveQueryWords.length === 0;
    const extendedRawTerms = [
      ...(goodsRaw === undefined ? [] : queryTerms(goodsRaw)),
      ...(categoryRaw === undefined ? [] : queryTerms(categoryRaw)),
      ...(subcategoryRaw === undefined ? [] : queryTerms(subcategoryRaw)),
      ...(experienceRaw === undefined ? [] : queryTerms(experienceRaw)),
      ...(timeRaw === undefined ? [] : queryTerms(timeRaw)),
      ...(activityRaw === undefined ? [] : queryTerms(activityRaw)),
    ];
    // Gated extended recall: expand goods/time/activity query words through the same pure
    // metadata helper the associative index uses (season/weather/activity aliases and the town's
    // goods category/subcategory taxonomy). With the switch off this list is empty and old
    // search terms/bytes are unchanged.
    const extendedMetadataTerms = extendedOn
      ? associativeRecallMetadataTerms(extendedRawTerms.join(' '), context)
      : [];
    const words = [
      ...substantiveQueryWords,
      ...(aboutRaw === undefined ? [] : queryTerms(aboutRaw)),
      ...extendedRawTerms,
      ...extendedMetadataTerms,
    ];
    const extraWords = [...extendedRawTerms, ...extendedMetadataTerms].map((word) =>
      word.toLowerCase(),
    );
    const person = personRaw === undefined ? undefined : personTerms(personRaw, roster);
    const matchedPeerFacts =
      personRaw === undefined || peerFacts === undefined
        ? undefined
        : peerFactsPeerFor(peerFacts, {
            raw: personRaw,
            ids: person?.ids ?? [],
            names: person?.names ?? [],
          });
    const place = placeRaw === undefined ? undefined : placeTerms(placeRaw, places);
    const spineAll = lifeSpineOfContext(context);
    const hybrid =
      hasNewArgs || browse || genericTimeQuery || spineAll.length > 0 || rawQueryWords.length > 1;
    const includeLifeSpine = includeLifeSpineArg !== false;
    const provenanceFilter =
      provenanceRaw !== undefined &&
      (MEMORY_PROVENANCES as readonly string[]).includes(provenanceRaw)
        ? (provenanceRaw as MemoryProvenance)
        : undefined;
    const fromAt = fromMs ?? (fromDay === undefined ? undefined : (fromDay - 1) * dayLengthMs);
    const toAt = toMs ?? (toDay === undefined ? undefined : toDay * dayLengthMs);
    const inWindow = (at: number | undefined): boolean => {
      if (at === undefined) return fromAt === undefined && toAt === undefined;
      if (fromAt !== undefined && at < fromAt) return false;
      if (toAt !== undefined && at >= toAt) return false;
      return true;
    };
    const effectiveProvenance = (
      value: MemoryProvenance | undefined,
      text: string,
    ): MemoryProvenance => value ?? detectProvenance(text) ?? 'witnessed';
    const matchesPerson = (ids: readonly string[] | undefined, haystack: string): boolean => {
      if (person === undefined) return true;
      if (ids !== undefined && person.ids.some((id) => ids.includes(id))) return true;
      return matchTerms(haystack, person.names);
    };
    const matchesPlace = (ids: readonly string[] | undefined, haystack: string): boolean => {
      if (place === undefined) return true;
      if (ids !== undefined && place.ids.some((id) => ids.includes(id))) return true;
      return matchTerms(haystack, place.names);
    };
    const terms = words;

    type Entry = RecallEntry & {
      readonly text: string;
      readonly haystack: string;
      readonly provenance: MemoryProvenance;
      readonly occurredAt?: number;
      readonly anchor?: string;
      readonly milestone?: boolean;
      readonly turning?: boolean;
      readonly weight?: number;
      readonly people?: readonly string[];
      readonly places?: readonly string[];
    };
    const entries: Entry[] = [];
    const rawPush = (
      entry: Omit<Entry, 'provenance'> & { readonly provenance?: MemoryProvenance | undefined },
    ) => {
      const provenance = effectiveProvenance(entry.provenance, entry.text);
      if (provenanceFilter !== undefined && provenance !== provenanceFilter) return;
      const occurred = entry.occurredAt ?? entry.at;
      if (!inWindow(occurred)) return;
      // Extended recall enriches the entry's searchable text with metadata derived from its
      // own words (season/weather/activity aliases and goods taxonomy), never altering what a
      // legacy recall with the switch off sees.
      const metadata = extendedOn
        ? associativeRecallMetadataTerms(`${entry.haystack}\n${entry.text}`, context)
        : [];
      const haystack =
        metadata.length === 0 ? entry.haystack : `${entry.haystack}\n${metadata.join(' ')}`;
      if (terms.length > 0) {
        // Legacy recall keeps its exact all-term filter; hybrid retrieval admits partial lexical
        // coverage and ranks complete/high-coverage matches first with BM25-like scoring.
        const anchored =
          entry.anchor === undefined ? haystack : `${haystack}\n${entry.anchor}\n[${entry.anchor}]`;
        const lower = anchored.toLowerCase();
        const ok = hybrid
          ? terms.some((term) => lower.includes(term.toLowerCase()))
          : matchTerms(haystack, terms);
        if (!ok) return;
      }
      if (!matchesPerson(entry.people, haystack)) return;
      if (!matchesPlace(entry.places, haystack)) return;
      entries.push({ ...entry, haystack, provenance });
    };

    const noteFor = (record: {
      supersededBy?: string;
      revisedAt?: number;
      validUntil?: number;
    }): string => recordStaleNote(record, { now: nowAt, dayLengthMs });

    for (const episode of snapshot.episodes) {
      if (!recordVisibleAt(episode, nowAt)) continue;
      const names = Object.values(episode.names ?? {}).join(' ');
      const haystack = [
        episode.text,
        ...episode.acts,
        ...episode.people,
        names,
        ...(episode.places ?? []),
        ...(episode.nature === undefined ? [] : [episode.nature]),
      ].join('\n');
      const stale = noteFor(episode);
      rawPush({
        at: episode.at,
        seq: episode.seq,
        occurredAt: episode.occurredAt ?? episode.at,
        provenance: episode.provenance,
        anchor: `E${episode.seq}`,
        text: episode.text,
        haystack,
        weight: episodeWeight(episode),
        people: episode.people,
        ...(episode.places === undefined ? {} : { places: episode.places }),
        ...(episode.turningPoint === true ? { turning: true } : {}),
        value: {
          kind: 'episode',
          ref: `E${episode.seq}`,
          ...(episode.atLabel === undefined ? {} : { at: episode.atLabel }),
          ...(episode.occurredAt === undefined ? {} : { occurredAt: episode.occurredAt }),
          ...(episode.learnedAt === undefined ? {} : { learnedAt: episode.learnedAt }),
          text: episode.text,
          ...(episode.acts.length === 0 ? {} : { acts: episode.acts }),
          ...(episode.people.length === 0 ? {} : { people: episode.people }),
          ...(episode.provenance === undefined ? {} : { provenance: episode.provenance }),
          ...(episode.places === undefined || episode.places.length === 0
            ? {}
            : { places: episode.places }),
          ...(episode.nature === undefined ? {} : { nature: episode.nature }),
          ...(episode.relatedSeqs === undefined || episode.relatedSeqs.length === 0
            ? {}
            : { relatedSeqs: episode.relatedSeqs }),
          ...(episode.turningPoint === true ? { turningPoint: true } : {}),
          ...(stale === '' ? {} : { stale }),
        },
      });
    }
    for (const jot of snapshot.jots) {
      if (!recordVisibleAt(jot, nowAt)) continue;
      const aboutText =
        jot.about === undefined
          ? ''
          : `${jot.about.kind} ${jot.about.id ?? ''} ${jot.about.name ?? ''}`;
      const haystack = [
        jot.text,
        jot.when ?? '',
        aboutText,
        jot.nature ?? '',
        ...(jot.people ?? []),
        ...(jot.places ?? []),
      ].join('\n');
      const stale = noteFor(jot);
      rawPush({
        at: jot.at,
        seq: jot.seq,
        occurredAt: jot.occurredAt ?? jot.at,
        provenance: jot.stance === 'guess' ? 'guess' : jot.provenance,
        anchor: `J${jot.seq}`,
        text: jot.text,
        haystack,
        weight: jotWeight(jot),
        ...(jot.people === undefined ? {} : { people: jot.people }),
        ...(jot.places === undefined ? {} : { places: jot.places }),
        ...(jot.turningPoint === true ? { turning: true } : {}),
        value: {
          kind: 'jot',
          ref: `J${jot.seq}`,
          ...(jot.atLabel === undefined ? {} : { at: jot.atLabel }),
          ...(jot.occurredAt === undefined ? {} : { occurredAt: jot.occurredAt }),
          ...(jot.learnedAt === undefined ? {} : { learnedAt: jot.learnedAt }),
          text: jot.text,
          ...(jot.when === undefined ? {} : { when: jot.when }),
          ...(jot.about === undefined ? {} : { about: jot.about }),
          ...(jot.provenance === undefined ? {} : { provenance: jot.provenance }),
          ...(jot.stance === undefined ? {} : { stance: jot.stance }),
          ...(jot.nature === undefined ? {} : { nature: jot.nature }),
          ...(jot.relatedSeqs === undefined ? {} : { relatedSeqs: jot.relatedSeqs }),
          ...(jot.supersedes === undefined ? {} : { supersedes: jot.supersedes }),
          ...(jot.supersededBy === undefined ? {} : { supersededBy: jot.supersededBy }),
          ...(jot.turningPoint === true ? { turningPoint: true } : {}),
          ...(stale === '' ? {} : { stale }),
        },
      });
    }
    for (const intention of snapshot.intentions ?? []) {
      const cueTokens = [
        ...(intention.cues?.people ?? []),
        ...(intention.cues?.place === undefined ? [] : [intention.cues.place]),
        ...(intention.cues?.opportunity === undefined ? [] : [intention.cues.opportunity]),
        ...(intention.cues?.time === undefined ? [] : [intention.cues.time]),
      ];
      const expandedTokens = cueTokens.flatMap((token) => {
        const name = roster.get(token);
        if (name !== undefined && name !== token) return [token, name];
        const found = [...roster].filter(([, value]) => value === token).map(([id]) => id);
        return [token, ...found];
      });
      const haystack = [
        intention.id,
        intention.text,
        intention.horizon,
        intention.status,
        INTENTION_HORIZON_LABELS[intention.horizon],
        ...expandedTokens,
      ].join('\n');
      const cuePeopleIds = (intention.cues?.people ?? []).flatMap((token) => {
        if (roster.has(token)) return [token];
        const found = [...roster].filter(([, value]) => value === token).map(([id]) => id);
        return found;
      });
      rawPush({
        at: intention.updatedAt,
        seq: intention.seq,
        occurredAt: intention.updatedAt,
        provenance: 'witnessed',
        anchor: intention.id,
        text: intention.text,
        haystack,
        people: cuePeopleIds,
        value: {
          kind: 'intention',
          ref: intention.id,
          horizon: intention.horizon,
          status: intention.status,
          text: intention.text,
          ...(intention.cues === undefined ? {} : { cues: intention.cues }),
        },
      });
    }
    for (const change of snapshot.temperamentChanges ?? []) {
      const text = `${change.dimension}：${change.wording}`;
      rawPush({
        at: change.at,
        seq: 0,
        occurredAt: change.at,
        provenance: 'witnessed',
        anchor: 'temperament',
        text,
        haystack: text,
        value: { kind: 'memory', section: '气质', text },
      });
    }
    const consolidation = snapshot.consolidation;
    if (consolidation !== undefined && consolidation.accepted) {
      const pushBlock = (section: string, line: string) => {
        const text = line.replace(/^[-*]\s*/u, '').trim();
        if (text === '') return;
        const turning = isTurningPointLine(text);
        const provenance = detectProvenance(text);
        rawPush({
          at: consolidation.at,
          seq: snapshot.nextSeq,
          occurredAt: consolidation.at,
          provenance,
          anchor: text.match(/\[(?:E|J|L)\d+\]/u)?.[0] ?? section,
          text,
          haystack: text,
          ...(turning ? { turning: true } : {}),
          value: {
            kind: 'memory',
            section,
            text,
            ...(provenance === undefined ? {} : { provenance }),
            ...(turning ? { turningPoint: true } : {}),
          },
        });
      };
      if (hybrid) {
        for (const line of consolidation.blocks.self.split('\n')) pushBlock('我', line);
        for (const person of consolidation.blocks.people) {
          pushBlock(`人｜${person.name}`, person.text);
          if (person.guess !== undefined && person.guess.trim() !== '')
            pushBlock(`人｜${person.name}｜猜测`, person.guess);
        }
      } else {
        pushBlock('我', consolidation.blocks.self);
        for (const person of consolidation.blocks.people)
          pushBlock(`人｜${person.name}`, person.text);
      }
      for (const line of consolidation.blocks.doors) pushBlock('门道', line);
      for (const line of consolidation.blocks.worries) pushBlock('心事', line);
    }
    const checkpoint = snapshot.checkpoint;
    if (checkpoint !== undefined) {
      let section: string | undefined;
      for (const rawLine of checkpoint.text.split('\n')) {
        const line = rawLine.trim();
        if (line.startsWith('## ')) {
          section = line.slice(3).trim();
          continue;
        }
        if (line === '' || section === undefined) continue;
        const text = line.replace(/^[-*]\s*/u, '');
        rawPush({
          at: checkpoint.at,
          seq: snapshot.nextSeq,
          occurredAt: checkpoint.at,
          provenance: detectProvenance(text),
          anchor: text.match(/\[(?:E|J)\d+\]/u)?.[0] ?? section,
          text,
          haystack: text,
          value: {
            kind: 'memory',
            ...(section === undefined ? {} : { section }),
            text,
          },
        });
      }
    }
    if (includeLifeSpine && spineAll.length > 0) {
      const visibleSpine = spineAll.filter(
        (milestone) => (milestone.learnedAt ?? milestone.occurredAt) <= nowAt,
      );
      for (const milestone of visibleSpine) {
        const peersText = milestone.peerIds.map((id) => `${id} ${roster.get(id) ?? ''}`).join(' ');
        const haystack = `${milestone.text}\n${milestone.category}\n${peersText}\n${milestone.eventId}`;
        const stale = staleNote({
          ...(milestone.invalidatedAt === undefined
            ? {}
            : { invalidatedAt: milestone.invalidatedAt }),
          dayLengthMs,
        });
        rawPush({
          at: milestone.occurredAt,
          seq: milestone.seq,
          occurredAt: milestone.occurredAt,
          provenance: 'witnessed',
          anchor: `L${milestone.seq}`,
          text: milestone.text,
          haystack,
          milestone: true,
          people: milestone.peerIds,
          value: {
            kind: 'lifeSpine',
            ref: `L${milestone.seq}`,
            eventId: milestone.eventId,
            seq: milestone.seq,
            category: milestone.category,
            occurredAt: milestone.occurredAt,
            ...(milestone.learnedAt === undefined ? {} : { learnedAt: milestone.learnedAt }),
            ...(milestone.invalidatedAt === undefined
              ? {}
              : { invalidatedAt: milestone.invalidatedAt }),
            text: milestone.text,
            ...(milestone.peerIds.length === 0 ? {} : { peerIds: milestone.peerIds }),
            ...(stale === '' ? {} : { stale }),
          },
        });
      }
    }

    if (hybrid) {
      const labelValue = (entry: Entry): Record<string, unknown> => {
        const value = entry.value;
        if (value.kind === 'episode' || value.kind === 'jot') {
          const occurredAt =
            typeof value.occurredAt === 'number'
              ? value.occurredAt
              : (entry.occurredAt ?? entry.at);
          const learnedAt = typeof value.learnedAt === 'number' ? value.learnedAt : entry.at;
          return {
            ...value,
            occurredAt,
            learnedAt,
            provenance: entry.provenance,
            provenanceLabel: provenanceTag(entry.provenance),
          };
        }
        return {
          ...value,
          ...(value.kind === 'lifeSpine' &&
          typeof value.learnedAt !== 'number' &&
          typeof value.occurredAt === 'number'
            ? { learnedAt: value.occurredAt }
            : {}),
          ...(value.kind === 'lifeSpine' ? { provenance: 'witnessed' } : {}),
          provenanceLabel: provenanceTag(entry.provenance),
        };
      };
      for (const entry of entries) entry.value = labelValue(entry);
    }
    type Scored = Entry & { readonly order: number; readonly score: number };
    const indexed = entries.map((entry, order) => ({ ...entry, order }));
    const overview = browse || genericTimeQuery;
    let ordered: Scored[];
    if (!hybrid) {
      ordered = indexed
        .map((entry) => ({ ...entry, score: 0 }))
        .sort((a, b) => b.at - a.at || b.seq - a.seq || a.order - b.order);
    } else {
      if (overview) {
        // Overview ranking: key life milestones, unfinished worries/active intentions, turning
        // points and heavier memories first; recency is the deterministic tie-breaker. This
        // orders retrieval only and never scores people or importance.
        ordered = indexed
          .map((entry) => {
            const kind = entry.value.kind;
            const section = entry.value.section;
            let score = (entry.weight ?? 0) * 5;
            if (entry.milestone === true) score += 40;
            if (kind === 'intention' && entry.value.status === 'active') score += 30;
            if (kind === 'memory' && section === '心事') score += 30;
            if (entry.turning === true) score += 25;
            if (typeof entry.value.stale === 'string' && entry.value.stale !== '') score -= 4;
            return { ...entry, score };
          })
          .sort((a, b) => b.score - a.score || b.at - a.at || b.seq - a.seq || a.order - b.order);
      } else {
        const queryRaw = query ?? '';
        const queryAnchors = [...queryRaw.matchAll(/\[?([EJL])(\d+)\]?/giu)].map(
          (match) => `${match[1]!.toUpperCase()}${match[2]}`,
        );
        const rawQueryTerms = words;
        const expandedTerms = new Set<string>();
        for (const term of rawQueryTerms) {
          expandedTerms.add(term.toLowerCase());
          if (term.length > 2)
            for (let index = 0; index + 2 <= term.length; index++)
              expandedTerms.add(term.slice(index, index + 2).toLowerCase());
        }
        const allTerms = [...expandedTerms].filter((term) => term !== '');
        const docs = indexed.map((entry) => entry.haystack.toLowerCase());
        const df = new Map<string, number>();
        for (const term of allTerms) {
          let count = 0;
          for (const doc of docs) if (doc.includes(term)) count++;
          df.set(term, count);
        }
        const personIds = person?.ids ?? [];
        const personNames = (person?.names ?? []).filter((name) => name !== '');
        const placeIds = place?.ids ?? [];
        const placeNames = (place?.names ?? []).filter((name) => name !== '');
        const dayHit =
          fromDay !== undefined ||
          toDay !== undefined ||
          fromMs !== undefined ||
          toMs !== undefined;
        ordered = indexed
          .map((entry) => {
            const haystack = entry.haystack.toLowerCase();
            const docLen = Math.max(1, [...haystack].length);
            let lexical = 0;
            for (const term of allTerms) {
              const count = haystack.split(term).length - 1;
              if (count === 0) continue;
              const idf = Math.log(1 + (indexed.length + 1) / ((df.get(term) ?? 0) + 1));
              lexical += (idf * count * 2.2) / (count + 1.2 * (0.25 + 0.75 * (docLen / 120)));
            }
            // Reward covering more distinct query terms (term coverage), so a record matching
            // "合作社" + "工人" outranks one matching only a bigram/one term.
            let matchedWords = 0;
            for (const term of rawQueryTerms) {
              if (term !== '' && haystack.includes(term)) matchedWords++;
            }
            if (matchedWords > 0) lexical += matchedWords * 5;
            let score = lexical;
            const exactIds = [
              ...personIds,
              ...placeIds,
              ...(entry.people ?? []),
              ...(entry.places ?? []),
            ];
            for (const id of exactIds)
              if (id !== '' && haystack.includes(id.toLowerCase()))
                score += personIds.includes(id) || placeIds.includes(id) ? 6 : 2;
            for (const name of [...personNames, ...placeNames])
              if (haystack.includes(name.toLowerCase())) score += 5;
            if (entry.anchor !== undefined && queryAnchors.includes(entry.anchor.toUpperCase()))
              score += 12;
            if (
              entry.milestone &&
              (entry.turning === true || entry.anchor?.startsWith('L') === true)
            )
              score += 0.5;
            if (entry.turning === true) score += 0.25;
            if (dayHit) score += 0.1;
            if (extraWords.length > 0) {
              const extraHits = extraWords.filter((word) =>
                haystack.includes(word.toLowerCase()),
              ).length;
              score += extraHits * 4;
            }
            // Recency is only a deterministic tie-breaker, never a judgement of people/importance.
            return { ...entry, score };
          })
          .sort((a, b) => b.score - a.score || b.at - a.at || b.seq - a.seq || a.order - b.order);
      }
    }
    const items = ordered.slice(0, 5).map((entry) => entry.value);
    const content = JSON.stringify({
      ok: true,
      items,
      total: entries.length,
      returned: items.length,
      ...(entries.length > items.length ? { more: entries.length - items.length } : {}),
      ...(overview
        ? {
            hint:
              extendedOn && extendedArgs
                ? '可再按人、地点、商品、时间、活动或关键词细查（person / place / goods / time / activity / query）'
                : '可再按人、地点或关键词细查（person / place / query）',
          }
        : {}),
      ...(matchedPeerFacts === undefined ? {} : { peerFacts: matchedPeerFacts }),
    });
    recallCache.set(cacheKey, content);
    return { capability: 'memory.recall', ok: true, content };
  };

  return {
    policy: RESIDENT_MEMORY_V2_VERSION,
    turnId: input.turnId,
    snapshot,
    remember,
    recall,
  };
}
