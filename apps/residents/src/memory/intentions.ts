/**
 * resident-intentions-v1: the pure intention state machine and cue matching.
 *
 * Intentions live in the resident's own memory log (`memory.jsonl`) beside jots and the four
 * consolidated blocks, and go through the same `remember`/`recall` session and dossier scene.
 * Four natural horizons (now/short/medium/long) are allowed to conflict; an intention may be
 * revised, shelved, resumed, achieved, marked failed or abandoned by the resident alone. Nothing
 * here chooses for the resident, scores an intention or auto-resolves a conflict.
 */
import { personCardsOf, standingOf } from '../residentAgentBrief';
import {
  INTENTION_HORIZONS,
  INTENTION_STATUSES,
  RESIDENT_INTENTIONS_VERSION,
  type Intention,
  type IntentionAction,
  type IntentionCues,
  type IntentionEvent,
  type IntentionHorizon,
  type IntentionStatus,
} from './workingMemory';

export const INTENTION_TEXT_CHARS = 120;

export const INTENTION_HORIZON_LABELS: Readonly<Record<IntentionHorizon, string>> = {
  now: '当下',
  short: '短期',
  medium: '中期',
  long: '长期',
};
export const INTENTION_STATUS_LABELS: Readonly<Record<IntentionStatus, string>> = {
  active: '进行中',
  shelved: '搁置',
  achieved: '已实现',
  failed: '未成',
  abandoned: '放弃',
};

