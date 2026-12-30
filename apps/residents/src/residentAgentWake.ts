import { measureRequest, type RequestMeasurement, type RequestClass } from './requestMeasurement';
import {
  ChatCompletionError,
  endedAtOutputLimit,
  type ChatAssistantMessage,
  type ChatCompletionClient,
  type ChatCompletionUsage,
  type ChatMessage,
  type ChatTool,
  type ModelAdmission,
} from '@aivilization/llm';
import { isTownTool, toolCallRecordSource } from '@aivilization/worker';
import { holdsAnswer, type HeldCall } from './conversationRecords';
import { cutToolResult } from './softCompaction';
import {
  executeResidentAgentTool,
  invokeTown,
  residentAgentToolsFor,
  type ResidentAgentInvoke,
  type ResidentAgentToolOutcome,
} from './residentAgentTools';
import { refusalCode } from './residentAgentReceipt';
import type { TownConnection } from './townConnection';
import type { WakeBudget } from './wakeBudget';
import type { ResidentMemorySession } from './memory/memorySession';
import { RESIDENT_FEEDBACK_TOOL_NAME, type ResidentFeedbackSession } from './residentFeedback';
import {
  HighRiskGate,
  type HighRiskActionCheckLoader,
  type HighRiskGateStats,
} from './highRiskGate';

/**
 * One wake of the native resident: completions and tool execution over a message list that
 * already ends with the wake's user message, until the resident replies, waits, or a guardrail
 * (the one step guardrail, the repeated-failure guardrail or the hard size limit) closes the wake
 * with one text-only completion that keeps the same tools prefix and asks for the handoff in the
 * user message. A wake is of one instant of the town (`WakePace`): one that takes long, or whose
 * answer comes when the clock has gone on, ends as `goes-on` and the resident goes on with it at
 * the next instant, in the same conversation and the same sitting. Reaching `compactTokens` or
 * `hardLimitTokens` ends the wake with `compaction`: the caller folds the SAME conversation, with no
 * further request to the model. A provider answer that the conversation exceeds the
 * model's context ends the wake as `context-overflow`; what to keep is the caller's decision. A
 * refusal of what was sent (`rejection: 'request'`, a 4xx other than one about access or timing)
 * also sets `compactNext`. The caller owns the conversation and the trace; this only grows
 * `messages` and reports what happened.
 */

/**
 * What `complete` throws when the provider's client failed: only these (and the wake's own abort)
 * end a wake as a provider failure. Anything else thrown during a wake, such as a step that could
 * not be saved (a full disk) or a program error, is the caller's and is thrown on.
 */
class ProviderFailure extends Error {
  constructor(readonly failure: unknown) {
    super(failure instanceof Error ? failure.message : String(failure));
    this.name = 'ProviderFailure';
  }
}

/** Size estimate when the provider reports no usage: about three characters per token. */
const CHARS_PER_TOKEN = 3;
/** Cap on one tool result kept in the conversation; the runtime bounds results at 24,000 data characters. */
export const MAX_TOOL_OUTPUT_CHARS = 24_000;
/** Default wake step guardrail (the one limit for adult, child and reply wakes). */
export const DEFAULT_WAKE_STEP_GUARDRAIL = 40;
/** Kimi-style consecutive error reminder threshold. */
export const LOOP_REMIND_AT = 3;
/** Kimi-style consecutive error hard-stop threshold. */
export const LOOP_STOP_AT = 6;
/** Dynamic reminder tag reporting the actual consecutive failure count (same-tool or mixed). */
export function loopReminderTag(attempts: number, mixed = false): string {
  if (mixed)
    return `<system-reminder>你已连续 ${attempts} 次工具调用失败（不同工具连续报错）。请暂停盲目重试，先核实上方错误提示、用 query_table 检查状态，或直接调用 wait_until 结束本轮等待时机。</system-reminder>`;
  return `<system-reminder>你已连续 ${attempts} 次调用该工具失败。请停止重复相同参数，按上方 Next 提示换一种做法（如先 go_to 到场、query_table 核实，或直接调用 wait_until 结束本轮等待时机）。</system-reminder>`;
}
export function loopHardStopTag(attempts: number): string {
  return `<system-reminder>你已连续 ${attempts} 次工具调用失败，本轮将停止继续执行工具。请根据已有信息结束本轮并等待下一步时机。</system-reminder>`;
}
export const LOOP_REMINDER_TAG = loopReminderTag(LOOP_REMIND_AT);
export const LOOP_HARD_STOP_TAG = loopHardStopTag(LOOP_STOP_AT);
const reminder = (text: string): string => `<system-reminder>${text}</system-reminder>`;
/** What the resident is asked for in a reply that ends a wake: text, which becomes the handoff. */
export const HANDOFF_ONLY =
  '现在不能再用工具了，不要调用任何工具，只用文字回复：简短写下你停在哪、接下来打算做什么、欠着谁什么、在等谁。';
