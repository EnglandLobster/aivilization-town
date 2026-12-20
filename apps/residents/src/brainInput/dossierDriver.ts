import { createHash } from 'node:crypto';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { RESIDENT_CLI_VERSION } from '../cliCatalog';
import {
  balanceOfPaymentsFromContext,
  residentCliContext,
  residentSkillVersionForContext,
} from '../cliContext';
import {
  fetchTownReference,
  RESIDENT_AGENT_DRIVER_VERSION,
  resolveLlmSessionId,
  type ResidentLlmSessionScope,
} from '../residentAgent';
import type { ResidentAgentInvoke } from '../residentAgentTools';
import { storeTownReference, traceMessages, writeResidentAgentTrace } from '../residentAgentTrace';
import { DEFAULT_WAKE_STEP_GUARDRAIL, runResidentAgentWake } from '../residentAgentWake';
import type { TownReferenceText } from '../residentConversation';
import type { RequestRejection, ResidentDriver } from '../residentWakeResult';
import { ELIDED_RESULT, softCompactToolResult } from '../softCompaction';
import type { TownConnection } from '../townConnection';
import {
  DEFAULT_DOSSIER_BUDGET,
  DOSSIER_ESTIMATE_MARGIN,
  dossierBudgetForPrefix,
  partBudgets,
  renderDossier,
  renderDossierV2,
  renderWake,
  RESIDENT_DOSSIER_VERSION,
  RESIDENT_DOSSIER_VERSION_V2,
  type DossierBudget,
} from './dossier';
import {
  dossierReference,
  dossierPrefix,
  RESIDENT_DOSSIER_TOOLS,
  RESIDENT_DOSSIER_TOOLS_G2,
} from './dossierPrompt';
import {
  appendMemoryEvent,
  episodeOf,
  loadWorkingMemory,
  wentToSleep,
  townRoster,
} from '../memory/memoryLog';
import { createResidentMemorySession } from '../memory/memorySession';
import {
  prepareResidentMemoryGraph,
  type LoadMemoryShadowDetail,
  type LoadMemoryShadowProjection,
} from '../memory/shadowRecall';
import { buildStructuredDossierMemory } from '../memory/structuredScene';
import {
  attachBriefDeliveryMarks,
  layoutResidentBrief,
  RESIDENT_BRIEF_BUDGET,
} from './residentBrief';
import {
  associativeRecallModeOf,
  clearAssociativeRecallState,
  planAssociativeRecallForWake,
  readAssociativeRecallState,
  saveAssociativeRecallState,
  spontaneousRecallBriefSlotOf,
  withAssociativeShown,
} from '../memory/associativeRecall';
import {
  AI_NATIVE_TOOL_SET,
  resolveResidentToolSet,
  type ResidentToolSet,
} from '../residentAgentToolsAiNative';
import {
  createResidentFeedbackSession,
  extractFeedbackMetaFromContext,
  resolveDebugFeedbackEnabled,
  resolveTownRootFromDriverDirectory,
} from '../residentFeedback';
import { consolidationDue } from '../memory/consolidation';
import { scheduleConsolidation } from '../memory/consolidationScheduler';
import {
  foldBatch,
  foldDue,
  foldRequest,
  memorySections,
  memoryText,
  parseCheckpoint,
  RESIDENT_MEMORY_V2_VERSION,
  rosterOf,
  projectWorkingMemory,
  SMALL_TIER_MEMORY_BUDGET,
  todayJotTexts,
  type MemoryBudget,
  type ResidentMemoryPolicy,
} from '../memory/workingMemory';
import { personCardsOf, temperamentOf } from '../residentAgentBrief';
import { cutToTokens, estimateTokens } from './tokens';

