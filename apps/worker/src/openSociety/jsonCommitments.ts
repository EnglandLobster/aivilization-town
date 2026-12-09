import { createHash } from 'node:crypto';

/**
 * Key order is the locale order of the keys, recursively (RFC W1 D15: persisted bytes and hashes are
 * canonical). `JSON.stringify` alone keeps insertion order, which differs between a record the code
 * built and the same record read back from the journal.
 */
export function stableJson(value: unknown): string {
  if (value === undefined) throw new Error('undefined-journal-value');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${canonicalEntries(value)
    .map(([, entry]) => entry)
    .join(',')}}`;
}

/** A commit's one canonical serialization: its line, hash-chain entry and receipt come from it. */
export type SealedCommit = {
  /** The journal line's canonical text, `{"hash":..., ...}` in canonical key order. */
  readonly text: string;
  /** SHA-256 of the canonical body (everything but `hash`). */
  readonly hash: string;
  /** The canonical text of the commit's `result` entry, one member of `text`. */
  readonly resultText: string;
};

/**
 * Seals a commit body with a single walk: every member is serialized once, the line text is the
 * members plus the hash inserted at its canonical position, and the hash is taken over the body
 * members alone (exactly `digest(body)`). The acknowledgement is parsed from `resultText`, the same
 * bytes a later reader gets, so it needs neither a second serialization nor a second parse of the
 * whole commit.
 */
export function sealCommit(body: object): SealedCommit {
  const entries = canonicalEntries(body);
  const bodyText = `{${entries.map(([, text]) => text).join(',')}}`;
  const hash = createHash('sha256').update(bodyText).digest('hex');
  let text = '';
  let resultText: string | undefined;
  let inserted = false;
  for (const [key, entry] of entries) {
    if (key === 'result') resultText = entry.slice('"result":'.length);
    if (!inserted && key.localeCompare('hash') > 0) {
      text += `,"hash":${JSON.stringify(hash)}`;
      inserted = true;
    }
    text += `,${entry}`;
  }
  if (!inserted) text += `,"hash":${JSON.stringify(hash)}`;
  if (resultText === undefined) throw new Error('commit-without-result');
  return { text: `{${text.slice(1)}}`, hash, resultText };
}

/** Canonical members of a plain object: `"key":value` texts, sorted by key (locale order). */
function canonicalEntries(value: object): [string, string][] {
  return Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([key, entry]) => [key, `${JSON.stringify(key)}:${stableJson(entry)}`] as [string, string],
    );
}

export function digest(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}