const NOT_RUN_WAKE_ENDED = reminder('没有执行：这次醒来在轮到它之前已经结束。');
/** The answer to each call of a reply cut at the output limit. */
const NOT_RUN_OUTPUT_LIMIT = reminder(
  '没有执行：你的回复超出输出上限被截断，工具调用可能不完整，所以一个都没有执行。请重发，少放几个调用或写短一些。',
);

const isJsonObject = (raw: string) => {
  if (raw.trim() === '') return true;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
};
/**
 * A reply as the conversation keeps it. Tool-call arguments that are not a JSON object (cut at the
 * output limit, or malformed) would be sent back with every later request, and a server that
 * parses them refuses the whole conversation: such a call is kept with empty arguments. The call
 * is still answered from what the model wrote.
 */
const keepable = (message: ChatAssistantMessage): ChatAssistantMessage =>
  message.toolCalls?.some((call) => !isJsonObject(call.arguments))
    ? {
        ...message,
        toolCalls: message.toolCalls.map((call) =>
          isJsonObject(call.arguments) ? call : { ...call, arguments: '{}' },
        ),
      }
    : message;

/** HTTP statuses of a refusal that is about who asks or where, not about what was sent. */
const REFUSED_FOR_ACCESS = [401, 402, 403, 404];
/** 4xx statuses about timing (a timeout, the request rate), not a refusal of the request. */
const NOT_A_REFUSAL = [408, 429];
/**
 * How the provider refused a request (a 4xx it will answer the same way again):
 * - `access`: about who asks or where (a wrong key, no credit, a missing model or path). The same
 *   for every resident; a runner stops.
 * - `request`: about what was sent (a malformed or filtered request, HTTP 400/422 and the like).
 *   It is this resident's conversation: it is closed, and a new one may succeed.
 */
export type WakeRejection = 'access' | 'request';

export type LoopStop = {
  readonly tool: string;
  readonly attempts: number;
  readonly mixed?: boolean;
  readonly error?: string;
};

/** The message that closes a wake at a limit before its handoff. */
function wakeEnded(limit: 'step-limit' | 'loop-stopped', loop?: LoopStop): string {
  const why =
    limit === 'step-limit'
      ? '这次醒来的步数用完了。'
      : loop?.mixed === true
        ? `连续 ${loop.attempts} 次工具调用都失败了，这次醒来到此为止。`
        : `${loop?.tool ?? '同一个工具'} 连续失败了 ${loop?.attempts ?? LOOP_STOP_AT} 次，这次醒来到此为止。`;
  return reminder(`${why}${HANDOFF_ONLY}`);
}

export type WakeEnd =
  | 'reply'
  | 'waiting'
  | 'step-limit'
  | 'loop-stopped'
  /** The town's clock could not wait for the rest: they go on with it at the next instant. */
  | 'goes-on'
  | 'conversation-full'
  /** The provider answered that the conversation is larger than the model's context. */
  | 'context-overflow'
  | 'aborted'
  | 'provider-error';
export type ToolTrace = {
  readonly callId: string;
  readonly tool: string;
  readonly arguments: string;
  readonly capability: string | null;
  /** The mechanism operation a `feature.invoke` call ran (tool-diagnostics-v1). */
  readonly operation?: string;
  readonly ok: boolean;
  readonly elapsedMs: number;
  readonly output: string;
  /** The town's own reason for a refusal nobody has words for. */
  readonly cause?: string;
};
export type WakeUsage = {
  completions: number;
  promptTokens: number;
  cachedPromptTokens: number;
  completionTokens: number;
};

