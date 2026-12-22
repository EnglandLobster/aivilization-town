import { appendFileSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '@aivilization/llm';
import { heldRecordSources, type HeldCall } from '../conversationRecords';
import { personCardsOf, standingOf } from '../residentAgentBrief';
import { RESIDENT_FEEDBACK_TOOL_NAME } from '../residentFeedback';
import {
  AI_NATIVE_MUTATING_TOOLS,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_NAMES,
} from '../residentAgentToolsAiNative';
import {
  dailyIncomeOf,
  EPISODE_TEXT_CHARS,
  episodeWeight,
  type Episode,
  type MemoryEvent,
  namedPairs,
  projectWorkingMemory,
  type WorkingMemory,
} from './workingMemory';
import { detectNature, provenanceOfOwnMemory } from './provenance';
import { peerFactsOfContext } from './peerFacts';

/**
 * The memory log of one resident (`<resident directory>/memory.jsonl`, memory-continuity-v1): one
 * JSON event per line, appended and flushed, never rewritten. The working memory is a pure
 * projection of it (`projectWorkingMemory`). A torn last line (a crash mid-append) is skipped and
 * reported; like the conversation file, the log is the resident's private record, never a town fact.
 */
export function memoryLogPath(directory: string) {
  return join(directory, 'memory.jsonl');
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Parse memory-log lines into valid events; a torn line is skipped and counted. */
export function parseMemoryLines(lines: readonly string[]): {
  readonly events: MemoryEvent[];
  readonly skipped: number;
} {
  const events: MemoryEvent[] = [];
  let skipped = 0;
  for (const line of lines) {
    if (line.trim() === '') continue;
    try {
      const value: unknown = JSON.parse(line);
      if (
        isObject(value) &&
        (value.type === 'episode' ||
          value.type === 'checkpoint' ||
          value.type === 'jot' ||
          value.type === 'consolidation' ||
          value.type === 'intention' ||
          value.type === 'temperament')
      )
        events.push(value as MemoryEvent);
      else skipped++;
    } catch {
      skipped++;
    }
  }
  return { events, skipped };
}

export function readMemoryLog(directory: string): {
  readonly events: MemoryEvent[];
  readonly skipped: number;
} {
  let text: string;
  try {
    text = readFileSync(memoryLogPath(directory), 'utf8');
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === 'ENOENT') return { events: [], skipped: 0 };
    throw caught;
  }
  return parseMemoryLines(text.split('\n'));
}

export function loadWorkingMemory(directory: string): WorkingMemory {
  return projectWorkingMemory(readMemoryLog(directory).events);
}

export function appendMemoryEvent(directory: string, event: MemoryEvent): void {
  mkdirSync(directory, { recursive: true });
  const path = memoryLogPath(directory);
  appendFileSync(path, `${JSON.stringify(event)}\n`, { mode: 0o600 });
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** The people a context names (household, acquaintances, cards, people here, senders), by id. */
export function knownPeople(context: Readonly<Record<string, unknown>>): Map<string, string> {
  const names = new Map<string, string>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id === 'string' && id !== '')
      names.set(id, typeof name === 'string' && name !== '' ? name : (names.get(id) ?? id));
  };
  const standing = standingOf(context);
  for (const person of [...(standing?.household ?? []), ...(standing?.acquaintances ?? [])])
    add(person.id, person.name);
  for (const card of personCardsOf(context)) add(card.id, card.name);
  const nearby = isObject(context.nearbyPeople) ? context.nearbyPeople.items : undefined;
  if (Array.isArray(nearby))
    for (const person of nearby.filter(isObject)) add(person.id, person.name);
  const inbox = isObject(context.inbox) ? context.inbox.items : undefined;
  if (Array.isArray(inbox))
    for (const message of inbox.filter(isObject)) add(message.senderId, undefined);
  const peerFacts = peerFactsOfContext(context);
  if (peerFacts !== undefined) for (const peer of peerFacts.peers) add(peer.peerId, peer.peerName);
  return names;
}

/**
 * Everyone this wake's context names, id → name: `knownPeople`, and every "名字（ID）" the town's
 * lines write (the stakes ledger, the requests waiting, menus), which name people no card shows.
 */
