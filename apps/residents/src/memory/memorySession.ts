import {
  MEMORY_WAKE_SNAPSHOT_VERSION,
  queryMemoryGraph,
  type MemoryGraph,
  type MemoryGraphCandidate,
  type MemoryGraphQuery,
  type MemoryLookupBasis,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import { timeText } from '@aivilization/worker';
import { standingOf, temperamentOf } from '../residentAgentBrief';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from '../residentAgentTools';
import { newRequestId, type TownConnection } from '../townConnection';
import { appendMemoryEvent, townRoster } from './memoryLog';
import {
  applyIntentionCall,
  INTENTION_HORIZON_LABELS,
  parseIntentionTemperament,
} from './intentions';
import {
  JOT_TEXT_CHARS,
  RESIDENT_INTENTIONS_VERSION,
  RESIDENT_MEMORY_V2_VERSION,
  type Intention,
  type IntentionHorizon,
  type IntentionStatus,
  type TemperamentChange,
  type Jot,
  type JotAbout,
  type WorkingMemory,
} from './workingMemory';
import {
  detectNature,
  MEMORY_PROVENANCES,
  provenanceOfOwnMemory,
  provenanceTag,
  staleNote,
} from './provenance';
import { lifeSpineOfContext } from './lifeSpine';

/**
 * resident-memory-v2's per-wake memory session. The dossier and `recall` read the snapshot frozen
 * at wake start; `remember` appends one `jot` event to the resident's own memory log and never
 * echoes it back into this wake. The session is private state of one wake, not a town fact.
 */
export type ResidentMemorySession = {
  readonly policy: typeof RESIDENT_MEMORY_V2_VERSION;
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
  const placesBlock = isObject(context.places) ? context.places.items : context.places;
  if (Array.isArray(placesBlock))
    for (const item of placesBlock.filter(isObject)) add(item.id, item.name);
  return [...places.values()];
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
  const worldCommitSequence = finiteNumber(context.revision) ?? 0;
  const privateSequence = Math.max(
    0,
    memory.nextSeq - 1,
    memory.nextJotSeq - 1,
    memory.nextIntentionSeq - 1,
    memory.temperamentChanges.length,
  );
  return {
    version: MEMORY_WAKE_SNAPSHOT_VERSION,
    townId,
    residentId,
    simTime,
    worldCommitSequence,
    privateSequence,
    policyVersion: RESIDENT_MEMORY_V2_VERSION,
    wakeId: input.turnId,
  };
}

function lookupRefOfBasis(basis: MemoryLookupBasis, fallback: string): string {
  if (basis.kind === 'authorized-fact-detail' || basis.kind === 'world-record')
    return basis.originalRef;
  if (basis.kind === 'source-fragment') {
    // Production source-fragments carry a stable E#/I#/J#/L# sourceId and the writing turn id as
    // originalRef; active recall keeps the familiar anchor as `ref` while dereference can use both.
    const anchor = (value: string | undefined): string | undefined => {
      const clean = value?.trim().replace(/^\s*\[|\]\s*$/gu, '');
      return clean !== undefined && /^[EIJL]\d+$/iu.test(clean) ? clean.toUpperCase() : undefined;
    };
    return (
      anchor(basis.originalRef) ?? anchor(basis.sourceId) ?? basis.originalRef ?? basis.sourceId
    );
  }
  return fallback;
}

/** What the private record behind a candidate says of itself: revised since, and to be reminded when. */
function sourceFragmentSupersession(
  memory: WorkingMemory,
  basis: MemoryLookupBasis,
):
  | { readonly supersededBy?: string; readonly revisedAt?: number; readonly when?: string }
  | undefined {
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
      ...(record.type !== 'jot' || record.when === undefined ? {} : { when: record.when }),
    };
  }
  return undefined;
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
      if (episode === undefined || episode.at > nowAt) continue;
      const text = episode.text.trim() !== '' ? episode.text : episode.acts.join('；');
      if (text.trim() !== '') return text;
    }
    if (prefix === 'J') {
      const jot = memory.jots.find((entry) => entry.seq === seq);
      if (jot === undefined || jot.at > nowAt) continue;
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

/** The record and the words it quotes, each kept: a note or an order's terms do not say who did what. */
function withOriginal(summary: string, original: string): string {
  if (original.includes(summary)) return original;
  return summary.includes(original.trim()) ? summary : `${summary}（原文：${original}）`;
}

/** Display label for exact E/J dereference, in the town's own wording when known. */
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
    if (record === undefined || record.at > nowAt) continue;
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

const RECALL_HINT = '可再按人（person）、地点（place）、事由（about）或关键词（query）细查';

export function createResidentMemorySession(input: {
  readonly directory: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly turnId: string;
  /** The wake's private graph `recall` reads (absent means the empty no-op graph). */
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
  const graphSnapshot = derivedWakeSnapshot({
    context,
    memory: snapshot,
    turnId: input.turnId,
    ...(input.wakeSnapshot === undefined ? {} : { wakeSnapshot: input.wakeSnapshot }),
  });
  const roster = townRoster(context);
  const places = placesInContext(context);
  const nowAt = atOf(context);
  const nowLabel = atLabelOf(context);
  let nextJotSeq = snapshot.nextJotSeq;
  const remembered = new Map<string, string>();
  const dayLengthMsOf = (): number => {
    const clock = isObject(context.clock) ? context.clock : undefined;
    return typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
      ? clock.dayLengthMs
      : 86_400_000;
  };
  const dayLengthMs = dayLengthMsOf();
  const intentionsOn = context.intentionsVersion === RESIDENT_INTENTIONS_VERSION;
  const temperamentOn = temperamentOf(context) !== undefined;
  const intentions: Intention[] = [...snapshot.intentions];
  let nextIntentionSeq = snapshot.nextIntentionSeq;

  /** Asks the town for a reminder and says what came of it; the note stands either way. */
  const remind = async (
    when: string,
    text: string,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<string> => {
    const notSet = (why: string) =>
      `但提醒没设成：${why}。要到时候叫你，用 remember_note 重记一条，when 写成 明天 15:40 或 第 5 天 18:00`;
    try {
      const answer = await invoke(
        {
          name: 'schedule.remind',
          arguments: { atTime: when, text },
          requestId: newRequestId(connection),
        },
        connection,
      );
      const { ok, error, data } = isObject(answer) ? answer : {};
      if (ok === true) {
        const at = isObject(data) ? data.at : undefined;
        return `提醒设好了${typeof at === 'number' ? `：${timeText(at, dayLengthMs)}` : ''}`;
      }
      if (error === 'invalid-time') return notSet(`「${when}」看不出是哪天几点`);
      if (error === 'reminder-must-be-in-future') return notSet(`「${when}」已经过了`);
      if (error === 'reminder-limit') return '但提醒没设成：你等着的提醒已经满 100 条';
      return notSet('镇上没有收下');
    } catch {
      return notSet('镇上没有回话');
    }
  };

  const remember = async (
    args: Readonly<Record<string, unknown>>,
    connection: TownConnection,
    invoke: ResidentAgentInvoke,
  ): Promise<ResidentAgentToolOutcome> => {
    const temperamentInput = args.temperament;
    const hasTemperamentField = temperamentInput !== undefined;
    const hasIntentionField = args.intention !== undefined;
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
        args.intentionId ?? '',
        args.intention,
        args.horizon ?? '',
        args.status ?? '',
        args.about ?? '',
        args.when ?? '',
      ])}`;
      const prior = remembered.get(key);
      if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };
      const about = str(args.about);
      const time = str(args.when);
      const meant = about === undefined ? undefined : resolveAbout(about, roster, places).resolved;
      const result = applyIntentionCall({
        args: {
          text: str(args.intention),
          intentionId: str(args.intentionId),
          // The tool's schema lets through no other word for either.
          horizon: args.horizon as IntentionHorizon | undefined,
          status: args.status as IntentionStatus | undefined,
          // Seeing them, being there, or a request about it brings it back.
          cues: {
            ...(meant?.kind === 'person'
              ? { people: [meant.name!] }
              : meant?.kind === 'place'
                ? { place: meant.name! }
                : about === undefined
                  ? {}
                  : { opportunity: about }),
            ...(time === undefined ? {} : { time }),
          },
        },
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
      const reminder =
        result.changed && cueTime !== undefined && result.intention.status === 'active'
          ? await remind(
              cueTime,
              `${INTENTION_HORIZON_LABELS[result.intention.horizon]}：${result.intention.text}（${cueTime}）`,
              connection,
              invoke,
            )
          : undefined;
      const content = JSON.stringify({
        ok: true,
        message: '记下了',
        ref: result.intention.id,
        ...(reminder === undefined ? {} : { reminder }),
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
    const isGuess = args.stance === 'guess';
    const supersedesRaw = str(args.supersedes);
    const key = JSON.stringify([
      text,
      aboutRaw ?? '',
      whenRaw ?? '',
      turningPoint,
      isGuess,
      supersedesRaw ?? '',
    ]);
    const prior = remembered.get(key);
    if (prior !== undefined) return { capability: 'memory.remember', ok: true, content: prior };

    const resolved =
      aboutRaw === undefined
        ? { resolved: undefined, personIds: [], placeIds: [] }
        : resolveAbout(aboutRaw, roster, places);
    const provenance = isGuess ? 'guess' : provenanceOfOwnMemory(text);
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
      provenance,
      ...(nature === undefined ? {} : { nature }),
      ...(relatedSeqs.length === 0 ? {} : { relatedSeqs }),
      ...(turningPoint ? { turningPoint: true } : {}),
      ...(supersedes === undefined ? {} : { supersedes }),
    };
    appendMemoryEvent(input.directory, jot);

    const reminder =
      whenRaw === undefined ? undefined : await remind(whenRaw, text, connection, invoke);
    const content = JSON.stringify({
      ok: true,
      message: '记下了',
      ...(reminder === undefined ? {} : { reminder }),
    });
    remembered.set(key, content);
    return { capability: 'memory.remember', ok: true, content };
  };

  const recall = (args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome => {
    const query = str(args.query);
    const personRaw = str(args.person);
    const placeRaw = str(args.place);
    const aboutRaw = str(args.about);
    const provenanceRaw = str(args.provenance);
    const correctionRequested = query !== undefined && CORRECTION_QUERY_TEXT.test(query);
    const provenance = MEMORY_PROVENANCES.find((one) => one === provenanceRaw);
    if (provenanceRaw !== provenance)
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
      provenanceRaw === undefined;
    const overview = (browse || genericTimeQuery) && !correctionRequested;
    const textParts = overview ? [] : substantiveQueryWords;
    // Correction cues widen historical visibility (`correction: true`);
    // they are not subject keywords to AND/OR against record text.
    const queryTermsForGraph = correctionRequested
      ? textParts.filter((term) => !CORRECTION_QUERY_TEXT.test(term))
      : textParts;
    const offsetRaw = finiteNumber(args.offset);
    const asked =
      offsetRaw !== undefined && Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
    const limitRaw = finiteNumber(args.limit);
    const DEFAULT_GRAPH_PAGE = 5;
    const limit =
      limitRaw !== undefined && Number.isInteger(limitRaw) && limitRaw > 0
        ? limitRaw
        : DEFAULT_GRAPH_PAGE;
    // One graph query: nothing is fetched, merged or filtered afterwards here.
    const baseRequest: MemoryGraphQuery = {
      snapshot: graphSnapshot,
      lane: 'voluntary',
      ...(personRaw === undefined ? {} : { person: personRaw }),
      ...(placeRaw === undefined ? {} : { place: placeRaw }),
      ...(aboutRaw === undefined ? {} : { about: aboutRaw }),
      ...(queryTermsForGraph.length === 0
        ? {}
        : queryTermsForGraph.length === 1
          ? { text: queryTermsForGraph[0]! }
          : { terms: queryTermsForGraph }),
      ...(provenance === undefined ? {} : { provenance }),
      ...(correctionRequested ? { correction: true } : {}),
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
      const { provenance } = candidate;
      const fragmentMeta = sourceFragmentSupersession(snapshot, basis);
      const stale = staleNote({
        supersededBy: fragmentMeta?.supersededBy,
        revisedAt: fragmentMeta?.revisedAt,
        validUntil: candidate.validUntil,
        now: graphSnapshot.simTime,
        dayLengthMs,
      });
      return {
        ref: lookupRefOfBasis(basis, sourceKey.sourceId),
        sourceType: sourceKey.sourceType,
        sourceKey,
        role: candidate.role,
        nature: candidate.nature,
        summary: candidate.summary,
        text:
          candidate.intention?.text ??
          (detail.access === 'full'
            ? withOriginal(candidate.summary, detail.text)
            : candidate.summary),
        ...(candidate.intention === undefined
          ? {}
          : { horizon: candidate.intention.horizon, status: candidate.intention.status }),
        ...(fragmentMeta?.when === undefined ? {} : { when: fragmentMeta.when }),
        at: atLabel ?? timeText(candidate.occurredAt, dayLengthMs),
        occurredAt: candidate.occurredAt,
        learnedAt: candidate.learnedAt,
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

    // Memories are drawn together between wakes: a page one was told of may not be there any more.
    // Whoever turns past the end reads what there is now from its beginning.
    const next = queryMemoryGraph(graph, { ...baseRequest, offset: asked, limit });
    const pastTheEnd = asked > 0 && next.items.length === 0;
    const offset = pastTheEnd ? 0 : asked;
    const result = pastTheEnd ? queryMemoryGraph(graph, { ...baseRequest, offset, limit }) : next;
    const pageCandidates = result.items;
    const remaining = Math.max(0, result.remaining);
    const total = offset + pageCandidates.length + remaining;
    const graphNext = result.nextOffset;
    const nextOffset =
      remaining > 0 && pageCandidates.length > 0
        ? graphNext !== undefined && graphNext > offset
          ? graphNext
          : offset + pageCandidates.length
        : undefined;
    const items = pageCandidates.map(mapCandidate);
    const hint = overview ? RECALL_HINT : undefined;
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

  return {
    policy: RESIDENT_MEMORY_V2_VERSION,
    turnId: input.turnId,
    snapshot,
    remember,
    recall,
  };
}
