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
import { toolCallRecordSource } from '@aivilization/worker';
import { holdsAnswer, type HeldCall } from './conversationRecords';
import { softCompactToolResult } from './softCompaction';
import {
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_SET,
  executeResidentAgentTool,
  invokeTown,
  residentAgentCapability,
  residentAgentToolsFor,
  toolCallCapability,
  type ResidentAgentInvoke,
  type ResidentAgentToolOutcome,
  type ResidentToolSet,
} from './residentAgentTools';
import { extractToolErrorCode } from './residentAgentReceipt';
import type { TownConnection } from './townConnection';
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
 * (the one step guardrail, the repeated-failure guardrail, the hard size limit, or the soft
 * deadline passed at the end of a step) closes the wake with one text-only completion that keeps
 * the same tools prefix and asks for the handoff in the user message. In the unified pipeline (`softCompact`) reaching `compactTokens` or
 * `hardLimitTokens` reports `compaction` for the caller to compact the SAME conversation in place
 * after its memory/handoff flush; absent it, the historical behavior sets `compactNext` and the
 * next conversation opens with the handoff. A provider answer that the conversation exceeds the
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
/** Identical failing tool calls in a row within one wake before the loop guardrail stops it. */
export const REPEATED_FAILURE_GUARDRAIL = 3;
/** Kimi-style consecutive error reminder threshold for `ai-native`. */
export const AI_NATIVE_LOOP_REMIND_AT = 3;
/** Kimi-style consecutive error hard-stop threshold for `ai-native`. */
export const AI_NATIVE_LOOP_STOP_AT = 6;
export const AI_NATIVE_LOOP_REMINDER_TAG =
  '<system-reminder>你已连续 3 次调用该工具失败。请停止重复相同参数，按上方 Next 提示换一种做法（如先 go_to 到场、query_table 核实，或直接调用 wait_until 结束本轮等待时机）。</system-reminder>';
export const AI_NATIVE_LOOP_HARD_STOP_TAG =
  '<system-reminder>你已连续 6 次工具调用失败，本轮将停止继续执行工具。请根据已有信息结束本轮并等待下一步时机。</system-reminder>';
const CONVERSATION_FULL =
  'CONVERSATION FULL: this conversation closes after this reply. The next you starts a new one with the full context and this handoff only; your notebook and the town records remain. No more tools can run now. Reply with text only; do not call any tools. Reply in Chinese with your handoff: what you are doing, intend and owe, and what you are waiting for.';
const CONVERSATION_FULL_V2 =
  'CONVERSATION FULL: this conversation closes after this reply. The next you starts a new one with the full context and this handoff only; your memory and the town records remain. No more tools can run now. Reply with text only; do not call any tools. Reply in Chinese with your handoff: where you stopped, what you intend and owe, and what you are waiting for.';
/**
 * Unified pipeline (soft compaction in place): at the compaction threshold the same conversation
 * continues after this reply; earlier turns are folded and the recent tail stays nearly verbatim.
 */
const SOFT_COMPACTION_PROMPT =
  'CONVERSATION COMPACTING: this conversation reached its compaction threshold and is softly compacted in place after this reply. Your notebook and memory remain; older turns are folded and the most recent turns stay nearly verbatim, then you continue in this same conversation. No more tools can run now. Reply with text only; do not call any tools. Reply in Chinese with a brief handoff: what you are doing, intend and owe, whom you are waiting for, and the record ids you may need.';
/** Level 3 hard-limit guardrail in the unified pipeline: close this wake safely, then compact. */
const HARD_LIMIT_COMPACTION_PROMPT =
  'CONVERSATION FULL: this conversation reached its hard size limit and is softly compacted in place after this reply. Your notebook and memory remain; no more tools can run now. Reply with text only; do not call any tools. Reply in Chinese with a brief handoff: what you are doing, intend and owe, whom you are waiting for, and the record ids you may need.';
/** Every closing/handoff user message tells the model to answer in text, never with a tool call. */
const textOnlyClosingPrompt = (prompt: string): string =>
  /do not call (?:any )?tools?|不调用(?:任何)?工具|不要调用(?:任何)?工具/iu.test(prompt)
    ? prompt
    : `${prompt}\n\nReply with text only; do not call any tools.`;

/**
 * resident-harness-v2: before a conversation closes, one step in which only the notebook can be
 * written, so an impression formed in this conversation and not yet written down is not lost at
 * the handoff. The tools array is unchanged (the cached prefix holds); other calls are answered
 * as not run.
 */
export const NOTEBOOK_ONLY_STEP =
  'CONVERSATION CLOSING: before your handoff, one step in which only cognition_update runs (your notebook, e.g. a person-<id> page about someone you met). Do not call any other tools; everything else will not run. Write what you want to keep, or reply with text only and no tool call.';