export function townRoster(context: Readonly<Record<string, unknown>>): Map<string, string> {
  const roster = knownPeople(context);
  // The pattern takes the whole Han run before the bracket ("你欠郭丽娟（g2-r33）"); the name is
  // what every run written for that id ends with.
  const runs = new Map<string, string[]>();
  for (const text of stringsIn(context))
    for (const { name, id } of namedPairs(text)) runs.set(id, [...(runs.get(id) ?? []), name]);
  for (const [id, written] of runs) {
    if (roster.has(id) && roster.get(id) !== id) continue;
    let name = written[0]!;
    for (const run of written) while (!run.endsWith(name)) name = name.slice(1);
    if (name.length >= 2) roster.set(id, name);
  }
  return roster;
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/** Strings anywhere in a value, for finding the people a call addressed. */
function stringsIn(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, into);
  else if (isObject(value)) for (const item of Object.values(value)) stringsIn(item, into);
  return into;
}
/** The main arguments of an act, short: scalars only, long text cut. */
function brief(args: unknown): string {
  if (!isObject(args)) return '';
  return Object.entries(args)
    .filter(([key, value]) => key !== 'expectedRevision' && value !== null && value !== undefined)
    .map(([key, value]) => {
      const text =
        typeof value === 'string'
          ? value
          : Array.isArray(value) && value.every((item) => typeof item !== 'object')
            ? value.join(',')
            : typeof value === 'number' || typeof value === 'boolean'
              ? String(value)
              : '…';
      return `${key}=${text.length > 60 ? `${text.slice(0, 59)}…` : text}`;
    })
    .join(' ')
    .slice(0, 200);
}
/** Prefixes that mark a tool receipt as failed or never executed. */
const REJECTED_OR_NOT_RUN_PREFIXES = [
  'Error [',
  '<system-reminder>Tool not executed',
  '没有执行。',
  '本批未执行，见同批回执。',
] as const;

const isAcceptedPlainReceipt = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (trimmed === '') return false;
  return !REJECTED_OR_NOT_RUN_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
};

/** Priority order for primary entity/document IDs in plain-text receipts (`snake_case` first, `camelCase` fallback). */
const RETURNED_ID_PRIORITY: readonly string[] = [
  'id',
  'order_id',
  'orderId',
  'enterprise_id',
  'enterpriseId',
  'agreement_id',
  'agreementId',
  'case_id',
  'caseId',
  'notice_id',
  'noticeId',
  'contract_id',
  'contractId',
  'loan_id',
  'loanId',
  'lien_id',
  'lienId',
  'document_id',
  'documentId',
  'post_id',
  'postId',
  'message_id',
  'messageId',
  'bill_id',
  'billId',
  'proposal_id',
  'proposalId',
  'listing_id',
  'listingId',
  'offer_id',
  'offerId',
  'claim_id',
  'claimId',
  'job_id',
  'jobId',
  'habit_id',
  'habitId',
  'parcel_id',
  'parcelId',
  'place_id',
  'placeId',
  'thread_id',
  'threadId',
  'group_id',
  'groupId',
  'event_id',
  'eventId',
];
const IGNORED_ID_KEYS = new Set([
  'actor_id',
  'actorId',
  'viewer_id',
  'viewerId',
  'request_id',
  'requestId',
]);

/** Extract the primary entity/document ID from a plain-text `key=value` tool receipt. */
function returnedIdFromText(raw: string): string | undefined {
  const cleaned = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gu, '')
    .replace(/<system>[\s\S]*?<\/system>/gu, '');
  const kv = new Map<string, string>();
  for (const match of cleaned.matchAll(/([a-zA-Z][a-zA-Z0-9_]*)=([^\s|,;()[\]{}]+)/gu)) {
    const key = match[1]!;
    const value = match[2]!.replace(/^[`"']+|[`"'.。，；,;]+$/gu, '').trim();
    if (value !== '' && !kv.has(key)) kv.set(key, value);
  }
  for (const key of RETURNED_ID_PRIORITY) {
    const value = kv.get(key);
    if (value !== undefined) return value;
  }
  for (const [key, value] of kv) {
    if (/(?:_id|Id)$/u.test(key) && !IGNORED_ID_KEYS.has(key)) return value;
  }
  return undefined;
}

/** The id an accepted call returned (`data.id`, or the id of its first committed event). */
function returnedId(data: unknown): string | undefined {
  if (!isObject(data)) return undefined;
  if (typeof data.id === 'string') return data.id;
  if (isObject(data.result)) {
    const nested = returnedId(data.result);
    if (nested !== undefined) return nested;
  }
  for (const value of Object.values(data))
    if (isObject(value) && typeof value.id === 'string') return value.id;
  return undefined;
}

/** Not acts: the wait (its summary is the handoff), the notebook and the v2 memory tools. */
const NOT_ACTS = /^(schedule\.wait|cognition\.|memory\.)/u;
/**
 * The capability a call ran and whether it changes something.
 */
function capabilityOf(call: {
  readonly name: string;
}): { readonly name: string; readonly mutates: boolean } | undefined {
  // Debug-phase local feedback box never becomes a resident experience/act.
  if (
    call.name === RESIDENT_FEEDBACK_TOOL_NAME ||
    call.name === AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME
  )
    return undefined;
  if (AI_NATIVE_TOOL_NAMES.has(call.name)) {
    if (call.name === 'remember_note' || call.name === 'recall_memory')
      return { name: `memory.${call.name}`, mutates: false };
    if (call.name === 'wait_until') return { name: 'schedule.wait', mutates: false };
    return {
      name: `ai.${call.name}`,
      mutates: AI_NATIVE_MUTATING_TOOLS.has(call.name),
    };
  }
  return undefined;
}

/** Readable place names this wake's context mentions (standing, travel, appointments). */
export function contextPlaceNames(context: Readonly<Record<string, unknown>>): string[] {
  const names = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') names.add(value.trim());
  };
  const standing = isObject(context.standing) ? context.standing : undefined;
  for (const key of ['place', 'residence'] as const) {
    const place = standing !== undefined && isObject(standing[key]) ? standing[key] : undefined;
    if (place !== undefined) {
      add(place.name);
      add(place.id);
    }
  }
  const action = isObject(context.action) ? context.action : undefined;
  const travel = action !== undefined && isObject(action.travel) ? action.travel : undefined;
  if (travel !== undefined) {
    add(travel.toLocationName);
    add(travel.toLocationId);
    add(travel.destinationId);
  }
  const place = isObject(context.place) ? context.place : undefined;
  if (place !== undefined) {
    add(place.name);
    add(place.id);
  }
  add(context.placeName);
  add(context.placeId);
  const appointments = isObject(context.appointments) ? context.appointments.items : undefined;
  if (Array.isArray(appointments))
    for (const item of appointments.filter(isObject)) {
      add(item.placeName);
      add(item.placeId);
    }
  return [...names];
}