/**
 * `dossier-v1` (owner-approved 2026-12-12) is kept as a historical-compatibility mode: every wake
 * is one bounded request sequence, never a continuing conversation, so old archives (e.g. lr32)
 * replay and fork read identically. New towns and the default driver use the unified continuing
 * conversation with in-place soft compaction (`continuing-v1`, `residentAgent.ts`). A request is
 * the shared prefix (system message with the town's plain reference, and the tools: byte-identical
 * for every resident of a town), then one user message (the dossier and the wake, plain text),
 * then this wake's own steps. The first request is read cold and stays within `coldTokens`. Later
 * requests of the wake only append (a server's slot-local prefix cache then holds); when one would
 * pass `requestTokens`, the wake's older tool results are removed, oldest first, down to the cold
 * budget at once, so the requests after it append again. When the wake ends its steps are dropped:
 * what carries over is the notebook, the handoff and the town's records (architecture §6).
 */
export const RESIDENT_PROMPT_POLICIES = ['continuing-v1', 'dossier-v1'] as const;
export type ResidentPromptPolicy = (typeof RESIDENT_PROMPT_POLICIES)[number];

export { ELIDED_RESULT, softCompactToolResult } from '../softCompaction';
/** Per-message framing a chat template adds, in tokens. */
const MESSAGE_OVERHEAD = 4;

// The larger of the two static gen1/gen2 tool sets, so a fit never undercounts. resident-memory-v2
// omits `note`, so a v2 wake measures its own (slightly larger) tool set in the driver instead.
const toolsTokens = Math.max(
  estimateTokens(JSON.stringify(RESIDENT_DOSSIER_TOOLS)),
  estimateTokens(JSON.stringify(RESIDENT_DOSSIER_TOOLS_G2)),
);
const messageTokens = (message: ChatMessage) =>
  MESSAGE_OVERHEAD +
  estimateTokens(message.content ?? '') +
  (message.role === 'assistant' && message.toolCalls !== undefined
    ? estimateTokens(JSON.stringify(message.toolCalls))
    : 0);
/** The estimated prompt tokens of a request with these messages and this tool-set weight. */
export const requestTokensWithTools = (messages: readonly ChatMessage[], toolTokens: number) =>
  toolTokens + messages.reduce((sum, message) => sum + messageTokens(message), 0);
/** The estimated prompt tokens of a request with these messages and the dossier tools. */
export const requestTokens = (messages: readonly ChatMessage[]) =>
  requestTokensWithTools(messages, toolsTokens);

/** What the dossier message says once earlier steps of the wake have been dropped. */
const droppedNote = (steps: number) =>
  `\n\n（这次醒来较早的 ${steps} 步已从上下文移除，以免超出大小；需要时重新查询。）`;

/**
 * Shortens `messages` in place to `budget` estimated tokens, keeping every request well formed
 * (each call keeps its answer):
 * 1. Softly compact bulky tool results of earlier steps in place (keeping ok/error/IDs), oldest
 *    first, leaving the system message, dossier and newest step untouched.
 * 2. If still over budget, elide compacted older tool results (`ELIDED_RESULT`).
 * 3. Only as a last resort (e.g. very long assistant replies), drop whole earliest steps with a
 *    note, and finally trim the newest step's tool results.
 */
