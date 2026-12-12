import { createHash } from 'node:crypto';
import type { ChatCompletionClient, ChatMessage } from '@aivilization/llm';
import { RESIDENT_CLI_VERSION } from './cliCatalog';
import {
  balanceOfPaymentsFromContext,
  residentCliContext,
  residentSkillVersionForContext,
} from './cliContext';
import { diffContext, renderContextDiff } from './contextDiff';
import {
  heldCallsIn,
  heldRecordSources,
  newHeldRecords,
  withoutHeldRecords,
  type HeldCall,
} from './conversationRecords';
import {
  RESIDENT_AGENT_MEMORY_PROMPT_SHA256,
  RESIDENT_AGENT_MEMORY_PROMPT_VERSION,
  RESIDENT_AGENT_MEMORY_SYSTEM_PROMPT,
  RESIDENT_AGENT_MEMORY_SYSTEM_PROMPT_G2,
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_SYSTEM_PROMPT,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  residentAgentUserMessage,
  residentAgentWakeMessage,
} from './residentAgentPrompt';
import { estimateTokens } from './brainInput/tokens';
import {
  appendMemoryEvent,
  episodeOf,
  knownPeople,
  loadWorkingMemory,
  recentTranscript,
} from './memory/memoryLog';
import {
  episodeLine,
  foldRequest,
  LARGE_TIER_MEMORY_BUDGET,
  memorySections,
  memoryText,
  parseCheckpoint,
  type MemoryBudget,
  type ResidentMemoryPolicy,
  type WorkingMemory,
} from './memory/workingMemory';
import {
  cardDigest,
  personCardsOf,
  personCardsText,
  replyWakeOf,
  standingChanges,
  statusHeader,
} from './residentAgentBrief';
import { residentAgentToolsFor, type ResidentAgentInvoke } from './residentAgentTools';
import { storeTownReference, traceMessages, writeResidentAgentTrace } from './residentAgentTrace';
import { runResidentAgentWake, type WakeOutcome } from './residentAgentWake';
import {
  completedPrefix,
  CONTEXT_OVERFLOW_REOPENED_NOTE,
  CONVERSATION_UNREADABLE_NOTE,
  conversationAfterCutOff,
  conversationOpenReason,
  cutOffNote,
  inFlightConversation,
  pendingCutOff,
  readResidentConversation,
  RESIDENT_CONVERSATION_VERSION,
  saveResidentConversation,
  type ConversationKey,
  type ResidentConversation,
  type TownReferenceText,
  withoutReasoning,
} from './residentConversation';
import { townRequest, type TownConnection } from './townConnection';
import type { RequestRejection, ResidentDriver } from './residentWakeResult';

export {
  loadResidentConversation,
  RESIDENT_CONVERSATION_VERSION,
  residentConversationPath,
  type ResidentConversation,
  type TownReferenceText,
} from './residentConversation';
export { MAX_TOOL_OUTPUT_CHARS } from './residentAgentWake';

/**
 * The native resident driver: an in-process tool loop over typed function tools, each executed
 * through the same identity-bound town API as a resident's terminal. A resident keeps one
 * continuing conversation, like a coding agent: the first wake opens it with the static system
 * prompt, the town reference and the full bounded context; every later wake appends one message
 * (the time, why they woke, and a structural diff of the context they were last given). Earlier
 * messages are never rewritten, so every request starts with the exact messages of the previous
 * one and the provider's prompt cache holds. Past a size threshold the resident writes a handoff
 * and the next wake opens a new conversation from the full context and that handoff
 * (`previousHandoff`). The conversation is a private file per resident (`residentConversation.ts`),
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
const DEFAULT_MAX_STEPS = 40;
/** Top-level context fields a wake message states itself or the conversation already holds. */
const NOT_DIFFED = new Set([
  'simulationTime',
  'revision',
  'wakeReason',
  'previousHandoff',
  'previousHandoffTruncated',
  // Stated in words: the full status header, the role changes and the person cards
  // (residentAgentBrief.ts).
  'standing',
  'personCards',
  'replyWake',
]);