/**
 * The episode of one wake, from its own messages (`wake`, the wake's part of the conversation or
 * request) and what it handed off. Acts are the calls the town accepted that change something,
 * in order, at most ten; reads are left out (they are in the archive by their sources).
 */
export function episodeOf(input: {
  readonly seq: number;
  readonly turnId: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly end: string;
  readonly handoff: string;
  readonly wake: readonly ChatMessage[];
  /** This wake's held calls, with `message` indices into `wake`. */
  readonly heldCalls: readonly HeldCall[];
  readonly tier: Episode['tier'];
  /** resident-memory-v2: record provenance, nature and place cues on the episode. */
  readonly enrich?: boolean;
}): Episode {
  const { context, wake } = input;
  const known = townRoster(context);
  const people = new Set<string>();
  // Only explicit evidence creates an episode-person relation: names the resident wrote in the
  // handoff (unique among the names seen this wake; duplicate names stay ambiguous and are not
  // guessed) and ids explicitly passed in accepted tool arguments/receipts below. The whole wake's
  // context person cards or town roster never imply that every segment involved everyone.
  const handoff = input.handoff.trim().slice(0, EPISODE_TEXT_CHARS);
  const idsByName = new Map<string, string[]>();
  for (const [id, name] of known) {
    if (name === id || name.length < 2) continue;
    idsByName.set(name, [...(idsByName.get(name) ?? []), id]);
  }
  for (const [name, ids] of idsByName)
    if (ids.length === 1 && handoff.includes(name)) people.add(ids[0]!);
  const answers = new Map<string, string>();
  for (const message of wake)
    if (message.role === 'tool') answers.set(message.toolCallId, message.content ?? '');
  const acts: string[] = [];
  for (const message of wake) {
    if (message.role !== 'assistant') continue;
    for (const call of message.toolCalls ?? []) {
      const capability = capabilityOf(call);
      const rawAnswer = answers.get(call.id) ?? '';
      const answer = parsed(rawAnswer);
      const ok = isAcceptedPlainReceipt(rawAnswer);
      if (!capability?.mutates || !ok) continue;
      const args = parsed(call.arguments);
      for (const text of stringsIn(args)) if (known.has(text)) people.add(text);
      if (NOT_ACTS.test(capability.name)) continue;
      if (acts.length >= 10) continue;
      const id = isObject(answer) ? returnedId(answer.data) : returnedIdFromText(rawAnswer);
      const name = call.name;
      const shown = brief(args);
      acts.push(`${name}${shown === '' ? '' : ` ${shown}`}${id === undefined ? '' : ` → ${id}`}`);
    }
  }
  const clock = isObject(context.clock) ? context.clock : undefined;
  const actorId = isObject(context.identity) ? context.identity.id : undefined;
  if (typeof actorId === 'string') people.delete(actorId);
  const names = Object.fromEntries(
    [...people].sort().flatMap((id) => {
      const name = known.get(id);
      return name === undefined || name === id ? [] : [[id, name] as const];
    }),
  );
  return {
    type: 'episode',
    seq: input.seq,
    turnId: input.turnId,
    at: typeof context.simulationTime === 'number' ? context.simulationTime : 0,
    ...(typeof clock?.now === 'string' ? { atLabel: clock.now } : {}),
    end: input.end,
    text: handoff,
    acts,
    people: [...people].sort(),
    ...(Object.keys(names).length === 0 ? {} : { names }),
    sources: [...heldRecordSources(wake, input.heldCalls)].slice(0, 12),
    tier: input.tier,
    weight: episodeWeight({ acts, text: handoff, weight: undefined }, dailyIncomeOf(context)),
    ...(input.enrich === true
      ? (() => {
          const provenance = provenanceOfOwnMemory(handoff);
          const nature = detectNature(handoff, acts);
          const places = contextPlaceNames(context).slice(0, 6);
          return {
            provenance,
            ...(nature === undefined ? {} : { nature }),
            ...(places.length === 0 ? {} : { places }),
          };
        })()
      : {}),
  };
}

