import type { ChatMessage } from '@aivilization/llm';
import { cutToTokens, estimateTokens } from './brainInput/tokens';
import { CUT_SHORT_SUFFIX } from './conversationRecords';

/**
 * Unified resident soft compaction primitives (2026-12-16): one parameterised pipeline for every
 * model tier. Level 1 shortens bulky earlier tool outputs in place; level 2 folds earlier turns
 * and keeps a near-verbatim tail (`selectVerbatimTail`); level 3 is the caller's hard-limit and
 * provider-overflow guardrail. Nothing here reads the clock, environment or model configuration.
 */
export const DEFAULT_TOOL_SOFT_COMPACT_CHARS = 260;
export const SOFT_COMPACTED_SUFFIX = ' [旧结果已收起，需要就再查]';
/** Per-message chat framing overhead, in estimated tokens. */
const MESSAGE_OVERHEAD = 4;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * An earlier tool result, folded to what still matters once the resident has acted on it. The
 * call right above keeps the question; a table keeps which lists it had and how long they were
 * (its rows go stale, reading it again is free); a receipt keeps what was done and its IDs; a
 * refusal keeps the reason and the next step without the candidates.
 */
export function softCompactToolResult(
  content: string,
  thresholdChars: number = DEFAULT_TOOL_SOFT_COMPACT_CHARS,
): string {
  if (content.length <= thresholdChars || content.endsWith(SOFT_COMPACTED_SUFFIX)) return content;
  const lines = content.split('\n').filter((line) => line.trim() !== '');
  const footer = lines.filter((line) => line.startsWith('<system>'));
  const isTable = footer.length > 0;
  const kept = isTable
    ? lines.filter((line) => line.startsWith('## ')).map((line) => line.slice(3))
    : lines.filter((line) => !line.startsWith('- ') && line !== 'Candidates:').slice(0, 3);
  const short = [
    ...(isTable ? [clip(kept.join('；'), 200)] : kept.map((line) => clip(line, 160))),
    ...footer,
  ]
    .filter((line) => line !== '')
    .join('\n');
  const folded = `${short}${SOFT_COMPACTED_SUFFIX}`;
  return folded.length < content.length ? folded : content;
}

/** A fresh result over the size cap: whole lines up to the cap, and how much is missing. */
export function cutToolResult(content: string, maxChars: number): string {
  if (content.length <= maxChars) return content;
  const shown = content.slice(0, content.lastIndexOf('\n', maxChars) + 1 || maxChars).trimEnd();
  const missing = content.slice(shown.length).split('\n').length - 1;
  return `${shown}\n还有 ${missing} 行，用 filter、scope 或 place_id 缩小范围再查${CUT_SHORT_SUFFIX}`;
}

/** A message is never changed once written, and a conversation is measured at every request. */
const measured = new WeakMap<object, number>();
const measuredOnce = (value: object, measure: () => number): number => {
  const known = measured.get(value) ?? measure();
  measured.set(value, known);
  return known;
};
export const messageTokens = (message: ChatMessage): number =>
  measuredOnce(
    message,
    () =>
      MESSAGE_OVERHEAD +
      estimateTokens(message.content ?? '') +
      (message.role === 'assistant' && message.toolCalls !== undefined
        ? estimateTokens(JSON.stringify(message.toolCalls))
        : 0),
  );

/** Estimated prompt tokens of these messages with the given static tool definitions. */
export function estimateRequestTokens(messages: readonly ChatMessage[], tools: object): number {
  const toolsTokens = measuredOnce(tools, () => estimateTokens(JSON.stringify(tools)));
  return toolsTokens + messages.reduce((sum, message) => sum + messageTokens(message), 0);
}

/**
 * Level 1: shorten bulky tool results of earlier steps in place, oldest first, leaving the system
 * prefix, the opening and the newest assistant step untouched. `messages` is mutated in place.
 * Called once per crossing of the soft watermark with the low-watermark `tokenBudget`; stops as
 * soon as the request estimate is back at or under it, so the following requests append only.
 */
export function softCompactOldToolResults(
  messages: ChatMessage[],
  input: {
    readonly thresholdChars: number;
    /** First message index allowed to be compacted (default 2: after system and opening). */
    readonly startIndex?: number;
    /** Whether the latest assistant step's answers stay untouched (default true). */
    readonly keepLastStep?: boolean;
    readonly tokenBudget?: number;
    readonly tokenEstimate?: (messages: readonly ChatMessage[]) => number;
  },
): { readonly changed: boolean; readonly compacted: number } {
  const lastAssistant = () => {
    for (let index = messages.length - 1; index >= 0; index--)
      if (messages[index]!.role === 'assistant') return index;
    return -1;
  };
  const last = lastAssistant();
  const end = input.keepLastStep === false ? messages.length : last === -1 ? messages.length : last;
  let compacted = 0;
  for (let index = input.startIndex ?? 2; index < end; index++) {
    const message = messages[index]!;
    if (message.role !== 'tool') continue;
    const content = message.content ?? '';
    const next = softCompactToolResult(content, input.thresholdChars);
    if (next === content) continue;
    messages[index] = { ...message, content: next };
    compacted++;
    if (
      input.tokenBudget !== undefined &&
      input.tokenEstimate !== undefined &&
      input.tokenEstimate(messages) <= input.tokenBudget
    )
      break;
  }
  return { changed: compacted > 0, compacted };
}

