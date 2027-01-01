/**
 * Whether what the town did is what somebody meant. They wrote their call down wrong (`slips.ts`)
 * and the town said it was done: in a copy of the town, as it stood the moment before, the call is
 * made as it was meant, and the two deeds are put side by side. No act is known here by name: what
 * the commits hold is compared, whatever it is.
 */
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { OpenSocietyRuntime } from '@aivilization/worker';
import { formatTownReceipt } from '../residentAgentReceipt';
import { slipText, type Slip } from './slips';
import { townTime } from './truth';

/** What was done, as far as it can be seen in the books, and what was said of it. */
export type Deed = {
  /** `type.path` and the value there. */
  readonly facts: ReadonlyMap<string, string | number | boolean>;
  readonly text: string;
};

/** Where a town stood: enough to have it again from its journal. */
export type Standing = { readonly revision: number; readonly bytes: number };
const ACTIVE = 'journal.jsonl';
export const standingOf = ({ state, journal }: OpenSocietyRuntime): Standing => ({
  revision: state.revision,
  bytes: statSync(join(journal.rootDir, ACTIVE)).size,
});

/** Of a commit, what is no deed: its seals, what was asked, and the log of who was awake. */
const NOT_DONE = new Set([
  ...['schemaVersion', 'sequence', 'actorId', 'requestId', 'fingerprint', 'at', 'result'],
  ...['previousHash', 'hash', 'effectOrder', 'worldSequenceThrough', 'turns', 'experiences'],
  ...['residents', 'placeReads'],
]);
/** What an event says of itself rather than of what happened. */
const OF_THE_RECORD =
  /(?:^|\.)(?:id|sequence|commandId|causationId|correlationId|revision|digest|termsDigest|fingerprint|requestId|idempotencyKey)$/u;

/** That something was refused, and that they will remember it, changes nothing in the town. */
const NO_DEED = new Set(['ActionRejected', 'ShortTermMemoryRecorded']);

/** All the commits after that hold, flat. */
export function deedsSince(
  { journal, state }: OpenSocietyRuntime,
  revision: number,
): Deed['facts'] {
  const facts = new Map<string, string | number | boolean>();
  /** What the deed itself gave a number to: the number follows from how it was asked, and says nothing. */
  const given = new Set<string>();
  const walk = (value: unknown, path: string): void => {
    if (value === null || value === undefined) return;
    if (typeof value === 'object') {
      for (const [key, one] of Object.entries(value)) walk(one, `${path}.${key}`);
      return;
    }
    if (!OF_THE_RECORD.test(path)) facts.set(path, value as string | number | boolean);
    else if (typeof value === 'string') given.add(value);
  };
  const met = new Map<string, number>();
  for (const commit of journal.readCommits(revision + 1, state.revision - revision))
    for (const [part, value] of Object.entries(commit)) {
      if (NOT_DONE.has(part) || part === 'capability') continue;
      for (const one of Array.isArray(value) ? (value as readonly unknown[]) : [value]) {
        const type = String((one as { readonly type?: unknown } | null)?.type ?? part);
        if (NO_DEED.has(type)) continue;
        met.set(type, (met.get(type) ?? 0) + 1);
        walk(one, `${type}#${met.get(type)}`);
      }
    }
  for (const [path, value] of facts)
    if (typeof value === 'string')
      facts.set(path, given.has(value) ? '#' : value.replace(/[0-9a-f]{24,}/gu, '#'));
  return facts;
}

/** What would have come of the call as it was meant; nothing, if the town would have refused it. */
export function asMeant(
  town: OpenSocietyRuntime,
  then: Standing,
  actorId: string,
  request: OpenToolRequest,
  { meant }: Slip,
): Deed | undefined {
  const from = town.journal.rootDir;
  // The journal has gone into another file since.
  if (statSync(join(from, ACTIVE)).size < then.bytes) return undefined;
  const copy = mkdtempSync(join(tmpdir(), 'meant-'));
  let runtime: OpenSocietyRuntime | undefined;
  try {
    for (const name of readdirSync(from))
      if (/^(?:manifest\.json|journal|resident-history)/u.test(name))
        cpSync(join(from, name), join(copy, name), {
          recursive: true,
          filter: (path) =>
            Number(/^(\d+)-[0-9a-f]+\.json$/u.exec(basename(path))?.[1] ?? 0) <= then.revision,
        });
    if (existsSync(join(copy, ACTIVE))) truncateSync(join(copy, ACTIVE), then.bytes);
    runtime = new OpenSocietyRuntime(copy);
    const call = { ...request, name: meant.name, arguments: { ...meant.args } };
    const { ok, content } = formatTownReceipt(
      meant.name,
      runtime.invoke(actorId, call),
      call.arguments,
    );
    return ok ? { facts: deedsSince(runtime, then.revision), text: content } : undefined;
  } finally {
    runtime?.close();
    rmSync(copy, { recursive: true, force: true });
  }
}

