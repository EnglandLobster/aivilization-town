import { createHash } from 'node:crypto';
import type { ChatCompletionClient, ChatMessage, ChatTool } from '@aivilization/llm';
import { RESIDENT_CLI_VERSION } from '../cliCatalog';
import {
  balanceOfPaymentsFromContext,
  residentCliContext,
  residentSkillVersionForContext,
} from '../cliContext';
import { fetchTownReference, RESIDENT_AGENT_DRIVER_VERSION } from '../residentAgent';
import type { ResidentAgentInvoke } from '../residentAgentTools';
import { storeTownReference, traceMessages, writeResidentAgentTrace } from '../residentAgentTrace';
import { DEFAULT_WAKE_STEP_GUARDRAIL, runResidentAgentWake } from '../residentAgentWake';
import type { TownReferenceText } from '../residentConversation';
import type { RequestRejection, ResidentDriver } from '../residentWakeResult';
import type { TownConnection } from '../townConnection';
import {
  DEFAULT_DOSSIER_BUDGET,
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
  applyConsolidationReply,
  consolidationDue,
  consolidationRequest,
  consolidationUnknownRefs,
  overLimitRetryText,
} from '../memory/consolidation';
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
import { personCardsOf } from '../residentAgentBrief';
import { cutToTokens, estimateTokens } from './tokens';

/**
 * The small-model tier of the native resident (`dossier-v1`, owner-approved 2026-12-12): every wake
 * is one bounded request sequence, never a continuing conversation. A request is the shared prefix
 * (system message with the town's plain reference, and the tools: byte-identical for every resident
 * of a town), then one user message (the dossier and the wake, plain text), then this wake's own
 * steps. The first request is read cold and stays within `coldTokens`. Later requests of the wake
 * only append (a server's slot-local prefix cache then holds); when one would pass `requestTokens`,
 * the wake's older tool results are removed, oldest first, down to the cold budget at once, so the
 * requests after it append again. When the wake ends its steps are dropped: what carries over is
 * the notebook, the handoff and the town's records (architecture §6).
 *
 * The large-model tier keeps the continuing conversation (`continuing-v1`, `residentAgent.ts`).
 * Both drive the same tools against the same town API; only what is read differs.
 */
export const RESIDENT_PROMPT_POLICIES = ['continuing-v1', 'dossier-v1'] as const;
export type ResidentPromptPolicy = (typeof RESIDENT_PROMPT_POLICIES)[number];

/** What a removed tool result says in its place. */
export const ELIDED_RESULT =
  '[earlier result removed to keep this wake within its size; call again if you need it]';
const SOFT_COMPACTED_SUFFIX = ' [已软压缩，需全文再查]';
const SOFT_COMPACT_THRESHOLD_CHARS = 260;

/**
 * In-place soft compaction of a bulky earlier tool result: keeps ok/error/next and compact key
 * facts (place, app, agreement/record IDs, counts) instead of wiping the result or dropping whole
 * steps. Returns the original string if already compact.
 */
export function softCompactToolResult(content: string): string {
  if (
    content.length <= SOFT_COMPACT_THRESHOLD_CHARS ||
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
        if (Array.isArray(data.menu)) parts.push(`menu:${data.menu.length}项`);
        if (Array.isArray(outcome.items)) parts.push(`items:${outcome.items.length}项`);
        if (Array.isArray(data.menuNow)) parts.push(`menuNow:${data.menuNow.length}项`);
      }
      if (parts.length > 0) return `${parts.join(' | ')}${SOFT_COMPACTED_SUFFIX}`;
    }
  } catch {
    // Non-JSON tool output: fall back to head truncation below.
  }
  return `${content.slice(0, 180).replace(/\s+/gu, ' ').trim()}…${SOFT_COMPACTED_SUFFIX}`;
}
/** The estimate runs about 3% under a provider's count (track ② report): fit to 95% of the budget. */
const ESTIMATE_MARGIN = 0.95;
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
  readonly now?: () => number;
  /** memory-continuity-v1: the dossier shows the resident's memory, and wakes are folded into it. */
  readonly memory?: ResidentMemoryPolicy;
  readonly memoryBudget?: MemoryBudget;
};

