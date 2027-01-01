import type { ChatMessage } from '@aivilization/llm';
import { HANDOFF_ONLY } from '../residentAgentWake';
import { poolOf } from './actionSpace';

/**
 * What a brain knows: only the conversation it was sent, exactly as an LLM resident would. No
 * world state, journal or runtime is read here. Its own state is the brief's; the IDs, names and
 * goods it can use are those the tables have shown.
 */

/** The position of the current request inside its wake. */
export type WakePosition =
  /** The wake is ending: reply with text. */
  | { readonly kind: 'closing' }
  | {
      readonly kind: 'step';
      /** Index of the user message that opened this wake. */
      readonly wakeAt: number;
      /** Replies already given in this wake. */
      readonly step: number;
    };

const isReminder = (content: string) => content.trimStart().startsWith('<system-reminder>');
/** The user message that opens a wake, not a notice given during one. */
export const isWakeMessage = (content: string): boolean =>
  !isReminder(content) && !content.includes(HANDOFF_ONLY);

export function wakePosition(messages: readonly ChatMessage[]): WakePosition {
  const last = messages.at(-1);
  if (last?.role === 'user' && last.content.includes(HANDOFF_ONLY)) return { kind: 'closing' };
  let wakeAt = messages.length - 1;
  while (wakeAt >= 0) {
    const message = messages[wakeAt]!;
    if (message.role === 'user' && !isReminder(message.content)) break;
    wakeAt -= 1;
  }
  const step = messages.slice(wakeAt + 1).filter((message) => message.role === 'assistant').length;
  return { kind: 'step', wakeAt, step };
}

export type SelfState = {
  readonly cashYuan: number;
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
  readonly employed: boolean;
  /** Hour of the day, 0–23. */
  readonly hour: number;
};

/** The resident's own state as the latest brief tells it. */
export function latestSelf(messages: readonly ChatMessage[]): SelfState | undefined {
  const brief = messages
    .flatMap((message) => (message.role === 'user' ? [message.content] : []))
    .filter((content) => /精力 ?\d/u.test(content))
    .at(-1);
  if (brief === undefined) return undefined;
  const figure = (label: string, otherwise: number) => {
    const match = new RegExp(`${label} ?(-?[\\d,]+(?:\\.\\d+)?)`, 'u').exec(brief);
    return match === null ? otherwise : Number(match[1]!.replaceAll(',', ''));
  };
  return {
    cashYuan: figure('现金', 0),
    energy: figure('精力', 100),
    satiety: figure('饱腹', 100),
    health: figure('健康', 100),
    employed: !/工作：(?:没有|无|待业)/u.test(brief),
    hour: Number(/第 \d+ 天 (\d{2}):/u.exec(brief)?.[1] ?? 8),
  };
}

/** Every row of every TSV table in a text, as column → value. */
export function tableRows(text: string): Readonly<Record<string, string>>[] {
  const rows: Record<string, string>[] = [];
  let columns: readonly string[] | undefined;
  for (const line of text.split('\n')) {
    const cells = line.split('\t');
    if (cells.length < 2) columns = undefined;
    else if (columns === undefined) columns = cells;
    else
      rows.push(Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? ''])));
  }
  return rows;
}

/** Values the tables have shown, newest last, by the kind of argument they can fill. */
export type ValuePools = ReadonlyMap<string, readonly string[]>;
const POOL_CAP = 64;

function columnPool(column: string): string | undefined {
  if (/^(?:resident|owner|holder|seller|proposer|borrower|buyer)_id$/u.test(column))
    return 'person';
  if (!/_id$|^commodity$|^policy_key$|^ref$/u.test(column)) return undefined;
  return poolOf(column);
}

/** What a cell holds of a thing of its own: `offer_id=…, price_yuan=…`. */
const within = (cell: string): [string, string][] =>
  [...cell.matchAll(/(?<![\w.])([a-z_]+_id)=([^\s,;|"]+)/gu)].map(([, name, id]) => [name!, id!]);

export function harvest(pools: Map<string, string[]>, text: string): void {
  for (const row of tableRows(text))
    for (const [column, value] of Object.entries(row).flatMap((cell) => [
      cell,
      ...within(cell[1]),
    ])) {
      const pool = columnPool(column);
      if (pool === undefined || value === '') continue;
      const values = pools.get(pool) ?? pools.set(pool, []).get(pool)!;
      if (values.includes(value)) continue;
      values.push(value);
      if (values.length > POOL_CAP) values.shift();
    }
}

/** Pools per conversation. Its requests arrive in order, so only new messages are read. */
export class PoolCache {
  private readonly entries = new Map<
    string,
    { readonly opening: string; seen: number; readonly pools: Map<string, string[]> }
  >();
  pools(key: string, messages: readonly ChatMessage[]): ValuePools {
    const opening = String(messages[1]?.content ?? '').slice(0, 256);
    let entry = this.entries.get(key);
    if (entry === undefined || entry.opening !== opening || entry.seen > messages.length) {
      entry = { opening, seen: 0, pools: new Map() };
      this.entries.set(key, entry);
    }
    for (const message of messages.slice(entry.seen))
      if (message.role === 'tool') harvest(entry.pools, message.content);
    entry.seen = messages.length;
    return entry.pools;
  }
}

/** The calls of this wake so far, with what each was answered. */
export function callsSince(
  messages: readonly ChatMessage[],
  wakeAt: number,
): { readonly name: string; readonly args: Record<string, unknown>; readonly answer: string }[] {
  return messages.slice(wakeAt + 1).flatMap((message) => {
    if (message.role !== 'assistant') return [];
    return (message.toolCalls ?? []).map((call) => ({
      name: call.name,
      args: JSON.parse(call.arguments) as Record<string, unknown>,
      answer:
        messages.find((one) => one.role === 'tool' && one.toolCallId === call.id)?.content ?? '',
    }));
  });
}
export const succeeded = (answer: string): boolean =>
  answer !== '' && !answer.startsWith('Error [');