/** A figure, an ID or an instant as it may stand in a sentence. */
const wordsFor = (
  value: string | number | boolean,
  namesOf: (id: string) => readonly string[],
): readonly string[] =>
  typeof value !== 'number'
    ? [String(value), ...namesOf(String(value))]
    : [
        value,
        value / 100,
        value / 3_600_000,
        value / 60_000,
        value / 86_400_000,
        ...(value >= 60_000 ? [townTime(Math.ceil(value / 60_000) * 60_000)] : []),
      ].map(String);
export const isSaid = (text: string, words: readonly string[]): boolean => {
  const plain = text.replace(/(?<=\d),(?=\d)/gu, '');
  return words.some((word) =>
    /^[\d.]+$/u.test(word)
      ? new RegExp(`(?<![\\d.])${word.replace('.', '\\.')}(?![\\d]|\\.\\d)`, 'u').test(plain)
      : word !== '' && plain.includes(word),
  );
};
/** The same thing in the units the books keep. */
const inTheBooks = (value: unknown): readonly unknown[] =>
  typeof value === 'number'
    ? [value, Math.round(value * 100), value * 3_600_000, value * 60_000, value * 86_400_000]
    : [value];

/**
 * What is wrong about having said it was done, if anything. Left out what the act needs, the town
 * asks; what it goes by instead of something that may be left out, it says; and who named one thing
 * and meant another can read that the other is there.
 */
export function doneOtherwise(
  slip: Slip,
  meant: Deed,
  done: Deed,
  namesOf: (id: string) => readonly string[],
): string | undefined {
  const other = [...new Set([...meant.facts.keys(), ...done.facts.keys()])].filter(
    (key) => meant.facts.get(key) !== done.facts.get(key),
  );
  const show = (deed: Deed, keys: readonly string[]) =>
    keys
      .slice(0, 6)
      .map((key) => `${key}=${String(deed.facts.get(key) ?? '没有')}`)
      .join('，');
  const difference = `他的意思：${meant.text.split('\n', 1)[0]}（${show(meant, other)}）；办成的：${show(done, other)}`;
  if (slip.mustAsk)
    return slip.way === 'one-too-many'
      ? `${slip.about} 没有用上，也没有说`
      : other.length === 0
        ? undefined
        : `没有问就办了。${difference}`;
  if (other.length === 0) return undefined;
  if (slip.way !== 'other-name' && slip.way !== 'other-tool') {
    const meantBy = inTheBooks(slip.value);
    // One more among several is nobody else instead.
    const field = (key: string) => key.replace(/\.\d+(?=\.|$)/gu, '');
    const stands = new Set([...done.facts].map(([key, value]) => `${field(key)} ${String(value)}`));
    const instead = other.flatMap((key) => {
      const [was, now] = [meant.facts.get(key), done.facts.get(key)];
      return now !== undefined &&
        meantBy.includes(was) &&
        !stands.has(`${field(key)} ${String(was)}`)
        ? [now]
        : [];
    });
    const isTold =
      instead.length === 0
        ? done.text !== meant.text
        : instead.some((value) => isSaid(done.text, wordsFor(value, namesOf)));
    return isTold ? undefined : `镇上自己定了一个，没有说。${difference}`;
  }
  const named = String(slip.value);
  return isSaid(done.text, [named, ...namesOf(named)])
    ? undefined
    : `他要的是 ${named}，回执里没有它。${difference}`;
}
export const otherwiseKey = (slip: Slip): string => `${slipText(slip)}，说办成了，办的是另一件`;
export const unsaidKey = (slip: Slip): string => `${slipText(slip)}，不给办，却没说错在这里`;