const HORIZON_ALIASES: Readonly<Record<string, IntentionHorizon>> = {
  now: 'now',
  当下: 'now',
  now_: 'now',
  short: 'short',
  短期: 'short',
  medium: 'medium',
  中期: 'medium',
  long: 'long',
  长期: 'long',
};
const STATUS_ALIASES: Readonly<Record<string, IntentionStatus>> = {
  active: 'active',
  进行中: 'active',
  继续: 'active',
  shelved: 'shelved',
  搁置: 'shelved',
  achieved: 'achieved',
  已实现: 'achieved',
  done: 'achieved',
  failed: 'failed',
  未成: 'failed',
  失败: 'failed',
  abandoned: 'abandoned',
  放弃: 'abandoned',
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

export function parseIntentionHorizon(value: unknown): IntentionHorizon | undefined {
  if (typeof value !== 'string') return undefined;
  return HORIZON_ALIASES[value.trim().toLowerCase()];
}
export function parseIntentionStatus(value: unknown): IntentionStatus | undefined {
  if (typeof value !== 'string') return undefined;
  return STATUS_ALIASES[value.trim().toLowerCase()];
}

const clampIntentionText = (text: string): string => {
  const cleaned = text.trim().replace(/\s+/gu, ' ');
  const chars = [...cleaned];
  return chars.length <= INTENTION_TEXT_CHARS
    ? cleaned
    : chars.slice(0, INTENTION_TEXT_CHARS).join('');
};

const peopleTokens = (value: unknown): string[] | undefined => {
  if (value === undefined) return undefined;
  if (Array.isArray(value))
    return value
      .filter((item): item is string => typeof item === 'string')
      .flatMap((item) => item.split(/[,，;；、]+/u))
      .map((item) => item.trim())
      .filter(Boolean);
  if (typeof value === 'string')
    return value
      .split(/[,，;；、]+/u)
      .map((item) => item.trim())
      .filter(Boolean);
  return undefined;
};

export type IntentionCallInput = {
  readonly args: Readonly<Record<string, unknown>>;
  readonly existing: readonly Intention[];
  readonly nextSeq: number;
  readonly at: number;
  readonly atLabel?: string;
  readonly turnId: string;
};

export type IntentionCallResult =
  | {
      readonly ok: true;
      readonly event?: IntentionEvent;
      readonly intention: Intention;
      /** False when the call repeated exactly the current state (no event appended). */
      readonly changed: boolean;
    }
  | { readonly ok: false; readonly error: string };

function actionFor(previous: IntentionStatus | undefined, next: IntentionStatus): IntentionAction {
  if (previous === undefined) return 'set';
  if (previous === next) return 'revise';
  switch (next) {
    case 'shelved':
      return 'shelve';
    case 'active':
      return 'resume';
    case 'achieved':
      return 'achieve';
    case 'failed':
      return 'fail';
    case 'abandoned':
      return 'abandon';
  }
}

/** Apply one `remember { intention: … }` call to the local intention snapshot. Pure. */
export function applyIntentionCall(input: IntentionCallInput): IntentionCallResult {
  const args = input.args;
  const id = str(args.intentionId) ?? str(args.id);
  let previous = id === undefined ? undefined : input.existing.find((entry) => entry.id === id);
  if (id !== undefined && previous === undefined)
    return { ok: false, error: `intention: no intention with id ${id}` };
  const rawText = str(args.text) ?? str(args.intention);
  // Without an id, a status-only call with an exact existing sentence updates that intention
  // (so a resident who remembers its words can shelve or finish it without looking up the id).
  if (
    id === undefined &&
    previous === undefined &&
    args.status !== undefined &&
    rawText !== undefined
  ) {
    const text = clampIntentionText(rawText);
    const matches = input.existing.filter((entry) => entry.text === text);
    if (matches.length === 1) previous = matches[0];
  }
  if (
    id === undefined &&
    previous === undefined &&
    input.existing.some((entry) => entry.id === `I${input.nextSeq}`)
  )
    return { ok: false, error: 'intention: id allocation failed' };

  const text = rawText === undefined ? previous?.text : clampIntentionText(rawText);
  if (text === undefined || text === '')
    return { ok: false, error: 'intention: text is required for a new intention' };

  const horizonRaw = args.horizon;
  const horizon = horizonRaw === undefined ? previous?.horizon : parseIntentionHorizon(horizonRaw);
  if (horizon === undefined)
    return {
      ok: false,
      error: 'intention: horizon is now (当下), short (短期), medium (中期) or long (长期)',
    };

  const statusRaw = args.status;
  const status =
    statusRaw === undefined ? (previous?.status ?? 'active') : parseIntentionStatus(statusRaw);
  if (status === undefined)
    return {
      ok: false,
      error: 'intention: status is active, shelved, achieved, failed or abandoned',
    };

  const cueArgs = isObject(args.cues) ? { ...args.cues, ...args } : args;
  const hasCueFields = ['cuePeople', 'cuePlace', 'cueOpportunity', 'cueTime'].some((key) =>
    Object.hasOwn(cueArgs, key),
  );
  const cues: IntentionCues = {};
  const existingCues = previous?.cues ?? {};
  const people =
    hasCueFields && Object.hasOwn(cueArgs, 'cuePeople')
      ? peopleTokens(cueArgs.cuePeople)
      : existingCues.people;
  if (people !== undefined && people.length > 0)
    Object.assign(cues, { people: [...new Set(people)] });
  const cuePlace =
    hasCueFields && Object.hasOwn(cueArgs, 'cuePlace') ? str(cueArgs.cuePlace) : existingCues.place;
  if (cuePlace !== undefined) Object.assign(cues, { place: cuePlace });
  const cueOpportunity =
    hasCueFields && Object.hasOwn(cueArgs, 'cueOpportunity')
      ? str(cueArgs.cueOpportunity)
      : existingCues.opportunity;
  if (cueOpportunity !== undefined) Object.assign(cues, { opportunity: cueOpportunity });
  const cueTime =
    hasCueFields && Object.hasOwn(cueArgs, 'cueTime') ? str(cueArgs.cueTime) : existingCues.time;
  if (cueTime !== undefined) Object.assign(cues, { time: cueTime });

  const seq = previous?.seq ?? input.nextSeq;
  // A revision that changes nothing returns the stable snapshot without a duplicate event.
  if (previous !== undefined) {
    const same =
      previous.text === text &&
      previous.horizon === horizon &&
      previous.status === status &&
      JSON.stringify(previous.cues ?? {}) === JSON.stringify(cues);
    if (same) return { ok: true, intention: previous, changed: false };
  }

  const intention: Intention = {
    id: previous?.id ?? `I${seq}`,
    seq,
    text,
    horizon,
    status,
    ...(Object.keys(cues).length === 0 ? {} : { cues }),
    createdAt: previous?.createdAt ?? input.at,
    updatedAt: input.at,
  };
  return {
    ok: true,
    changed: true,
    intention,
    event: {
      type: 'intention',
      turnId: input.turnId,
      at: input.at,
      ...(input.atLabel === undefined ? {} : { atLabel: input.atLabel }),
      action: actionFor(previous?.status, status),
      intention,
    },
  };
}

/** Validate a resident's temperament revision (natural-language wording, one dimension). */
export function parseIntentionTemperament(value: unknown):
  | {
      readonly dimension: 'risk' | 'curiosity' | 'material' | 'competition';
      readonly wording: string;
    }
  | { readonly error: string } {
  if (!isObject(value)) return { error: 'temperament: dimension and wording are required' };
  const dimension =
    typeof value.dimension === 'string' &&
    ['risk', 'curiosity', 'material', 'competition'].includes(value.dimension)
      ? (value.dimension as 'risk' | 'curiosity' | 'material' | 'competition')
      : undefined;
  const wordingRaw = str(value.wording);
  if (dimension === undefined)
    return { error: 'temperament: dimension is risk, curiosity, material or competition' };
  if (wordingRaw === undefined)
    return { error: 'temperament: wording is required (one gentle sentence in your own words)' };
  const wording = clampIntentionText(wordingRaw);
  return { dimension, wording };
}

const normalize = (text: string): string => text.trim().toLowerCase();
const looseMatch = (a: string, b: string): boolean => {
  if (a === '' || b === '') return false;
  if (a === b) return true;
  return (a.length >= 2 && b.includes(a)) || (b.length >= 2 && a.includes(b));
};

function collectStrings(value: unknown, into: string[]): void {
  if (typeof value === 'string') {
    into.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into);
    return;
  }
  if (isObject(value)) for (const item of Object.values(value)) collectStrings(item, into);
}