export type ResidentAgentDriverOptions = {
  readonly connection: TownConnection;
  readonly client: ChatCompletionClient;
  readonly model: string;
  /** This resident's directory: the conversation file and one trace per wake. */
  readonly directory: string;
  /** Verification task text; absent in free mode. */
  readonly task?: string;
  /** Compaction threshold in prompt tokens (default 160,000). */
  readonly compactTokens?: number;
  /** A wake reaching this many prompt tokens is closed at once (default 220,000). */
  readonly hardLimitTokens?: number;
  /** Posts one capability call to the town; the real `/invoke` unless a test replaces it. */
  readonly invoke?: ResidentAgentInvoke;
  /**
   * Lead a conversation's first user message with the town reference (town-reference-v1).
   * Default on; off gives exactly the messages without it, for runs that compare the two.
   */
  readonly townReference?: boolean;
  /** Reads the town reference; GET /reference on the town unless a test replaces it. */
  readonly loadTownReference?: (connection: TownConnection) => Promise<TownReferenceText>;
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
  readonly memoryBudget?: MemoryBudget;
};
export const REASONING_ACROSS_WAKES = ['keep', 'drop'] as const;
export type ReasoningAcrossWakes = (typeof REASONING_ACROSS_WAKES)[number];
/** The town's reference as served; refused unless its digest matches its text. */
export async function fetchTownReference(connection: TownConnection): Promise<TownReferenceText> {
  const value = (await townRequest(connection, '/reference')) as Partial<TownReferenceText> | null;
  if (
    typeof value?.version !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.digest !== 'string' ||
    createHash('sha256').update(value.text).digest('hex') !== value.digest
  )
    throw new Error('invalid-town-reference');
  return { version: value.version, digest: value.digest, text: value.text };
}

/** Lines that no longer hold and new lines, in order; the reference is a list of facts. */
function referenceChanges(before: string, after: string): string {
  const old = before.split('\n');
  const now = after.split('\n');
  const oldLines = new Set(old);
  const newLines = new Set(now);
  return [
    ...old.filter((line) => !newLines.has(line)).map((line) => `- ${line}`),
    ...now.filter((line) => !oldLines.has(line)).map((line) => `+ ${line}`),
  ].join('\n');
}

/**
 * The messages a wake starts from: a new conversation (system prompt, then the reference and the
 * full context) or the saved one plus one wake message (time, reason, notes, diff).
 */
function wakeStart(input: {
  readonly continued: ResidentConversation | undefined;
  readonly context: Readonly<Record<string, unknown>>;
  readonly reference: TownReferenceText | undefined;
  readonly notes: readonly string[];
  readonly task: string | undefined;
  /** memory-continuity-v1: what a new conversation opens with, and what a later wake adds. */
  readonly memory?: { readonly opening: string; readonly wake: string };
  readonly system: string;
}): {
  readonly messages: ChatMessage[];
  readonly opening: string | undefined;
  readonly deliveredCards: Readonly<Record<string, string>>;
} {
  const { continued, context, reference, notes, task, memory } = input;
  const cards = personCardsOf(context);
  const shown = continued?.deliveredCards ?? {};
  const deliveredCards = {
    ...shown,
    ...Object.fromEntries(cards.map((card) => [card.id, cardDigest(card)])),
  };
  if (continued === undefined) {
    // With memory, the last handoff is the memory's newest entry, not a context field.
    const userMessage =
      memory === undefined
        ? residentAgentUserMessage(context, task)
        : `${residentAgentUserMessage(withoutHandoff(context), task)}\n\n${memory.opening}`;
    const opening =
      notes.length === 0
        ? userMessage
        : `${userMessage}\n\n${notes.map((n) => `NOTE: ${n}`).join('\n')}`;
    return {
      opening,
      deliveredCards,
      messages: [
        { role: 'system', content: input.system },
        {
          role: 'user',
          content: reference === undefined ? opening : `${reference.text}\n\n${opening}`,
        },
      ],
    };
  }
  const held = heldRecordSources(continued.messages, continued.heldCalls);
  // A reference not read when the conversation opened arrives here whole, as new lines.
  const changed =
    reference !== undefined && reference.digest !== continued.lastReference?.digest
      ? reference
      : undefined;
  const changes = standingChanges(continued.lastContext, context);
  const header = statusHeader(context);
  const fresh = cards.filter((card) => shown[card.id] !== cardDigest(card));
  const people = personCardsText(fresh, cards.length - fresh.length);
  const reply = replyWakeOf(context);
  const wakeMessage = residentAgentWakeMessage({
    simulationTime: context.simulationTime,
    revision: context.revision,
    wakeReason: context.wakeReason,
    ...(header === undefined ? {} : { header }),
    standingChanges: changes,
    ...(people === undefined ? {} : { people }),
    ...(reply === undefined ? {} : { reply }),
    ...(context.clock === undefined ? {} : { clock: context.clock }),
    // Records of calls whose results the conversation holds are left out of both sides, so the
    // diff (still checked exact on what it covers) neither adds nor removes them.
    changes: renderContextDiff(
      diffContext(
        withoutHeldRecords(continued.lastContext, held),
        withoutHeldRecords(context, held),
        NOT_DIFFED,
      ),
    ),
    heldRecords: newHeldRecords(continued.lastContext, context, held),
    ...(changed === undefined
      ? {}
      : { referenceChanges: referenceChanges(continued.lastReference?.text ?? '', changed.text) }),
    notes,
    ...(task === undefined ? {} : { task }),
  });
  return {
    opening: undefined,
    deliveredCards,
    messages: [
      ...continued.messages,
      {
        role: 'user',
        content: memory === undefined ? wakeMessage : `${wakeMessage}\n${memory.wake}`,
      },
    ],
  };
}