export function fitToBudget(
  messages: ChatMessage[],
  budget: number,
  toolTokens = toolsTokens,
): void {
  const tokens = (list: readonly ChatMessage[]) => requestTokensWithTools(list, toolTokens);
  if (tokens(messages) <= budget) return;
  const lastAssistant = () => {
    let index = messages.length - 1;
    while (index >= 0 && messages[index]!.role !== 'assistant') index--;
    return index;
  };
  for (let index = 2; index < lastAssistant(); index++) {
    const message = messages[index]!;
    if (message.role !== 'tool') continue;
    const compacted = softCompactToolResult(message.content ?? '');
    if (compacted === message.content) continue;
    messages[index] = { ...message, content: compacted };
    if (tokens(messages) <= budget) return;
  }
  for (let index = 2; index < lastAssistant(); index++) {
    const message = messages[index]!;
    if (message.role !== 'tool' || message.content === ELIDED_RESULT) continue;
    messages[index] = { ...message, content: ELIDED_RESULT };
    if (tokens(messages) <= budget) return;
  }
  const dossier = messages[1]!;
  const base = String(dossier.content ?? '').replace(
    /\n\n（这次醒来较早的 \d+ 步已从上下文移除[^）]*）$/u,
    '',
  );
  let dropped = Number(/较早的 (\d+) 步/u.exec(String(dossier.content ?? ''))?.[1] ?? 0);
  while (tokens(messages) > budget && lastAssistant() > 2) {
    // The earliest step: its reply at index 2 and the answers that follow it.
    let end = 3;
    while (end < messages.length && messages[end]!.role === 'tool') end++;
    messages.splice(2, end - 2);
    dropped++;
    messages[1] = { ...dossier, content: `${base}${droppedNote(dropped)}` };
  }
  const newest = lastAssistant();
  for (let index = newest + 1; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role !== 'tool') continue;
    const over = tokens(messages) - budget;
    if (over <= 0) return;
    const content = message.content ?? '';
    const keep = Math.max(0, estimateTokens(content) - over - 20);
    messages[index] = {
      ...message,
      content: keep <= 0 ? ELIDED_RESULT : `${cutToTokens(content, keep)}\n[cut to fit this wake]`,
    };
  }
}

export type DossierDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's directory: one trace per wake (no conversation file). */
  readonly directory: string;
  readonly task?: string;
  readonly budget?: DossierBudget;
  readonly invoke?: ResidentAgentInvoke;
  readonly loadTownReference?: (connection: TownConnection) => Promise<TownReferenceText>;
  /** Phase-1 memory shadow: reads the authorised projection (GET /memory/shadow). */
  readonly loadMemoryShadowProjection?: LoadMemoryShadowProjection;
  /** Phase-1 memory shadow: resolves one authorised detail (POST /memory/shadow-detail). */
  readonly loadMemoryShadowDetail?: LoadMemoryShadowDetail;
  readonly now?: () => number;
  /** memory-continuity-v1: the dossier shows the resident's memory, and wakes are folded into it. */
  readonly memory?: ResidentMemoryPolicy;
  /** Resident tool surface (`ai-native` | `gen2` | legacy default). */
  readonly toolSet?: ResidentToolSet;
  /** Debug-phase local `feedback` tool override (`ai-native`); defaults to env (`on`). */
  readonly debugFeedback?: boolean;
  /** Optional explicit `<townRoot>` for side-channel `feedback.jsonl`. */
  readonly townRoot?: string;
  readonly memoryBudget?: MemoryBudget;
  /** Provider sticky session scope: `conversation` (default) or `resident`. */
  readonly sessionScope?: ResidentLlmSessionScope;
};