export function createDossierResidentDriver(options: DossierDriverOptions): ResidentDriver {
  const budget = options.budget ?? DEFAULT_DOSSIER_BUDGET;
  const now = options.now ?? Date.now;
  const cap = Math.floor(budget.requestTokens * ESTIMATE_MARGIN);
  const lowWater = Math.min(cap, Math.floor(budget.coldTokens * ESTIMATE_MARGIN));
  const memoryBudget = options.memoryBudget ?? SMALL_TIER_MEMORY_BUDGET;
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = now();
      const context: Readonly<Record<string, unknown>> = residentCliContext(
        input.context,
        'function',
      );
      // The first message is the same for every resident of a tool set (gen1, or gen2 where the
      // town's context says so): no town, resident or memory in it.
      const toolSet = context.toolSet === 'gen2' ? ('gen2' as const) : undefined;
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
      const prefix = dossierPrefix(
        toolSet,
        child === undefined ? undefined : 'light',
        memoryV2 ? RESIDENT_MEMORY_V2_VERSION : options.memory,
      );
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
      try {
        reference = await (options.loadTownReference ?? fetchTownReference)(options.connection);
      } catch (caught) {
        referenceError = caught instanceof Error ? caught.message : String(caught);
      }
      // The town's stable facts lead the user message; the cold budget counts them as before.
      // A child's small wake carries no town reference: their menus say where things are.
      const facts =
        child === undefined
          ? dossierReference(reference?.text, budget.reference, toolSet)
          : undefined;
      const prefixToolsTokens = Math.max(toolsTokens, estimateTokens(JSON.stringify(prefix.tools)));
      const estimateRequest = (messages: readonly ChatMessage[]) =>
        requestTokensWithTools(messages, prefixToolsTokens);
      const prefixTokens =
        estimateRequest([{ role: 'system', content: system }]) +
        (facts === undefined ? 0 : estimateTokens(facts) + 1);
      const parts = child ?? partBudgets(budget, prefixTokens);
      const memoryOn = options.memory !== undefined;
      const memory = memoryOn || memoryV2 ? loadWorkingMemory(options.directory) : undefined;
      const memorySession =
        memoryV2 && memory !== undefined
          ? createResidentMemorySession({
              directory: options.directory,
              context,
              memory,
              turnId: input.turnId,
            })
          : undefined;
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
      const dossier = memoryV2
        ? renderDossierV2(context, parts.dossier, {
            ...(memory === undefined ? {} : { memory }),
            ...(memory === undefined
              ? {}
              : { todayJots: todayJotTexts(memory, { at, dayLengthMs }) }),
          })
        : renderDossier(context, parts.dossier, memoryLines);
      const wakePart = renderWake(context, parts.wake);
      const user = [
        ...(facts === undefined ? [] : [facts]),
        dossier.text,
        wakePart.text,
        ...(options.task === undefined ? [] : [options.task]),
      ].join('\n\n');
      const messages: ChatMessage[] = [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ];
      const requests: number[] = [];
      // What the provider has been sent, and how many of the wake's messages it covers.
      const sent: ChatMessage[] = [];
      let taken = 0;
      const wake = await runResidentAgentWake(
        {
          client: options.client,
          // One provider session per wake: nothing of a wake continues into the next.
          sessionId: createHash('sha256')
            .update(`${options.directory}\n${input.turnId}`)
            .digest('hex')
            .slice(0, 32),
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
              toolChoice: 'none',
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
          dossier: {
            budget: parts.dossier,
            estimatedTokens: dossier.tokens,
            sections: dossier.sections,
          },
          wake: {
            budget: parts.wake,
            estimatedTokens: wakePart.tokens,
            sections: wakePart.sections,
          },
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

/**
 * Today's town facts shown to sleep consolidation only as a contrast (never copied as numbers):
 * the money settlements the town already made, and what changed among my stakes since last wake
 * (agreement joined/fulfilled/breached, family births/deaths, 往来 lines when the town sends them).
 */
function townChangeLines(context: Readonly<Record<string, unknown>>): readonly string[] {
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
function scheduleConsolidation(input: {
  readonly directory: string;
  readonly client: ChatCompletionClient;
  readonly model: string;
  readonly system: string;
  readonly tools: readonly ChatTool[];
  readonly promptVersion: string;
  readonly turnId: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: ReturnType<typeof projectWorkingMemory>;
  readonly at: number;
  readonly atLabel?: string;
  readonly dayLengthMs: number;
  readonly nameOf: (id: string) => string;
  readonly roster: ReadonlyMap<string, string>;
}): void {
  if (consolidatingDirectories.has(input.directory)) return;
  consolidatingDirectories.add(input.directory);
  const run = async (): Promise<void> => {
    try {
      const memory = input.memory;
      const request = consolidationRequest({
        memory,
        now: input.at,
        roster: input.roster,
        nameOf: input.nameOf,
        townChanges: townChangeLines(input.context),
      });
      const requestSha256 = createHash('sha256').update(request).digest('hex');
      const lastSeq = memory.episodes.at(-1)?.seq ?? 0;
      const lastJotSeq = memory.jots.at(-1)?.seq ?? 0;
      const previous =
        memory.consolidation?.accepted === true ? memory.consolidation.blocks : undefined;
      const materialFor = (extra: string) =>
        `${previous === undefined ? '' : JSON.stringify(previous)}\n${request}${extra === '' ? '' : `\n${extra}`}`;
      let extra = '';
      let reply = '';
      let retries = 0;
      let parsed = applyConsolidationReply('', {
        ...(previous === undefined ? {} : { previous }),
        roster: input.roster,
        lastSeq,
        lastJotSeq,
        material: materialFor(''),
      });
      for (;;) {
        const messages: ChatMessage[] = [
          { role: 'system', content: input.system },
          { role: 'user', content: extra === '' ? request : `${request}\n\n${extra}` },
        ];
        const response = await input.client.complete({
          model: input.model,
          messages,
          tools: [...input.tools],
          toolChoice: 'none',
          admission: { priority: 'background' },
        });
        reply = response.message.content ?? '';
        parsed = applyConsolidationReply(reply, {
          ...(previous === undefined ? {} : { previous }),
          roster: input.roster,
          lastSeq,
          lastJotSeq,
          material: materialFor(extra),
        });
        if (!parsed.ok && parsed.reason === 'over-limit' && retries === 0) {
          retries = 1;
          extra = overLimitRetryText(parsed.over ?? []);
          continue;
        }
        break;
      }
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
      // A failed background consolidation is not the wake's failure: old blocks stay and the next
      // sleep or 24-hour trigger tries again. The log is untouched.
    } finally {
      consolidatingDirectories.delete(input.directory);
    }
  };
  const promise = run().finally(() => {
    pendingConsolidations.delete(promise);
  });
  pendingConsolidations.add(promise);
}
