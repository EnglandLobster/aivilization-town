import type { ChatMessage } from '@aivilization/llm';

/**
 * Which records under the context's `memories` a conversation already holds, so a wake's diff
 * need not repeat them. Exact, never a match on text: a record is held when its first source is
 * something a tool result in the conversation states that call produced.
 *
 * - A world command (a `world.*` capability with a command type) lists the events it committed in
 *   `data.events`; the record the caller gets of each is sourced from that event's ID.
 * - `messages.send` returns the message it sent; the sender's record is sourced from its ID.
 * - Any other call the town recorded is sourced from the caller and the request ID
 *   (`toolCallRecordSource`). The driver generates every request ID itself, so it notes the
 *   source of each call whose answer it holds (`HeldCall`, saved with the conversation).
 *
 * Everything else stays in the diff: what happened to the resident while they were not acting
 * (messages received, others' acts, activities completing, system events), steps of a plan run
 * after the wake (the runtime makes their requests), and calls whose result was cut short or whose
 * outcome is unknown.
 */

/** A call whose answer the conversation holds, and the source of the town's record of it. */
export type HeldCall = {
  /** Index of the tool result in the conversation's messages. */
  readonly message: number;
  readonly toolCallId: string;
  readonly source: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The calls whose result is still at its noted place in these messages. */
export function heldCallsIn(
  messages: readonly ChatMessage[],
  calls: readonly HeldCall[],
): HeldCall[] {
  return calls.filter((call) => {
    const message = messages[call.message];
    return message?.role === 'tool' && message.toolCallId === call.toolCallId;
  });
}

/**
 * Sources of the records that the tool calls in these messages produced, as noted for `calls`.
 */
export function heldRecordSources(
  messages: readonly ChatMessage[],
  calls: readonly HeldCall[] = [],
): Set<string> {
  return new Set(heldCallsIn(messages, calls).map((call) => call.source));
}

/** Prefixes that mark a tool answer as failed or never executed. */
const NOT_EXECUTED_PREFIXES = [
  'Error [',
  '<system-reminder>Tool not executed',
  '没有执行。',
  '本批未执行，见同批回执。',
] as const;

/**
 * Whether a tool result, as the conversation keeps it, holds what the town answered: it is
 * non-empty, was executed (not an error or NOT_RUN marker), was not cut short at the size cap,
 * its outcome is known, and the town did not replace its data for being too large.
 * Supports both plain-text/TSV receipts and legacy JSON envelopes.
 */
export function holdsAnswer(content: string): boolean {
  const trimmed = content.trim();
  if (trimmed === '') return false;
  if (NOT_EXECUTED_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) return false;
  if (trimmed.includes('[output truncated:')) return false;
  const result = parsed(trimmed);
  if (result !== undefined) {
    if (!isObject(result)) return true;
    return (
      result.outcome !== 'unknown-check-before-retrying' &&
      result.error !== 'not-run-wake-ended' &&
      result.error !== 'not-run-reply-cut-at-output-limit' &&
      !(isObject(result.data) && result.data.truncated === true)
    );
  }
  if (/(?:^|[\s;|])outcome=unknown-check-before-retrying(?=$|[\s;|])/u.test(trimmed)) return false;
  if (/(?:^|[\s;|])truncated=true(?=$|[\s;|])/u.test(trimmed)) return false;
  if (/(?:^|[\s;|])error=not-run-/u.test(trimmed)) return false;
  return true;
}

const ID_KEY_PATTERN = /^(?:id|ref|.*_id|.*Id|.*_ref|.*Ref)$/u;
const NON_RESULT_ID_KEYS = new Set([
  'actor_id',
  'actorId',
  'viewer_id',
  'viewerId',
  'request_id',
  'requestId',
]);
const cleanTokenValue = (raw: string): string =>
  raw.replace(/^[`"']+|[`"'.。，；,;]+$/gu, '').trim();

/**
 * Extract deduplicated entity/document reference IDs from a plain-text `key=value` receipt,
 * TSV query table (matching `snake_case` primary and `camelCase` fallback ID columns), or JSON.
 */
export function receiptReferenceIds(content: string, limit = 64): string[] {
  const found = new Set<string>();
  const add = (value: string) => {
    const cleaned = cleanTokenValue(value);
    if (cleaned !== '' && found.size < limit) found.add(cleaned);
  };
  const body = content.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gu, '').trim();
  if (body === '') return [];
  const asJson = parsed(body);
  if (asJson !== undefined) {
    const visit = (value: unknown, depth: number) => {
      if (depth > 4 || found.size >= limit || value === null || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1);
        return;
      }
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (found.size >= limit) break;
        if (typeof inner === 'string' && ID_KEY_PATTERN.test(key) && !NON_RESULT_ID_KEYS.has(key))
          add(inner);
        else if (typeof inner === 'object' && inner !== null) visit(inner, depth + 1);
      }
    };
    visit(asJson, 0);
    return [...found];
  }
  const withoutSystem = body.replace(/<system>[\s\S]*?<\/system>/gu, '').trim();
  const lines = withoutSystem
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length >= 2 && lines[0]!.includes('\t')) {
    const headers = lines[0]!.split('\t').map((h) => h.trim());
    const idCols = headers
      .map((header, index) =>
        ID_KEY_PATTERN.test(header) && !NON_RESULT_ID_KEYS.has(header) ? index : -1,
      )
      .filter((index) => index >= 0);
    const cols = idCols.length > 0 ? idCols : [0];
    for (const row of lines.slice(1)) {
      if (found.size >= limit) break;
      const cells = row.split('\t');
      for (const col of cols) {
        const cell = cells[col]?.trim();
        if (
          cell !== undefined &&
          cell !== '' &&
          (idCols.length > 0 || /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/u.test(cell))
        )
          add(cell);
      }
    }
    return [...found];
  }
  for (const match of withoutSystem.matchAll(/([a-zA-Z][a-zA-Z0-9_]*)=([^\s|,;()[\]{}]+)/gu)) {
    const key = match[1]!;
    const value = match[2]!;
    if (ID_KEY_PATTERN.test(key) && !NON_RESULT_ID_KEYS.has(key)) add(value);
  }
  return [...found];
}

const heldItem = (item: unknown, held: ReadonlySet<string>) =>
  isObject(item) &&
  Array.isArray(item.sourceIds) &&
  typeof item.sourceIds[0] === 'string' &&
  held.has(item.sourceIds[0]);

/** The context without the `memories` items the conversation holds; the same object if none. */
export function withoutHeldRecords(
  context: Readonly<Record<string, unknown>>,
  held: ReadonlySet<string>,
): Readonly<Record<string, unknown>> {
  const memories = context.memories;
  if (held.size === 0 || !isObject(memories) || !Array.isArray(memories.items)) return context;
  const items = memories.items as unknown[];
  const kept = items.filter((item) => !heldItem(item, held));
  return kept.length === items.length
    ? context
    : { ...context, memories: { ...memories, items: kept } };
}

/** How many `memories` items of `after`, absent from `before`, the conversation holds. */
export function newHeldRecords(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  held: ReadonlySet<string>,
): number {
  const items = (context: Readonly<Record<string, unknown>>): unknown[] =>
    isObject(context.memories) && Array.isArray(context.memories.items)
      ? (context.memories.items as unknown[])
      : [];
  const seen = new Set(
    items(before).map((item) => JSON.stringify(isObject(item) ? item.id : item)),
  );
  return items(after).filter(
    (item) => heldItem(item, held) && !seen.has(JSON.stringify(isObject(item) ? item.id : item)),
  ).length;
}
