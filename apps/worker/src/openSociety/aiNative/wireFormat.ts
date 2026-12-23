/**
 * The one boundary where the town's records become what the model reads: domain code writes
 * `placeId` and simulated milliseconds, the model reads `place_id` (and passes it back as the
 * argument of that name) and `第 3 天 08:00`. Bookkeeping no resident can use is left out.
 */
import { endTimeText } from '../units/humanUnits';
import { centsToYuan, formatTownTime, type AiToolOk, type AiToolResult } from './selfHeal';

const BOOKKEEPING: ReadonlySet<string> = new Set([
  'revision',
  'expectedRevision',
  'commandType',
  'envelope',
  'events',
  'policyVersion',
  'version',
]);
const isInstant = (key: string, value: unknown): value is number =>
  typeof value === 'number' && /^(?:at|asOf)$|(?:At|Until)$/u.test(key);

/** Converts an identifier; IDs, Chinese labels and commodity names used as keys stay as they are. */
export const wireKey = (key: string): string =>
  /^[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*$/u.test(key)
    ? key.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase()
    : key;

export function wireData(value: unknown, dayMs: number): unknown {
  if (Array.isArray(value)) return value.map((entry) => wireData(entry, dayMs));
  if (value === null || typeof value !== 'object') return value;
  const record = value as Readonly<Record<string, unknown>>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (BOOKKEEPING.has(key)) continue;
    // Money is in 元, and one amount is told once.
    if (key.endsWith('Cents')) {
      const name = `${key.slice(0, -5)}Yuan`;
      if (!(name in record))
        out[wireKey(name)] = typeof entry === 'number' ? centsToYuan(entry) : entry;
      continue;
    }
    // Nobody counts in milliseconds: how long something takes is told in minutes.
    if (/[a-z]Ms$/u.test(key) && typeof entry === 'number') {
      out[wireKey(`${key.slice(0, -2)}Min`)] = Math.round(entry / 60_000);
      continue;
    }
    // `dueAt` beside `dueAtText` is one fact: the readable one, under the plain name.
    if (key.endsWith('Text') && typeof record[key.slice(0, -4)] === 'number')
      out[wireKey(key.slice(0, -4))] = entry;
    else if (typeof record[`${key}Text`] === 'string') continue;
    else
      out[wireKey(key)] = isInstant(key, entry)
        ? formatTownTime(entry, dayMs)
        : wireData(entry, dayMs);
  }
  return out;
}

/** A world command answers with the whole record of what the body is doing; none of it is the act. */
function withoutCommandRecord(data: unknown): unknown {
  if (data === null || typeof data !== 'object' || !('activity' in data)) return data;
  const { activity, labor, rest, study, travel, status, ...own } = data as Record<string, unknown>;
  void [activity, labor, rest, study, travel, status];
  return own;
}

/**
 * Whatever a call started, the town knows when the body is free again; that joins what the call
 * did, and the rest of a body activity's record is left out.
 */
function withActivityEnd(result: AiToolOk, before: Before, dayMs: number): AiToolOk {
  const { data } = result;
  const travel = data !== null && typeof data === 'object' && 'travel' in data ? data.travel : null;
  const own = withoutCommandRecord(data);
  const { endsAt } = before;
  const [did, ...more] = result.effects ?? [];
  if (
    typeof endsAt !== 'number' ||
    endsAt <= before.now ||
    endsAt === before.busyUntil ||
    did === undefined
  )
    return { ...result, data: own };
  const end = `${endTimeText(endsAt, dayMs)} ${travel == null ? '结束' : '到'}`;
  return {
    ...result,
    data: own,
    effects: [`${did}，${end}。现在才开始，这之前办不了别的事，用 wait_until 收尾`, ...more],
  };
}

/** The clock before the call, and when what the body was doing then ends. */
type Before = {
  readonly now: number;
  readonly busyUntil: number | undefined;
  /** When what the body is doing after the call ends. */
  readonly endsAt: number | undefined;
};

export const toWire = (result: AiToolResult, before: Before, dayMs: number): AiToolResult =>
  result.ok
    ? wireOk(withActivityEnd(result, before, dayMs), dayMs)
    : {
        ...result,
        ...(result.current === undefined
          ? {}
          : { current: wireData(withoutCommandRecord(result.current), dayMs) }),
      };

const wireOk = (result: AiToolOk, dayMs: number): AiToolOk => ({
  ...result,
  data: wireData(result.data, dayMs),
});
