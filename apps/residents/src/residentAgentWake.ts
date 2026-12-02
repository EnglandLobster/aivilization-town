import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionUsage,
  ChatMessage,
} from '@aivilization/llm';
import {
  executeResidentAgentTool,
  RESIDENT_AGENT_TOOLS,
  type ResidentAgentInvoke,
} from './residentAgentTools';
import type { TownConnection } from './townConnection';

/**
 * One wake of the native resident: completions and tool execution over a message list that
 * already ends with the wake's user message, until the resident replies, waits, or a limit
 * closes the wake with one completion without tools that asks for the handoff; then, past the
 * compaction threshold, the handoff the next conversation opens with. The caller owns the
 * conversation and the trace; this only grows `messages` and reports what happened.
 */

/** Size estimate when the provider reports no usage: about three characters per token. */
const CHARS_PER_TOKEN = 3;
/** Cap on one tool result kept in the conversation; the runtime bounds results at 24,000 data characters. */
export const MAX_TOOL_OUTPUT_CHARS = 24_000;
export const CONVERSATION_FULL =
  'CONVERSATION FULL: this conversation closes after this reply. The next you starts a new one with the full context and this handoff only; your notebook and the town records remain. No more tools can run now. Reply in Chinese with your handoff: what you are doing, intend and owe, and what you are waiting for.';

export type WakeEnd =
  | 'reply'
  | 'waiting'
  | 'budget-exhausted'
  | 'step-limit'
  | 'conversation-full'
  | 'aborted'
  | 'provider-error';
export type ToolTrace = {
  readonly callId: string;
  readonly tool: string;
  readonly arguments: string;
  readonly capability: string | null;
  readonly ok: boolean;
  readonly elapsedMs: number;
  readonly output: string;
};
export type WakeUsage = {
  completions: number;
  promptTokens: number;
  cachedPromptTokens: number;
  completionTokens: number;
};
export type WakeInput = {
  readonly client: ChatCompletionClient;
  readonly model: string;
  readonly connection: TownConnection;
  readonly invoke: ResidentAgentInvoke | undefined;
  readonly signal: AbortSignal;
  readonly maxSteps: number;
  readonly compactTokens: number;
  readonly hardLimitTokens: number;
  /** Called after each completed tool step the wake goes on from, so the caller can save it. */
  readonly onStep?: (step: WakeStep) => void;
};
export type WakeOutcome = {
  readonly end: WakeEnd;
  readonly error: string | undefined;
  /** The handoff: the wait's summary, else the last text. */
  readonly summary: string;
  /** The last non-empty assistant text of the wake. */
  readonly lastText: string;
  /** Tool results with their full output, by message index. */
  readonly tools: ReadonlyMap<number, ToolTrace>;
  readonly steps: readonly Record<string, unknown>[];
  readonly usage: WakeUsage;
  /** Tool calls that reached the town. */
  readonly commands: number;
  readonly sizeTokens: number;
  readonly compactNext: boolean;
  readonly handoff: 'written' | 'failed' | undefined;
  /**
   * Length of `messages` after the wake's last completed tool step (an assistant message and an
   * answer to each of its calls); undefined before the first. What a cut-off wake keeps.
   */
  readonly completeAt: number | undefined;
  /** The conversation's size at that step. */
  readonly sizeAtComplete: number;
};
export type WakeStep = {
  readonly completeAt: number;
  readonly sizeTokens: number;
  readonly commands: number;
};

const requestChars = (messages: readonly ChatMessage[]) =>
  JSON.stringify(messages).length + JSON.stringify(RESIDENT_AGENT_TOOLS).length;
const sizeOf = (usage: ChatCompletionUsage | undefined, messages: readonly ChatMessage[]) =>
  usage !== undefined && usage.promptTokens > 0
    ? usage.promptTokens + usage.completionTokens
    : Math.ceil(requestChars(messages) / CHARS_PER_TOKEN);
const errorOf = (content: string): unknown => {
  try {
    return (JSON.parse(content) as { error?: unknown } | null)?.error;
  } catch {
    return undefined;
  }
};
function addUsage(total: WakeUsage, usage: ChatCompletionUsage | undefined) {
  total.completions++;
  total.promptTokens += usage?.promptTokens ?? 0;
  total.cachedPromptTokens += usage?.cachedPromptTokens ?? 0;
  total.completionTokens += usage?.completionTokens ?? 0;
}
const capped = (content: string) =>
  content.length > MAX_TOOL_OUTPUT_CHARS
    ? `${content.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[output truncated: ${content.length - MAX_TOOL_OUTPUT_CHARS} more characters; narrow the query]`
    : content;

