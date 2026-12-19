import { createHash } from 'node:crypto';
import type { ChatCompletionClient, ChatMessage, ChatTool } from '@aivilization/llm';
import { appendMemoryEvent } from './memoryLog';
import {
  applyConsolidationReply,
  citationRetryText,
  consolidationRequest,
  consolidationUnknownRefs,
  forbiddenRetryText,
  overLimitRetryText,
  scopeWideningRetryText,
  selectConsolidationBatch,
  sourceUpgradeRetryText,
  toolCallRetryText,
} from './consolidation';
import { normalizeConsolidationEntryStamps, type WorkingMemory } from './workingMemory';

/** The settlements of this resident's money obligations (context `townMoney.lines`). */
function townMoneyLines(context: Readonly<Record<string, unknown>>): readonly string[] {
  const block = context.townMoney;
  if (block === null || typeof block !== 'object') return [];
  const lines = (block as { lines?: unknown }).lines;
  return Array.isArray(lines)
    ? lines.filter((line): line is string => typeof line === 'string')
    : [];
}

/**
 * Today's town facts shown to sleep consolidation only as a contrast (never copied as numbers):
 * the money settlements the town already made, and what changed among my stakes since last wake
 * (agreement joined/fulfilled/breached, family births/deaths, 往来 lines when the town sends them).
 */
export function townChangeLines(context: Readonly<Record<string, unknown>>): readonly string[] {
  const lines: string[] = [...townMoneyLines(context)];
  const feed = context.stakesFeed;
  if (feed !== null && typeof feed === 'object' && !Array.isArray(feed)) {
    const items = (feed as { items?: unknown }).items;
    if (Array.isArray(items)) {
      for (const item of items) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
        const text = (item as { text?: unknown }).text;
        if (typeof text === 'string' && text.trim() !== '') lines.push(text.trim());
      }
    }
  }
  return [...new Set(lines)];
}

/** Background consolidations currently running, so a test or shutdown can wait for them. */
const pendingConsolidations = new Set<Promise<void>>();
const consolidatingDirectories = new Set<string>();

/** Wait for all background sleep consolidations started so far (never blocks a wake itself). */
export async function waitForPendingConsolidations(): Promise<void> {
  while (pendingConsolidations.size > 0) await Promise.allSettled([...pendingConsolidations]);
}

/**
 * Queue one sleep consolidation without blocking the wake. It uses the resident's own model with
 * the same system prefix and tools (provider prefix cache), admission priority `background` (behind
 * every wake at the gateway), and never counts in this wake's usage. One at a time per resident.
 */