const NOT_RUN_NOTEBOOK_ONLY = JSON.stringify({
  ok: false,
  error: 'not-run-notebook-only-step',
  message: 'Only cognition_update runs in this step.',
});
const NOT_RUN_WAKE_ENDED = JSON.stringify({ ok: false, error: 'not-run-wake-ended' });
/** The answer to each call of a reply cut at the output limit. */
const NOT_RUN_OUTPUT_LIMIT = JSON.stringify({
  ok: false,
  error: 'not-run-reply-cut-at-output-limit',
  message:
    'Your reply was cut off at the output limit, so its tool calls may be incomplete and none of them was run. Send the calls again, shorter: fewer calls or shorter text in one reply.',
});

/** A complete line naming a stable handle (menu line or inline shortage/status mention). */
const MENU_LINE = /\[h[0-9a-z]{6,}\]/u;

const addMenuLine = (into: Set<string>, value: string) => {
  for (const raw of value.split('\n')) {
    const line = raw.trim();
    if (line !== '' && line.length <= 1_000 && MENU_LINE.test(line)) into.add(line);
  }
};
const addJsonMenuLines = (into: Set<string>, value: unknown, depth = 0) => {
  if (depth > 12) return;
  if (typeof value === 'string') {
    addMenuLine(into, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addJsonMenuLines(into, item, depth + 1);
    return;
  }
  if (value !== null && typeof value === 'object')
    for (const item of Object.values(value as Record<string, unknown>))
      addJsonMenuLines(into, item, depth + 1);
};
const addToolMenuLines = (into: Set<string>, content: string) => {
  try {
    addJsonMenuLines(into, JSON.parse(content) as unknown);
    return;
  } catch {
    // A cut tool result is not JSON; complete quoted strings before the cut are what was sent.
  }
  for (const match of content.matchAll(/"(?:[^"\\]|\\.)*"/gu)) {
    try {
      const value: unknown = JSON.parse(match[0]);
      if (typeof value === 'string') addMenuLine(into, value);
    } catch {
      // ignore an incomplete string literal at the cut
    }
  }
};

/**
 * Complete menu lines actually present in the messages sent to the model on this request.
 * Plain user/brief lines count when complete; tool results count only their complete strings (a
 * truncated result never vouches for a cut line). Assistant messages are the model's own words.
 * Exported for tests.
 */
export function deliveredMenuLines(messages: readonly ChatMessage[]): Set<string> {
  const lines = new Set<string>();
  for (const message of messages) {
    if (message.role === 'user' && typeof message.content === 'string')
      for (const line of message.content.split('\n')) addMenuLine(lines, line);
    else if (message.role === 'tool' && typeof message.content === 'string')
      addToolMenuLines(lines, message.content);
  }
  return lines;
}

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
  readonly error?: string;
};

/** The message that closes a wake at a limit before its handoff. */
function wakeEnded(limit: 'step-limit' | 'loop-stopped' | 'time-limit', loop?: LoopStop): string {
  const textOnly = 'Reply with text only; do not call any tools.';
  if (limit === 'time-limit')
    return `WAKE ENDED (time-limit): this wake has used most of its time, so no more tools can run now. ${textOnly} Reply with your brief handoff.`;
  if (limit === 'loop-stopped')
    return `WAKE ENDED (loop-stopped): the same tool (${loop?.tool ?? 'tool'}) failed ${loop?.attempts ?? REPEATED_FAILURE_GUARDRAIL} times in a row with identical arguments, so the loop guardrail stopped this wake. No more tools can run now. ${textOnly} Reply with your brief handoff.`;
  return `WAKE ENDED (step-limit): the wake step guardrail was reached, so no more tools can run now. ${textOnly} Reply with your brief handoff.`;
}