const withoutHandoff = (context: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(context).filter(
      ([key]) => key !== 'previousHandoff' && key !== 'previousHandoffTruncated',
    ),
  );

/**
 * memory-continuity-v1: what a new conversation opens with (the memory, then the last wakes of
 * the conversation its checkpoint closed) and what a continued one is told at a wake (this wake's
 * entry number, and the entries lived outside this conversation since its last wake, as written).
 */
function memoryMessages(
  memory: WorkingMemory,
  input: {
    readonly context: Readonly<Record<string, unknown>>;
    readonly budget: MemoryBudget;
    readonly seq: number;
    /** The last entry the continued conversation holds. */
    readonly through: number | undefined;
  },
): { readonly opening: string; readonly wake: string } {
  const people = knownPeople(input.context);
  const nameOf = (id: string) => {
    const name = people.get(id);
    return name === undefined || name === id ? id : `${name}（${id}）`;
  };
  const sections = memorySections(memory, {
    involved: personCardsOf(input.context).map((card) => card.id),
    nameOf,
  });
  const text = memoryText(sections, input.budget.memoryTokens, input.budget.episodeTokens);
  const tail = memory.checkpoint?.tail;
  const opening = [
    "MY MEMORY (your own words and acts, not the town's records; [E12] is your twelfth wake; memory_search reads the original records):",
    text === '' ? '（还没有记忆：这是你第一次醒来。）' : text,
    ...(tail === undefined || tail === ''
      ? []
      : [`【上一段对话收起前最后几次醒来】（几乎原样，结果截短）\n${tail}`]),
    `MEMORY: this wake is E${input.seq}.`,
  ].join('\n\n');
  const missed = memory.episodes.filter(
    (episode) => input.through !== undefined && episode.seq > input.through,
  );
  const wake = [
    ...(missed.length === 0
      ? []
      : [
          `LIVED OUTSIDE THIS CONVERSATION since your last wake here (your memory entries, as you wrote them):\n${missed
            .map((episode) => episodeLine(episode, nameOf))
            .join('\n')}`,
        ]),
    `MEMORY: this wake is E${input.seq}.`,
  ].join('\n');
  return { opening, wake };
}