/** Runs one wake, appending to `messages`. Never throws: a failure is reported as its end. */
export async function runResidentAgentWake(
  input: WakeInput,
  messages: ChatMessage[],
): Promise<WakeOutcome> {
  // Tool results with their full output by message index, for the trace.
  const tools = new Map<number, ToolTrace>();
  const steps: Record<string, unknown>[] = [];
  const usage: WakeUsage = {
    completions: 0,
    promptTokens: 0,
    cachedPromptTokens: 0,
    completionTokens: 0,
  };
  let commands = 0;
  let end: WakeEnd = 'reply';
  let summary = '';
  let lastText = '';
  let error: string | undefined;
  let sizeTokens = 0;
  let compactNext = false;
  let handoff: 'written' | 'failed' | undefined;
  let completeAt: number | undefined;
  let sizeAtComplete = 0;
  // After the budget, step limit or hard size limit, one completion without tools asks for the
  // handoff.
  let closing: 'budget-exhausted' | 'step-limit' | 'conversation-full' | undefined;
  const answerUnrun = (calls: readonly { readonly id: string }[]) => {
    // Every call needs an answer before the conversation can go on; nothing more runs.
    for (const call of calls)
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        content: JSON.stringify({ ok: false, error: 'not-run-wake-ended' }),
      });
  };
  const complete = async (toolChoice: 'none' | undefined) => {
    const from = Date.now();
    const result = await input.client.complete({
      model: input.model,
      messages,
      tools: RESIDENT_AGENT_TOOLS,
      ...(toolChoice ? { toolChoice } : {}),
      signal: input.signal,
    });
    addUsage(usage, result.usage);
    sizeTokens = sizeOf(result.usage, messages);
    const message: ChatAssistantMessage = result.message;
    messages.push(message);
    const text = message.content?.trim() ?? '';
    if (text) lastText = text;
    steps.push({
      step: steps.length + 1,
      latencyMs: Date.now() - from,
      attempts: result.attempts,
      model: result.model,
      finishReason: result.finishReason,
      usage: result.usage ?? null,
      toolCalls: message.toolCalls?.length ?? 0,
    });
    return { message, text };
  };
  try {
    for (let step = 1; ; step++) {
      const { message, text } = await complete(closing ? 'none' : undefined);
      const calls = message.toolCalls ?? [];
      if (closing || calls.length === 0) {
        answerUnrun(calls);
        summary = text || lastText;
        end = closing ?? 'reply';
        break;
      }
      let stop: 'waiting' | 'budget-exhausted' | undefined;
      for (const [index, call] of calls.entries()) {
        if (stop !== undefined || input.signal.aborted) {
          answerUnrun(calls.slice(index));
          break;
        }
        const from = Date.now();
        const outcome = await executeResidentAgentTool(call, input.connection, input.invoke);
        if (outcome.capability !== undefined) commands++;
        tools.set(messages.length, {
          callId: call.id,
          tool: call.name,
          arguments: call.arguments,
          capability: outcome.capability ?? null,
          ok: outcome.ok,
          elapsedMs: Date.now() - from,
          output: outcome.content,
        });
        messages.push({ role: 'tool', toolCallId: call.id, content: capped(outcome.content) });
        if (outcome.capability === 'schedule.wait' && outcome.ok) {
          stop = 'waiting';
          // The handoff the resident wrote for the wait wins over text in the same reply, which
          // is usually narration ("I'll wait now").
          const written = outcome.arguments?.summary;
          summary = (typeof written === 'string' && written) || text;
        } else if (errorOf(outcome.content) === 'turn-budget-exhausted') stop = 'budget-exhausted';
      }
      // Every call of this step has its answer: a cut-off from here on keeps it.
      completeAt = messages.length;
      sizeAtComplete = sizeTokens;
      // A successful wait is the wake's own end; an abort arriving after it cuts nothing off.
      if (stop === 'waiting') {
        end = 'waiting';
        break;
      }
      input.signal.throwIfAborted();
      input.onStep?.({ completeAt, sizeTokens, commands });
      if (sizeTokens >= input.hardLimitTokens) {
        closing = 'conversation-full';
        compactNext = true;
        messages.push({ role: 'user', content: CONVERSATION_FULL });
      } else if (stop === 'budget-exhausted' || step >= input.maxSteps) {
        closing = stop ?? 'step-limit';
        messages.push({
          role: 'user',
          content: `WAKE ENDED (${closing}): no more tools can run now. Reply with your brief handoff.`,
        });
      }
    }
    if (closing === 'conversation-full') handoff = 'written';
    else if (sizeTokens >= input.compactTokens) {
      // Over the threshold: the resident writes the handoff the next conversation opens with.
      compactNext = true;
      const before = messages.length;
      messages.push({ role: 'user', content: CONVERSATION_FULL });
      try {
        const { message, text } = await complete('none');
        answerUnrun(message.toolCalls ?? []);
        if (text) summary = text;
        handoff = 'written';
      } catch {
        // The wake itself completed; the next conversation opens with the earlier handoff.
        messages.length = before;
        handoff = 'failed';
      }
    }
  } catch (caught) {
    end = input.signal.aborted ? 'aborted' : 'provider-error';
    error = caught instanceof Error ? caught.message : String(caught);
  }
  return {
    end,
    error,
    summary,
    lastText,
    tools,
    steps,
    usage,
    commands,
    sizeTokens,
    compactNext,
    handoff,
    completeAt,
    sizeAtComplete,
  };
}