type MessageUnit = {
  readonly items: {
    readonly index: number;
    readonly message: ChatMessage;
    readonly cost: number;
  }[];
  readonly cost: number;
};

/**
 * Level 2 tail: the newest complete units of `messages[fromIndex..endIndex)` whose estimated size
 * fits `tailTokens`, returned oldest first. An assistant message and all of its tool answers are
 * one unit, so the tail never begins with an orphaned tool result or cuts a call from its answer.
 * If the newest unit alone is larger than the budget, its oversized texts are cut to fit rather
 * than losing the newest step; a zero budget keeps no tail.
 */
export function selectVerbatimTail(
  messages: readonly ChatMessage[],
  input: {
    readonly fromIndex: number;
    readonly endIndex: number;
    readonly tailTokens: number;
    /** Never start the tail with an orphaned tool answer whose assistant call was cut off. */
    readonly dialogueOnly?: boolean;
  },
): {
  readonly messages: readonly ChatMessage[];
  /** Old message index -> index in the returned tail. */
  readonly oldToNew: ReadonlyMap<number, number>;
} {
  const end = Math.min(input.endIndex, messages.length);
  const units: MessageUnit[] = [];
  for (let index = input.fromIndex; index < end; ) {
    const message = messages[index]!;
    // Wake briefs are regenerated from frozen evidence. Never copy their spontaneous
    // fragments or orphan answers into the rebuilt dialogue.
    if (input.dialogueOnly && message.role !== 'assistant') {
      index++;
      continue;
    }
    if (message.role === 'assistant') {
      const items: MessageUnit['items'][number][] = [];
      let cursor = index;
      items.push({ index: cursor, message, cost: messageTokens(message) });
      cursor++;
      while (cursor < end && messages[cursor]!.role === 'tool') {
        const answer = messages[cursor]!;
        items.push({ index: cursor, message: answer, cost: messageTokens(answer) });
        cursor++;
      }
      units.push({ items, cost: items.reduce((sum, item) => sum + item.cost, 0) });
      index = cursor;
    } else {
      units.push({
        items: [{ index, message, cost: messageTokens(message) }],
        cost: messageTokens(message),
      });
      index++;
    }
  }
  const budget = Math.max(0, input.tailTokens);
  const chosen: MessageUnit[] = [];
  let used = 0;
  if (budget > 0) {
    for (let unitIndex = units.length - 1; unitIndex >= 0; unitIndex--) {
      const unit = units[unitIndex]!;
      if (used + unit.cost <= budget) {
        chosen.unshift(unit);
        used += unit.cost;
      } else if (chosen.length === 0) {
        // The newest unit alone is over the tail budget: fit it by shortening its own text.
        let left = budget;
        const trimmedItems: MessageUnit['items'][number][] = [];
        for (const item of unit.items) {
          const toolCallsCost =
            item.message.role === 'assistant' && item.message.toolCalls !== undefined
              ? estimateTokens(JSON.stringify(item.message.toolCalls))
              : 0;
          const contentBudget = Math.max(0, left - MESSAGE_OVERHEAD - toolCallsCost);
          const content = item.message.content ?? '';
          const nextContent =
            estimateTokens(content) <= contentBudget
              ? content
              : contentBudget > 0
                ? cutToTokens(content, contentBudget)
                : '';
          const nextMessage =
            nextContent === content ? item.message : { ...item.message, content: nextContent };
          const cost = messageTokens(nextMessage);
          trimmedItems.push({ index: item.index, message: nextMessage, cost });
          left = Math.max(0, left - cost);
        }
        chosen.unshift({ items: trimmedItems, cost: trimmedItems.reduce((s, i) => s + i.cost, 0) });
        used += chosen[0]!.cost;
        break;
      } else break;
    }
  }
  const kept: ChatMessage[] = [];
  const oldToNew = new Map<number, number>();
  for (const unit of chosen)
    for (const item of unit.items) {
      oldToNew.set(item.index, kept.length);
      kept.push(item.message);
    }
  return { messages: kept, oldToNew };
}