export function createResidentAgentDriver(options: ResidentAgentDriverOptions): ResidentDriver {
  const compactTokens = options.compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const hardLimitTokens = options.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS;
  const referenceSetting = options.townReference === false ? 'off' : 'on';
  const reasoningAcrossWakes = options.reasoningAcrossWakes ?? 'keep';
  const now = options.now ?? Date.now;
  const memoryOn = options.memory !== undefined;
  const memoryBudget = options.memoryBudget ?? LARGE_TIER_MEMORY_BUDGET;
  const promptVersion = memoryOn
    ? RESIDENT_AGENT_MEMORY_PROMPT_VERSION
    : RESIDENT_AGENT_PROMPT_VERSION;
  const promptSha256 = memoryOn
    ? RESIDENT_AGENT_MEMORY_PROMPT_SHA256
    : RESIDENT_AGENT_PROMPT_SHA256;
  const key: ConversationKey = {
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptSha256,
    model: options.model,
    townReference: referenceSetting,
  };
  return {
    id: `agent:${options.model}`,
    run: async (input) => {
      const started = now();
      const context: Readonly<Record<string, unknown>> = residentCliContext(
        input.context,
        'function',
      );
      const budget = (input.context as { budget?: { maxCallsPerTurn?: unknown } }).budget;
      const maxSteps =
        typeof budget?.maxCallsPerTurn === 'number' ? budget.maxCallsPerTurn : DEFAULT_MAX_STEPS;
      // The reference leads a conversation's first user message so the cached prefix (system
      // prompt, tools, then reference) is the same for every resident; a failed read omits it.
      let reference: TownReferenceText | undefined;
      let referenceError: string | undefined;
      if (referenceSetting === 'on') {
        try {
          reference = await (options.loadTownReference ?? fetchTownReference)(options.connection);
        } catch (caught) {
          referenceError = caught instanceof Error ? caught.message : String(caught);
        }
      }

      // Continue the saved conversation, or open a new one.
      // A damaged file is moved aside and the wake opens a new conversation.
      const { conversation: saved, quarantined } = readResidentConversation(options.directory, now);
      const memory = memoryOn ? loadWorkingMemory(options.directory) : undefined;
      const system =
        context.toolSet === 'gen2'
          ? memoryOn
            ? RESIDENT_AGENT_MEMORY_SYSTEM_PROMPT_G2
            : RESIDENT_AGENT_SYSTEM_PROMPT_G2
          : memoryOn
            ? RESIDENT_AGENT_MEMORY_SYSTEM_PROMPT
            : RESIDENT_AGENT_SYSTEM_PROMPT;
      if (quarantined !== undefined)
        process.emitWarning(
          JSON.stringify({
            event: 'conversation-quarantined',
            actorId: input.actorId,
            ...quarantined,
          }),
          { code: 'AIVILIZATION_CONVERSATION_QUARANTINED' },
        );
      const interrupted = pendingCutOff(saved);
      let openReason =
        quarantined === undefined ? conversationOpenReason(saved, key) : 'unreadable';
      let continued = openReason === undefined ? saved : undefined;
      // The saved conversation, when the provider found it too large before this wake's first
      // step; the wake then runs in a new conversation.
      let overflowed: { readonly id: string; readonly error: string | undefined } | undefined;
      let conversationId = '';
      let messages: ChatMessage[] = [];
      let opening: string | undefined;
      let deliveredCards: Readonly<Record<string, string>> = {};
      let startIndex = 0;
      saveResidentConversation(
        options.directory,
        inFlightConversation(saved, key, input.turnId, interrupted),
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
      ): ResidentConversation => ({
        version: RESIDENT_CONVERSATION_VERSION,
        id: conversationId,
        ...key,
        messages: reasoningAcrossWakes === 'drop' ? withoutReasoning(kept) : kept,
        lastContext: context,
        // What the resident now holds: this wake's reference, else the one they had.
        lastReference: reference ?? continued?.lastReference ?? null,
        wakes: (continued?.wakes ?? 0) + 1,
        sizeTokens,
        compactNext,
        // Calls whose result `kept` holds: earlier wakes' and this one's, none of a dropped step.
        heldCalls: heldCallsIn(kept, [...(continued?.heldCalls ?? []), ...calls]),
        // The cards this wake's message showed are in `kept` once its opening message is.
        deliveredCards:
          kept.length > startIndex ? deliveredCards : (continued?.deliveredCards ?? {}),
        // The memory entries the conversation holds: this wake's once its opening message is kept.
        ...(memory === undefined
          ? {}
          : {
              memoryThrough:
                kept.length > startIndex ? memory.nextSeq : (continued?.memoryThrough ?? 0),
            }),
      });
      // Completed tool steps of this wake within the first `end` messages.
      const stepsUpTo = (end: number) =>
        messages.slice(startIndex, end).filter((m) => m.role === 'assistant').length;
      // A kept wake whose size reached the hard limit cannot take another wake: the next one
      // opens a new conversation.
      const keptConversation = (end: number, sizeTokens: number, calls: readonly HeldCall[]) => {
        const kept = completedPrefix(messages, end);
        return kept === undefined
          ? undefined
          : holding(kept, sizeTokens, sizeTokens >= hardLimitTokens, calls);
      };

      let wake: WakeOutcome;
      for (;;) {
        const fresh = `conversation-${input.turnId}`;
        conversationId = continued?.id ?? (fresh === overflowed?.id ? `${fresh}-reopened` : fresh);
        const notes = [
          ...(quarantined === undefined ? [] : [CONVERSATION_UNREADABLE_NOTE]),
          ...(interrupted === undefined ? [] : [cutOffNote(interrupted, continued !== undefined)]),
          ...(overflowed === undefined ? [] : [CONTEXT_OVERFLOW_REOPENED_NOTE]),
        ];
        ({ messages, opening, deliveredCards } = wakeStart({
          continued,
          context,
          reference,
          notes,
          task: options.task,
          system,
          ...(memory === undefined
            ? {}
            : {
                memory: memoryMessages(memory, {
                  context,
                  budget: memoryBudget,
                  seq: memory.nextSeq,
                  through: continued?.memoryThrough,
                }),
              }),
        }));
        startIndex = continued === undefined ? 0 : continued.messages.length;
        wake = await runResidentAgentWake(
          {
            client: options.client,
            // Stable for the conversation and distinct between towns (the directory is the
            // resident's own in this town).
            sessionId: createHash('sha256')
              .update(`${options.directory}\n${conversationId}`)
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
            compactTokens,
            hardLimitTokens,
            balanceOfPayments: balanceOfPaymentsFromContext(context),
            ...(context.toolSet === 'gen2' ? { toolSet: 'gen2' as const } : {}),
            ...(memory === undefined
              ? {}
              : {
                  closingPrompt: foldRequest(memory, {
                    checkpointChars: memoryBudget.checkpointChars,
                    // The conversation holds these wakes in full: a short line each, to cite.
                    episodeTokens: Math.min(150, memoryBudget.episodeTokens),
                    inConversation: true,
                  }),
                }),
            // Each completed step is saved, so a runner killed mid-wake leaves it in the
            // conversation too.
            onStep: (step) => {
              const kept = keptConversation(step.completeAt, step.sizeTokens, step.heldCalls);
              if (kept !== undefined)
                saveResidentConversation(options.directory, {
                  ...kept,
                  inFlight: { turnId: input.turnId, keptSteps: stepsUpTo(step.completeAt) },
                });
            },
          },
          messages,
        );
        // Too large before any step: the request that failed was the saved conversation plus
        // this wake's message, so nothing of the wake is lost by opening a new conversation now,
        // from the full context and the last handoff, as compaction does. A new conversation's
        // opening that is too large has nothing left to shed and ends the wake below.
        if (
          wake.end !== 'context-overflow' ||
          wake.completeAt !== undefined ||
          continued === undefined
        )
          break;
        overflowed = { id: conversationId, error: wake.error };
        continued = undefined;
        openReason = 'context-overflow';
      }
      const { end, error, sizeTokens, compactNext, handoff, usage, commands } = wake;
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
      if (overflow && cutOffKept !== undefined) {
        // The next conversation opens with the handoff this wake began with and the last thing
        // the resident wrote in it, and a note that says so.
        summary =
          [previousHandoff, wake.lastText].filter(Boolean).join('\n\n') ||
          `(no handoff: the conversation exceeded the model's context after ${commands} tool calls)`;
        saveResidentConversation(
          options.directory,
          conversationAfterCutOff(saved, key, cutOff, { ...cutOffKept, compactNext: true }),
        );
      } else if (status === 'provider-error') {
        summary =
          wake.lastText || previousHandoff || `(no handoff: ${end} after ${commands} tool calls)`;
        // A conversation found too large, or refused for what it holds, is not continued: the
        // next wake opens a new one, with or without this wake's completed steps on file.
        const closed = overflowed !== undefined || compactNext;
        saveResidentConversation(
          options.directory,
          conversationAfterCutOff(
            saved !== undefined && closed ? { ...saved, compactNext: true } : saved,
            key,
            cutOff,
            cutOffKept !== undefined && closed ? { ...cutOffKept, compactNext: true } : cutOffKept,
          ),
        );
      } else
        saveResidentConversation(
          options.directory,
          holding(messages, sizeTokens, compactNext, wake.heldCalls),
        );
      // memory-continuity-v1: the wake becomes an episode; a closing reply is the new checkpoint.
      let memoryTrace: Record<string, unknown> | undefined;
      if (memory !== undefined && usage.completions > 0) {
        const ownEnd = wake.closingAt ?? messages.length;
        const episode = episodeOf({
          seq: memory.nextSeq,
          turnId: input.turnId,
          context,
          end,
          handoff: status === 'completed' ? wake.summary || wake.lastText : wake.lastText,
          wake: messages.slice(startIndex, ownEnd),
          heldCalls: wake.heldCalls
            .filter((call) => call.message < ownEnd)
            .map((call) => ({ ...call, message: call.message - startIndex })),
          tier: 'continuing',
        });
        appendMemoryEvent(options.directory, episode);
        memoryTrace = {
          policy: options.memory,
          episode: episode.seq,
          ...(continued === undefined
            ? { openingMemoryTokens: estimateTokens(opening ?? '') }
            : { through: continued.memoryThrough ?? null }),
        };
        if (wake.closingText !== undefined) {
          const checkpoint = parseCheckpoint(wake.closingText, {
            lastSeq: episode.seq,
            material: JSON.stringify(messages.slice(0, ownEnd)),
          });
          if (checkpoint.ok)
            appendMemoryEvent(options.directory, {
              type: 'checkpoint',
              through: episode.seq,
              turnId: input.turnId,
              at: episode.at,
              ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
              text: checkpoint.text,
              tail: recentTranscript(
                messages.slice(0, ownEnd),
                memoryBudget.tailTokens,
                estimateTokens,
              ),
              unknownRefs: checkpoint.unknownRefs,
              promptVersion,
            });
          memoryTrace.checkpoint = checkpoint.ok
            ? { kept: true, unknownRefs: checkpoint.unknownRefs }
            : { kept: false, missing: checkpoint.missing };
        }
      }
      if (reference !== undefined) storeTownReference(options.directory, reference);
      const townReference =
        referenceSetting === 'off'
          ? 'off'
          : reference === undefined
            ? { error: referenceError }
            : {
                version: reference.version,
                digest: reference.digest,
                chars: reference.text.length,
              };
      writeResidentAgentTrace(
        options.directory,
        options.connection.token,
        input.turnId,
        {
          driver: 'agent',
          driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
          promptVersion,
          promptSha256,
          transport: RESIDENT_CLI_VERSION,
          skillVersion: residentSkillVersionForContext(context),
          townReference,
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
            ...(handoff === undefined ? {} : { handoff }),
            ...(interrupted === undefined ? {} : { previousCutOff: interrupted }),
            // The conversation this wake began in, which the provider found too large.
            ...(overflowed === undefined ? {} : { overflowed }),
            // The saved conversation file that could not be read, and where it was moved.
            ...(quarantined === undefined ? {} : { quarantined }),
          },
          usage: { ...usage, townCommands: commands },
          ...(memoryTrace === undefined ? {} : { memory: memoryTrace }),
          steps: wake.steps,
          messages: traceMessages({
            messages,
            startIndex,
            tools: wake.tools,
            openedWith:
              continued === undefined && reference !== undefined && opening !== undefined
                ? { reference, opening }
                : null,
          }),
        },
        memoryOn
          ? {
              sha256: RESIDENT_AGENT_MEMORY_PROMPT_SHA256,
              system,
              tools: residentAgentToolsFor(context.toolSet === 'gen2' ? 'gen2' : undefined),
            }
          : undefined,
      );
      return {
        status,
        summary: (summary || 'No textual handoff.').slice(-4000),
        usage: { ...usage, townCommands: commands },
        ...(rejected === undefined ? {} : { rejected }),
        ...(requestRejected === undefined ? {} : { requestRejected }),
      };
    },
  };
}