type WakeInput = {
  readonly client: ChatCompletionClient;
  /** Names the conversation to the provider (routing and caching), where the client sends one. */
  readonly sessionId?: string;
  readonly model: string;
  readonly connection: TownConnection;
  readonly invoke: ResidentAgentInvoke | undefined;
  /** The resident; with each request ID it gives the source of the town's record of a call. */
  readonly actorId: string;
  readonly signal: AbortSignal;
  /** The town's clock, as this wake holds on to it. Undefined: it waits for as long as it takes. */
  readonly pace?: Pick<WakeBudget, 'asks' | 'isInTime' | 'isLong'>;
  /** Where in the messages this sitting began: earlier than this wake when it goes on with one. */
  readonly sittingFrom?: number;
  /** The wake's class and admission clock at the model gateway (`model-gateway-v1`). */
  readonly admission?: ModelAdmission;
  readonly now: () => number;
  /** The one wake guardrail (default 40), not a per-turn budget. */
  readonly maxSteps: number;
  /** Of the backend that answers now: a wake may go on on a smaller one (`backends.ts`). */
  readonly limits: () => WakeLimits;
  /** Called after each completed tool step the wake goes on from, so the caller can save it. */
  readonly onStep?: (step: WakeStep) => void;
  /** The town explicitly enabled the read-only balance-of-payments view. */
  readonly balanceOfPayments?: boolean;
  /** The tools offered (default the full set, `RESIDENT_AGENT_TOOLS`). */
  readonly tools?: readonly ChatTool[];
  /** Cap on one tool result kept in the messages (default `MAX_TOOL_OUTPUT_CHARS`). */
  readonly maxToolOutputChars?: number;
  /**
   * The messages one request sends, from the wake's messages.
   * Absent: the messages as they are (a continuing conversation never rewrites them).
   */
  readonly fit?: (messages: ChatMessage[]) => readonly ChatMessage[];
  /** Optional call-count copy of the same guardrail (kept for the town's refusal path). */
  readonly maxCalls?: number;
  /**
   * resident-memory-v2: the per-wake memory session. Its policy selects the v2 tool table and
   * closing prompt; `remember`/`recall` run locally through it and never touch the town.
   */
  readonly memory?: ResidentMemorySession;
  /**
   * resident-experience-graph (memory architecture phase 2, lane B): the town's read-only check of
   * a parsed call before it runs. Present: a guarded action whose counterparty's necessary facts
   * this request did not render is answered once per wake and person with those facts instead of
   * running (`highRiskGate.ts`). Absent: every call runs as before, byte for byte.
   */
  readonly highRiskCheck?: HighRiskActionCheckLoader;
  /** Phase-2 lane C: class of the wake's first request (defaults to continuation). */
  readonly initialRequestClass?: RequestClass;
  /** Rebuild only the wire view. Original messages stay intact for checkpoints and memory. */
  readonly recoverOverflow?: (messages: readonly ChatMessage[]) => readonly ChatMessage[];
  /** The conversation is longer than this backend keeps one: rebuilt before the first request. */
  readonly foldFirst?: boolean;
  /** Debug-phase local `feedback` tool enabled for this wake (`ai-native`). */
  readonly debugFeedback?: boolean;
  /** Per-wake local side-channel session for `feedback` calls. */
  readonly feedback?: ResidentFeedbackSession;
};
/** From where on a conversation is folded, and where a wake ends for it. */
export type WakeLimits = { readonly compactTokens: number; readonly hardLimitTokens: number };
export type WakeOutcome = {
  readonly end: WakeEnd;
  readonly error: string | undefined;
  /** The provider refused the request itself (not a transient failure); see `WakeRejection`. */
  readonly rejection: WakeRejection | undefined;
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
  /**
   * Length of `messages` after the wake's last completed tool step (an assistant message and an
   * answer to each of its calls); undefined before the first. What a cut-off wake keeps.
   */
  readonly completeAt: number | undefined;
  /** The conversation's size at that step. */
  readonly sizeAtComplete: number;
  /** This wake's calls whose answer the conversation holds (index into `messages`). */
  readonly heldCalls: readonly HeldCall[];
  /** The conversation reached the threshold or the hard limit: the caller folds it. */
  readonly compaction?: 'threshold' | 'hard-limit';
  /** Set when identical failing calls in a row stopped the wake (`end: 'loop-stopped'`). */
  readonly loopStop?: LoopStop;
  /** With `highRiskCheck`: what the pre-commit check did this wake. */
  readonly necessaryChecks?: HighRiskGateStats;
  /** Phase-2 lane C: every provider request attempted, including failed/overflow attempts. */
  readonly requestMeasurements: readonly RequestMeasurement[];
  /** Number of in-place overflow rebuilds that retried an unfinished request. */
  readonly overflowRebuilds?: number;
};
type WakeStep = {
  readonly completeAt: number;
  readonly sizeTokens: number;
  readonly commands: number;
  readonly heldCalls: readonly HeldCall[];
};

const requestChars = (messages: readonly ChatMessage[], tools: readonly ChatTool[]) =>
  JSON.stringify(messages).length + JSON.stringify(tools).length;