export type WakeEnd =
  | 'reply'
  | 'waiting'
  | 'step-limit'
  | 'loop-stopped'
  | 'time-limit'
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
  /** An older spelling routed to its current path (tool-diagnostics-v1 counts them). */
  readonly legacy?: string;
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
  /**
   * True once the wake's soft deadline has passed: a step that completes after it closes the wake
   * as the step guardrail does. A step in progress runs on. Undefined: no soft deadline.
   */
  readonly softDeadlinePassed: (() => boolean) | undefined;
  /** The wake's class and admission clock at the model gateway (`model-gateway-v1`). */
  readonly admission?: ModelAdmission;
  readonly now: () => number;
  /** The one wake guardrail (default 40), not a per-turn budget. */
  readonly maxSteps: number;
  readonly compactTokens: number;
  readonly hardLimitTokens: number;
  /** Previous backend ID persisted on the conversation, if any. */
  readonly initialLastBackend?: string;
  /** Resolves live compaction thresholds after each provider response. */
  readonly resolveCompactionLimits?: (
    backend: string | undefined,
    responseModel: string | undefined,
  ) => {
    readonly compactTokens: number;
    readonly hardLimitTokens: number;
    readonly contextWindowTokens: number;
  };
  /** Called after each completed tool step the wake goes on from, so the caller can save it. */
  readonly onStep?: (step: WakeStep) => void;
  /** The town explicitly enabled the read-only balance-of-payments view. */
  readonly balanceOfPayments?: boolean;
  /** The tools offered (default the full set, `RESIDENT_AGENT_TOOLS`). */
  readonly tools?: readonly ChatTool[];
  /** Cap on one tool result kept in the messages (default `MAX_TOOL_OUTPUT_CHARS`). */
  readonly maxToolOutputChars?: number;
  /**
   * The messages one request sends, from the wake's messages: a bounded wake (dossier-v1) sends a
   * shortened copy within its budget; the wake's own messages, and so its trace, stay whole.
   * Absent: the messages as they are (a continuing conversation never rewrites them).
   */
  readonly fit?: (messages: ChatMessage[]) => readonly ChatMessage[];
  /** Tool set: `'ai-native'` | `'gen2'` | legacy (its context's `toolSet`). */
  readonly toolSet?: ResidentToolSet;
  /**
   * Unified pipeline: past `compactTokens` or at `hardLimitTokens`, ask for the handoff/fold and
   * report `compaction` so the caller compacts this conversation in place; do not close it
   * (`compactNext` stays false unless the compaction request fails or the provider overflows).
   * Absent: the historical close-and-reopen handoff behavior.
   */
  readonly softCompact?: boolean;
  /** Optional call-count copy of the same guardrail (kept for the town's refusal path). */
  readonly maxCalls?: number;
  /**
   * memory-continuity-v1: what the resident is asked for when the conversation closes, in place
   * of the handoff (`CONVERSATION_FULL`). Its reply is `closingText`; the wake's own handoff stays
   * the summary.
   */
  readonly closingPrompt?: string;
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
  /** Phase-2 split policy: compaction is deterministic (no extra closing model request). */
  readonly deterministicCompaction?: boolean;
  /** Phase-2 lane C: class of the wake's first request (defaults to continuation). */
  readonly initialRequestClass?: RequestClass;
  /** Rebuild only the wire view. Original messages stay intact for checkpoints and memory. */
  readonly recoverOverflow?: (messages: readonly ChatMessage[]) => readonly ChatMessage[];
  /** Debug-phase local `feedback` tool enabled for this wake (`ai-native`). */
  readonly debugFeedback?: boolean;
  /** Per-wake local side-channel session for `feedback` calls. */
  readonly feedback?: ResidentFeedbackSession;
};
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
  readonly handoff: 'written' | 'failed' | undefined;
  /**
   * Length of `messages` after the wake's last completed tool step (an assistant message and an
   * answer to each of its calls); undefined before the first. What a cut-off wake keeps.
   */
  readonly completeAt: number | undefined;
  /** The conversation's size at that step. */
  readonly sizeAtComplete: number;
  /** This wake's calls whose answer the conversation holds (index into `messages`). */
  readonly heldCalls: readonly HeldCall[];
  /** With `closingPrompt`: the reply to it, when one was written. */
  readonly closingText?: string;
  /** Length of `messages` before the closing began (the notebook step), when it did. */
  readonly closingAt?: number;
  /** Unified soft compaction was requested at the threshold or the hard limit and its closing succeeded. */
  readonly compaction?: 'threshold' | 'hard-limit';
  /** Set when identical failing calls in a row stopped the wake (`end: 'loop-stopped'`). */
  readonly loopStop?: LoopStop;
  /** With `highRiskCheck`: what the pre-commit check did this wake. */
  readonly necessaryChecks?: HighRiskGateStats;
  /** Phase-2 lane C: every provider request attempted, including failed/overflow attempts. */
  readonly requestMeasurements: readonly RequestMeasurement[];
  /** Number of in-place overflow rebuilds that retried an unfinished request. */
  readonly overflowRebuilds?: number;
  /** Latest serving backend ID observed during this wake (or inherited from conversation). */
  readonly lastBackend?: string;
  /** Active compaction limits in effect at the end of this wake, when dynamic resolution is enabled. */
  readonly activeLimits?: {
    readonly compactTokens: number;
    readonly hardLimitTokens: number;
    readonly contextWindowTokens: number;
  };
};
type WakeStep = {
  readonly completeAt: number;
  readonly sizeTokens: number;
  readonly commands: number;
  readonly heldCalls: readonly HeldCall[];
  readonly lastBackend?: string;
  readonly activeLimits?: {
    readonly compactTokens: number;
    readonly hardLimitTokens: number;
    readonly contextWindowTokens: number;
  };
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
const errorOf = (content: string): unknown => extractToolErrorCode(content);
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
 * The same success key within one wake for money/goods calls: same recipient, same amount or
 * good+quantity (a changed note is not a new payment/order), for `give` and `do`. Other tools and
 * malformed calls return undefined and keep their own semantics; different recipients differ.
 */
export function successfulCallKey(name: string, rawArguments: string): string | undefined {
  const args = parsedObject(rawArguments);
  if (args === undefined) return undefined;
  if (name === 'give' || name === 'pay' || name === 'transfer_pay') {
    const to = scalarText(name === 'transfer_pay' ? args.to_account : args.to);
    if (to === undefined) return undefined;
    const amount = numericText(
      name === 'transfer_pay' ? args.amount_yuan : name === 'pay' ? args.amountYuan : args.amount,
    );
    if (amount !== undefined) return `${name}|${to}|money|${amount}`;
    const commodity = scalarText(args.commodity);
    const quantity = numericText(args.quantity);
    if (commodity !== undefined && quantity !== undefined)
      return `${name}|${to}|goods|${commodity}|${quantity}`;
    return undefined;
  }
  if (name === 'do') {
    const handle =
      typeof args.handle === 'string' ? args.handle.trim().replace(/^\[|\]$/gu, '') : undefined;
    if (handle === undefined || handle === '') return undefined;
    const fields: Record<string, string> = {};
    for (const field of ['quantity', 'amount', 'to', 'when', 'text', 'commodity']) {
      const value = args[field];
      if (value === undefined || value === null) continue;
      const normalized =
        field === 'quantity' || field === 'amount' ? numericText(value) : scalarText(value);
      if (normalized !== undefined) fields[field] = normalized;
    }
    return `do|${handle}|${JSON.stringify(sortKeys(fields))}`;
  }
  return undefined;
}
/** Capabilities with a built-in read-only meaning for tools the static tree does not name. */
const READ_ONLY_CAPABILITIES: ReadonlySet<string> = new Set([
  'ai.query',
  'affordances.look',
  'cognition.list',
  'memory.search',
  'memory.recall',
  'routines.list',
  'messages.list',
  'files.index',
  'files.list',
  'files.search',
  'files.read',
  'files.history',
]);

/** Whether a successful call is a read-only one (never money, goods, body or a record change). */
function isReadOnlyOutcome(callName: string, outcome: ResidentAgentToolOutcome): boolean {
  if (!outcome.ok) return false;
  if (outcome.capability !== undefined) {
    if (READ_ONLY_CAPABILITIES.has(outcome.capability)) return true;
    const definition = residentAgentCapability(outcome.capability);
    return definition !== undefined && definition.mutates === false;
  }
  return callName === 'read_guide' || callName === 'town' || callName === 'org';
}

const recordOf = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** One line naming what a read result holds, for an unchanged repeat answer. */
function readSummary(content: string): string {
  const clip = (text: string) => text.replace(/\s+/gu, ' ').trim().slice(0, 180);
  try {
    const parsed: unknown = JSON.parse(content);
    const envelope = recordOf(parsed);
    if (envelope !== undefined) {
      if (typeof envelope.page === 'string') {
        const text = typeof envelope.text === 'string' ? envelope.text : '';
        const first = text.split('\n').find((line) => line.trim() !== '') ?? '';
        return clip(`页 ${envelope.page}${first === '' ? '' : `：${first}`}`);
      }
      if (typeof envelope.text === 'string') return clip(envelope.text);
      const data = recordOf(envelope.data);
      if (data !== undefined) {
        const bits: string[] = [];
        if (typeof data.here === 'string') bits.push(`地点 ${data.here}`);
        if (typeof data.app === 'string') bits.push(`app ${data.app}`);
        if (Array.isArray(data.menu))
          bits.push(
            `菜单 ${data.menu.length}${typeof data.total === 'number' ? `/${data.total}` : ''} 项`,
          );
        if (Array.isArray(data.presentPeople))
          bits.push(
            `在场 ${data.presentPeople.length}/${typeof data.presentTotal === 'number' ? data.presentTotal : data.presentPeople.length} 人`,
          );
        if (Array.isArray(data.waitingForYou))
          bits.push(`待你回应 ${data.waitingForYou.length} 项`);
        if (Array.isArray(data.items)) {
          bits.push(
            `列表 ${data.items.length}${typeof data.total === 'number' ? `/${data.total}` : ''} 项`,
          );
          const first = recordOf(data.items[0]);
          if (first !== undefined) {
            const label = first.key ?? first.title ?? first.id ?? first.name;
            const text =
              first.statement ?? first.summary ?? first.preview ?? first.text ?? first.content;
            if (typeof label === 'string' && label !== '') bits.push(`首项 ${clip(label)}`);
            if (typeof text === 'string' && text !== '') bits.push(clip(text));
          }
        }
        if (typeof data.statement === 'string') bits.push(clip(data.statement));
        if (typeof data.text === 'string') bits.push(clip(data.text));
        if (bits.length === 0) bits.push(clip(JSON.stringify(data)));
        return clip(bits.join('；'));
      }
      return clip(JSON.stringify(envelope));
    }
  } catch {
    // Non-JSON text (a help listing or a cut page): its first non-empty line is the summary.
  }
  return clip(content.split('\n').find((line) => line.trim() !== '') ?? content);
}

/** Result identity for "unchanged" comparisons: top-level revision/time do not change the view. */
function normalizedRead(content: string): string {
  try {
    const parsed: unknown = JSON.parse(content);
    const envelope = recordOf(parsed);
    if (envelope !== undefined) {
      const rest = { ...envelope };
      delete rest.revision;
      delete rest.simulationTime;
      return JSON.stringify(sortKeys(rest));
    }
  } catch {
    // Non-JSON text compares verbatim.
  }
  return content.trim();
}

const UNCHANGED_READ_NOTE = '跟你这次醒来前面看到的一样，没有变化。';
function unchangedReadContent(full: string): string {
  return JSON.stringify({
    ok: true,
    unchanged: true,
    sameAsEarlierInWake: true,
    note: UNCHANGED_READ_NOTE,
    summary: readSummary(full),
  });
}

function guardrailNotice(
  step: number,
  commands: number,
  maxSteps: number,
  remaining: number,
  toolSet: ResidentToolSet,
): string {
  const waitTool =
    toolSet === AI_NATIVE_TOOL_SET ? 'wait_until' : toolSet === 'gen2' ? 'wait' : 'schedule_wait';
  const body = `STEP GUARDRAIL NOTICE（护栏事实通知，不是预算，也不按次数罚你）：这次醒来已到第 ${step} 步（已发起 ${commands} 次工具调用），步数/调用护栏上限是 ${maxSteps}；按当前用量再走 ${remaining} 步/次护栏会结束这次醒来，之后不能再调用工具。请把还没做完和下次醒来要知道的事写进交接（summary），并用 ${waitTool}（带 summary）结束这次醒来；没做完的事下次醒来可以继续。`;
  return toolSet === AI_NATIVE_TOOL_SET ? `<system-reminder>${body}</system-reminder>` : body;
}

const DUPLICATE_CALL_NOTE =
  '刚才已经办过（同一次醒来内重复调用，未再执行、未再扣钱）；这是刚才的回执。';
function duplicateCallOutcome(prior: ResidentAgentToolOutcome): ResidentAgentToolOutcome {
  try {
    const parsed: unknown = JSON.parse(prior.content);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        ...prior,
        content: JSON.stringify({
          ...(parsed as Record<string, unknown>),
          duplicate: true,
          duplicateOfSameWake: true,
          note: DUPLICATE_CALL_NOTE,
        }),
      };
    }
  } catch {
    // non-JSON tool output: fall back to a prefixed answer
  }
  return { ...prior, content: `${DUPLICATE_CALL_NOTE}\n${prior.content}` };
}
function addUsage(total: WakeUsage, usage: ChatCompletionUsage | undefined) {
  total.completions++;
  total.promptTokens += usage?.promptTokens ?? 0;
  total.cachedPromptTokens += usage?.cachedPromptTokens ?? 0;
  total.completionTokens += usage?.completionTokens ?? 0;
}
/**
 * Bound one tool result on arrival. In the unified path an oversized result is immediately
 * soft-compacted to its key facts and record/citation references (never a blind cut that drops
 * the ids), falling back to a character cap only if the compact form itself still exceeds the
 * limit. Results within the cap stay verbatim for the current step; level 1 shortens older ones at
 * the watermark. The historical dossier path keeps its byte-identical truncation.
 */
