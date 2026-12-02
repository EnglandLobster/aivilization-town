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
 *
 * Everything else stays in the diff: what happened to the resident while they were not acting
 * (messages received, others' acts, activities completing, system events), steps of a plan run
 * after the wake, and the calls whose result was cut short. A record of any other capability's
 * call is sourced from a digest of the request ID, which the context does not carry; those
 * stay too.
 */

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

/** Sources of the records that the tool calls in these messages produced, as their results state. */
export function heldRecordSources(messages: readonly ChatMessage[]): Set<string> {
  const capabilities = capabilitiesByCall(messages);
  const held = new Set<string>();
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