const sizeOf = (
  usage: ChatCompletionUsage | undefined,
  messages: readonly ChatMessage[],
  tools: readonly ChatTool[],
) =>
  usage !== undefined && usage.promptTokens > 0
    ? usage.promptTokens + usage.completionTokens
    : Math.ceil(requestChars(messages, tools) / CHARS_PER_TOKEN);
const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, sortKeys(entry)]),
  );
};
/** Exact arguments for the repeat guardrail: equal JSON objects are equal regardless of key order. */
const canonicalArguments = (raw: string): string => {
  try {
    return JSON.stringify(sortKeys(JSON.parse(raw)));
  } catch {
    return raw.trim();
  }
};
const parsedObject = (raw: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = raw.trim() === '' ? {} : JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};
const numericText = (value: unknown): string | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const compact = value.trim().replace(/\s+/gu, '');
  if (compact === '') return undefined;
  const m = /^[¥￥]?(-?\d+(?:\.\d+)?)/u.exec(compact);
  return m === null ? compact : String(Number(m[1]));
};
const scalarText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim().replace(/\s+/gu, ' ');
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
};
/**
 * The same success key within one wake for `transfer_pay`: same recipient and same amount or
 * good+quantity (a changed note is not a new payment). Other tools and malformed calls return
 * undefined and keep their own semantics; different recipients differ.
 */
export function successfulCallKey(name: string, rawArguments: string): string | undefined {
  if (name !== 'transfer_pay') return undefined;
  const args = parsedObject(rawArguments);
  if (args === undefined) return undefined;
  const to = scalarText(args.to_account);
  if (to === undefined) return undefined;
  const amount = numericText(args.amount_yuan);
  if (amount !== undefined) return `${name}|${to}|money|${amount}`;
  const commodity = scalarText(args.commodity);
  const quantity = numericText(args.quantity);
  if (commodity !== undefined && quantity !== undefined)
    return `${name}|${to}|goods|${commodity}|${quantity}`;
  return undefined;
}
/** A read of a table or of one's own memory: asking again in one wake changes nothing. */
const isRead = (name: string): boolean => name === 'query_table' || name === 'recall_memory';

const UNCHANGED_READ_NOTE = '跟你这次醒来前面看到的一样，没有变化。';

const UNHEARD_NOTE =
  '刚才这段字只有你自己看得到，没有人听见。要说给谁听，现在用 talk；没有要说的，就用 wait_until 收尾。';

function guardrailNotice(
  step: number,
  commands: number,
  maxSteps: number,
  remaining: number,
): string {
  return reminder(
    `这次醒来已走了 ${step} 步（${commands} 次工具调用），上限 ${maxSteps} 步，再有 ${remaining} 步就会结束，之后不能再用工具。把没做完和下次要知道的事写进 wait_until 的 summary 收尾；没做完的下次醒来可以继续。`,
  );
}

const DUPLICATE_CALL_NOTE =
  '刚才已经办过（同一次醒来内重复调用，未再执行、未再扣钱）；这是刚才的回执。';
const duplicateCallOutcome = (prior: ResidentAgentToolOutcome): ResidentAgentToolOutcome => ({
  ...prior,
  content: `${DUPLICATE_CALL_NOTE}\n${prior.content}`,
});
function addUsage(total: WakeUsage, usage: ChatCompletionUsage | undefined) {
  total.completions++;
  total.promptTokens += usage?.promptTokens ?? 0;
  total.cachedPromptTokens += usage?.cachedPromptTokens ?? 0;
  total.completionTokens += usage?.completionTokens ?? 0;
}
/**
 * What a sitting has come to before this wake goes on with it, read from its own messages: the steps
 * taken, the failures in a row it ended with, and the payments made. The guardrails are the
 * sitting's, however many instants it takes.
 */