export function createDossierResidentDriver(options: DossierDriverOptions): ResidentDriver {
  const configuredBudget = options.budget ?? DEFAULT_DOSSIER_BUDGET;
  const now = options.now ?? Date.now;
  const memoryBudget = options.memoryBudget ?? SMALL_TIER_MEMORY_BUDGET;
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = now();
      const rawContext: Readonly<Record<string, unknown>> = residentCliContext(
        input.context,
        'function',
      );
      // The first message is the same for every resident of a tool set (gen1, gen2, or ai-native).
      const toolSet: ResidentToolSet =
        options.toolSet ??
        (rawContext.toolSet === AI_NATIVE_TOOL_SET
          ? AI_NATIVE_TOOL_SET
          : resolveResidentToolSet(undefined) === AI_NATIVE_TOOL_SET
            ? AI_NATIVE_TOOL_SET
            : rawContext.toolSet === 'gen2'
              ? 'gen2'
              : undefined);
      const isGen2Like = toolSet === 'gen2' || toolSet === AI_NATIVE_TOOL_SET;
      const context: Readonly<Record<string, unknown>> =
        toolSet === AI_NATIVE_TOOL_SET && rawContext.toolSet !== AI_NATIVE_TOOL_SET
          ? { ...rawContext, toolSet: AI_NATIVE_TOOL_SET }
          : rawContext;
      // childhood-v1: a child's mind wakes small, on the children's shared prefix.
      const mindTerms = context.mind as
        | {
            readonly profile?: unknown;
            readonly dossierTokens?: unknown;
            readonly wakeTokens?: unknown;
          }
        | undefined;
      const child =
        toolSet === 'gen2' &&
        mindTerms?.profile === 'light' &&
        typeof mindTerms.dossierTokens === 'number' &&
        typeof mindTerms.wakeTokens === 'number'
          ? { dossier: mindTerms.dossierTokens, wake: mindTerms.wakeTokens }
          : undefined;
      // resident-memory-v2: the founding switch marks the context, or the run chooses the policy.
      const memoryV2 =
        options.memory === RESIDENT_MEMORY_V2_VERSION ||
        context.memoryVersion === RESIDENT_MEMORY_V2_VERSION;
      const intentionsOn = context.intentionsVersion === 'resident-intentions-v1';
      const temperamentOn = temperamentOf(context) !== undefined;
      const associativeMode = associativeRecallModeOf(context);
      const associativeOn = isGen2Like && memoryV2 && associativeMode.graph;
      const spontaneousRecallOn = associativeOn && associativeMode.spontaneous;
      const debugFeedback =
        toolSet === AI_NATIVE_TOOL_SET && (options.debugFeedback ?? resolveDebugFeedbackEnabled());
      const prefix = dossierPrefix(
        toolSet,
        child === undefined ? undefined : 'light',
        memoryV2 ? RESIDENT_MEMORY_V2_VERSION : options.memory,
        intentionsOn || temperamentOn || associativeOn
          ? {
              intentions: intentionsOn,
              temperament: temperamentOn,
              associativeRecall: associativeOn,
            }
          : undefined,
        debugFeedback,
      );
      const feedbackTownRoot =
        options.townRoot ?? resolveTownRootFromDriverDirectory(options.directory);
      const feedbackSession = debugFeedback
        ? createResidentFeedbackSession({
            ...extractFeedbackMetaFromContext(context, input.actorId, input.turnId),
            ...(feedbackTownRoot === undefined ? {} : { townRoot: feedbackTownRoot }),
            now,
          })
        : undefined;
      const system = prefix.system;
      const contextBudget = (input.context as { budget?: { maxCallsPerTurn?: unknown } }).budget;
      // One guardrail for every wake class, set by the town/run context (same source as the
      // town-side cap); the driver's own budget has no separate step cap.
      const maxSteps =
        typeof contextBudget?.maxCallsPerTurn === 'number'
          ? contextBudget.maxCallsPerTurn
          : DEFAULT_WAKE_STEP_GUARDRAIL;
      let reference: TownReferenceText | undefined;
      let referenceError: string | undefined;
      if (toolSet !== AI_NATIVE_TOOL_SET) {
        try {
          reference = await (options.loadTownReference ?? fetchTownReference)(options.connection);
        } catch (caught) {
          referenceError = caught instanceof Error ? caught.message : String(caught);
        }
      }
      // The town's stable facts lead the user message; the cold budget counts them as before.
      // A child's small wake carries no town reference: their menus say where things are.
      const facts =
        child === undefined
          ? dossierReference(reference?.text, configuredBudget.reference, toolSet)
          : undefined;
      const prefixToolsTokens = Math.max(toolsTokens, estimateTokens(JSON.stringify(prefix.tools)));
      const estimateRequest = (messages: readonly ChatMessage[]) =>
        requestTokensWithTools(messages, prefixToolsTokens);
      const prefixTokens =
        estimateRequest([{ role: 'system', content: system }]) +
        (facts === undefined ? 0 : estimateTokens(facts) + 1);
      // resident-memory-v2 pays more shared prefix (v2 tools, extended feature tools, gen2
      // reference); lift the historical 8k cold floor so the configured dossier/wake caps fit
      // instead of collapsing to zero and hiding identity and memory from the wake.
      const budget =
        memoryV2 && child === undefined
          ? dossierBudgetForPrefix(configuredBudget, prefixTokens)
          : configuredBudget;
      const cap = Math.floor(budget.requestTokens * DOSSIER_ESTIMATE_MARGIN);
      const lowWater = Math.min(cap, Math.floor(budget.coldTokens * DOSSIER_ESTIMATE_MARGIN));
      const parts = child ?? partBudgets(budget, prefixTokens);
      const memoryOn = options.memory !== undefined;
      const memory = memoryOn || memoryV2 ? loadWorkingMemory(options.directory) : undefined;
      const splitGraphOn = associativeMode.strategy === 'split' && memoryV2 && memory !== undefined;
      const preparedGraph =
        splitGraphOn && memory !== undefined
          ? await prepareResidentMemoryGraph({
              connection: options.connection,
              context,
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
      const memorySession =
        memoryV2 && memory !== undefined
          ? createResidentMemorySession({
              directory: options.directory,
              context,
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
      const priorRecallState =
        associativeMode.strategy === 'split'
          ? readAssociativeRecallState(options.directory)
          : undefined;
      const associativeRecall =
        spontaneousRecallOn && memory !== undefined
          ? planAssociativeRecallForWake({
              context,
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
            })
          : undefined;
      if (associativeMode.strategy === 'split') {
        if (associativeRecall?.state !== undefined)
          saveAssociativeRecallState(options.directory, associativeRecall.state);
        else clearAssociativeRecallState(options.directory);
      }
      const renderContext = withAssociativeShown(context, associativeRecall);
      const people = townRoster(context);
      const nameOf = (id: string) => {
        const name = people.get(id);
        return name === undefined || name === id ? id : `${name}（${id}）`;
      };
      const memoryLines =
        memory === undefined || memoryV2
          ? undefined
          : memoryText(
              memorySections(memory, {
                involved: personCardsOf(context).map((card) => card.id),
                nameOf,
                townMoney: townMoneyLines(context),
              }),
              Math.min(memoryBudget.memoryTokens, Math.floor(parts.dossier * 0.3) - 20),
              memoryBudget.episodeTokens,
            )
              .split('\n')
              .filter((line) => line !== '');
      const clock = context.clock;
      const at =
        typeof context.simulationTime === 'number'
          ? context.simulationTime
          : clock !== null &&
              typeof clock === 'object' &&
              typeof (clock as { nowMs?: unknown }).nowMs === 'number'
            ? (clock as { nowMs: number }).nowMs
            : 0;
      const dayLengthMs =
        clock !== null &&
        typeof clock === 'object' &&
        typeof (clock as { dayLengthMs?: unknown }).dayLengthMs === 'number' &&
        (clock as { dayLengthMs: number }).dayLengthMs > 0
          ? (clock as { dayLengthMs: number }).dayLengthMs
          : 86_400_000;
      const structured =
        associativeMode.strategy === 'split' && memoryV2
          ? buildStructuredDossierMemory({
              graph: preparedGraph?.memoryGraph,
              snapshot: preparedGraph?.wakeSnapshot,
              context: renderContext,
              now: at,
            })
          : undefined;
      // The graph strategy: one four-column layout (each bounded wake opens anew), within the
      // same cold share the dossier and wake parts had, never over the 2,400-token trial limit.
      const flashSlot = spontaneousRecallBriefSlotOf(associativeRecall);
      const brief =
        structured === undefined
          ? undefined
          : layoutResidentBrief({
              context: renderContext,
              mode: 'opening',
              structured,
              ...(flashSlot === undefined ? {} : { spontaneousRecall: flashSlot }),
              ...(preparedGraph?.necessary === undefined
                ? {}
                : { necessary: preparedGraph.necessary }),
              ...(options.task === undefined ? {} : { task: options.task }),
              limitTokens: Math.min(RESIDENT_BRIEF_BUDGET.totalTokens, parts.dossier + parts.wake),
            });
      const dossier =
        brief !== undefined
          ? undefined
          : memoryV2
            ? renderDossierV2(renderContext, parts.dossier, {
                ...(memory === undefined ? {} : { memory }),
                ...(memory === undefined
                  ? {}
                  : { todayJots: todayJotTexts(memory, { at, dayLengthMs }) }),
              })
            : renderDossier(context, parts.dossier, memoryLines);
      const wakePart = brief !== undefined ? undefined : renderWake(renderContext, parts.wake);
      const user = [
        ...(facts === undefined ? [] : [facts]),
        ...(brief !== undefined ? [brief.text] : [dossier!.text, wakePart!.text]),
        ...(options.task === undefined || brief !== undefined ? [] : [options.task]),
      ].join('\n\n');
      const userMessage: ChatMessage = { role: 'user', content: user };
      if (brief !== undefined) attachBriefDeliveryMarks(userMessage, brief);
      const messages: ChatMessage[] = [{ role: 'system', content: system }, userMessage];
      const requests: number[] = [];
      // What the provider has been sent, and how many of the wake's messages it covers.
      const sent: ChatMessage[] = [];
      let taken = 0;
      const wake = await runResidentAgentWake(
        {
          client: options.client,
          // One provider session per wake (default) or sticky per resident (`sessionScope: 'resident'`).
          sessionId: resolveLlmSessionId({
            scope: options.sessionScope,
            directory: options.directory,
            actorId: input.actorId,
            conversationId: input.turnId,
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
          // The budget is held by `fit`; no conversation is compacted or closed for its size.
          compactTokens: Number.MAX_SAFE_INTEGER,
          hardLimitTokens: Number.MAX_SAFE_INTEGER,
          balanceOfPayments: balanceOfPaymentsFromContext(context),
          tools: prefix.tools,
          ...(toolSet === undefined ? {} : { toolSet }),
          ...(debugFeedback ? { debugFeedback: true } : {}),
          ...(feedbackSession === undefined ? {} : { feedback: feedbackSession }),
          ...(memorySession === undefined ? {} : { memory: memorySession }),
          maxToolOutputChars: budget.toolResultChars,
          fit: (all) => {
            // Append what the wake added since the last request; softly compact bulky earlier tool
            // outputs in place before hitting the hard cap so messages[0..1] stay untouched,
            // prefix cache holds across append-only stretches, and mid-turn requests stay lean.
            sent.push(...all.slice(taken));
            taken = all.length;
            const baseTokens = sent.length >= 2 ? estimateRequest([sent[0]!, sent[1]!]) : 0;
            const softTarget = Math.min(cap, Math.max(lowWater, baseTokens + 1_600));
            const softTrigger = Math.min(cap, Math.max(softTarget + 2_200, Math.floor(cap * 0.85)));
            if (estimateRequest(sent) > softTrigger)
              fitToBudget(sent, softTarget, prefixToolsTokens);
            if (estimateRequest(sent) > cap) fitToBudget(sent, lowWater, prefixToolsTokens);
            requests.push(estimateRequest(sent));
            return [...sent];
          },
        },
        messages,
      );
      const { end, error, commands } = wake;
      const usage = { ...wake.usage };
      const previousHandoff =
        typeof context.previousHandoff === 'string' ? context.previousHandoff : '';
      const failed = end === 'aborted' || end === 'provider-error' || end === 'context-overflow';
      const status = failed ? 'provider-error' : 'completed';
      const summary = failed
        ? wake.lastText || previousHandoff || `(no handoff: ${end} after ${commands} tool calls)`
        : wake.summary || previousHandoff;
      const rejected = wake.rejection === 'access' ? error : undefined;
      const requestRejected: RequestRejection | undefined =
        wake.rejection === 'request' || end === 'context-overflow'
          ? { error: error ?? end, freshConversation: true }
          : undefined;
      // memory-continuity-v1: the wake becomes an episode; a fold follows before sleep or once
      // episodes pile up, as one more request on the same shared prefix, counted in this wake.
      let memoryTrace: Record<string, unknown> | undefined;
      if (memory !== undefined && usage.completions > 0) {
        const own = messages.slice(2);
        const episode = episodeOf({
          seq: memory.nextSeq,
          turnId: input.turnId,
          context,
          end,
          // The wake's own words only: the earlier handoff is an episode already.
          handoff: failed ? wake.lastText : wake.summary,
          wake: own,
          heldCalls: wake.heldCalls.map((call) => ({ ...call, message: call.message - 2 })),
          tier: 'dossier',
        });
        appendMemoryEvent(options.directory, episode);
        // v2 reloads the log after the wake so jots `remember` wrote during this wake are included;
        // old towns keep the same in-memory projection as before.
        const after = memoryV2
          ? loadWorkingMemory(options.directory)
          : projectWorkingMemory([
              ...(memory.checkpoint === undefined ? [] : [memory.checkpoint]),
              ...memory.episodes,
              episode,
            ]);
        const sleeping = wentToSleep(own);
        memoryTrace = {
          policy: memoryV2 ? RESIDENT_MEMORY_V2_VERSION : options.memory,
          episode: episode.seq,
          renderedLines: memoryLines?.length ?? 0,
          pending: after.pending.length,
        };
        // resident-memory-v2: sleep consolidation runs as a background task (background priority,
        // never counted in this wake's usage); old towns keep the synchronous six-section fold.
        if (
          memoryV2 &&
          !failed &&
          consolidationDue({
            memory: after,
            sleeping,
            at: episode.at,
            dayLengthMs,
          })
        ) {
          memoryTrace.consolidation = { scheduled: true, sleeping };
          scheduleConsolidation({
            directory: options.directory,
            client: options.client,
            model: options.model,
            system,
            tools: prefix.tools,
            promptVersion: prefix.version,
            turnId: input.turnId,
            context,
            memory: after,
            at: episode.at,
            ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
            dayLengthMs,
            nameOf,
            roster: rosterOf(after, townRoster(context)),
            signal: input.signal,
          });
        }
        if (
          !memoryV2 &&
          !failed &&
          input.budget?.softPassed() !== true &&
          foldDue(after, memoryBudget, { sleeping })
        ) {
          const batch = foldBatch(after, memoryBudget);
          const throughSeq = batch.at(-1)?.seq ?? episode.seq;
          const request = foldRequest(after, {
            checkpointChars: memoryBudget.checkpointChars,
            episodeTokens: memoryBudget.episodeTokens,
            batch,
            nameOf,
            townMoney: townMoneyLines(context),
            known: townRoster(context),
          });
          try {
            const folded = await options.client.complete({
              model: options.model,
              messages: [
                { role: 'system', content: system },
                { role: 'user', content: request },
              ],
              tools: prefix.tools,
              signal: input.signal,
              ...(input.budget === undefined ? {} : { admission: input.budget }),
            });
            usage.completions++;
            usage.promptTokens += folded.usage?.promptTokens ?? 0;
            usage.cachedPromptTokens += folded.usage?.cachedPromptTokens ?? 0;
            usage.completionTokens += folded.usage?.completionTokens ?? 0;
            const checkpoint = parseCheckpoint(folded.message.content ?? '', {
              lastSeq: throughSeq,
              material: `${after.checkpoint?.text ?? ''}\n${request}`,
              roster: rosterOf(after, townRoster(context)),
            });
            if (checkpoint.ok)
              appendMemoryEvent(options.directory, {
                type: 'checkpoint',
                through: throughSeq,
                turnId: input.turnId,
                at: episode.at,
                ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
                text: checkpoint.text,
                unknownRefs: checkpoint.unknownRefs,
                ...(checkpoint.wrongNames.length === 0
                  ? {}
                  : { wrongNames: checkpoint.wrongNames }),
                promptVersion: prefix.version,
              });
            memoryTrace.fold = {
              sleeping,
              requestTokens: requestTokens([
                { role: 'system', content: system },
                { role: 'user', content: request },
              ]),
              usage: folded.usage ?? null,
              reply: folded.message.content ?? '',
              ...(checkpoint.ok
                ? { kept: true, unknownRefs: checkpoint.unknownRefs }
                : { kept: false, missing: checkpoint.missing }),
            };
          } catch (caught) {
            memoryTrace.fold = {
              sleeping,
              kept: false,
              error: caught instanceof Error ? caught.message : String(caught),
            };
          }
        }
      }
      if (reference !== undefined) storeTownReference(options.directory, reference);
      writeResidentAgentTrace(
        options.directory,
        options.connection.token,
        input.turnId,
        {
          driver: 'agent',
          simulationTime: context.simulationTime,
          driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
          promptPolicy: 'dossier-v1',
          promptVersion: prefix.version,
          promptSha256: prefix.sha256,
          dossierVersion: memoryV2 ? RESIDENT_DOSSIER_VERSION_V2 : RESIDENT_DOSSIER_VERSION,
          budget,
          wakeGuardrail: maxSteps,
          transport: RESIDENT_CLI_VERSION,
          skillVersion: residentSkillVersionForContext(context),
          townReference:
            reference === undefined
              ? { error: referenceError }
              : {
                  version: reference.version,
                  digest: reference.digest,
                  chars: reference.text.length,
                },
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
          sharedPrefix: {
            sha256: createHash('sha256')
              .update(JSON.stringify({ system, tools: prefix.tools }))
              .digest('hex'),
            estimatedTokens: prefixTokens,
            // Only the system message is pinned and shared; the town's facts lead the user message.
            pinned: 'system-message',
          },
          ...(brief !== undefined
            ? {
                brief: {
                  version: brief.version,
                  mode: brief.mode,
                  tokens: brief.tokens,
                  limitTokens: brief.limitTokens,
                  optionalTokens: brief.optionalTokens,
                  columns: brief.columns,
                  necessaryTotal: brief.necessaryTotal,
                  necessaryOverflow: brief.necessaryOverflow,
                  cutLines: brief.cut.slice(0, 40),
                  rendered: brief.rendered,
                },
              }
            : {
                dossier: {
                  budget: parts.dossier,
                  estimatedTokens: dossier!.tokens,
                  sections: dossier!.sections,
                },
                wake: {
                  budget: parts.wake,
                  estimatedTokens: wakePart!.tokens,
                  sections: wakePart!.sections,
                },
              }),
          // Estimated prompt tokens of each request, after fitting.
          requests,
          usage: { ...usage, townCommands: commands },
          ...(memoryTrace === undefined ? {} : { memory: memoryTrace }),
          steps: wake.steps,
          messages: [
            {
              role: 'system',
              promptVersion: prefix.version,
              townReference: reference?.digest ?? null,
            },
            { role: 'user', content: user },
            ...traceMessages({ messages, startIndex: 2, tools: wake.tools, openedWith: null }),
          ],
        },
        {
          sha256: prefix.sha256,
          system: prefix.system,
          tools: prefix.tools,
        },
      );
      return {
        status,
        summary: (summary || 'No textual handoff.').slice(-4000),
        usage: { ...usage, townCommands: commands },
        ...(rejected === undefined ? {} : { rejected }),
        ...(requestRejected === undefined ? {} : { requestRejected }),
        ...(failed ? { abortReason: error ?? end } : {}),
        lastModelText: wake.lastText,
        ...(wake.loopStop === undefined ? {} : { loopStopped: wake.loopStop }),
      };
    },
  };
}

/** The settlements of this resident's money obligations (context `townMoney.lines`). */
function townMoneyLines(context: Readonly<Record<string, unknown>>): readonly string[] {
  const block = context.townMoney;
  if (block === null || typeof block !== 'object') return [];
  const lines = (block as { lines?: unknown }).lines;
  return Array.isArray(lines)
    ? lines.filter((line): line is string => typeof line === 'string')
    : [];
}

export { waitForPendingConsolidations } from '../memory/consolidationScheduler';
