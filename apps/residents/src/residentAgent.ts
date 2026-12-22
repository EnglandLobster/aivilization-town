import type { RequestClass } from './requestMeasurement';
import { createHash } from 'node:crypto';
import { basename, dirname } from 'node:path';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { balanceOfPaymentsFromContext, prepareResidentTurnContext } from './residentTurnContext';
import { heldCallsIn, type HeldCall } from './conversationRecords';
import {
  FREE_ACTIVITY_TASK,
  RESIDENT_AGENT_PROMPT_SHA256,
  residentAgentOpening,
  residentAgentWakeUpdate,
  residentAgentBrief,
  residentAgentStaticPrompt,
  type ResidentAgentMemory,
} from './residentAgentPrompt';
import { buildStructuredDossierMemory } from './memory/structuredScene';
import {
  attachBriefDeliveryMarks,
  type ResidentBriefLayout,
  type ResidentBriefMode,
} from './brainInput/residentBrief';
import {
  associativeRecallModeOf,
  parseAssociativeRecallState,
  planAssociativeRecallForWake,
  spontaneousRecallBriefSlotOf,
  withAssociativeShown,
} from './memory/associativeRecall';
import { estimateTokens } from './brainInput/tokens';
import { memoryHookFor, type ResidentMemoryHook } from './memory/compactionHook';
import { createResidentMemorySession } from './memory/memorySession';
import {
  prepareResidentMemoryGraph,
  type LoadMemoryShadowDetail,
  type LoadMemoryShadowProjection,
} from './memory/shadowRecall';
import {
  dailyIncomeOf,
  LARGE_TIER_MEMORY_BUDGET,
  RESIDENT_MEMORY_V2_VERSION,
  type MemoryBudget,
  type ResidentMemoryPolicy,
  type WorkingMemory,
} from './memory/workingMemory';
import { standingChanges } from './residentAgentBrief';
import { type ResidentAgentInvoke } from './residentAgentTools';
import {
  createResidentFeedbackSession,
  extractFeedbackMetaFromContext,
  resolveDebugFeedbackEnabled,
  resolveTownRootFromDriverDirectory,
} from './residentFeedback';
import { fetchHighRiskActionCheck } from './highRiskGate';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  DEFAULT_TOOL_SOFT_COMPACT_CHARS,
  estimateRequestTokens,
  selectVerbatimTail,
  softCompactOldToolResults,
} from './softCompaction';
import { traceMessages, writeResidentAgentTrace } from './residentAgentTrace';
import {
  DEFAULT_WAKE_STEP_GUARDRAIL,
  runResidentAgentWake,
  type WakeOutcome,
} from './residentAgentWake';
import {
  completedPrefix,
  CONTEXT_OVERFLOW_REOPENED_NOTE,
  CONVERSATION_UNREADABLE_NOTE,
  conversationAfterCutOff,
  cutOffNote,
  inFlightConversation,
  pendingCutOff,
  planConversation,
  readResidentConversation,
  RESIDENT_CONVERSATION_VERSION,
  saveResidentConversation,
  type ConversationKey,
  type ConversationOpenReason,
  type ResidentConversation,
  withoutReasoning,
} from './residentConversation';
import type { TownConnection } from './townConnection';
import type { RequestRejection, ResidentDriver } from './residentWakeResult';

export {
  loadResidentConversation,
  RESIDENT_CONVERSATION_VERSION,
  residentConversationPath,
  type ResidentConversation,
} from './residentConversation';
export { MAX_TOOL_OUTPUT_CHARS } from './residentAgentWake';

/**
 * The native resident driver: an in-process tool loop over typed function tools, each executed
 * through the same identity-bound town API as a resident's terminal. A resident keeps one
 * continuing conversation, like a coding agent: the first wake opens it with the static system
 * prompt (and tools) and a bounded brief; every later wake appends one brief of what matters now.
 * The static prefix stays byte-identical for the provider's prompt cache. The unified three-level
 * soft compaction pipeline applies to every model tier, tuned only by parameters: below the soft
 * watermark every request only appends (all cross-wake dynamic facts are in the trailing wake
 * user message), so the message prefix stays byte-stable across steps and wakes; at the soft
 * watermark level 1 shortens older bulky tool results in ONE batch down to a lower watermark, so
 * the next requests append again until the soft watermark is crossed another time; level 2 at the
 * compaction threshold flushes memory/handoff, folds earlier turns, keeps the newest turns within
 * `tailTokens` nearly verbatim and continues the SAME conversation from refreshed context; level 3
 * is the hard-limit and provider-overflow guardrail (falling back to reopening a new conversation
 * with the handoff). The conversation
 * is a private file per resident (`residentConversation.ts`),
 * saved after each completed tool step; a cut-off wake keeps its opening and completed steps, drops
 * only an unfinished step, and the next wake says so. A step that ends past the runner's soft
 * deadline closes the wake with a handoff, as the step limit does, before the hard abort. A
 * conversation the provider finds larger than the model's context is not a refusal: before the
 * wake's first step it is replaced at once by a new one, after a step the wake keeps its steps and
 * the next wake opens a new conversation. The wake loop is `residentAgentWake.ts`; a trace of
 * each wake (`residentAgentTrace.ts`) is written as research evidence; model text in it
 * establishes nothing, only committed events do.
 */
export const RESIDENT_AGENT_DRIVER_VERSION = 'resident-agent-v2';
/**
 * Prompt tokens at which a conversation is closed after the wake: the resident writes a handoff
 * and the next wake starts a new conversation. A conversation opens at about 15k tokens and a
 * wake adds about 6k, so this holds twenty-odd wakes; at 64,000 it held five or six, and the
 * resident lost their working memory that often. In the run of 2026-12-02 (a model with a
 * 1M-token window) wakes in conversations of 64k to 140k tokens made no more mistakes than
 * shorter ones, were no slower, and were served 96 to 98% from the cache. A model with a smaller
 * window needs lower values (AIVILIZATION_RESIDENT_COMPACT_TOKENS and ..._HARD_LIMIT_TOKENS); a
 * conversation that still outgrows its model is opened anew when the provider says so.
 */
export const DEFAULT_COMPACT_TOKENS = 160_000;
/** Prompt tokens at which a single wake is closed at once, leaving room to reply. */
export const DEFAULT_HARD_LIMIT_TOKENS = 220_000;
/** The model window the default thresholds assume (1M-token models; smaller deployments lower all three). */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_000_000;
/** Near-verbatim conversation tail kept across an in-place compaction (level 2). */
export const DEFAULT_TAIL_TOKENS = 12_000;
/** Level-1 tool-result soft-compaction watermark, below the level-2 compaction threshold. */
export const DEFAULT_SOFT_COMPACT_RATIO = 0.75;
/**
 * When level 1 triggers at its watermark it batch-compacts down to this fraction of the watermark.
 * The headroom is what keeps the following requests append-only (and their prefix cached) instead
 * of rewriting one more old tool result on every step/wake.
 */
export const DEFAULT_SOFT_COMPACT_LOW_RATIO = 0.5;
/** How level-1 historical tool-result rewriting behaves for a pair of configured thresholds. */
export const SOFT_COMPACT_L1_MODES = ['on', 'off', 'hard-limit-only'] as const;
export type SoftCompactL1Mode = (typeof SOFT_COMPACT_L1_MODES)[number];
/**
 * `off`: level 1 is disabled (`softCompactTokens === 0`); `hard-limit-only`: `softCompactTokens >=
 * compactTokens`, so level 1 never runs before level 2 and only the hard-limit guardrail may
 * shorten history as an emergency; `on`: the default hysteresis below level 2.
 */