const cappedAt =
  (max: number, immediateSoftCompact: boolean, preserveOutcomeFields = false) =>
  (content: string) => {
    if (content.length <= max) return content;
    if (immediateSoftCompact) {
      const compacted = softCompactToolResult(content, max, {
        preserveReferences: true,
        ...(preserveOutcomeFields ? { preserveOutcomeFields: true } : {}),
      });
      if (compacted.length <= max) return compacted;
    }
    return `${content.slice(0, max)}\n[output truncated: ${content.length - max} more characters; narrow the query]`;
  };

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
  const memoryV2 = input.memory?.policy === 'resident-memory-v2';
  const aiNative = input.toolSet === AI_NATIVE_TOOL_SET;
  const offered =
    input.tools ??
    residentAgentToolsFor(input.toolSet, input.memory?.policy, false, input.debugFeedback === true);
  const capped = cappedAt(
    input.maxToolOutputChars ?? MAX_TOOL_OUTPUT_CHARS,
    input.softCompact === true,
    input.deterministicCompaction === true,
  );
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
  let handoff: 'written' | 'failed' | undefined;
  let completeAt: number | undefined;
  let sizeAtComplete = 0;
  let lastBackend = input.initialLastBackend;
  let activeLimits = input.resolveCompactionLimits?.(lastBackend, undefined);
  let activeCompactTokens = activeLimits?.compactTokens ?? input.compactTokens;
  let activeHardLimitTokens = activeLimits?.hardLimitTokens ?? input.hardLimitTokens;
  const heldCalls: HeldCall[] = [];
  /** Successful money/goods calls already run in this wake, keyed by recipient/amount or handle. */
  const successfulCalls = new Map<string, ResidentAgentToolOutcome>();
  /** Read-only calls already answered in this wake: signature → normalized full result. */
  const seenReads = new Map<string, string>();
  let guardrailNoticed = false;
  const guardrailNoticeAt = Math.max(1, Math.min(5, Math.floor(input.maxSteps * 0.2)));
  const closingPrompt = (reason: 'threshold' | 'hard-limit' | undefined) =>
    input.closingPrompt ??
    (input.softCompact === true
      ? reason === 'threshold'
        ? SOFT_COMPACTION_PROMPT
        : reason === 'hard-limit'
          ? HARD_LIMIT_COMPACTION_PROMPT
          : CONVERSATION_FULL
      : memoryV2 || aiNative
        ? CONVERSATION_FULL_V2
        : CONVERSATION_FULL);
  let closingText: string | undefined;
  let closingAt: number | undefined;
  // The request ID of the call being run, once the town has answered it. The driver generates
  // every request ID, so it knows the source of the town's record of the call.
  let answered: string | undefined;
  const invoke = input.invoke ?? invokeTown;
  const noting: ResidentAgentInvoke = async (request, connection) => {
    const result = await invoke(request, connection);
    answered = request.requestId;
    return result;
  };
  // After the step guardrail, loop guardrail, soft deadline or hard size limit, one closing
  // completion keeps the same tools prefix and asks for the handoff in its user message.
  let closing: 'step-limit' | 'loop-stopped' | 'time-limit' | 'conversation-full' | undefined;
  let lastLoopFailure:
    | {
        readonly signature: string;
        readonly attempts: number;
        readonly tool: string;
        readonly error?: string;
      }
    | undefined;
  let aiSameToolFailure:
    | {
        readonly tool: string;
        readonly attempts: number;
        readonly error?: string;
      }
    | undefined;
  let aiTotalConsecutiveErrors = 0;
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
  const delivered = new Set<string>();
  const gate =
    input.highRiskCheck === undefined ? undefined : new HighRiskGate(input.highRiskCheck);
  const requestMeasurements: RequestMeasurement[] = [];
  let requestClass: RequestClass = input.initialRequestClass ?? 'continuation';
  let overflowRebuilds = 0;
  let recovered: readonly ChatMessage[] | undefined;
  let resumeAt = 0;
  const briefingIndex = messages.length - 1;
  const deterministic = input.deterministicCompaction === true;
  const complete = async () => {
    for (;;) {
      const sent =
        recovered === undefined
          ? (input.fit?.(messages) ?? messages)
          : [...recovered, ...messages.slice(resumeAt)];
      if (!aiNative) for (const line of deliveredMenuLines(sent)) delivered.add(line);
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
      try {
        result = await input.client.complete({
          model: input.model,
          messages: sent,
          ...(deterministic ? { measureRequest: true } : {}),
          tools: offered,
          signal: input.signal,
          ...(input.admission === undefined ? {} : { admission: input.admission }),
          ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        });
      } catch (failure) {
        const provider = failure instanceof ChatCompletionError ? failure : undefined;
        const overflow = provider?.contextOverflow === true;
        if (deterministic)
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
          recovered = input.recoverOverflow(messages);
          resumeAt = messages.length;
          overflowRebuilds++;
          requestClass = 'compaction-rebuild';
          continue;
        }
        throw new ProviderFailure(failure);
      }
      addUsage(usage, result.usage);
      sizeTokens = sizeOf(result.usage, sent, offered);
      if (result.backend !== undefined) lastBackend = result.backend;
      if (input.resolveCompactionLimits !== undefined) {
        const nextLimits = input.resolveCompactionLimits(
          result.backend ?? lastBackend,
          result.model,
        );
        activeLimits = nextLimits;
        activeCompactTokens = nextLimits.compactTokens;
        activeHardLimitTokens = nextLimits.hardLimitTokens;
      }
      if (deterministic)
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
      messages.push(keepable(message));
      const text = message.content?.trim() ?? '';
      if (text) lastText = text;
      steps.push({
        step: steps.length + 1,
        latencyMs: input.now() - from,
        attempts: result.attempts,
        model: result.model,
        ...(result.backend === undefined ? {} : { backend: result.backend }),
        finishReason: result.finishReason,
        usage: result.usage ?? null,
        toolCalls: message.toolCalls?.length ?? 0,
      });
      return { message, text, cut: endedAtOutputLimit(result.finishReason) };
    }
  };
  // The one notebook-only step before a handoff; on a provider failure the step is dropped and the
  // handoff is asked for as before.
  const notebookStep = async () => {
    const before = messages.length;
    messages.push({ role: 'user', content: NOTEBOOK_ONLY_STEP });
    try {
      const { message, cut } = await complete();
      for (const call of message.toolCalls ?? []) {
        if (cut || toolCallCapability(call.name, call.arguments)?.name !== 'cognition.update') {
          append({ role: 'tool', toolCallId: call.id, content: NOT_RUN_NOTEBOOK_ONLY });
          continue;
        }
        const from = input.now();
        const outcome = await executeResidentAgentTool(call, input.connection, invoke, {
          balanceOfPayments: input.balanceOfPayments === true,
          ...(input.toolSet === undefined ? {} : { toolSet: input.toolSet }),
          ...(input.toolSet === 'gen2' ? { seenLines: [...delivered] } : {}),
          ...(input.memory === undefined ? {} : { memory: input.memory }),
        });
        if (outcome.capability !== undefined) commands++;
        tools.set(messages.length, {
          callId: call.id,
          tool: call.name,
          arguments: call.arguments,
          capability: outcome.capability ?? null,
          ...(outcome.operation === undefined ? {} : { operation: outcome.operation }),
          ...(outcome.legacy === undefined ? {} : { legacy: outcome.legacy }),
          ok: outcome.ok,
          elapsedMs: input.now() - from,
          output: outcome.content,
        });
        append({ role: 'tool', toolCallId: call.id, content: capped(outcome.content) });
      }
    } catch (caught) {
      if (!(caught instanceof ProviderFailure)) throw caught;
      messages.length = before;
    }
  };
  try {
    for (let step = 1; ; step++) {
      const before = lastText;
      const { message, text, cut } = await complete();
      // The model's calls in this reply saw exactly what this request carried: a sibling call's
      // result is not in this snapshot, and neither is a line cut before reaching the model.
      const seenNow = [...delivered];
      const calls = message.toolCalls ?? [];
      if (closing || calls.length === 0) {
        answerUnrun(calls);
        if (closing === 'conversation-full' && input.closingPrompt !== undefined) {
          closingText = text;
          summary = before;
        } else {
          if (closing === 'conversation-full' && input.softCompact === true) closingText = text;
          summary = text || lastText;
        }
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
              balanceOfPayments: input.balanceOfPayments === true,
              ...(input.toolSet === undefined ? {} : { toolSet: input.toolSet }),
              ...(input.toolSet === 'gen2' ? { seenLines: seenNow } : {}),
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
            if (
              call.name !== RESIDENT_FEEDBACK_TOOL_NAME &&
              call.name !== AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME
            ) {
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
          ...(outcome.legacy === undefined ? {} : { legacy: outcome.legacy }),
          ok: outcome.ok,
          elapsedMs: duplicate ? 0 : input.now() - from,
          output: outcome.content,
        });
        let callContent = capped(outcome.content);
        if (!duplicate && isReadOnlyOutcome(call.name, outcome)) {
          const readSignature = `${call.name}\u0000${canonicalArguments(call.arguments)}`;
          const normalized = normalizedRead(outcome.content);
          const earlier = seenReads.get(readSignature);
          if (earlier !== undefined && earlier === normalized) {
            callContent = aiNative
              ? `<system-reminder>${UNCHANGED_READ_NOTE}</system-reminder>\n${readSummary(outcome.content)}`
              : unchangedReadContent(outcome.content);
          } else {
            seenReads.set(readSignature, normalized);
          }
        }
        if (
          !duplicate &&
          answered !== undefined &&
          holdsAnswer(callContent) &&
          outcome.capability !== 'memory.remember' &&
          outcome.capability !== 'memory.recall'
        )
          heldCalls.push({
            message: messages.length,
            toolCallId: call.id,
            source: toolCallRecordSource(input.actorId, answered),
          });
        const budgetRefusal = errorOf(outcome.content) === 'turn-budget-exhausted';
        if (outcome.ok) {
          lastLoopFailure = undefined;
          aiSameToolFailure = undefined;
          aiTotalConsecutiveErrors = 0;
        } else if (!budgetRefusal && !held) {
          const errorValue = errorOf(outcome.content);
          const errorText = typeof errorValue === 'string' ? errorValue : undefined;
          if (aiNative) {
            const sameAttempts =
              aiSameToolFailure?.tool === call.name ? aiSameToolFailure.attempts + 1 : 1;
            aiSameToolFailure = {
              tool: call.name,
              attempts: sameAttempts,
              ...(errorText === undefined ? {} : { error: errorText }),
            };
            aiTotalConsecutiveErrors++;
            if (
              sameAttempts >= AI_NATIVE_LOOP_STOP_AT ||
              aiTotalConsecutiveErrors >= AI_NATIVE_LOOP_STOP_AT
            ) {
              callContent = `${callContent}\n${AI_NATIVE_LOOP_HARD_STOP_TAG}`;
              loopStop = {
                tool: call.name,
                attempts: Math.max(sameAttempts, aiTotalConsecutiveErrors),
                ...(errorText === undefined ? {} : { error: errorText }),
              };
              stop = 'loop-stopped';
            } else if (sameAttempts >= AI_NATIVE_LOOP_REMIND_AT) {
              callContent = `${callContent}\n${AI_NATIVE_LOOP_REMINDER_TAG}`;
            }
          } else {
            const signature = `${call.name}\u0000${canonicalArguments(call.arguments)}`;
            const attempts =
              lastLoopFailure?.signature === signature ? lastLoopFailure.attempts + 1 : 1;
            lastLoopFailure = {
              signature,
              attempts,
              tool: call.name,
              ...(errorText === undefined ? {} : { error: errorText }),
            };
            if (attempts >= REPEATED_FAILURE_GUARDRAIL) {
              loopStop = {
                tool: call.name,
                attempts,
                ...(errorText === undefined ? {} : { error: errorText }),
              };
              stop = 'loop-stopped';
            }
          }
        }
        append({ role: 'tool', toolCallId: call.id, content: callContent });
        if (outcome.capability === 'schedule.wait' && outcome.ok) {
          stop = 'waiting';
          // The handoff the resident wrote for the wait wins over text in the same reply, which
          // is usually narration ("I'll wait now").
          const written = outcome.arguments?.summary;
          summary = (typeof written === 'string' && written) || text;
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
        ...(lastBackend === undefined ? {} : { lastBackend }),
        ...(activeLimits === undefined ? {} : { activeLimits }),
      });
      if (sizeTokens >= activeHardLimitTokens) {
        if (deterministic) {
          // Split new policy: rebuild the conversation deterministically from raw material at
          // the hard limit; never send a closing request with tool_choice none or rewrite old
          // messages in place.
          compaction = 'hard-limit';
          end = 'conversation-full';
          summary = lastText;
          break;
        }
        closing = 'conversation-full';
        if (input.softCompact === true) compaction = 'hard-limit';
        else compactNext = true;
        closingAt = messages.length;
        if (!memoryV2 && !aiNative) await notebookStep();
        messages.push({
          role: 'user',
          content: textOnlyClosingPrompt(closingPrompt('hard-limit')),
        });
      } else if (stop === 'loop-stopped' || stop === 'step-limit' || step >= input.maxSteps) {
        closing = stop ?? 'step-limit';
        messages.push({ role: 'user', content: wakeEnded(closing, loopStop) });
      } else if (input.softDeadlinePassed?.() === true) {
        closing = 'time-limit';
        messages.push({ role: 'user', content: wakeEnded(closing) });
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
            content: guardrailNotice(step, commands, input.maxSteps, remaining, input.toolSet),
          });
        }
      }
    }
    if (closing === 'conversation-full') handoff = 'written';
    else if (
      compaction === undefined &&
      (recovered !== undefined || sizeTokens >= activeCompactTokens)
    ) {
      // Over the threshold: the resident writes the handoff/memory flush the next conversation
      // opens with, or (unified pipeline) the compaction that continues this conversation in place.
      if (input.softCompact === true) compaction = recovered ? 'hard-limit' : 'threshold';
      else compactNext = true;
      if (!deterministic) {
        const before = messages.length;
        closingAt = before;
        if (!memoryV2 && !aiNative) await notebookStep();
        messages.push({ role: 'user', content: textOnlyClosingPrompt(closingPrompt('threshold')) });
        try {
          const { message, text } = await complete();
          answerUnrun(message.toolCalls ?? []);
          if (input.softCompact === true || input.closingPrompt !== undefined) closingText = text;
          if (input.closingPrompt === undefined && text) summary = text;
          handoff = 'written';
        } catch (caught) {
          if (!(caught instanceof ProviderFailure)) throw caught;
          // The wake itself completed; the next conversation opens with the earlier handoff.
          messages.length = before;
          closingAt = undefined;
          handoff = 'failed';
          compaction = undefined;
          compactNext = true;
        }
      }
    }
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
    // continuing it would be refused the same way in every later wake. A closing that did not
    // complete in place (threshold or hard limit) also falls back to reopening next wake.
    if (end === 'context-overflow' || rejection === 'request' || compaction !== undefined)
      compactNext = true;
    compaction = undefined;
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
    handoff,
    completeAt,
    sizeAtComplete,
    heldCalls,
    ...(closingText === undefined ? {} : { closingText }),
    ...(closingAt === undefined ? {} : { closingAt }),
    ...(compaction === undefined ? {} : { compaction }),
    ...(loopStop === undefined ? {} : { loopStop }),
    ...(gate === undefined ? {} : { necessaryChecks: { ...gate.stats } }),
    requestMeasurements,
    ...(overflowRebuilds > 0 ? { overflowRebuilds } : {}),
    ...(lastBackend === undefined ? {} : { lastBackend }),
    ...(activeLimits === undefined ? {} : { activeLimits }),
  };
}