function currentPeople(context: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [];
  for (const card of personCardsOf(context)) {
    out.push(card.id);
    out.push(card.name);
  }
  const nearby = isObject(context.nearbyPeople) ? context.nearbyPeople.items : undefined;
  if (Array.isArray(nearby))
    for (const person of nearby.filter(isObject)) {
      if (typeof person.id === 'string') out.push(person.id);
      if (typeof person.name === 'string') out.push(person.name);
    }
  const inbox = isObject(context.inbox) ? context.inbox.items : undefined;
  if (Array.isArray(inbox))
    for (const message of inbox.filter(isObject))
      if (typeof message.senderId === 'string') out.push(message.senderId);
  // The standing roster lists everyone the resident knows, not who is present now: a person cue
  // is "seeing them" (cards this wake brought, people here, or a message from them), not the
  // permanent household/acquaintance list.
  return out.map(normalize).filter((text) => text !== '');
}

function currentPlaces(context: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [];
  const addPlace = (place: unknown) => {
    if (!isObject(place)) return;
    if (typeof place.id === 'string') out.push(place.id);
    if (typeof place.name === 'string') out.push(place.name);
  };
  const standing = standingOf(context);
  if (standing !== undefined) addPlace(standing.place);
  const action = isObject(context.action) ? context.action : undefined;
  if (action !== undefined && isObject(action.travel)) {
    const travel = action.travel;
    if (typeof travel.toLocationId === 'string') out.push(travel.toLocationId);
    if (typeof travel.destinationId === 'string') out.push(travel.destinationId);
    if (typeof travel.toLocationName === 'string') out.push(travel.toLocationName);
  }
  if (isObject(context.place)) addPlace(context.place);
  if (typeof context.placeId === 'string') out.push(context.placeId);
  if (typeof context.placeName === 'string') out.push(context.placeName);
  const appointments = isObject(context.appointments) ? context.appointments.items : undefined;
  if (Array.isArray(appointments))
    for (const item of appointments.filter(isObject)) {
      if (typeof item.placeId === 'string') out.push(item.placeId);
      if (typeof item.placeName === 'string') out.push(item.placeName);
    }
  return out.map(normalize).filter((text) => text !== '');
}

