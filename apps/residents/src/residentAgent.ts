import type { RequestClass } from './requestMeasurement';
import { createHash } from 'node:crypto';
import { basename, dirname } from 'node:path';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { balanceOfPaymentsFromContext, prepareResidentTurnContext } from './residentTurnContext';
import { heldCallsIn, type HeldCall } from './conversationRecords';
import {
  FREE_ACTIVITY_TASK,
  RESIDENT_AGENT_PROMPT_SHA256,
  residentAgentBrief,
  residentAgentStaticPrompt,
  type ResidentBriefSources,
} from './residentAgentPrompt';
import { buildStructuredDossierMemory } from './memory/structuredScene';
import {
  attachBriefDeliveryMarks,
  type ResidentBriefLayout,
  type ResidentBriefMode,
} from './brainInput/residentBrief';
import {
  parseAssociativeRecallState,
  planAssociativeRecallForWake,
  spontaneousRecallBriefSlotOf,
} from './memory/associativeRecall';
import { estimateTokens } from './brainInput/tokens';
import { applyTemperamentChanges } from './memory/temperament';
import { ownNotesText } from './memory/ownNotes';
import { recordWake } from './memory/compactionHook';
import { loadWorkingMemory } from './memory/memoryLog';
import { createResidentMemorySession } from './memory/memorySession';
import {
  prepareResidentMemoryGraph,
  type LoadMemoryShadowDetail,
  type LoadMemoryShadowProjection,
} from './memory/shadowRecall';
import type { WorkingMemory } from './memory/workingMemory';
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
  type WakeLimits,
} from './residentAgentWake';
import {
  asFound,
  completedPrefix,
  CONVERSATION_UNREADABLE_NOTE,
  conversationAfterCutOff,
  cutOffNote,
  inFlightConversation,
  pendingCutOff,
  planConversation,
  readResidentConversation,
  RESIDENT_CONVERSATION_VERSION,
  saveResidentConversation,
  sittingOver,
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
 * compaction threshold folds earlier turns, keeps the newest turns within `tailTokens` nearly
 * verbatim and continues the SAME conversation from refreshed context; level 3 is the hard-limit
 * and provider-overflow guardrail, which folds in the middle of a wake. The conversation
 * is a private file per resident (`residentConversation.ts`),
 * saved after each completed tool step; a cut-off wake keeps its opening and completed steps, drops
 * only an unfinished step, and the next wake says so. A wake the town's clock could not wait for
 * goes on at the next instant (`wakeBudget.ts`): the conversation keeps its completed steps, the
 * next wake message shows the town as it is then, and the memory keeps one episode of it all. A
 * conversation the provider finds larger than the model's context is not a refusal: it is folded
 * and the request sent again, once a wake. The wake loop is `residentAgentWake.ts`; a trace of
 * each wake (`residentAgentTrace.ts`) is written as research evidence; model text in it
 * establishes nothing, only committed events do.
 */
export const RESIDENT_AGENT_DRIVER_VERSION = 'resident-agent-v2';
/**
 * Prompt tokens at which a conversation is folded: its opening is written anew from the town's
 * records and the resident's memory, and the newest steps stay word for word. Every request carries
 * the whole conversation, so the line is what a wake costs (the owner's choice for a rented model;
 * a week of three towns averaged 117,000 tokens a request with no line in reach). A model with a
 * smaller window needs lower values (`compactTokens` and `hardLimitTokens` of its backend).
 */
export const DEFAULT_COMPACT_TOKENS = 100_000;
/** Prompt tokens at which a single wake is closed at once, leaving room to reply. */
export const DEFAULT_HARD_LIMIT_TOKENS = 130_000;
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
/** Level 1 runs only below level 2: at 0, or at or above `compactTokens`, it is off. */
export type SoftCompactL1Mode = 'on' | 'off';
export function softCompactLevel1Mode(
  softCompactTokens: number,
  compactTokens: number,
): SoftCompactL1Mode {
  return softCompactTokens > 0 && softCompactTokens < compactTokens ? 'on' : 'off';
}
export function defaultSoftCompactTokens(compactTokens: number): number {
  return Math.max(1, Math.floor(compactTokens * DEFAULT_SOFT_COMPACT_RATIO));
}
export function defaultSoftCompactLowTokens(softCompactTokens: number): number {
  return softCompactTokens === 0
    ? 0
    : Math.max(1, Math.floor(softCompactTokens * DEFAULT_SOFT_COMPACT_LOW_RATIO));
}
/**
 * The brief as traced: per column tokens, what was cut and why, the message's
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

export type ResidentAgentDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's directory: the conversation file and one trace per wake. */
  readonly directory: string;
  /** Verification task text; absent in free mode. */
  readonly task?: string;
  /** Level-2 soft-compaction threshold in prompt tokens (default 100,000). */
  readonly compactTokens?: number;
  /** Level-3 hard limit in prompt tokens; a wake reaching it is closed safely at once (default 220,000). */
  readonly hardLimitTokens?: number;
  /** The two above as they are now, for a client that may go on on another backend mid-wake. */
  readonly limitsNow?: () => WakeLimits;
  /** Model context window in tokens; `hardLimitTokens` may not exceed it (default 1,000,000). */
  readonly contextWindowTokens?: number;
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
  /** Debug-phase local `feedback` tool override; defaults to env (`on`). */
  readonly debugFeedback?: boolean;
  /** Optional explicit `<townRoot>` for side-channel `feedback.jsonl`. */
  readonly townRoot?: string;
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
  readonly sources: ResidentBriefSources;
  /** What the resident wrote down, for the opening of a new conversation. */
  readonly notedDown: WorkingMemory;
  readonly system: string;
  /** The opening kind: a reopened conversation is a recovery. */
  readonly openingMode: Extract<ResidentBriefMode, 'opening' | 'recovery'>;
}): {
  readonly messages: ChatMessage[];
  readonly opening: string | undefined;
  /** The four-column brief of this wake's message. */
  readonly brief: ResidentBriefLayout;
} {
  const { continued, context, notes } = input;
  const brief = residentAgentBrief({
    context,
    mode: continued === undefined ? input.openingMode : 'wake',
    sources: input.sources,
    // A new conversation says once that this is free activity; a later wake only a task.
    ...(continued === undefined
      ? { task: input.task ?? FREE_ACTIVITY_TASK }
      : input.task === undefined
        ? {}
        : { task: input.task }),
    notes,
    ...(continued === undefined
      ? {}
      : { standingChanges: standingChanges(continued.lastContext, context) }),
  });
  const content =
    continued === undefined ? brief.text + ownNotesText(input.notedDown, []) : brief.text;
  const message: ChatMessage = { role: 'user', content };
  attachBriefDeliveryMarks(message, brief);
  return {
    opening: continued === undefined ? content : undefined,
    brief,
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
  const softCompactTokens = options.softCompactTokens ?? defaultSoftCompactTokens(compactTokens);
  if (!Number.isSafeInteger(softCompactTokens) || softCompactTokens < 0)
    throw new Error('softCompactTokens must be a non-negative integer');
  const softCompactLowTokens =
    options.softCompactLowTokens ?? defaultSoftCompactLowTokens(softCompactTokens);
  if (!Number.isSafeInteger(softCompactLowTokens) || softCompactLowTokens < 0)
    throw new Error('softCompactLowTokens must be a non-negative integer');
  if (softCompactTokens > 0 && softCompactLowTokens > softCompactTokens)
    throw new Error('softCompactLowTokens must not exceed softCompactTokens');
  const limits = options.limitsNow ?? (() => ({ compactTokens, hardLimitTokens }));
  const softMode = softCompactLevel1Mode(softCompactTokens, compactTokens);
  const tailTokens = options.tailTokens ?? DEFAULT_TAIL_TOKENS;
  const toolSoftCompactChars = options.toolSoftCompactChars ?? DEFAULT_TOOL_SOFT_COMPACT_CHARS;
  const reasoningAcrossWakes = options.reasoningAcrossWakes ?? 'keep';
  const now = options.now ?? Date.now;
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
      const plan = planConversation(savedConversation, conversationKey, {
        softCompactTokens,
      });

      const openReason: ConversationOpenReason | undefined =
        quarantined === undefined ? plan.openReason : 'unreadable';
      const continued = quarantined === undefined ? plan.continued : undefined;
      const modelSwitchTrace = plan.modelSwitch;
      const memory = loadWorkingMemory(options.directory);
      // The brief and the graph queries never take the previous summary as evidence. The one allowed
      // `上次停在` line is added back only for a cold start or a missing conversation tail.
      // How the resident has come to see themselves stands over the founding words.
      const baseContext = applyTemperamentChanges(
        withoutHandoff(context),
        memory.temperamentChanges,
      );
      const preparedGraph = await prepareResidentMemoryGraph({
        connection: options.connection,
        context: baseContext,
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
      }).catch(() => undefined);
      const priorRecallState = parseAssociativeRecallState(saved?.associativeRecallState);
      const associativeRecall = planAssociativeRecallForWake({
        context: baseContext,
        actorId: input.actorId,
        turnId: input.turnId,
        ...(priorRecallState === undefined ? {} : { priorState: priorRecallState }),
        ...(preparedGraph === undefined
          ? {}
          : {
              memoryGraph: preparedGraph.memoryGraph,
              wakeSnapshot: preparedGraph.wakeSnapshot,
            }),
      });
      const recallStateForSave = associativeRecall?.state;
      // Every save carries this wake's activation state, or none where nothing comes to mind.
      const withRecallState = (conversation: ResidentConversation): ResidentConversation => {
        if (recallStateForSave !== undefined)
          return { ...conversation, associativeRecallState: recallStateForSave };
        const { associativeRecallState: _drop, ...rest } = conversation;
        void _drop;
        return rest;
      };
      const renderContext =
        continued === undefined || !conversationHasTail(continued)
          ? withPreviousHandoffOf(baseContext, previousHandoffString(context))
          : baseContext;
      const flashSlot = spontaneousRecallBriefSlotOf(associativeRecall);
      // The brief's sources: the structured graph result and the ordinary-wake necessary facts read
      // with the projection (same viewer and revision). Folding reuses them without the flash, so a
      // flash never replays.
      const briefSources: ResidentBriefSources = {
        structured: buildStructuredDossierMemory({
          graph: preparedGraph?.memoryGraph,
          snapshot: preparedGraph?.wakeSnapshot,
          context: baseContext,
          now: contextSimulationTime(context),
        }),
        ...(preparedGraph?.necessary === undefined ? {} : { necessary: preparedGraph.necessary }),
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
      let softCompactedToolResults = 0;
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
        goesOn = false,
      ): ResidentConversation => {
        return {
          ...(goesOn ? { sittingFrom } : {}),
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
          // The memory entries the conversation holds: this wake's once its opening message is kept.
          memoryThrough:
            kept.length > startIndex ? memory.nextSeq : (continued?.memoryThrough ?? 0),
          // Persisted level-1 debounce trigger when uncompactable floor stayed above the soft
          // watermark; absent (old files) means trigger at softCompactTokens. Modes with level 1
          // off never persist or resume a debounce threshold.
          ...(softMode === 'on' && softCompactNextTokens > softCompactTokens
            ? { softCompactNextTokens }
            : {}),
        };
      };
      // Completed tool steps of this wake within the first `end` messages.
      const stepsUpTo = (end: number) =>
        messages.slice(startIndex, end).filter((m) => m.role === 'assistant').length;
      // A kept wake whose size reached the hard limit cannot take another wake: the next one
      // opens a new conversation.
      const keptConversation = (
        end: number,
        sizeTokens: number,
        calls: readonly HeldCall[],
        goesOn = false,
      ) => {
        const kept = completedPrefix(messages, end);
        return kept === undefined
          ? undefined
          : holding(kept, sizeTokens, sizeTokens >= limits().hardLimitTokens, calls, goesOn);
      };

      const conversationId = continued?.id ?? `conversation-${input.turnId}`;
      const initialRequestClass: RequestClass =
        continued?.compactionRebuildPending || openReason === 'compaction'
          ? 'compaction-rebuild'
          : continued
            ? 'continuation'
            : 'first';
      let softCompactNextTokens =
        softMode === 'on'
          ? (continued?.softCompactNextTokens ?? softCompactTokens)
          : softCompactTokens;
      const notes = [
        ...(quarantined === undefined ? [] : [CONVERSATION_UNREADABLE_NOTE]),
        ...(plan.resetNote === undefined || continued !== undefined ? [] : [plan.resetNote]),
        ...(interrupted === undefined ? [] : [cutOffNote(interrupted, continued !== undefined)]),
      ];
      const { messages, opening, brief } = wakeStart({
        continued,
        context: renderContext,
        notes,
        task: options.task,
        notedDown: memory,
        system,
        openingMode:
          quarantined !== undefined || interrupted !== undefined ? 'recovery' : 'opening',
        sources: {
          ...briefSources,
          ...(flashSlot === undefined ? {} : { spontaneousRecall: flashSlot }),
        },
      });
      const startIndex = continued === undefined ? 0 : continued.messages.length;
      // Where what they are in the middle of began.
      const sittingFrom = continued?.sittingFrom ?? startIndex;
      const memorySession = createResidentMemorySession({
        directory: options.directory,
        context: baseContext,
        memory,
        turnId: input.turnId,
        ...(preparedGraph === undefined
          ? {}
          : {
              memoryGraph: preparedGraph.memoryGraph,
              wakeSnapshot: preparedGraph.wakeSnapshot,
              recallDetailLookup: preparedGraph.recallDetailLookup,
            }),
      });
      const wake = await runResidentAgentWake(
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
          ...(input.budget === undefined ? {} : { admission: input.budget, pace: input.budget }),
          sittingFrom,
          now,
          maxSteps,
          maxCalls: maxSteps,
          limits,
          balanceOfPayments: balanceOfPaymentsFromContext(context),
          tools: toolsStatic,
          ...(debugFeedback ? { debugFeedback: true } : {}),
          ...(feedbackSession === undefined ? {} : { feedback: feedbackSession }),
          memory: memorySession,
          // The narrow pre-commit supply of a counterparty's necessary facts.
          highRiskCheck: (request: OpenToolRequest) =>
            (options.loadHighRiskActionCheck ?? fetchHighRiskActionCheck)(
              options.connection,
              request,
            ),
          initialRequestClass,
          // It grew where more fits: here it is folded before anything is asked. What the
          // file says of its size may be of a wake that was cut off.
          foldFirst:
            continued !== undefined &&
            Math.max(
              continued.sizeTokens ?? 0,
              estimateRequestTokens(continued.messages, toolsStatic),
            ) >= compactTokens,
          recoverOverflow: (history: readonly ChatMessage[]) => {
            // The newest steps of earlier wakes stay word for word, as in any folding.
            const earlier = selectVerbatimTail(history, {
              fromIndex: 2,
              endIndex: startIndex,
              tailTokens,
              dialogueOnly: true,
            }).messages;
            const openingText =
              residentAgentBrief({
                context: withPreviousHandoffOf(
                  baseContext,
                  earlier.length > 0 ? undefined : previousHandoffString(context),
                ),
                mode: earlier.length > 0 ? 'compacted' : 'recovery',
                sources: briefSources,
                ...(options.task === undefined ? {} : { task: options.task }),
                notes,
              }).text + ownNotesText(memory, history.slice(startIndex).concat(earlier));
            // Keep every current-wake call and receipt paired, dropping prior turns.
            // After earlier steps this wake begins with its own message, as it did.
            const tail = history.slice(
              Math.max(2, earlier.length > 0 ? startIndex : startIndex + 1),
            );
            softCompactOldToolResults(tail, {
              startIndex: 0,
              keepLastStep: false,
              thresholdChars: toolSoftCompactChars,
            });
            return [history[0]!, { role: 'user', content: openingText }, ...earlier, ...tail];
          },
          // Level 1: only when a request reaches the soft-compaction watermark, older bulky
          // tool results are shortened in place, oldest first, in ONE batch down to the low
          // watermark; system prefix, opening and newest step stay untouched. Below the
          // watermark this never mutates the messages, so every request is an append-only
          // extension of the last one and its byte prefix stays cacheable. The wake loop's
          // messages are mutated so the compaction is saved with the conversation.
          fit: (current) => {
            // With level 1 off requests stay strictly append-only: level 2 folds at its own
            // boundary and level 3 rebuilds the unfinished request.
            if (softMode !== 'on') return current;
            const estimate = estimateRequestTokens(current, toolsStatic);
            if (estimate >= softCompactNextTokens) {
              const result = softCompactOldToolResults(current, {
                thresholdChars: toolSoftCompactChars,
                tokenBudget: softCompactLowTokens,
                tokenEstimate: (messages) => estimateRequestTokens(messages, toolsStatic),
              });
              softCompactedToolResults += result.compacted;
              const after = estimateRequestTokens(current, toolsStatic);
              const headroom = Math.max(1, softCompactTokens - softCompactLowTokens);
              // A normal batch that reached the low watermark resets to the soft watermark.
              // If the uncompactable floor is still above the soft watermark (or no candidate
              // could be compacted), wait for one headroom of new content before another
              // batch, so a newly produced single result is not rewritten every step.
              softCompactNextTokens =
                after > softCompactTokens || result.compacted === 0
                  ? after + headroom
                  : softCompactTokens;
            }
            return current;
          },
          // Each completed step is saved, so a runner killed mid-wake leaves it in the
          // conversation too.
          onStep: (step) => {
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
      const { end, error, sizeTokens, compactNext, usage, commands, compaction } = wake;
      // The handoff this wake began with. The turn's summary is the next wake's previousHandoff,
      // which a new conversation opens with: a wake that leaves none must not erase it.
      const previousHandoff =
        typeof context.previousHandoff === 'string' ? context.previousHandoff : '';
      let summary = wake.summary || previousHandoff;
      const overflow = end === 'context-overflow';
      const goesOn =
        end !== 'goes-on' ? undefined : wake.completeAt === undefined ? 'unheard' : 'heard';
      // An overflow after completed steps keeps them and ends the wake like the hard limit, but
      // with no handoff: the conversation cannot take the request that would ask for one.
      const status =
        end === 'aborted' || end === 'provider-error' || (overflow && wake.completeAt === undefined)
          ? 'provider-error'
          : 'completed';
      // A refusal about access stops the runner; a refusal of what this resident sent closes
      // their conversation (done below) and is theirs alone. A conversation the provider finds
      // too large even folded is the latter: no retry of the same request can shed anything.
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
        goesOn !== undefined
          ? (wake.completeAt ?? startIndex)
          : status === 'completed' && !overflow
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
      // The sitting becomes an episode, written after the conversation it is folded with or saved in.
      const remember = () => {
        if (usage.completions <= 0) return undefined;
        const heldCalls = heldCallsIn(messages, [
          ...(continued?.heldCalls ?? []),
          ...wake.heldCalls,
        ]).filter((call) => call.message >= sittingFrom);
        const { trace, state, episodeSeq } = recordWake({
          directory: options.directory,
          turnId: input.turnId,
          context: baseContext,
          current: memory,
          end,
          status,
          summary: wake.summary,
          lastText: wake.lastText,
          messages,
          startIndex: sittingFrom,
          heldCalls,
          background: {
            client: options.client,
            model: options.model,
            system,
            tools: toolsStatic,
            promptVersion,
            signal: input.signal,
          },
        });
        return {
          state,
          episodeSeq,
          trace: {
            ...trace,
            ...(continued === undefined
              ? { openingMemoryTokens: estimateTokens(opening ?? '') }
              : { through: continued.memoryThrough ?? null }),
          },
        };
      };
      let recorded: ReturnType<typeof remember>;
      let compactionTrace: Record<string, unknown> | undefined;
      if (compaction !== undefined) {
        // Level 2/3: the reloaded memory, current context and town ledger form the refreshed
        // opening of the SAME conversation, earlier turns are folded, and the newest turns within
        // `tailTokens` stay nearly verbatim.
        recorded = remember();
        const tailSelection = selectVerbatimTail(messages, {
          fromIndex: 2,
          endIndex: messages.length,
          tailTokens,
          dialogueOnly: true,
        });
        // Reuse this wake's frozen evidence (just-flushed entries enter the next wake's graph).
        // A kept verbatim tail gets `compacted` (no "上次停在"); an empty tail gets `recovery`.
        const compactedBrief = residentAgentBrief({
          context: withPreviousHandoffOf(
            baseContext,
            tailSelection.messages.length
              ? undefined
              : wake.summary.trim() || previousHandoffString(context),
          ),
          mode: tailSelection.messages.length ? 'compacted' : 'recovery',
          sources: briefSources,
          ...(options.task === undefined ? {} : { task: options.task }),
          notes,
        });
        const compactedOpening =
          compactedBrief.text + ownNotesText(recorded?.state ?? memory, tailSelection.messages);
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
        attachBriefDeliveryMarks(compactedUserMessage, compactedBrief);
        const kept: ChatMessage[] = [messages[0]!, compactedUserMessage, ...tailSelection.messages];
        const keptForFile = reasoningAcrossWakes === 'drop' ? withoutReasoning(kept) : kept;
        const compactedSizeTokens = estimateRequestTokens(keptForFile, toolsStatic);
        const compactedHeadroom = Math.max(1, softCompactTokens - softCompactLowTokens);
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
          memoryThrough: recorded?.episodeSeq ?? memory.nextSeq,
          // The refreshed opening + verbatim tail can still sit above the soft watermark (the
          // static reference/tools alone may); wait one headroom before re-running level 1.
          ...(softMode === 'on' && compactedSizeTokens > softCompactTokens
            ? { softCompactNextTokens: compactedSizeTokens + compactedHeadroom }
            : {}),
          compactionRebuildPending: true,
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
          brief: briefTrace(compactedBrief),
        };
      } else if (goesOn === 'heard') {
        const kept = keptConversation(wake.completeAt!, wake.sizeAtComplete, wake.heldCalls, true)!;
        saveResidentConversation(options.directory, withRecallState(kept));
      } else if (goesOn === 'unheard') {
        // As if they had not been asked: the conversation is the one this wake found.
        saveResidentConversation(
          options.directory,
          asFound(savedConversation, conversationKey, interrupted),
        );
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
          const closed = compactNext;
          // The sitting this wake went on with ends here, and is remembered below.
          const before = usage.completions > 0 ? sittingOver(savedConversation) : savedConversation;
          saveResidentConversation(
            options.directory,
            withRecallState(
              conversationAfterCutOff(
                before !== undefined && closed ? { ...before, compactNext: true } : before,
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
        recorded = remember();
      }
      writeResidentAgentTrace(
        options.directory,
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
            softCompactTokens,
            softCompactLowTokens,
            softCompactL1: softMode,
            compactTokens,
            hardLimitTokens,
            contextWindowTokens,
            tailTokens,
            toolSoftCompactChars,
            ...(softCompactedToolResults > 0 ? { softCompactedToolResults } : {}),
            ...(modelSwitchTrace === undefined ? {} : { modelSwitch: modelSwitchTrace }),
            ...(compactionTrace === undefined ? {} : { compaction: compactionTrace }),
            ...(interrupted === undefined ? {} : { previousCutOff: interrupted }),
            // The saved conversation file that could not be read, and where it was moved.
            ...(quarantined === undefined ? {} : { quarantined }),
          },
          usage: { ...usage, townCommands: commands },
          ...(recorded === undefined ? {} : { memory: recorded.trace }),
          requestMeasurements: wake.requestMeasurements,
          ...(wake.overflowRebuilds ? { overflowRebuilds: wake.overflowRebuilds } : {}),
          brief: briefTrace(brief),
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
        ...(goesOn === undefined ? {} : { goesOn }),
        ...(wake.loopStop === undefined ? {} : { loopStopped: wake.loopStop }),
      };
    },
  };
}
