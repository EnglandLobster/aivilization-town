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

/**
 * Whether a tool result, as the conversation keeps it, holds what the town answered: not a
 * refusal, not a call that never ran, not cut short.
 */
export function holdsAnswer(content: string): boolean {
  return content !== '' && !NOT_AN_ANSWER.test(content) && !content.endsWith(CUT_SHORT_SUFFIX);
}
const NOT_AN_ANSWER = /^(?:Error \[|<system-reminder>)/u;
/** Ends every result that shows less than the town answered. */
export const CUT_SHORT_SUFFIX = '（没有显示全）';