export function softCompactLevel1Mode(
  softCompactTokens: number,
  compactTokens: number,
): SoftCompactL1Mode {
  if (softCompactTokens === 0) return 'off';
  if (softCompactTokens >= compactTokens) return 'hard-limit-only';
  return 'on';
}
export function defaultSoftCompactTokens(compactTokens: number): number {
  return Math.max(1, Math.floor(compactTokens * DEFAULT_SOFT_COMPACT_RATIO));
}
export function defaultSoftCompactLowTokens(softCompactTokens: number): number {
  return softCompactTokens === 0
    ? 0
    : Math.max(1, Math.floor(softCompactTokens * DEFAULT_SOFT_COMPACT_LOW_RATIO));
}
/** What the fresh opening of a compacted conversation says about the in-place fold. */
const COMPACTION_IN_PLACE_NOTE =
  '<system-reminder>较早的对话已经压短，并进了上面的简报和记忆；下面是最近的原话，接着做就行。要看原始记录用 recall_memory 或 query_table。</system-reminder>';
/**
 * The graph strategy's brief as traced: per column tokens, what was cut and why, the message's
 * total against its limit, necessary items in full and behind recall. Never the text again (the
 * trace's messages hold it).
 */
function briefTrace(brief: ResidentBriefLayout): Record<string, unknown> {
  const cutBy: Record<string, number> = {};
  for (const entry of brief.cut) {
    const key = `${entry.column}:${entry.kind}:${entry.reason}`;
    cutBy[key] = (cutBy[key] ?? 0) + 1;
  }
  return {
    version: brief.version,
    mode: brief.mode,
    tokens: brief.tokens,
    limitTokens: brief.limitTokens,
    optionalTokens: brief.optionalTokens,
    columns: brief.columns.map((column) => ({
      id: column.id,
      tokens: column.tokens,
      lines: column.lines,
      optionalTokens: column.optionalTokens,
    })),
    necessaryTotal: brief.necessaryTotal,
    necessaryOverflow: brief.necessaryOverflow,
    cut: cutBy,
    cutLines: brief.cut.slice(0, 40),
    rendered: brief.rendered,
  };
}

export type BackendCompactionTier = {
  readonly compactTokens: number;
  readonly hardLimitTokens: number;
  readonly contextWindowTokens: number;
};

export function validateBackendCompactionTier(
  tier: BackendCompactionTier,
  name = 'backendCompaction tier',
): void {
  if (
    !Number.isSafeInteger(tier.compactTokens) ||
    tier.compactTokens < 1 ||
    !Number.isSafeInteger(tier.hardLimitTokens) ||
    tier.hardLimitTokens < 1 ||
    !Number.isSafeInteger(tier.contextWindowTokens) ||
    tier.contextWindowTokens < 1
  )
    throw new Error(`${name} thresholds must be positive integers`);
  if (tier.compactTokens >= tier.hardLimitTokens)
    throw new Error(`${name} compactTokens must be below hardLimitTokens`);
  if (tier.hardLimitTokens > tier.contextWindowTokens)
    throw new Error(`${name} hardLimitTokens must not exceed contextWindowTokens`);
}

export function resolveBackendCompactionLimits(
  baseLimits: BackendCompactionTier,
  backendCompaction: Readonly<Record<string, BackendCompactionTier>> | undefined,
  backend: string | undefined,
  responseModel: string | undefined,
): BackendCompactionTier {
  if (backendCompaction === undefined) return baseLimits;
  if (backend !== undefined && Object.hasOwn(backendCompaction, backend)) {
    const byBackend = backendCompaction[backend];
    if (byBackend !== undefined) return byBackend;
  } else if (backend === undefined && responseModel !== undefined) {
    const modelKey = `model:${responseModel}`;
    if (Object.hasOwn(backendCompaction, modelKey)) {
      const byModel = backendCompaction[modelKey];
      if (byModel !== undefined) return byModel;
    }
  }
  return baseLimits;
}

export type ResidentAgentDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's directory: the conversation file and one trace per wake. */
  readonly directory: string;
  /** Verification task text; absent in free mode. */
  readonly task?: string;
  /** Level-2 soft-compaction threshold in prompt tokens (default 160,000). */
  readonly compactTokens?: number;
  /** Level-3 hard limit in prompt tokens; a wake reaching it is closed safely at once (default 220,000). */
  readonly hardLimitTokens?: number;
  /** Model context window in tokens; `hardLimitTokens` may not exceed it (default 1,000,000). */
  readonly contextWindowTokens?: number;
  /**
   * Optional per-backend compaction thresholds keyed by `x-strata-backend` header value (or
   * `model:<responseModel>` fallback when the header is absent). Unmatched backends fall back to
   * `compactTokens` / `hardLimitTokens` / `contextWindowTokens`.
   */
  readonly backendCompaction?: Readonly<Record<string, BackendCompactionTier>>;
  /** Level-1 in-place tool-result compaction watermark in prompt tokens (default 75% of compactTokens). */
  readonly softCompactTokens?: number;
  /**
   * Low watermark level 1 batch-compacts down to when the request reaches `softCompactTokens`
   * (default 50% of `softCompactTokens`); requests stay append-only until the soft watermark is
   * crossed again.
   */
  readonly softCompactLowTokens?: number;
  /** Near-verbatim conversation tail kept across an in-place compaction, in tokens (default 12,000). */
  readonly tailTokens?: number;
  /** A tool result longer than this many characters is softly compacted in place (default 260). */
  readonly toolSoftCompactChars?: number;
  /** Posts one capability call to the town; the real `/invoke` unless a test replaces it. */
  readonly invoke?: ResidentAgentInvoke;
  /** Phase-1 memory shadow: reads the caller's authorised projection (GET /memory/shadow). */
  readonly loadMemoryShadowProjection?: LoadMemoryShadowProjection;
  /** Phase-1 memory shadow: resolves one authorised detail (POST /memory/shadow-detail). */
  readonly loadMemoryShadowDetail?: LoadMemoryShadowDetail;
  /** Phase-2 pre-commit check of one call (POST /memory/action-check) unless a test replaces it. */
  readonly loadHighRiskActionCheck?: typeof fetchHighRiskActionCheck;
  /**
   * Reasoning text (`reasoningContent`) of a finished wake: `keep` (default) saves it in the
   * conversation, so later wakes send it back; `drop` leaves it out of the saved conversation
   * once the wake is over, while requests within a wake still carry that wake's reasoning (some
   * providers require it inside a tool loop). Whether it is needed across wakes is to be
   * measured. Cost of `drop` for the provider cache: the next wake's first request matches the
   * previous one only up to the previous wake's opening message, so that wake's steps are sent
   * once more, shortened and uncached; within a wake, and for every earlier wake, the prefix
   * holds as before.
   */
  readonly reasoningAcrossWakes?: ReasoningAcrossWakes;
  /** Wall clock (ms since the epoch) for the trace and the soft deadline; default `Date.now`. */
  readonly now?: () => number;
  /**
   * memory-continuity-v1: every wake becomes an episode of the resident's memory, the closing of a
   * conversation updates their memory checkpoint instead of asking for a handoff, and a new
   * conversation opens with that memory (soft compaction). Absent: the handoff as before.
   */
  readonly memory?: ResidentMemoryPolicy;
  /**
   * Adapter override for the memory compaction hook (e.g. a new policy such as
   * `resident-memory-v2` implemented behind `ResidentMemoryHook`); default resolves `memory`.
   */
  readonly memoryHook?: ResidentMemoryHook;
  /** Debug-phase local `feedback` tool override; defaults to env (`on`). */
  readonly debugFeedback?: boolean;
  /** Optional explicit `<townRoot>` for side-channel `feedback.jsonl`. */
  readonly townRoot?: string;
  readonly memoryBudget?: MemoryBudget;
  /**
   * Provider sticky session scope: `conversation` (default, 32-char hex per conversationId) or
   * `resident` (readable `resident-<town>-<hash6>-<actorId>` stable across wakes and compactions).
   */
  readonly sessionScope?: ResidentLlmSessionScope;
};
export const REASONING_ACROSS_WAKES = ['keep', 'drop'] as const;
export type ReasoningAcrossWakes = (typeof REASONING_ACROSS_WAKES)[number];
export const RESIDENT_LLM_SESSION_SCOPES = ['conversation', 'resident'] as const;
export type ResidentLlmSessionScope = (typeof RESIDENT_LLM_SESSION_SCOPES)[number];