function sittingSoFar(messages: readonly ChatMessage[]) {
  const calls = new Map<string, { readonly name: string; readonly arguments: string }>();
  const paid = new Map<string, ResidentAgentToolOutcome>();
  let steps = 0;
  let failing:
    | { readonly tool: string; readonly attempts: number; readonly error?: string }
    | undefined;
  let failures = 0;
  let unheardSaid = false;
  for (const message of messages) {
    if (message.role === 'assistant') {
      steps++;
      for (const call of message.toolCalls ?? []) calls.set(call.id, call);
    } else if (message.role === 'user') unheardSaid ||= message.content === reminder(UNHEARD_NOTE);
    if (message.role !== 'tool') continue;
    const call = calls.get(message.toolCallId);
    const error = refusalCode(message.content);
    if (call === undefined || error === 'necessary-facts') continue;
    if (error !== undefined) {
      const attempts = failing?.tool === call.name ? failing.attempts + 1 : 1;
      failing = { tool: call.name, attempts, error };
      failures++;
    } else if (holdsAnswer(message.content)) {
      failing = undefined;
      failures = 0;
      const key = successfulCallKey(call.name, call.arguments);
      if (key !== undefined) paid.set(key, { ok: true, content: message.content });
    }
  }
  return { steps, failing, failures, paid, unheardSaid };
}
/**
 * Runs one wake, appending to `messages`. A provider failure or an abort is reported as its end;
 * only what is not the provider's is thrown: an `onStep` that fails (a full disk) or a program
 * error.
 */
