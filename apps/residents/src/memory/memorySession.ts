import { randomUUID } from 'node:crypto';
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
}): ResidentMemorySession {
  // Freeze both the context-derived rosters and the memory at wake start: nothing written during
  // this wake changes what this wake sees.
  const context = input.context;
  const snapshot = input.memory;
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

  const recall = (args: Readonly<Record<string, unknown>>): ResidentAgentToolOutcome => {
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