function currentOpportunityText(context: Readonly<Record<string, unknown>>): string {
  const pieces: string[] = [];
  const collectLines = (value: unknown) => {
    if (!isObject(value)) return;
    if (Array.isArray(value.lines)) collectStrings(value.lines, pieces);
  };
  collectLines(context.placeMenu);
  collectLines(context.pendingRequests);
  const reminders = Array.isArray(context.reminders) ? context.reminders : [];
  for (const reminder of reminders.filter(isObject))
    if (reminder.done !== true) collectStrings(reminder.text, pieces);
  return normalize(pieces.join('\n'));
}

function currentTimeText(context: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [];
  const clock = isObject(context.clock) ? context.clock : undefined;
  if (typeof clock?.now === 'string') out.push(clock.now);
  const standing = standingOf(context);
  if (standing !== undefined && typeof standing.now === 'string') out.push(standing.now);
  const now =
    typeof context.simulationTime === 'number'
      ? context.simulationTime
      : typeof clock?.nowMs === 'number'
        ? clock.nowMs
        : undefined;
  const reminders = Array.isArray(context.reminders) ? context.reminders : [];
  for (const reminder of reminders.filter(isObject)) {
    if (reminder.done === true || typeof reminder.text !== 'string') continue;
    // A pending reminder only counts as a time cue once its moment has arrived (clock.now text
    // above covers the current moment even when no reminder was set).
    if (typeof reminder.at === 'number' && now !== undefined && reminder.at > now) continue;
    out.push(reminder.text);
  }
  return out.map(normalize).filter((text) => text !== '');
}

export type TriggeredIntention = {
  readonly intention: Intention;
  readonly reason: string;
};

/**
 * The active intentions whose cues match this wake's facts. Only cue-bearing active intentions
 * are considered; an intention with no cue stays in memory for `recall` and is never listed by
 * default. Shelved, achieved, failed and abandoned intentions never surface on their own.
 */
export function triggeredIntentions(
  intentions: readonly Intention[] | undefined,
  context: Readonly<Record<string, unknown>>,
): TriggeredIntention[] {
  if (intentions === undefined || intentions.length === 0) return [];
  if (context.intentionsVersion !== RESIDENT_INTENTIONS_VERSION) return [];
  const people = currentPeople(context);
  const places = currentPlaces(context);
  const opportunityText = currentOpportunityText(context);
  const timeTexts = currentTimeText(context);
  const triggered: TriggeredIntention[] = [];
  for (const intention of intentions) {
    if (intention.status !== 'active' || intention.cues === undefined) continue;
    const cues = intention.cues;
    const personCue = cues.people?.find((token) => {
      const needle = normalize(token);
      return people.some((present) => looseMatch(present, needle));
    });
    if (personCue !== undefined) {
      triggered.push({ intention, reason: `见到${personCue}` });
      continue;
    }
    if (cues.place !== undefined) {
      const needle = normalize(cues.place);
      const present = places.find((place) => looseMatch(place, needle));
      if (present !== undefined) {
        triggered.push({ intention, reason: `到了${cues.place}` });
        continue;
      }
    }
    if (cues.opportunity !== undefined) {
      const needle = normalize(cues.opportunity);
      if (needle !== '' && opportunityText.includes(needle)) {
        triggered.push({ intention, reason: `有机会：${cues.opportunity}` });
        continue;
      }
    }
    if (cues.time !== undefined) {
      const needle = normalize(cues.time);
      const textNeedle = normalize(intention.text);
      if (
        needle !== '' &&
        timeTexts.some(
          (text) => text.includes(needle) || (textNeedle !== '' && text.includes(textNeedle)),
        )
      ) {
        triggered.push({ intention, reason: '时间到了' });
      }
    }
  }
  return triggered;
}

export function intentionLine(entry: TriggeredIntention): string {
  const { intention, reason } = entry;
  return `${INTENTION_HORIZON_LABELS[intention.horizon]}：${intention.text}（${reason}）`;
}

export function intentionStatusLine(intention: Intention): string {
  return `${INTENTION_HORIZON_LABELS[intention.horizon]}·${INTENTION_STATUS_LABELS[intention.status]}：${intention.text}`;
}

export { INTENTION_HORIZONS, INTENTION_STATUSES };