/** Whether a wake went to sleep: an accepted sleep, or a body intent that sleeps. */
export function wentToSleep(wake: readonly ChatMessage[]): boolean {
  const accepted = new Set<string>();
  for (const message of wake) {
    if (message.role !== 'tool') continue;
    const raw = message.content ?? '';
    const jsonOk = (parsed(raw) as { ok?: unknown } | undefined)?.ok === true;
    const plainOk = isAcceptedPlainReceipt(raw) && !raw.trimStart().startsWith('{');
    if (jsonOk || plainOk) accepted.add(message.toolCallId);
  }
  return wake.some(
    (message) =>
      message.role === 'assistant' &&
      (message.toolCalls ?? []).some((call) => {
        if (!accepted.has(call.id)) return false;
        const ai = capabilityOf(call);
        if (ai?.name === 'ai.sleep_or_rest' || ai?.name === 'ai.manage_habit') {
          const args = parsed(call.arguments);
          if (isObject(args)) {
            if (ai.name === 'ai.sleep_or_rest' && args.action === 'sleep') return true;
            if (ai.name === 'ai.manage_habit' && args.action === 'set' && args.kind === 'sleep')
              return true;
          }
        }
        return false;
      }),
  );
}

const WAKE_PREFIX = 'WAKE: ';
const cut = (text: string, chars: number) =>
  text.length > chars ? `${text.slice(0, chars)}…（截短）` : text;

/**
 * Large tier: the last wakes of a conversation as text, nearly verbatim (the resident's own words
 * whole, calls with their arguments, results cut), newest wakes first until `tokens`, then printed
 * oldest first. Messages of the closing (the notebook step and the fold request) are left out.
 */
export function recentTranscript(
  messages: readonly ChatMessage[],
  tokens: number,
  estimate: (text: string) => number,
): string {
  const wakes: ChatMessage[][] = [];
  let current: ChatMessage[] | undefined;
  for (const [index, message] of messages.entries()) {
    if (message.role === 'system') continue;
    if (message.role === 'user') {
      const content = message.content ?? '';
      if (index <= 1 || content.startsWith(WAKE_PREFIX)) {
        current = [message];
        wakes.push(current);
      }
      // Notes inside a wake (a limit, the closing) are not the resident's experience.
      continue;
    }
    current?.push(message);
  }
  const rendered = wakes.map((wake) => {
    const [opening, ...rest] = wake;
    const first = (opening?.content ?? '').split('\n', 1)[0] ?? '';
    const lines = [
      `— ${first.startsWith(WAKE_PREFIX) ? first.slice(WAKE_PREFIX.length) : '这段对话开头的醒来'}`,
    ];
    const feedbackCallIds = new Set<string>();
    for (const message of rest) {
      if (message.role === 'assistant') {
        const text = message.content?.trim();
        if (text) lines.push(`我：${cut(text, 1_200)}`);
        for (const call of message.toolCalls ?? []) {
          if (call.name === RESIDENT_FEEDBACK_TOOL_NAME) {
            feedbackCallIds.add(call.id);
            continue;
          }
          lines.push(`我调用 ${call.name} ${cut(call.arguments, 300)}`);
        }
      } else if (message.role === 'tool') {
        if (feedbackCallIds.has(message.toolCallId)) continue;
        lines.push(`  结果：${cut(message.content ?? '', 400)}`);
      }
    }
    return lines.join('\n');
  });
  const kept: string[] = [];
  let used = 0;
  for (const text of [...rendered].reverse()) {
    const cost = estimate(text) + 1;
    if (used + cost > tokens) break;
    kept.unshift(text);
    used += cost;
  }
  return kept.join('\n');
}
