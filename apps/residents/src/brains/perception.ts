import type { ChatMessage } from '@aivilization/llm';

/**
 * What a brain knows: only the conversation it was sent, exactly as an LLM resident would. No
 * world state, journal or runtime is read here. A brain perceives its own state through the same
 * tool a resident uses (`city_observe {"view":"self"}`) and harvests the IDs, names and numbers
 * the conversation has shown it, by the JSON keys they appeared under.
 */

export type SelfState = {
  readonly actorId: string;
  readonly cash: number;
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly job: string | null;
  readonly locationId?: string;
  readonly residenceLocationId?: string;
};

/** The position of the current request inside its wake. */
export type WakePosition =
  /** A closing prompt (conversation full, wake ended, notebook-only step): reply with text. */
  | { readonly kind: 'closing' }
  | {
      readonly kind: 'step';
      /** Index of the user message that opened this wake. */
      readonly wakeAt: number;
      /** Replies already given in this wake. */
      readonly step: number;
    };

const CLOSING_PREFIXES = ['CONVERSATION FULL', 'CONVERSATION CLOSING', 'WAKE ENDED'];

export function wakePosition(messages: readonly ChatMessage[]): WakePosition {
  const last = messages.at(-1);
  if (
    last?.role === 'user' &&
    CLOSING_PREFIXES.some((prefix) => last.content.trimStart().startsWith(prefix))
  )
    return { kind: 'closing' };
  let wakeAt = -1;
  for (let index = messages.length - 1; index >= 0; index--)
    if (messages[index]!.role === 'user') {
      wakeAt = index;
      break;
    }
  const step = messages.slice(wakeAt + 1).filter((message) => message.role === 'assistant').length;
  return { kind: 'step', wakeAt, step };
}

const textOf = (message: ChatMessage): string =>
  message.role === 'assistant' ? '' : (message.content ?? '');

/** A tool result's JSON (`{ok, data, ...}`), or undefined when it is not JSON. */
export function toolResult(
  message: ChatMessage | undefined,
): { readonly ok: boolean; readonly data?: unknown; readonly error?: string } | undefined {
  if (message?.role !== 'tool') return undefined;
  try {
    const value: unknown = JSON.parse(message.content);
    if (value === null || typeof value !== 'object') return undefined;
    const record = value as Record<string, unknown>;
    return {
      ok: record.ok === true,
      ...(record.data === undefined ? {} : { data: record.data }),
      ...(typeof record.error === 'string' ? { error: record.error } : {}),
    };
  } catch {
    return { ok: false };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const num = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const MONEY_TEXT =
  /^\s*[¥￥]?\s*(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:元钱|元|块|人民币|yuan|CNY)?\s*(?:整)?\s*$/iu;

/**
 * A number or a `human-units-v1` money text ("44515.65 元", "¥1,200") as a number. Gen2 tool
 * results show money as text; gen1 keeps numbers.
 */
export function moneyAmount(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const match = MONEY_TEXT.exec(value);
  if (match === null) return undefined;
  const amount = Number(match[1]!.replace(/,/gu, ''));
  return Number.isFinite(amount) ? amount : undefined;
}

/** The newest self observation in the conversation (`city_observe {"view":"self"}`'s data). */
export function latestSelf(messages: readonly ChatMessage[]): SelfState | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const result = toolResult(messages[index]);
    const data = result?.data;
    if (!isRecord(data) || !isRecord(data.physiology)) continue;
    const cash = moneyAmount(data.balance);
    if (typeof data.agentId !== 'string' || cash === undefined) continue;
    const physiology = data.physiology;
    const inventory = isRecord(data.inventory)
      ? Object.fromEntries(
          Object.entries(data.inventory).filter(
            (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
          ),
        )
      : {};
    return {
      actorId: data.agentId,
      cash,
      energy: num(physiology.energy, 100),
      satiety: num(physiology.satiety, 100),
      health: num(physiology.health, 100),
      inventory,
      job: typeof data.job === 'string' ? data.job : null,
      ...(typeof data.locationId === 'string' ? { locationId: data.locationId } : {}),
      ...(typeof data.residenceLocationId === 'string'
        ? { residenceLocationId: data.residenceLocationId }
        : {}),
    };
  }
  return undefined;
}

/** The newest simulated instant the conversation names. */
export function latestTime(messages: readonly ChatMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    const text = textOf(messages[index]!);
    const match =
      /"simulationTime":(\d+)/u.exec(text) ?? /simulationTime[^\d]{0,3}(\d+)/u.exec(text);
    if (match !== null) return Number(match[1]);
  }
  return 0;
}

/**
 * Values the conversation has shown under each JSON key (`"recipientId":"…"`, `"commodity":"…"`),
 * newest last, capped per key, plus the goods named as keys of an `inventory` object. A brain
 * draws IDs from here: what it has seen, nothing more.
 */
export type ValuePools = ReadonlyMap<string, readonly string[]>;

const POOL_CAP = 64;
const STRING_FIELD = /"([A-Za-z][A-Za-z0-9]{0,40})":"([^"\\]{1,96})"/gu;
const STRING_LIST = /"([A-Za-z][A-Za-z0-9]{0,40}Ids)":\[((?:"[^"\\]{1,96}",?){1,32})\]/gu;
const INVENTORY = /"inventory":\{([^{}]{0,4000})\}/gu;
const INVENTORY_KEY = /"([^"\\]{1,40})":-?\d/gu;

function addTo(pools: Map<string, string[]>, key: string, value: string) {
  const list = pools.get(key);
  if (list === undefined) {
    pools.set(key, [value]);
    return;
  }
  const at = list.indexOf(value);
  if (at >= 0) list.splice(at, 1);
  list.push(value);
  if (list.length > POOL_CAP) list.shift();
}

/** Harvest one message's text into the pools. */
export function harvestInto(pools: Map<string, string[]>, text: string): void {
  for (const match of text.matchAll(STRING_FIELD)) addTo(pools, match[1]!, match[2]!);
  for (const match of text.matchAll(STRING_LIST)) {
    const single = match[1]!.slice(0, -1);
    for (const item of match[2]!.matchAll(/"([^"\\]{1,96})"/gu)) addTo(pools, single, item[1]!);
  }
  for (const match of text.matchAll(INVENTORY))
    for (const key of match[1]!.matchAll(INVENTORY_KEY)) addTo(pools, 'commodity', key[1]!);
}

/**
 * Pools for a conversation, harvested incrementally: requests of one conversation arrive in order,
 * each repeating the earlier messages, so only the new messages are read.
 */
export class PoolCache {
  private readonly entries = new Map<
    string,
    { readonly opening: string; seen: number; pools: Map<string, string[]> }
  >();
  pools(key: string, messages: readonly ChatMessage[]): ValuePools {
    const opening = messages[1] === undefined ? '' : textOf(messages[1]).slice(0, 256);
    let entry = this.entries.get(key);
    if (entry === undefined || entry.opening !== opening || entry.seen > messages.length) {
      entry = { opening, seen: 0, pools: new Map() };
      this.entries.set(key, entry);
    }
    for (let index = entry.seen; index < messages.length; index++)
      harvestInto(entry.pools, textOf(messages[index]!));
    entry.seen = messages.length;
    return entry.pools;
  }
}
