import type { ChatMessage } from '@aivilization/llm';
import { cutToTokens, estimateTokens } from './brainInput/tokens';

/**
 * Unified resident soft compaction primitives (2026-12-16): one parameterised pipeline for every
 * model tier. Level 1 shortens bulky earlier tool outputs in place; level 2 folds earlier turns
 * and keeps a near-verbatim tail (`selectVerbatimTail`); level 3 is the caller's hard-limit and
 * provider-overflow guardrail. Nothing here reads the clock, environment or model configuration.
 */
export const DEFAULT_TOOL_SOFT_COMPACT_CHARS = 260;
export const SOFT_COMPACTED_SUFFIX = ' [已软压缩，需全文再查]';
/** What a removed tool result says in its place. */
export const ELIDED_RESULT =
  '[earlier result removed to keep this wake within its size; call again if you need it]';
/** Per-message chat framing overhead, in estimated tokens. */
const MESSAGE_OVERHEAD = 4;

const PLAIN_ID_KEY_PATTERN = /^(?:id|ref|.*_id|.*Id|.*_ref|.*Ref)$/u;
const PLAIN_FACT_KEY_PATTERN =
  /^(?:id|ref|status|amount|price|total|balance|qty|quantity|paid|topic|rows|place|to|from|due|rate|count|error|next|.*_id|.*Id|.*_ref|.*Ref|.*_yuan|.*Yuan)$/u;