export function scheduleConsolidation(input: {
  readonly directory: string;
  readonly client: ChatCompletionClient;
  readonly model: string;
  readonly system: string;
  readonly tools: readonly ChatTool[];
  readonly promptVersion: string;
  readonly turnId: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly at: number;
  readonly atLabel?: string;
  readonly dayLengthMs: number;
  readonly nameOf: (id: string) => string;
  readonly roster: ReadonlyMap<string, string>;
  /** The run/wake signal: once aborted, no further request, retry or log entry. */
  readonly signal?: AbortSignal;
}): void {
  if (input.signal?.aborted) return;
  if (consolidatingDirectories.has(input.directory)) return;
  consolidatingDirectories.add(input.directory);
  const run = async (): Promise<void> => {
    try {
      input.signal?.throwIfAborted();
      const memory = input.memory;
      const request = consolidationRequest({
        memory,
        now: input.at,
        roster: input.roster,
        nameOf: input.nameOf,
        townChanges: townChangeLines(input.context),
      });
      const requestSha256 = createHash('sha256').update(request).digest('hex');
      // The watermark records the contiguous batch actually given to the model, never the latest
      // overall seq (which would skip earlier material).
      const batch = selectConsolidationBatch(memory, input.at);
      const lastSeq = batch.through;
      const lastJotSeq = batch.throughJot;
      const previous =
        memory.consolidation?.accepted === true ? memory.consolidation.blocks : undefined;
      const previousStamps =
        memory.consolidation?.accepted === true
          ? normalizeConsolidationEntryStamps(
              memory.consolidation.blocks,
              memory.consolidation.entryStamps,
            )
          : undefined;
      const materialFor = (extra: string) =>
        `${previous === undefined ? '' : JSON.stringify(previous)}\n${request}${extra === '' ? '' : `\n${extra}`}`;
      let extra = '';
      let reply = '';
      let retries = 0;
      let parsed = applyConsolidationReply('', {
        ...(previous === undefined ? {} : { previous }),
        ...(previousStamps === undefined ? {} : { previousStamps }),
        roster: input.roster,
        episodes: memory.episodes,
        jots: memory.jots,
        lastSeq,
        lastJotSeq,
        material: materialFor(''),
        at: input.at,
        now: input.at,
        dayLengthMs: input.dayLengthMs,
      });
      for (;;) {
        input.signal?.throwIfAborted();
        const messages: ChatMessage[] = [
          { role: 'system', content: input.system },
          { role: 'user', content: extra === '' ? request : `${request}\n\n${extra}` },
        ];
        const response = await input.client.complete({
          model: input.model,
          messages,
          tools: [...input.tools],
          admission: { priority: 'background' },
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
        input.signal?.throwIfAborted();
        const toolCalls = response.message.toolCalls ?? [];
        reply = response.message.content ?? '';
        parsed =
          toolCalls.length > 0
            ? {
                ok: false,
                reason: 'format',
                message: '整理回答里调用了工具；这一步只用文字按四块格式回答，不调用任何工具。',
              }
            : applyConsolidationReply(reply, {
                ...(previous === undefined ? {} : { previous }),
                ...(previousStamps === undefined ? {} : { previousStamps }),
                roster: input.roster,
                episodes: memory.episodes,
                jots: memory.jots,
                lastSeq,
                lastJotSeq,
                material: materialFor(extra),
                at: input.at,
                now: input.at,
                dayLengthMs: input.dayLengthMs,
              });
        if (!parsed.ok && retries === 0) {
          if (toolCalls.length > 0) {
            retries = 1;
            extra = toolCallRetryText();
            continue;
          }
          if (parsed.reason === 'over-limit') {
            retries = 1;
            extra = overLimitRetryText(parsed.over ?? []);
            continue;
          }
          if (parsed.reason === 'source-upgrade') {
            retries = 1;
            extra = sourceUpgradeRetryText(parsed.message);
            continue;
          }
          if (parsed.reason === 'scope-widening') {
            retries = 1;
            extra = scopeWideningRetryText(parsed.message);
            continue;
          }
          if (parsed.reason === 'forbidden') {
            retries = 1;
            extra = forbiddenRetryText(parsed.message);
            continue;
          }
          if (parsed.reason === 'citation') {
            retries = 1;
            extra = citationRetryText(parsed.message);
            continue;
          }
        }
        break;
      }
      input.signal?.throwIfAborted();
      const base = {
        type: 'consolidation' as const,
        turnId: input.turnId,
        at: input.at,
        ...(input.atLabel === undefined ? {} : { atLabel: input.atLabel }),
        through: lastSeq,
        throughJot: lastJotSeq,
        raw: reply,
        requestSha256,
        model: input.model,
        promptVersion: input.promptVersion,
        unknownRefs: parsed.ok
          ? parsed.unknownRefs
          : consolidationUnknownRefs(reply, {
              lastSeq,
              lastJotSeq,
              material: materialFor(extra),
            }),
        ...(retries === 0 ? {} : { retries }),
      };
      if (parsed.ok) {
        appendMemoryEvent(input.directory, {
          ...base,
          accepted: true,
          blocks: parsed.blocks,
          entryStamps: parsed.entryStamps,
          ...(parsed.wrongNames.length === 0 ? {} : { wrongNames: parsed.wrongNames }),
        });
      } else {
        appendMemoryEvent(input.directory, {
          ...base,
          accepted: false,
          reason: parsed.reason,
        });
      }
    } catch {
      // A failed or stopped background consolidation is not the wake's failure: old blocks stay
      // and the next sleep or 24-hour trigger tries again. The log is untouched.
    } finally {
      consolidatingDirectories.delete(input.directory);
    }
  };
  const promise: Promise<void> = run().finally(() => {
    pendingConsolidations.delete(promise);
  });
  pendingConsolidations.add(promise);
}