export async function runResidentAgentWake(
  input: WakeInput,
  messages: ChatMessage[],
): Promise<WakeOutcome> {
  // Tool results with their full output by message index, for the trace.
  const tools = new Map<number, ToolTrace>();
  const offered = input.tools ?? residentAgentToolsFor(input.debugFeedback === true);
  const maxToolChars = input.maxToolOutputChars ?? MAX_TOOL_OUTPUT_CHARS;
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
  let rejection: WakeRejection | undefined;
  let sizeTokens = 0;
  let compactNext = false;
  let compaction: 'threshold' | 'hard-limit' | undefined;
  let completeAt: number | undefined;
  let sizeAtComplete = 0;
  const heldCalls: HeldCall[] = [];
  const before = sittingSoFar(messages.slice(input.sittingFrom ?? messages.length));
  /** Successful money/goods calls already run in this sitting, keyed by recipient/amount or handle. */
  const successfulCalls = before.paid;
  /** Read-only calls already answered in this wake: signature → normalized full result. */
  const seenReads = new Map<string, string>();
  let guardrailNoticed = false;
  let { unheardSaid } = before;
  const guardrailNoticeAt = Math.max(1, Math.min(5, Math.floor(input.maxSteps * 0.2)));
  // The request ID of the call being run, once the town has answered it. The driver generates
  // every request ID, so it knows the source of the town's record of the call.
  let answered: string | undefined;
  const invoke = input.invoke ?? invokeTown;
  const noting: ResidentAgentInvoke = async (request, connection) => {
    const result = await invoke(request, connection);
    answered = request.requestId;
    return result;
  };
  // After the step guardrail or loop guardrail, one closing completion keeps the same tools prefix
  // and asks for the handoff in its user message.
  let closing: 'step-limit' | 'loop-stopped' | undefined;
  let aiSameToolFailure = before.failing;
  let aiTotalConsecutiveErrors = before.failures;
  let loopStop: LoopStop | undefined;
  // A message appended after the last completion counts toward the conversation's size at
  // once (estimated), so a step whose results are large reaches the hard limit at that step,
  // not one completion later; the next completion's usage replaces the estimate.
  const append = (message: ChatMessage) => {
    messages.push(message);
    sizeTokens += Math.ceil(JSON.stringify(message).length / CHARS_PER_TOKEN);
  };
  const answerUnrun = (calls: readonly { readonly id: string }[], content = NOT_RUN_WAKE_ENDED) => {
    // Every call needs an answer before the conversation can go on.
    for (const call of calls) append({ role: 'tool', toolCallId: call.id, content });
  };
  const gate =
    input.highRiskCheck === undefined ? undefined : new HighRiskGate(input.highRiskCheck);
  const requestMeasurements: RequestMeasurement[] = [];
  let requestClass: RequestClass = input.initialRequestClass ?? 'continuation';
  let overflowRebuilds = 0;
  let recovered: readonly ChatMessage[] | undefined;
  let resumeAt = 0;
  const briefingIndex = messages.length - 1;
  const rebuild = (recover: NonNullable<WakeInput['recoverOverflow']>) => {
    recovered = recover(messages);
    resumeAt = messages.length;
    overflowRebuilds++;
    requestClass = 'compaction-rebuild';
  };
  if (input.foldFirst === true && input.recoverOverflow) rebuild(input.recoverOverflow);
  const complete = async () => {
    for (;;) {
      const sent =
        recovered === undefined
          ? (input.fit?.(messages) ?? messages)
          : [...recovered, ...messages.slice(resumeAt)];
      gate?.observeRequest(sent);
      const from = input.now();
      const measurement = {
        index: requestMeasurements.length + 1,
        requestClass,
        model: input.model,
        briefingIndex: recovered === undefined ? briefingIndex : 1,
        sent,
        offered,
      };
      let result: Awaited<ReturnType<ChatCompletionClient['complete']>>;
      input.pace?.asks();
      try {
        result = await input.client.complete({
          model: input.model,
          messages: sent,
          measureRequest: true,
          tools: offered,
          signal: input.signal,
          ...(input.admission === undefined ? {} : { admission: input.admission }),
          ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        });
      } catch (failure) {
        const provider = failure instanceof ChatCompletionError ? failure : undefined;
        const overflow = provider?.contextOverflow === true;
        requestMeasurements.push(
          measureRequest({
            ...measurement,
            ok: false,
            error: failure instanceof Error ? failure.message : String(failure),
            contextOverflow: overflow,
            ...(provider?.status === undefined ? {} : { status: provider.status }),
            elapsedMs: input.now() - from,
          }),
        );
        if (overflow && input.recoverOverflow && !recovered && !input.signal.aborted) {
          rebuild(input.recoverOverflow);
          continue;
        }
        throw new ProviderFailure(failure);
      }
      addUsage(usage, result.usage);
      // The handoff that closes a wake does nothing in the town: it is never too late.
      const isLate = closing === undefined && input.pace?.isInTime() === false;
      if (!isLate) sizeTokens = sizeOf(result.usage, sent, offered);
      requestMeasurements.push(
        measureRequest({
          ...measurement,
          ok: true,
          actualPromptTokens: result.usage?.promptTokens,
          serializedChars: result.measurement?.serializedChars,
          cachedPromptTokens:
            result.measurement?.cacheReported === false
              ? undefined
              : result.usage?.cachedPromptTokens,
          completionTokens: result.usage?.completionTokens,
          providerAttempts: result.attempts,
          elapsedMs: input.now() - from,
        }),
      );
      requestClass = 'continuation';
      const message: ChatAssistantMessage = result.message;
      const text = message.content?.trim() ?? '';
      steps.push({
        ...(isLate ? { late: true } : {}),
        step: steps.length + 1,
        latencyMs: input.now() - from,
        attempts: result.attempts,
        model: result.model,
        finishReason: result.finishReason,
        usage: result.usage ?? null,
        toolCalls: message.toolCalls?.length ?? 0,
      });
      // Thought about an instant that is gone: they are asked again, about the one that is here.
      if (isLate) return undefined;
      messages.push(keepable(message));
      if (text) lastText = text;
      return { message, text, cut: endedAtOutputLimit(result.finishReason) };
    }
  };
  try {
    for (let step = before.steps + 1; ; step++) {
      if (completeAt !== undefined && !closing && input.pace?.isLong() === true) {
        end = 'goes-on';
        break;
      }
      const answer = await complete();
      if (answer === undefined) {
        end = 'goes-on';
        break;
      }
      const { message, text, cut } = answer;
      const calls = message.toolCalls ?? [];
      // Words written beside no call reach nobody. Said once, while there is still time to say them.
      if (!closing && calls.length === 0 && text !== '' && !unheardSaid && step < input.maxSteps) {
        unheardSaid = true;
        append({ role: 'user', content: reminder(UNHEARD_NOTE) });
        completeAt = messages.length;
        sizeAtComplete = sizeTokens;
        continue;
      }
      if (closing || calls.length === 0) {
        answerUnrun(calls);
        summary = text || lastText;
        end = closing ?? 'reply';
        break;
      }
      let stop: 'waiting' | 'step-limit' | 'loop-stopped' | undefined;
      gate?.beginBatch();
      // A reply cut at the output limit may hold truncated arguments or lack its last calls:
      // none of its calls runs, and the step counts against the guardrail like any other.
      if (cut) answerUnrun(calls, NOT_RUN_OUTPUT_LIMIT);
      for (const [index, call] of (cut ? [] : calls).entries()) {
        if (stop !== undefined || input.signal.aborted) {
          answerUnrun(calls.slice(index));
          break;
        }
        if (input.maxCalls !== undefined && commands >= input.maxCalls) {
          // One shared guardrail: do not send more of this reply's calls past it; end the step
          // and ask for the handoff.
          answerUnrun(calls.slice(index));
          stop = 'step-limit';
          break;
        }
        const from = input.now();
        const successKey = successfulCallKey(call.name, call.arguments);
        const cached = successKey === undefined ? undefined : successfulCalls.get(successKey);
        let outcome: ResidentAgentToolOutcome;
        let duplicate = false;
        let held = false;
        if (cached !== undefined) {
          outcome = duplicateCallOutcome(cached);
          duplicate = true;
        } else {
          answered = undefined;
          outcome = await executeResidentAgentTool(
            call,
            input.connection,
            gate === undefined ? noting : gate.invokeFor(noting),
            {
              ...(input.memory === undefined ? {} : { memory: input.memory }),
              ...(input.debugFeedback === undefined ? {} : { debugFeedback: input.debugFeedback }),
              ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
            },
          );
          const hold = gate?.takeHold();
          if (hold !== undefined) {
            // Not run: the town saw nothing; earlier receipts of this batch may grow.
            held = true;
            const settled = gate!.settle(hold, messages.length);
            outcome = { ok: false, content: settled.content };
            for (const { index, content } of settled.amend) {
              messages[index] = { ...messages[index]!, content };
              const trace = tools.get(index);
              if (trace !== undefined) tools.set(index, { ...trace, output: content });
            }
          } else {
            if (call.name !== RESIDENT_FEEDBACK_TOOL_NAME) {
              input.feedback?.noteToolCall({
                tool: call.name,
                arguments: call.arguments,
                ok: outcome.ok,
                content: outcome.content,
              });
            }
            if (successKey !== undefined && outcome.ok) successfulCalls.set(successKey, outcome);
          }
        }
        if (outcome.capability !== undefined && !duplicate) commands++;
        tools.set(messages.length, {
          callId: call.id,
          tool: call.name,
          arguments: call.arguments,
          capability: outcome.capability ?? null,
          ...(outcome.operation === undefined ? {} : { operation: outcome.operation }),
          ok: outcome.ok,
          elapsedMs: duplicate ? 0 : input.now() - from,
          output: outcome.content,
          ...(outcome.cause === undefined ? {} : { cause: outcome.cause }),
        });
        let callContent = cutToolResult(outcome.content, maxToolChars);
        if (!duplicate && outcome.ok && isRead(call.name)) {
          const readSignature = `${call.name}\u0000${canonicalArguments(call.arguments)}`;
          const earlier = seenReads.get(readSignature);
          if (earlier === outcome.content) {
            callContent = reminder(UNCHANGED_READ_NOTE);
          } else {
            seenReads.set(readSignature, outcome.content);
          }
        }
        if (
          !duplicate &&
          answered !== undefined &&
          holdsAnswer(callContent) &&
          isTownTool(call.name)
        )
          heldCalls.push({
            message: messages.length,
            toolCallId: call.id,
            source: toolCallRecordSource(input.actorId, answered),
          });
        const budgetRefusal = refusalCode(outcome.content) === 'turn-budget-exhausted';
        if (outcome.ok) {
          aiSameToolFailure = undefined;
          aiTotalConsecutiveErrors = 0;
        } else if (!budgetRefusal && !held) {
          const errorValue = refusalCode(outcome.content);
          const errorText = typeof errorValue === 'string' ? errorValue : undefined;
          {
            const sameAttempts =
              aiSameToolFailure?.tool === call.name ? aiSameToolFailure.attempts + 1 : 1;
            aiSameToolFailure = {
              tool: call.name,
              attempts: sameAttempts,
              ...(errorText === undefined ? {} : { error: errorText }),
            };
            aiTotalConsecutiveErrors++;
            if (sameAttempts >= LOOP_STOP_AT || aiTotalConsecutiveErrors >= LOOP_STOP_AT) {
              const attempts = Math.max(sameAttempts, aiTotalConsecutiveErrors);
              callContent = `${callContent}\n${loopHardStopTag(attempts)}`;
              loopStop = {
                tool: call.name,
                attempts,
                ...(sameAttempts < LOOP_STOP_AT ? { mixed: true } : {}),
                ...(errorText === undefined ? {} : { error: errorText }),
              };
              stop = 'loop-stopped';
            } else if (sameAttempts >= LOOP_REMIND_AT) {
              callContent = `${callContent}\n${loopReminderTag(sameAttempts, false)}`;
            } else if (aiTotalConsecutiveErrors >= LOOP_REMIND_AT) {
              callContent = `${callContent}\n${loopReminderTag(aiTotalConsecutiveErrors, true)}`;
            }
          }
        }
        append({ role: 'tool', toolCallId: call.id, content: callContent });
        if (outcome.capability === 'wait_until' && outcome.ok) {
          stop = 'waiting';
          // The handoff the resident wrote for the wait wins over text in the same reply, which
          // is usually narration ("I'll wait now").
          const written = outcome.arguments?.summary;
          summary = (typeof written === 'string' && written) || text;
        } else if (
          outcome.capability === 'leave_town' &&
          /^(?:migrate|leave_for_good)$/u.test(String(outcome.arguments?.action)) &&
          outcome.ok
        ) {
          // They are gone from the town: there is nothing more to do in it.
          stop = 'waiting';
          summary = text;
        } else if (budgetRefusal) stop = 'step-limit';
      }
      if (stop === undefined && input.maxCalls !== undefined && commands >= input.maxCalls)
        stop = 'step-limit';
      // Every call of this step has its answer: a cut-off from here on keeps it.
      completeAt = messages.length;
      sizeAtComplete = sizeTokens;
      // A successful wait is the wake's own end; an abort arriving after it cuts nothing off.
      if (stop === 'waiting') {
        end = 'waiting';
        break;
      }
      input.signal.throwIfAborted();
      input.onStep?.({
        completeAt,
        sizeTokens,
        commands,
        heldCalls: [...heldCalls],
      });
      if (sizeTokens >= input.limits().hardLimitTokens) {
        // The conversation is folded from raw material at the hard limit; no closing request.
        compaction = 'hard-limit';
        end = 'conversation-full';
        summary = lastText;
        break;
      } else if (stop === 'loop-stopped' || stop === 'step-limit' || step >= input.maxSteps) {
        closing = stop ?? 'step-limit';
        messages.push({ role: 'user', content: wakeEnded(closing, loopStop) });
      } else {
        // The guardrail's own fact, told before it fires (not a budget and not a penalty): the
        // resident still has time to hand off and end with wait. Both the step and the call-count
        // copy of the shared guardrail count, so whichever is nearer warns first.
        const remainingSteps = input.maxSteps - step;
        const remainingCalls =
          input.maxCalls === undefined ? remainingSteps : input.maxCalls - commands;
        const remaining = Math.min(remainingSteps, remainingCalls);
        if (!guardrailNoticed && remaining > 0 && remaining <= guardrailNoticeAt) {
          guardrailNoticed = true;
          append({
            role: 'user',
            content: guardrailNotice(step, commands, input.maxSteps, remaining),
          });
        }
      }
    }
    if (
      compaction === undefined &&
      // Of a wake that came to nothing nothing is kept, so there is nothing to fold.
      !(end === 'goes-on' && completeAt === undefined) &&
      (recovered !== undefined || sizeTokens >= input.limits().compactTokens)
    )
      compaction = recovered ? 'hard-limit' : 'threshold';
  } catch (thrown) {
    // Only the provider's failure or the wake's own abort ends the wake here; a local fault (a
    // step that could not be saved) or a program error is not a provider failure.
    if (
      !(thrown instanceof ProviderFailure) &&
      !(input.signal.aborted && thrown === input.signal.reason)
    )
      throw thrown;
    const caught = thrown instanceof ProviderFailure ? thrown.failure : thrown;
    const provider = caught instanceof ChatCompletionError ? caught : undefined;
    end = input.signal.aborted
      ? 'aborted'
      : provider?.contextOverflow
        ? 'context-overflow'
        : 'provider-error';
    error = caught instanceof Error ? caught.message : String(caught);
    // Refused means the provider judged this request wrong (a 4xx it will answer the same way
    // again). A server error that says not to retry is still the provider's trouble: the turn is
    // handed back like any other failure.
    const status = provider?.status;
    if (
      end === 'provider-error' &&
      provider !== undefined &&
      !provider.retryable &&
      status !== undefined &&
      status >= 400 &&
      status < 500 &&
      !NOT_A_REFUSAL.includes(status)
    )
      rejection = REFUSED_FOR_ACCESS.includes(status) ? 'access' : 'request';
    // The conversation cannot take another request: whatever is kept of it opens anew next. So
    // too when the provider refused what was sent: the conversation may hold what it refuses, and
    // continuing it would be refused the same way in every later wake.
    if (end === 'context-overflow' || rejection === 'request') compactNext = true;
  }
  return {
    end,
    error,
    rejection,
    summary,
    lastText,
    tools,
    steps,
    usage,
    commands,
    sizeTokens,
    compactNext,
    completeAt,
    sizeAtComplete,
    heldCalls,
    ...(compaction === undefined ? {} : { compaction }),
    ...(loopStop === undefined ? {} : { loopStop }),
    ...(gate === undefined ? {} : { necessaryChecks: { ...gate.stats } }),
    requestMeasurements,
    ...(overflowRebuilds > 0 ? { overflowRebuilds } : {}),
  };
}