function compactPlainTextResult(content: string): string {
  const footers: string[] = [];
  const withoutFooters = content
    .replace(/<(system|system-reminder)>[\s\S]*?<\/\1>/gu, (block) => {
      footers.push(block.trim());
      return '';
    })
    .trim();
  const footer = footers.join('\n');
  const lines = withoutFooters
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const suffix = `${footer === '' ? '' : `\n${footer}`}${SOFT_COMPACTED_SUFFIX}`;

  // TSV query table: keep header, row count, first row sample, and deduplicated key IDs from ALL rows.
  if (lines.length >= 3 && lines[0]!.includes('\t')) {
    const header = lines[0]!;
    const headers = header.split('\t').map((h) => h.trim());
    const dataRows = lines.slice(1);
    const idCols = headers
      .map((name, index) => (PLAIN_ID_KEY_PATTERN.test(name) ? index : -1))
      .filter((index) => index >= 0);
    const targetCols = idCols.length > 0 ? idCols : [0];
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of dataRows) {
      const cells = row.split('\t');
      for (const col of targetCols) {
        const cell = cells[col]?.trim();
        if (
          cell !== undefined &&
          cell !== '' &&
          !seen.has(cell) &&
          (idCols.length > 0 || /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/u.test(cell))
        ) {
          seen.add(cell);
          ids.push(cell);
        }
      }
    }
    const sample = dataRows[0]!.replace(/\s+/gu, ' ').slice(0, 120);
    const prefix = `${header}\n共 ${dataRows.length} 行 | 首行: ${sample}`;
    let idSegment = '';
    if (ids.length > 0) {
      const maxIdChars = Math.max(80, content.length - prefix.length - suffix.length - 16);
      const joined = ids.join(',');
      if (joined.length <= maxIdChars) {
        idSegment = `\nids=[${joined}]`;
      } else {
        const kept: string[] = [];
        let used = 0;
        for (const id of ids) {
          const addLen = id.length + (kept.length > 0 ? 1 : 0);
          if (used + addLen + 12 > maxIdChars) break;
          kept.push(id);
          used += addLen;
        }
        idSegment =
          kept.length > 0
            ? `\nids=[${kept.join(',')},…等${ids.length}个]`
            : `\nids=[共${ids.length}个]`;
      }
    }
    const short = `${prefix}${idSegment}${suffix}`;
    if (short.length < content.length) return short;
  }

  // Plain-text write receipt: keep first-line summary and key=value facts (IDs/amounts/status).
  const firstLine = (lines[0] ?? withoutFooters).replace(/\s+/gu, ' ').trim();
  const facts: string[] = [];
  const seenFacts = new Set<string>();
  for (const match of withoutFooters.matchAll(/([a-zA-Z][a-zA-Z0-9_]*)=([^\s|,;()[\]{}]+)/gu)) {
    const key = match[1]!;
    const value = match[2]!.replace(/^[`"']+|[`"'.。，；,;]+$/gu, '').trim();
    if (value !== '' && PLAIN_FACT_KEY_PATTERN.test(key)) {
      const token = `${key}=${value}`;
      if (!seenFacts.has(token) && !firstLine.includes(token)) {
        seenFacts.add(token);
        facts.push(token);
      }
    }
  }
  const headBudget = Math.max(60, Math.min(180, content.length - suffix.length - 20));
  const head = firstLine.length > headBudget ? `${firstLine.slice(0, headBudget)}…` : firstLine;
  const factText = facts.length > 0 ? ` | ${facts.join(' ')}` : '';
  const candidate = `${head}${factText}${suffix}`;
  if (candidate.length < content.length) return candidate;
  const fallbackHead = withoutFooters
    .slice(0, Math.max(60, 180 - footer.length - 1))
    .replace(/\s+/gu, ' ')
    .trim();
  return `${fallbackHead}…${suffix}`;
}

/**
 * In-place soft compaction of a bulky earlier tool result: keeps ok/error/next and compact key
 * facts (place, app, agreement/record IDs, counts) instead of wiping the result or dropping whole
 * steps. Returns the original string if already compact. The character threshold is a deployment
 * parameter (`thresholdChars`).
 */
export function softCompactToolResult(
  content: string,
  thresholdChars: number = DEFAULT_TOOL_SOFT_COMPACT_CHARS,
  options: {
    readonly preserveReferences?: boolean;
    /** Keep the receipt's scalar result/object/reason target and dereference anchors. */
    readonly preserveOutcomeFields?: boolean;
  } = {},
): string {
  if (
    content.length <= thresholdChars ||
    content === ELIDED_RESULT ||
    content.endsWith(SOFT_COMPACTED_SUFFIX)
  )
    return content;
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const parts: string[] = [];
      if (typeof obj.ok === 'boolean') parts.push(`ok:${obj.ok}`);
      if (typeof obj.error === 'string') parts.push(`error:${obj.error}`);
      if (typeof obj.next === 'string') parts.push(`next:${obj.next.slice(0, 80)}`);
      const data =
        obj.data !== null && typeof obj.data === 'object' && !Array.isArray(obj.data)
          ? (obj.data as Record<string, unknown>)
          : undefined;
      if (data !== undefined) {
        const outcome =
          data.result !== null && typeof data.result === 'object' && !Array.isArray(data.result)
            ? (data.result as Record<string, unknown>)
            : data;
        for (const key of ['here', 'app', 'status', 'agreement', 'id', 'proposed', 'reason']) {
          const val = outcome[key] ?? data[key];
          if (typeof val === 'string' && val !== '') parts.push(`${key}:${val.slice(0, 50)}`);
        }
        if (typeof data.at === 'string') parts.push(`at:${data.at.slice(0, 30)}`);
        if (Array.isArray(outcome.items)) parts.push(`items:${outcome.items.length}项`);
        if (options.preserveReferences === true) {
          for (const key of ['lines', 'records', 'entries', 'orders', 'messages']) {
            const list = outcome[key] ?? data[key];
            if (Array.isArray(list)) parts.push(`${key}:${list.length}项`);
          }
          // Keep record/citation anchors even when they sit in nested results: no dangling summary.
          const refs = new Set<string>();
          const collect = (value: unknown, depth: number) => {
            if (depth > 3 || refs.size >= 8) return;
            if (Array.isArray(value)) {
              for (const item of value.slice(0, 8)) collect(item, depth + 1);
              return;
            }
            if (value === null || typeof value !== 'object') return;
            for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
              if (refs.size >= 8) break;
              if (
                typeof inner === 'string' &&
                inner !== '' &&
                inner.length <= 80 &&
                /(?:^id$|^ref$|(?:Id|Ref)$)/u.test(key)
              )
                refs.add(`${key}:${inner}`);
              else if (typeof inner === 'object' && inner !== null) collect(inner, depth + 1);
            }
          };
          collect(outcome, 0);
          collect(data, 0);
          for (const ref of refs) if (!parts.includes(ref)) parts.push(ref);
        }
      }
      if (options.preserveOutcomeFields === true) {
        // Keep decision and lookup fields even outside the legacy data envelope.
        const anchors = new Set(parts);
        function visit(value: unknown, depth: number) {
          if (depth > 5 || !value || typeof value !== 'object') return;
          if (Array.isArray(value)) {
            for (const item of value.slice(0, 4)) visit(item, depth + 1);
            return;
          }
          for (const [key, field] of Object.entries(value)) {
            if (anchors.size >= 32) break;
            if (
              /^(?:result|status|object|target|recipient|reason|lookupBasis|lookup|citation|entry|sourceKey|nextOffset|readWith|quantity|paid|commodity|id|ref)$|(?:Id|Ref)$/u.test(
                key,
              ) &&
              field != null
            ) {
              if (typeof field !== 'object') anchors.add(key + ':' + String(field).slice(0, 120));
              else if (
                ['lookupBasis', 'lookup', 'citation', 'sourceKey', 'object', 'target'].includes(key)
              )
                anchors.add(key + ':' + JSON.stringify(field));
            }
            visit(field, depth + 1);
          }
        }
        visit(obj, 0);
        const short = [...anchors].join(' | ') + SOFT_COMPACTED_SUFFIX;
        return anchors.size > 0 && short.length < content.length ? short : content;
      }
      if (parts.length > 0) return `${parts.join(' | ')}${SOFT_COMPACTED_SUFFIX}`;
    }
  } catch {
    return compactPlainTextResult(content);
  }
  return compactPlainTextResult(content);
}

export function messageTokens(message: ChatMessage): number {
  return (
    MESSAGE_OVERHEAD +
    estimateTokens(message.content ?? '') +
    (message.role === 'assistant' && message.toolCalls !== undefined
      ? estimateTokens(JSON.stringify(message.toolCalls))
      : 0)
  );
}

/** Estimated prompt tokens of these messages with the given static tool definitions. */
export function estimateRequestTokens(messages: readonly ChatMessage[], tools: unknown): number {
  const toolsTokens = estimateTokens(JSON.stringify(tools));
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
    /** Keep receipt result/object/reason and dereference entry fields. */
    readonly preserveOutcomeFields?: boolean;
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
    const next = softCompactToolResult(content, input.thresholdChars, {
      preserveReferences: true,
      ...(input.preserveOutcomeFields === true ? { preserveOutcomeFields: true } : {}),
    });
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
