import type { ChatMessage } from '@aivilization/llm';
import { CALL_TOOL, residentAgentCapability } from './residentAgentTools';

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

/** The capability each tool call of the conversation named, by call ID. */
function capabilitiesByCall(messages: readonly ChatMessage[]) {
  const byCall = new Map<string, { readonly name: string; readonly worldCommand: boolean }>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const call of message.toolCalls ?? []) {
      let name: unknown = call.name;
      if (name === CALL_TOOL.name) {
        const args = parsed(call.arguments);
        name = isObject(args) ? args.name : undefined;
      }
      const definition = typeof name === 'string' ? residentAgentCapability(name) : undefined;
      if (definition !== undefined)
        byCall.set(call.id, { name: definition.name, worldCommand: 'commandType' in definition });
    }
  }
  return byCall;
}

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
 * Sources of the records that the tool calls in these messages produced: as their results state,
 * and as noted for the calls in `calls`.
 */
export function heldRecordSources(
  messages: readonly ChatMessage[],
  calls: readonly HeldCall[] = [],
): Set<string> {
  const capabilities = capabilitiesByCall(messages);
  const held = new Set(heldCallsIn(messages, calls).map((call) => call.source));
  for (const message of messages) {
    if (message.role !== 'tool') continue;
    const capability = capabilities.get(message.toolCallId);
    if (capability === undefined) continue;
    // A result cut at the conversation's size cap does not parse, and holds nothing.
    const result = parsed(message.content);
    if (!isObject(result) || !isObject(result.data)) continue;
    const data = result.data;
    if (capability.worldCommand && Array.isArray(data.events)) {
      for (const event of data.events as unknown[])
        if (isObject(event) && typeof event.id === 'string') held.add(event.id);
    } else if (
      capability.name === 'messages.send' &&
      result.ok === true &&
      typeof data.id === 'string'
    )
      held.add(data.id);
  }
  return held;
}

/**
 * Whether a tool result, as the conversation keeps it, holds what the town answered: it parses
 * (a result cut at the size cap does not), its outcome is known (not a transport error), and the
 * town did not replace its data for being too large.
 */
export function holdsAnswer(content: string): boolean {
  const result = parsed(content);
  return (
    isObject(result) &&
    result.outcome !== 'unknown-check-before-retrying' &&
    !(isObject(result.data) && result.data.truncated === true)
  );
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