/**
 * Derive a readable, town-isolated sticky session ID for resident-level routing/prefix-cache
 * affinity: `resident-<townSlug>-<hash6>-<actorId>` (only `[a-zA-Z0-9_-]`).
 *
 * The 6-char SHA-256 fingerprint of the normalized resident directory keeps same-basename towns
 * and same-ID residents (e.g. `r001` in three towns) strictly isolated.
 */
export function residentStickySessionId(directory: string, actorId: string): string {
  const normalized = directory.replace(/[\\/]+$/u, '') || directory;
  const townRoot = resolveTownRootFromDriverDirectory(normalized) ?? dirname(normalized);
  const townSlug =
    basename(townRoot)
      .replace(/[^a-zA-Z0-9_-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'town';
  const safeActor =
    actorId
      .replace(/[^a-zA-Z0-9_-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 48) || 'resident';
  const fingerprint = createHash('sha256').update(normalized).digest('hex').slice(0, 6);
  return `resident-${townSlug}-${fingerprint}-${safeActor}`;
}

export function resolveLlmSessionId(input: {
  readonly scope: ResidentLlmSessionScope | undefined;
  readonly directory: string;
  readonly actorId: string;
  readonly conversationId: string;
}): string {
  if (input.scope === 'resident') return residentStickySessionId(input.directory, input.actorId);
  return createHash('sha256')
    .update(`${input.directory}\n${input.conversationId}`)
    .digest('hex')
    .slice(0, 32);
}
/**
 * The messages a wake starts from: a new conversation (system prompt, then an opening brief) or the
 * saved one plus one trailing brief. Every cross-wake dynamic fact lives in that one user message
 * and never touches earlier messages.
 */
function wakeStart(input: {
  readonly continued: ResidentConversation | undefined;
  readonly context: Readonly<Record<string, unknown>>;
  readonly notes: readonly string[];
  readonly task: string | undefined;
  readonly memory: ResidentAgentMemory | undefined;
  readonly system: string;
  /** The graph strategy's opening kind: a reopened conversation is a recovery. */
  readonly openingMode: Extract<ResidentBriefMode, 'opening' | 'recovery'>;
}): {
  readonly messages: ChatMessage[];
  readonly opening: string | undefined;
  /** The graph strategy's four-column brief of this wake's message. */
  readonly brief?: ResidentBriefLayout;
} {
  const { continued, context, notes, memory } = input;
  const task = input.task === undefined ? {} : { task: input.task };
  const changes =
    continued === undefined
      ? {}
      : { standingChanges: standingChanges(continued.lastContext, context) };
  // The graph strategy: one structured layout for a new, reopened or continued conversation.
  const brief =
    memory?.brief === undefined
      ? undefined
      : residentAgentBrief({
          context,
          mode: continued === undefined ? input.openingMode : 'wake',
          sources: memory.brief,
          // A new conversation says once that this is free activity; a later wake only a task.
          ...(continued === undefined ? { task: input.task ?? FREE_ACTIVITY_TASK } : task),
          notes,
          ...changes,
        });
  const plain = { context, ...task, notes, ...(memory === undefined ? {} : { memory }) };
  const content =
    brief?.text ??
    (continued === undefined
      ? residentAgentOpening(plain)
      : residentAgentWakeUpdate({ ...plain, ...changes }));
  const message: ChatMessage = { role: 'user', content };
  if (brief !== undefined) attachBriefDeliveryMarks(message, brief);
  return {
    opening: continued === undefined ? content : undefined,
    ...(brief === undefined ? {} : { brief }),
    messages: [
      ...(continued?.messages ?? [{ role: 'system' as const, content: input.system }]),
      message,
    ],
  };
}

function contextSimulationTime(context: Readonly<Record<string, unknown>>): number {
  if (typeof context.simulationTime === 'number' && Number.isFinite(context.simulationTime))
    return context.simulationTime;
  const clock = context.clock;
  return clock !== null &&
    typeof clock === 'object' &&
    typeof (clock as { nowMs?: unknown }).nowMs === 'number'
    ? (clock as { nowMs: number }).nowMs
    : 0;
}

const withoutHandoff = (context: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(context).filter(
      ([key]) => key !== 'previousHandoff' && key !== 'previousHandoffTruncated',
    ),
  );

/**
 * Split new policy: the renderer/query context carries no previous handoff (so the previous
 * summary is never evidence) and no already-shown spontaneous recall (so compression or an
 * overflow rebuild never replays a flash). The one allowed `上次停在` line is added back only by
 * the callers below for a cold start or a missing conversation tail.
 */
function baseSplitContextOf(context: Readonly<Record<string, unknown>>) {
  const out = withoutHandoff(context);
  const raw = out.associativeRecall;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const { shown, ...rest } = raw as Record<string, unknown>;
    void shown;
    out.associativeRecall = rest;
  }
  return out;
}
function withPreviousHandoffOf(
  context: Readonly<Record<string, unknown>>,
  handoff: string | undefined,
): Readonly<Record<string, unknown>> {
  return handoff === undefined || handoff === ''
    ? context
    : { ...context, previousHandoff: handoff };
}
function previousHandoffString(context: Readonly<Record<string, unknown>>): string | undefined {
  return typeof context.previousHandoff === 'string' && context.previousHandoff !== ''
    ? context.previousHandoff
    : undefined;
}
/** A continuing conversation has a dialogue tail once it holds an assistant reply after opening. */
function conversationHasTail(conversation: ResidentConversation): boolean {
  return conversation.messages.slice(2).some((message) => message.role === 'assistant');
}

export function createResidentAgentDriver(options: ResidentAgentDriverOptions): ResidentDriver {
  const compactTokens = options.compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const hardLimitTokens = options.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS;
  const contextWindowTokens = options.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  if (compactTokens >= hardLimitTokens)
    throw new Error('compactTokens must be below hardLimitTokens');
  if (hardLimitTokens > contextWindowTokens)
    throw new Error('hardLimitTokens must not exceed contextWindowTokens');
  const baseLimits: BackendCompactionTier = {
    compactTokens,
    hardLimitTokens,
    contextWindowTokens,
  };
  if (options.backendCompaction !== undefined) {
    for (const [tierKey, tier] of Object.entries(options.backendCompaction))
      validateBackendCompactionTier(tier, `backendCompaction[${tierKey}]`);
  }
  const softCompactTokens = options.softCompactTokens ?? defaultSoftCompactTokens(compactTokens);
  if (!Number.isSafeInteger(softCompactTokens) || softCompactTokens < 0)
    throw new Error('softCompactTokens must be a non-negative integer');
  const softCompactLowTokens =
    options.softCompactLowTokens ?? defaultSoftCompactLowTokens(softCompactTokens);
  if (!Number.isSafeInteger(softCompactLowTokens) || softCompactLowTokens < 0)
    throw new Error('softCompactLowTokens must be a non-negative integer');
  // With level 1 off (`softCompactTokens === 0`) an explicit low watermark may still be kept as
  // the emergency target at the hard limit; otherwise it must not exceed the soft watermark.
  if (softCompactTokens > 0 && softCompactLowTokens > softCompactTokens)
    throw new Error('softCompactLowTokens must not exceed softCompactTokens');
  const softCompactFor = (limits: BackendCompactionTier) => {
    const tokens =
      options.softCompactTokens === undefined
        ? defaultSoftCompactTokens(limits.compactTokens)
        : softCompactTokens;
    const lowTokens =
      options.softCompactLowTokens === undefined
        ? defaultSoftCompactLowTokens(tokens)
        : softCompactLowTokens;
    const mode = softCompactLevel1Mode(tokens, limits.compactTokens);
    return { tokens, lowTokens, mode };
  };
  const tailTokens = options.tailTokens ?? options.memoryBudget?.tailTokens ?? DEFAULT_TAIL_TOKENS;
  const toolSoftCompactChars = options.toolSoftCompactChars ?? DEFAULT_TOOL_SOFT_COMPACT_CHARS;
  const reasoningAcrossWakes = options.reasoningAcrossWakes ?? 'keep';
  const now = options.now ?? Date.now;
  const memoryHook =
    options.memoryHook ??
    (options.memory === undefined ? undefined : memoryHookFor(options.memory));
  const memoryV2 = memoryHook?.policy === RESIDENT_MEMORY_V2_VERSION;
  const memoryBudget = options.memoryBudget ?? LARGE_TIER_MEMORY_BUDGET;
  const key: ConversationKey = {
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptSha256: RESIDENT_AGENT_PROMPT_SHA256,
    model: options.model,
  };
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = now();
      const context: Readonly<Record<string, unknown>> = prepareResidentTurnContext(input.context);
      const associativeMode = associativeRecallModeOf(context);
      const associativeOn = memoryV2 && associativeMode.graph;
      const spontaneousRecallOn = associativeOn && associativeMode.spontaneous;
      const budget = (input.context as { budget?: { maxCallsPerTurn?: unknown } }).budget;
      const maxSteps =
        typeof budget?.maxCallsPerTurn === 'number'
          ? budget.maxCallsPerTurn
          : DEFAULT_WAKE_STEP_GUARDRAIL;
      // Continue the saved conversation, or open a new one.
      // A damaged file is moved aside and the wake opens a new conversation.
      const { conversation: saved, quarantined } = readResidentConversation(options.directory, now);
      const debugFeedback = options.debugFeedback ?? resolveDebugFeedbackEnabled();
      const promptStatic = residentAgentStaticPrompt(debugFeedback);
      const feedbackTownRoot =
        options.townRoot ?? resolveTownRootFromDriverDirectory(options.directory);
      const feedbackSession = debugFeedback
        ? createResidentFeedbackSession({
            ...extractFeedbackMetaFromContext(context, input.actorId, input.turnId),
            ...(feedbackTownRoot === undefined ? {} : { townRoot: feedbackTownRoot }),
            now,
          })
        : undefined;
      const toolsStatic = promptStatic.tools;
      const system = promptStatic.system;
      const promptVersion = promptStatic.version;
      const promptSha256 = promptStatic.sha256;
      const conversationKey: ConversationKey = {
        ...key,
        promptSha256,
      };
      const savedConversation = saved;
      const initialBackend = savedConversation?.lastBackend;
      const initialLimits = resolveBackendCompactionLimits(
        baseLimits,
        options.backendCompaction,
        initialBackend,
        undefined,
      );
      let activeLimits: BackendCompactionTier = initialLimits;
      let wakeLastBackend: string | undefined = initialBackend;
      const initialSoft = softCompactFor(initialLimits);
      const plan = planConversation(savedConversation, conversationKey, {
        contextWindowTokens: initialLimits.contextWindowTokens,
        hardLimitTokens: initialLimits.hardLimitTokens,
        softCompactTokens: initialSoft.tokens,
      });

      let openReason: ConversationOpenReason | undefined =
        quarantined === undefined ? plan.openReason : 'unreadable';
      let continued = quarantined === undefined ? plan.continued : undefined;
      let modelSwitchTrace = plan.modelSwitch;
      let memory = memoryHook?.load(options.directory);
      // A forced model-switch reset reloads the latest append-only persistent memory from disk
      // before opening anew; the previous wake's handoff is already in the context and memory.
      if (quarantined === undefined && plan.resetReason !== undefined && memoryHook !== undefined) {
        memory = memoryHook.load(options.directory);
        if (modelSwitchTrace !== undefined)
          modelSwitchTrace = { ...modelSwitchTrace, persistentMemoryReloaded: true };
      }
      const splitGraphOn =
        associativeMode.strategy === 'split' && associativeOn && memory !== undefined;
      // Split new policy: the renderer and graph queries never take the previous summary as
      // evidence and never replay an already-shown spontaneous fragment.
      const splitBaseContext = splitGraphOn ? baseSplitContextOf(context) : context;
      const preparedGraph =
        splitGraphOn && memory !== undefined
          ? await prepareResidentMemoryGraph({
              connection: options.connection,
              context: splitBaseContext,
              memory,
              actorId: input.actorId,
              turnId: input.turnId,
              directory: options.directory,
              ...(options.loadMemoryShadowProjection === undefined
                ? {}
                : { loadShadowProjection: options.loadMemoryShadowProjection }),
              ...(options.loadMemoryShadowDetail === undefined
                ? {}
                : { loadShadowDetail: options.loadMemoryShadowDetail }),
            }).catch(() => undefined)
          : undefined;
      const priorRecallState =
        associativeMode.strategy === 'split'
          ? parseAssociativeRecallState(saved?.associativeRecallState)
          : undefined;
      const associativeRecall =
        !spontaneousRecallOn || memory === undefined
          ? undefined
          : planAssociativeRecallForWake({
              context: splitBaseContext,
              memory,
              actorId: input.actorId,
              turnId: input.turnId,
              directory: options.directory,
              ...(priorRecallState === undefined ? {} : { priorState: priorRecallState }),
              ...(splitGraphOn
                ? {
                    ...(preparedGraph === undefined
                      ? {}
                      : {
                          memoryGraph: preparedGraph.memoryGraph,
                          wakeSnapshot: preparedGraph.wakeSnapshot,
                          recallDetailLookup: preparedGraph.recallDetailLookup,
                        }),
                  }
                : {}),
            });
      const recallStateForSave =
        associativeMode.strategy === 'split' ? associativeRecall?.state : undefined;
      const withRecallState = (conversation: ResidentConversation): ResidentConversation => {
        // Graph-only/off/legacy saves never keep split activation state; split saves replace it
        // with this wake's compact state (or drop it when spontaneous surfacing did not run).
        if (associativeMode.strategy !== 'split' || recallStateForSave === undefined) {
          if (conversation.associativeRecallState === undefined) return conversation;
          const { associativeRecallState: _drop, ...rest } = conversation;
          void _drop;
          return rest;
        }
        return { ...conversation, associativeRecallState: recallStateForSave };
      };
      const renderContext = withAssociativeShown(
        splitGraphOn && (continued === undefined || !conversationHasTail(continued))
          ? withPreviousHandoffOf(splitBaseContext, previousHandoffString(context))
          : splitBaseContext,
        associativeRecall,
      );
      const splitStructured = splitGraphOn
        ? buildStructuredDossierMemory({
            graph: preparedGraph?.memoryGraph,
            snapshot: preparedGraph?.wakeSnapshot,
            context: splitBaseContext,
            now: contextSimulationTime(context),
          })
        : undefined;
      const flashSlot = spontaneousRecallBriefSlotOf(associativeRecall);
      // The graph strategy's brief sources: the structured graph result and the ordinary-wake
      // necessary facts read with the projection (same viewer and revision). Compaction and
      // overflow rebuilds reuse `splitBriefSources` without `flashSlot` so a flash never replays.
      const splitBriefSources =
        splitStructured === undefined
          ? undefined
          : {
              structured: splitStructured,
              ...(preparedGraph?.necessary === undefined
                ? {}
                : { necessary: preparedGraph.necessary }),
            };
      const wakeBriefSources =
        splitBriefSources === undefined
          ? undefined
          : {
              ...splitBriefSources,
              ...(flashSlot === undefined ? {} : { spontaneousRecall: flashSlot }),
            };
      if (quarantined !== undefined)
        process.emitWarning(
          JSON.stringify({
            event: 'conversation-quarantined',
            actorId: input.actorId,
            ...quarantined,
          }),
          { code: 'AIVILIZATION_CONVERSATION_QUARANTINED' },
        );
      const interrupted = pendingCutOff(savedConversation);
      // The saved conversation, when the provider found it too large before this wake's first
      // step; the wake then runs in a new conversation.
      let overflowed: { readonly id: string; readonly error: string | undefined } | undefined;
      let conversationId = '';
      let messages: ChatMessage[] = [];
      let opening: string | undefined;
      let brief: ResidentBriefLayout | undefined;
      let startIndex = 0;

      let softCompactedToolResults = 0;
      let softCompactNextTokens = initialSoft.tokens;
      saveResidentConversation(
        options.directory,
        withRecallState(
          inFlightConversation(savedConversation, conversationKey, input.turnId, interrupted),
        ),
      );
      // The conversation holding `kept`, this wake's messages or a prefix of them: this wake's
      // context is the one the next diff is taken against, since its opening message is kept.
      // Every save is of a finished wake as far as the next wake is concerned, so reasoning text
      // is left out of all of them when the option says so; requests within this wake still
      // carry it.
      const holding = (
        kept: readonly ChatMessage[],
        sizeTokens: number,
        compactNext: boolean,
        calls: readonly HeldCall[],
      ): ResidentConversation => {
        const currentSoft = softCompactFor(activeLimits);
        return {
          version: RESIDENT_CONVERSATION_VERSION,
          id: conversationId,
          ...conversationKey,
          messages: reasoningAcrossWakes === 'drop' ? withoutReasoning(kept) : kept,
          lastContext: context,
          wakes: (continued?.wakes ?? 0) + 1,
          sizeTokens,
          compactNext,
          // Calls whose result `kept` holds: earlier wakes' and this one's, none of a dropped step.
          heldCalls: heldCallsIn(kept, [...(continued?.heldCalls ?? []), ...calls]),
          // The cards this wake's message showed are in `kept` once its opening message is.
          // The memory entries the conversation holds: this wake's once its opening message is kept.
          ...(memory === undefined
            ? {}
            : {
                memoryThrough:
                  kept.length > startIndex ? memory.nextSeq : (continued?.memoryThrough ?? 0),
              }),
          ...(recallStateForSave === undefined
            ? {}
            : { associativeRecallState: recallStateForSave }),
          // Persisted level-1 debounce trigger when uncompactable floor stayed above the soft
          // watermark; absent (old files) means trigger at softCompactTokens. Modes with level 1
          // off never persist or resume a debounce threshold.
          ...(currentSoft.mode === 'on' && softCompactNextTokens > currentSoft.tokens
            ? { softCompactNextTokens }
            : {}),
          ...(wakeLastBackend === undefined ? {} : { lastBackend: wakeLastBackend }),
        };
      };
      // Completed tool steps of this wake within the first `end` messages.
      const stepsUpTo = (end: number) =>
        messages.slice(startIndex, end).filter((m) => m.role === 'assistant').length;
      // A kept wake whose size reached the hard limit cannot take another wake: the next one
      // opens a new conversation.
      const keptConversation = (end: number, sizeTokens: number, calls: readonly HeldCall[]) => {
        const kept = completedPrefix(messages, end);
        return kept === undefined
          ? undefined
          : holding(kept, sizeTokens, sizeTokens >= activeLimits.hardLimitTokens, calls);
      };

      let wake: WakeOutcome;
      let notes: readonly string[] = [];
      for (;;) {
        const fresh = `conversation-${input.turnId}`;
        conversationId = continued?.id ?? (fresh === overflowed?.id ? `${fresh}-reopened` : fresh);
        const initialRequestClass: RequestClass =
          continued?.compactionRebuildPending || openReason === 'compaction'
            ? 'compaction-rebuild'
            : continued
              ? 'continuation'
              : 'first';
        const loopSoft = softCompactFor(activeLimits);
        softCompactNextTokens =
          loopSoft.mode === 'on'
            ? (continued?.softCompactNextTokens ?? loopSoft.tokens)
            : loopSoft.tokens;
        notes = [
          ...(quarantined === undefined ? [] : [CONVERSATION_UNREADABLE_NOTE]),
          ...(plan.resetNote === undefined || continued !== undefined ? [] : [plan.resetNote]),
          ...(interrupted === undefined ? [] : [cutOffNote(interrupted, continued !== undefined)]),
          ...(overflowed === undefined ? [] : [CONTEXT_OVERFLOW_REOPENED_NOTE]),
        ];
        const reading =
          memory === undefined || memoryHook === undefined
            ? undefined
            : {
                context: splitBaseContext,
                budget: memoryBudget,
                seq: memory.nextSeq,
                through: continued?.memoryThrough,
              };
        const briefMemory: ResidentAgentMemory =
          wakeBriefSources !== undefined
            ? { brief: wakeBriefSources }
            : {
                ...(memory === undefined ? {} : { memory }),
                ...(memoryHook === undefined ? {} : { policy: memoryHook.policy }),
                ...(reading === undefined
                  ? {}
                  : {
                      seq: reading.seq,
                      ...(reading.through === undefined ? {} : { through: reading.through }),
                    }),
              };
        ({ messages, opening, brief } = wakeStart({
          continued,
          context: renderContext,
          notes,
          task: options.task,
          system,
          openingMode:
            quarantined !== undefined || overflowed !== undefined || interrupted !== undefined
              ? 'recovery'
              : 'opening',
          memory:
            splitStructured === undefined && memory === undefined && memoryHook === undefined
              ? undefined
              : briefMemory,
        }));
        startIndex = continued === undefined ? 0 : continued.messages.length;
        const memorySession =
          memoryV2 && memory !== undefined
            ? createResidentMemorySession({
                directory: options.directory,
                context: splitBaseContext,
                memory,
                turnId: input.turnId,
                associativeRecall: associativeOn,
                ...(splitGraphOn ? { experienceGraph: true } : {}),
                ...(preparedGraph === undefined
                  ? {}
                  : {
                      memoryGraph: preparedGraph.memoryGraph,
                      wakeSnapshot: preparedGraph.wakeSnapshot,
                      recallDetailLookup: preparedGraph.recallDetailLookup,
                    }),
              })
            : undefined;
        wake = await runResidentAgentWake(
          {
            client: options.client,
            // Stable for the conversation (default) or for the resident across compactions
            // (`sessionScope: 'resident'`), and distinct between towns.
            sessionId: resolveLlmSessionId({
              scope: options.sessionScope,
              directory: options.directory,
              actorId: input.actorId,
              conversationId,
            }),
            model: options.model,
            connection: options.connection,
            invoke: options.invoke,
            actorId: input.actorId,
            signal: input.signal,
            softDeadlinePassed:
              input.budget === undefined ? undefined : () => input.budget!.softPassed(),
            ...(input.budget === undefined ? {} : { admission: input.budget }),
            now,
            maxSteps,
            maxCalls: maxSteps,
            compactTokens: activeLimits.compactTokens,
            hardLimitTokens: activeLimits.hardLimitTokens,
            ...(wakeLastBackend === undefined ? {} : { initialLastBackend: wakeLastBackend }),
            ...(options.backendCompaction === undefined
              ? {}
              : {
                  resolveCompactionLimits: (backend, responseModel) => {
                    if (backend !== undefined) wakeLastBackend = backend;
                    const next = resolveBackendCompactionLimits(
                      baseLimits,
                      options.backendCompaction,
                      backend,
                      responseModel,
                    );
                    if (
                      next.compactTokens !== activeLimits.compactTokens ||
                      next.hardLimitTokens !== activeLimits.hardLimitTokens ||
                      next.contextWindowTokens !== activeLimits.contextWindowTokens
                    ) {
                      activeLimits = next;
                      if (options.softCompactTokens === undefined)
                        softCompactNextTokens = defaultSoftCompactTokens(next.compactTokens);
                    }
                    return next;
                  },
                }),
            balanceOfPayments: balanceOfPaymentsFromContext(context),
            tools: toolsStatic,
            ...(debugFeedback ? { debugFeedback: true } : {}),
            ...(feedbackSession === undefined ? {} : { feedback: feedbackSession }),
            ...(memorySession === undefined ? {} : { memory: memorySession }),
            // resident-experience-graph: the narrow pre-commit supply of a counterparty's
            // necessary facts (phase 2, lane B). Large means at least one day of the resident's
            // own income when the context states it; the town falls back to configured wages.
            ...(splitGraphOn
              ? {
                  highRiskCheck: (request: OpenToolRequest) => {
                    const income = dailyIncomeOf(context);
                    return (options.loadHighRiskActionCheck ?? fetchHighRiskActionCheck)(
                      options.connection,
                      request,
                      income === undefined ? undefined : Math.round(income * 100),
                    );
                  },
                }
              : {}),
            ...(splitGraphOn
              ? {
                  deterministicCompaction: true,
                  initialRequestClass,
                  recoverOverflow: (history: readonly ChatMessage[]) => {
                    const openingText =
                      splitBriefSources !== undefined
                        ? residentAgentBrief({
                            context: splitBaseContext,
                            mode: 'recovery',
                            sources: splitBriefSources,
                            ...(options.task === undefined ? {} : { task: options.task }),
                            notes,
                          }).text
                        : residentAgentOpening({
                            context: splitBaseContext,
                            ...(options.task === undefined ? {} : { task: options.task }),
                            notes,
                            memory: briefMemory,
                            compacted: true,
                          });
                    // Keep every current-wake call and receipt paired, dropping prior turns.
                    const tail = history.slice(Math.max(2, startIndex + 1));
                    softCompactOldToolResults(tail, {
                      startIndex: 0,
                      keepLastStep: false,
                      thresholdChars: toolSoftCompactChars,
                    });
                    return [history[0]!, { role: 'user', content: openingText }, ...tail];
                  },
                }
              : {}),
            // Level 1: only when a request reaches the soft-compaction watermark, older bulky
            // tool results are shortened in place, oldest first, in ONE batch down to the low
            // watermark; system prefix, opening and newest step stay untouched. Below the
            // watermark this never mutates the messages, so every request is an append-only
            // extension of the last one and its byte prefix stays cacheable. The wake loop's
            // messages are mutated so the compaction is saved with the conversation.
            fit: (current) => {
              const estimate = estimateRequestTokens(current, toolsStatic);
              const currentSoft = softCompactFor(activeLimits);
              if (currentSoft.mode !== 'on') {
                // Level 1 is disabled (`softCompactTokens === 0`) or reserved until after level 2
                // (`softCompactTokens >= compactTokens`). Normal requests stay strictly
                // append-only even when their estimate passes the compact threshold, letting the
                // wake loop's level-2 compaction fold the conversation at its own boundary.
                // Only an emergency at the hard limit compacts older tool results in place.
                // Split new policy with level 1 off is strictly append-only: never rewrite
                // earlier sent dialogue (level 3 rebuilds the unfinished request instead).
                if (!splitGraphOn && estimate >= activeLimits.hardLimitTokens) {
                  const result = softCompactOldToolResults(current, {
                    thresholdChars: toolSoftCompactChars,
                    tokenBudget: currentSoft.lowTokens,
                    tokenEstimate: (messages) => estimateRequestTokens(messages, toolsStatic),
                  });
                  softCompactedToolResults += result.compacted;
                }
                return current;
              }
              if (estimate >= softCompactNextTokens) {
                const result = softCompactOldToolResults(current, {
                  thresholdChars: toolSoftCompactChars,
                  tokenBudget: currentSoft.lowTokens,
                  tokenEstimate: (messages) => estimateRequestTokens(messages, toolsStatic),
                });
                softCompactedToolResults += result.compacted;
                const after = estimateRequestTokens(current, toolsStatic);
                const headroom = Math.max(1, currentSoft.tokens - currentSoft.lowTokens);
                // A normal batch that reached the low watermark resets to the soft watermark.
                // If the uncompactable floor is still above the soft watermark (or no candidate
                // could be compacted), wait for one headroom of new content before another
                // batch, so a newly produced single result is not rewritten every step.
                softCompactNextTokens =
                  after > currentSoft.tokens || result.compacted === 0
                    ? after + headroom
                    : currentSoft.tokens;
              }
              return current;
            },
            // Each completed step is saved, so a runner killed mid-wake leaves it in the
            // conversation too.
            onStep: (step) => {
              if (step.lastBackend !== undefined) wakeLastBackend = step.lastBackend;
              if (step.activeLimits !== undefined) activeLimits = step.activeLimits;
              const kept = keptConversation(step.completeAt, step.sizeTokens, step.heldCalls);
              if (kept !== undefined)
                saveResidentConversation(
                  options.directory,
                  withRecallState({
                    ...kept,
                    inFlight: { turnId: input.turnId, keptSteps: stepsUpTo(step.completeAt) },
                  }),
                );
            },
          },
          messages,
        );
        // Too large before any step: the request that failed was the saved conversation plus
        // this wake's message, so nothing of the wake is lost by opening a new conversation now,
        // from the full context and the last handoff, as compaction does. A new conversation's
        // opening that is too large has nothing left to shed and ends the wake below.
        if (
          splitGraphOn ||
          wake.end !== 'context-overflow' ||
          wake.completeAt !== undefined ||
          continued === undefined
        )
          break;
        overflowed = { id: conversationId, error: wake.error };
        continued = undefined;
        openReason = 'context-overflow';
      }
      const { end, error, sizeTokens, compactNext, handoff, usage, commands, compaction } = wake;
      if (wake.lastBackend !== undefined) wakeLastBackend = wake.lastBackend;
      if (wake.activeLimits !== undefined) activeLimits = wake.activeLimits;
      const finalSoft = softCompactFor(activeLimits);
      // The handoff this wake began with. The turn's summary is the next wake's previousHandoff,
      // which a new conversation opens with: a wake that leaves none must not erase it.
      const previousHandoff =
        typeof context.previousHandoff === 'string' ? context.previousHandoff : '';
      let summary =
        handoff === 'failed'
          ? // The handoff asked for at the threshold failed: the next conversation opens with the
            // earlier one and what this wake left, as after an overflow.
            [previousHandoff, wake.summary].filter(Boolean).join('\n\n')
          : wake.summary || previousHandoff;
      const overflow = end === 'context-overflow';
      // An overflow after completed steps keeps them and ends the wake like the hard limit, but
      // with no handoff: the conversation cannot take the request that would ask for one.
      const status =
        end === 'aborted' || end === 'provider-error' || (overflow && wake.completeAt === undefined)
          ? 'provider-error'
          : 'completed';
      // A refusal about access stops the runner; a refusal of what this resident sent closes
      // their conversation (done below) and is theirs alone. A new conversation's opening the
      // provider finds too large is the latter: no retry of the same request can shed anything.
      const rejected = wake.rejection === 'access' ? error : undefined;
      const requestRejected: RequestRejection | undefined =
        wake.rejection === 'request' || (overflow && wake.completeAt === undefined)
          ? {
              error: error ?? end,
              freshConversation: continued === undefined && wake.completeAt === undefined,
            }
          : undefined;
      // What the conversation keeps of a cut-off wake: its opening and completed steps.
      const cutOffKept =
        (status === 'provider-error' || overflow) && wake.completeAt !== undefined
          ? keptConversation(wake.completeAt, wake.sizeAtComplete, wake.heldCalls)
          : undefined;
      const keptLength =
        status === 'completed' && !overflow
          ? messages.length
          : (cutOffKept?.messages.length ?? startIndex);
      const cutOff = {
        turnId: input.turnId,
        end,
        townCommands: commands,
        ...(error === undefined ? {} : { error }),
        ...(cutOffKept === undefined ? {} : { keptSteps: stepsUpTo(keptLength) }),
      };
      // The wake's messages as traced, taken before any in-place compaction rewrites the
      // conversation. A compaction of earlier turns does not hide what this wake itself did.
      const wakeTraceMessages = traceMessages({
        messages,
        startIndex,
        tools: wake.tools,
        promptVersion,
        openedWith: continued === undefined && opening !== undefined ? { opening } : null,
      });
      // memory-continuity-v1 / adapter: the wake becomes an episode; a closing reply is the new
      // checkpoint (or the memory policy's flush). Reloaded from disk for the compacted opening.
      let memoryTrace: Record<string, unknown> | undefined;
      let memoryAfter: WorkingMemory | undefined = memory;
      let memoryEpisodeSeq: number | undefined;
      const recordMemory = () => {
        if (memory === undefined || memoryHook === undefined || usage.completions <= 0) return;
        const recorded = memoryHook.recordWake({
          directory: options.directory,
          policy: memoryHook.policy,
          turnId: input.turnId,
          context: splitBaseContext,
          budget: memoryBudget,
          current: memory,
          end,
          status,
          summary: wake.summary,
          lastText: wake.lastText,
          messages,
          startIndex,
          closingAt: wake.closingAt,
          closingText: wake.closingText,
          heldCalls: wake.heldCalls,
          tailTokens,
          promptVersion,
          background: {
            client: options.client,
            model: options.model,
            system,
            tools: toolsStatic,
            promptVersion,
            signal: input.signal,
          },
        });
        memoryAfter = recorded.state;
        memoryEpisodeSeq = recorded.episodeSeq;
        const { policy, episode, checkpoint, ...extraTrace } = recorded.trace;
        memoryTrace = {
          policy,
          episode,
          ...(continued === undefined
            ? { openingMemoryTokens: estimateTokens(opening ?? '') }
            : { through: continued.memoryThrough ?? null }),
          ...(checkpoint === undefined ? {} : { checkpoint }),
          ...extraTrace,
        };
      };
      let compactionTrace: Record<string, unknown> | undefined;
      if (compaction !== undefined) {
        // Level 2/3: in-place soft compaction. The memory/notebook flush above (this wake's
        // closing fold or handoff) is recorded first; the reloaded memory, current context and
        // town ledger form the refreshed opening of the SAME conversation, earlier turns are
        // folded, and the newest turns within `tailTokens` stay nearly verbatim.
        recordMemory();
        const ownEnd = wake.closingAt ?? messages.length;
        const tailSelection = selectVerbatimTail(messages, {
          fromIndex: 2,
          endIndex: ownEnd,
          tailTokens,
          ...(splitGraphOn ? { dialogueOnly: true } : {}),
        });
        const state = memoryAfter ?? memory;
        const readingForCompaction =
          state === undefined || memoryHook === undefined
            ? undefined
            : {
                context: splitBaseContext,
                budget: memoryBudget,
                seq: state.nextSeq,
                through: memoryEpisodeSeq ?? continued?.memoryThrough,
              };
        const handoffBefore =
          wake.closingText !== undefined && wake.closingText.trim() !== ''
            ? wake.closingText.trim()
            : typeof context.previousHandoff === 'string' && context.previousHandoff !== ''
              ? context.previousHandoff
              : undefined;
        let openingText: string;
        let compactedBrief: ResidentBriefLayout | undefined;
        if (splitBriefSources !== undefined) {
          // Reuse this wake's frozen evidence (just-flushed entries enter the next wake's graph).
          // A kept verbatim tail gets `compacted` (no "上次停在"); an empty tail gets `recovery`.
          const openingContext = withPreviousHandoffOf(
            splitBaseContext,
            tailSelection.messages.length ? undefined : wake.summary.trim() || handoffBefore,
          );
          compactedBrief = residentAgentBrief({
            context: openingContext,
            mode: tailSelection.messages.length ? 'compacted' : 'recovery',
            sources: splitBriefSources,
            ...(options.task === undefined ? {} : { task: options.task }),
            notes,
          });
          openingText = compactedBrief.text;
        } else {
          const compactedMemory: ResidentAgentMemory = {
            ...(state === undefined ? {} : { memory: state }),
            ...(memoryHook === undefined ? {} : { policy: memoryHook.policy }),
            ...(readingForCompaction === undefined
              ? {}
              : {
                  seq: readingForCompaction.seq,
                  ...(readingForCompaction.through === undefined
                    ? {}
                    : { through: readingForCompaction.through }),
                }),
          };
          const openingParts = [
            residentAgentOpening({
              context: renderContext,
              ...(options.task === undefined ? {} : { task: options.task }),
              notes,
              memory: compactedMemory,
              compacted: true,
            }),
            COMPACTION_IN_PLACE_NOTE,
          ];
          if (memoryHook === undefined && handoffBefore !== undefined)
            openingParts.push(`【上次停在】${handoffBefore}`);
          openingText = openingParts.join('\n\n');
        }
        const compactedOpening = openingText;
        const tailOffset = 2;
        const remappedCalls: HeldCall[] = [];
        for (const call of [...(continued?.heldCalls ?? []), ...wake.heldCalls]) {
          const tailIndex = tailSelection.oldToNew.get(call.message);
          if (tailIndex === undefined) continue;
          const result = tailSelection.messages[tailIndex];
          if (result?.role !== 'tool' || result.toolCallId !== call.toolCallId) continue;
          remappedCalls.push({ ...call, message: tailIndex + tailOffset });
        }
        const compactedUserMessage: ChatMessage = { role: 'user', content: compactedOpening };
        if (compactedBrief !== undefined)
          attachBriefDeliveryMarks(compactedUserMessage, compactedBrief);
        const kept: ChatMessage[] = [messages[0]!, compactedUserMessage, ...tailSelection.messages];
        const keptForFile = reasoningAcrossWakes === 'drop' ? withoutReasoning(kept) : kept;
        const compactedSizeTokens = estimateRequestTokens(keptForFile, toolsStatic);
        const memoryThroughForConversation =
          memoryEpisodeSeq ?? (memory === undefined ? undefined : memory.nextSeq);
        const compactedHeadroom = Math.max(1, finalSoft.tokens - finalSoft.lowTokens);
        const compactedConversation: ResidentConversation = {
          version: RESIDENT_CONVERSATION_VERSION,
          id: conversationId,
          ...conversationKey,
          messages: keptForFile,
          lastContext: context,
          wakes: (continued?.wakes ?? 0) + 1,
          sizeTokens: compactedSizeTokens,
          compactNext: false,
          heldCalls: heldCallsIn(keptForFile, remappedCalls),
          ...(memoryThroughForConversation === undefined
            ? {}
            : { memoryThrough: memoryThroughForConversation }),
          // The refreshed opening + verbatim tail can still sit above the soft watermark (the
          // static reference/tools alone may); wait one headroom before re-running level 1.
          ...(finalSoft.mode === 'on' && compactedSizeTokens > finalSoft.tokens
            ? { softCompactNextTokens: compactedSizeTokens + compactedHeadroom }
            : {}),
          ...(recallStateForSave === undefined
            ? {}
            : { associativeRecallState: recallStateForSave }),
          ...(splitGraphOn ? { compactionRebuildPending: true as const } : {}),
          ...(wakeLastBackend === undefined ? {} : { lastBackend: wakeLastBackend }),
        };
        saveResidentConversation(options.directory, withRecallState(compactedConversation));
        compactionTrace = {
          reason: compaction,
          beforeMessages: messages.length,
          beforeTokens: sizeTokens,
          afterMessages: kept.length,
          afterTokens: compactedSizeTokens,
          tailTokens,
          tailMessages: tailSelection.messages.length,
          keptHeldCalls: compactedConversation.heldCalls?.length ?? 0,
          ...(splitGraphOn ? { deterministic: true } : {}),
          ...(compactedBrief === undefined ? {} : { brief: briefTrace(compactedBrief) }),
        };
      } else {
        if (overflow && cutOffKept !== undefined) {
          // The next conversation opens with the handoff this wake began with and the last thing
          // the resident wrote in it, and a note that says so.
          summary =
            [previousHandoff, wake.lastText].filter(Boolean).join('\n\n') ||
            `(no handoff: the conversation exceeded the model's context after ${commands} tool calls)`;
          saveResidentConversation(
            options.directory,
            withRecallState(
              conversationAfterCutOff(savedConversation, conversationKey, cutOff, {
                ...cutOffKept,
                compactNext: true,
              }),
            ),
          );
        } else if (status === 'provider-error') {
          summary =
            wake.lastText ||
            previousHandoff ||
            `（这次醒来中途断了，调用过 ${commands} 次工具，没有交接）`;
          // A conversation found too large, or refused for what it holds, is not continued: the
          // next wake opens a new one, with or without this wake's completed steps on file.
          const closed = overflowed !== undefined || compactNext;
          saveResidentConversation(
            options.directory,
            withRecallState(
              conversationAfterCutOff(
                savedConversation !== undefined && closed
                  ? { ...savedConversation, compactNext: true }
                  : savedConversation,
                conversationKey,
                cutOff,
                cutOffKept !== undefined && closed
                  ? { ...cutOffKept, compactNext: true }
                  : cutOffKept,
              ),
            ),
          );
        } else
          saveResidentConversation(
            options.directory,
            withRecallState(holding(messages, sizeTokens, compactNext, wake.heldCalls)),
          );
        recordMemory();
      }
      writeResidentAgentTrace(
        options.directory,
        options.connection.token,
        input.turnId,
        {
          driver: 'agent',
          simulationTime: context.simulationTime,
          driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
          promptVersion,
          promptSha256,
          transport: RESIDENT_AGENT_DRIVER_VERSION,
          model: options.model,
          endpointHost: new URL(options.client.url).host,
          actorId: input.actorId,
          turnId: input.turnId,
          mode: options.task === undefined ? 'free' : 'verification',
          startedAt: new Date(started).toISOString(),
          elapsedMs: now() - started,
          ...(input.budget === undefined
            ? {}
            : { softDeadlineAt: new Date(input.budget.softDeadlineAt()).toISOString() }),
          status,
          end,
          ...(error === undefined ? {} : { error }),
          conversation: {
            id: conversationId,
            startIndex,
            opened: openReason ?? null,
            // This wake's messages are in the conversation from startIndex; a cut-off wake keeps
            // its opening and completed steps, dropping the rest, or nothing before its first.
            kept: keptLength > startIndex,
            ...(status === 'completed' && !overflow
              ? {}
              : { droppedMessages: messages.length - keptLength }),
            reasoningAcrossWakes,
            sizeTokens,
            compactNext,
            softCompactTokens: finalSoft.tokens,
            softCompactLowTokens: finalSoft.lowTokens,
            softCompactL1: finalSoft.mode,
            compactTokens: activeLimits.compactTokens,
            hardLimitTokens: activeLimits.hardLimitTokens,
            contextWindowTokens: activeLimits.contextWindowTokens,
            ...(wakeLastBackend === undefined ? {} : { lastBackend: wakeLastBackend }),
            tailTokens,
            toolSoftCompactChars,
            ...(softCompactedToolResults > 0 ? { softCompactedToolResults } : {}),
            ...(modelSwitchTrace === undefined ? {} : { modelSwitch: modelSwitchTrace }),
            ...(compactionTrace === undefined ? {} : { compaction: compactionTrace }),
            ...(handoff === undefined ? {} : { handoff }),
            ...(interrupted === undefined ? {} : { previousCutOff: interrupted }),
            // The conversation this wake began in, which the provider found too large.
            ...(overflowed === undefined ? {} : { overflowed }),
            // The saved conversation file that could not be read, and where it was moved.
            ...(quarantined === undefined ? {} : { quarantined }),
          },
          usage: { ...usage, townCommands: commands },
          ...(memoryTrace === undefined ? {} : { memory: memoryTrace }),
          ...(splitGraphOn ? { requestMeasurements: wake.requestMeasurements } : {}),
          ...(wake.overflowRebuilds ? { overflowRebuilds: wake.overflowRebuilds } : {}),
          ...(brief === undefined ? {} : { brief: briefTrace(brief) }),
          wakeGuardrail: maxSteps,
          steps: wake.steps,
          messages: wakeTraceMessages,
        },
        {
          sha256: promptSha256,
          system,
          tools: toolsStatic,
        },
      );
      return {
        status,
        summary: (summary || 'No textual handoff.').slice(-4000),
        usage: { ...usage, townCommands: commands },
        ...(rejected === undefined ? {} : { rejected }),
        ...(requestRejected === undefined ? {} : { requestRejected }),
        ...(status === 'provider-error' ? { abortReason: error ?? end } : {}),
        lastModelText: wake.lastText,
        ...(wake.loopStop === undefined ? {} : { loopStopped: wake.loopStop }),
      };
    },
  };
}
