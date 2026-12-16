import type { ChatCompletionClient, ChatMessage, ChatTool } from '@aivilization/llm';
import type { HeldCall } from '../conversationRecords';
import { MEMORY_CONTINUITY_NOTE } from '../residentAgentPrompt';
import { personCardsOf } from '../residentAgentBrief';
import { estimateTokens } from '../brainInput/tokens';
import {
  appendMemoryEvent,
  episodeOf,
  knownPeople,
  loadWorkingMemory,
  recentTranscript,
  townRoster,
  wentToSleep,
} from './memoryLog';
import { consolidationDue } from './consolidation';
import { scheduleConsolidation } from './consolidationScheduler';
import {
  episodeLine,
  foldRequest,
  memorySections,
  memoryText,
  MEMORY_CONTINUITY_VERSION,
  RESIDENT_MEMORY_V2_VERSION,
  parseCheckpoint,
  rosterOf,
  type MemoryBudget,
  type MemorySection,
  type WorkingMemory,
} from './workingMemory';

/**
 * The memory adapter boundary of the unified continuing-conversation soft-compaction pipeline.
 * `memory-continuity-v1` is the first implementation; `resident-memory-v2` plugs in here by
 * implementing `ResidentMemoryHook` and adding its policy in `memoryHookFor` without touching
 * the wake loop, the compaction pipeline or the trace format. Every method is deterministic from
 * disk state and the reading inputs; text is the resident's own memory, facts stay in town records.
 */
export type MemoryReading = {
  readonly context: Readonly<Record<string, unknown>>;
  readonly budget: MemoryBudget;
  /** The entry number this wake gets (or the next entry after compaction). */
  readonly seq: number;
  /** Last memory entry the continuing conversation holds; episodes after it are missed ones. */
  readonly through: number | undefined;
};

export type MemoryWakeRecord = {
  readonly directory: string;
  readonly policy: string;
  readonly turnId: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly budget: MemoryBudget;
  readonly current: WorkingMemory;
  readonly end: string;
  readonly status: 'completed' | 'provider-error';
  readonly summary: string;
  readonly lastText: string;
  readonly messages: readonly ChatMessage[];
  readonly startIndex: number;
  readonly closingAt: number | undefined;
  readonly closingText: string | undefined;
  readonly heldCalls: readonly HeldCall[];
  readonly tailTokens: number;
  readonly promptVersion: string;
  /**
   * The model and shared prefix the call needs for a policy's own background work (e.g.
   * `resident-memory-v2` sleep consolidation). Adapters that need no model call ignore it.
   */
  readonly background?: {
    readonly client: ChatCompletionClient;
    readonly model: string;
    readonly system: string;
    readonly tools: readonly ChatTool[];
    readonly promptVersion: string;
  };
};

export type MemoryWakeResult = {
  readonly trace: {
    readonly policy: string;
    readonly episode: number;
    readonly checkpoint?: Record<string, unknown>;
  };
  /** The state reloaded from disk after this wake's episode/checkpoint were appended. */
  readonly state: WorkingMemory;
  readonly episodeSeq: number;
};

export interface ResidentMemoryHook {
  readonly policy: string;
  load(directory: string): WorkingMemory;
  /** The opening appended to a new conversation's full context. */
  newConversationOpening(state: WorkingMemory, reading: MemoryReading): string;
  /** The suffix appended to a continued conversation's wake message. */
  continuedWakeSuffix(state: WorkingMemory, reading: MemoryReading): string;
  /**
   * Level 2 before compaction: the prompt asking the resident to flush/organize memory (one
   * completion with no tools); undefined when the policy needs no extra request.
   */
  compactionPrompt(state: WorkingMemory, reading: MemoryReading): string | undefined;
  /** Append this wake's episode and optional closing checkpoint; reload state from disk. */
  recordWake(input: MemoryWakeRecord): MemoryWakeResult;
  /**
   * Level 2 after compaction: the refreshed memory snapshot placed in the fresh opening of the
   * same conversation, after memory was reloaded from disk (no verbatim tail duplicated here).
   */
  compactionOpening(state: WorkingMemory, reading: MemoryReading): string;
}

function rosterNameOf(context: Readonly<Record<string, unknown>>) {
  const people = knownPeople(context);
  return (id: string) => {
    const name = people.get(id);
    return name === undefined || name === id ? id : `${name}（${id}）`;
  };
}

/** The town's settlements of this resident's money obligations (context `townMoney.lines`). */
function townMoneyLines(context: Readonly<Record<string, unknown>>): readonly string[] {
  const block = context.townMoney;
  if (block === null || typeof block !== 'object') return [];
  const lines = (block as { lines?: unknown }).lines;
  return Array.isArray(lines)
    ? lines.filter((line): line is string => typeof line === 'string')
    : [];
}

const memoryContinuityHook: ResidentMemoryHook = {
  policy: MEMORY_CONTINUITY_VERSION,
  load: loadWorkingMemory,
  newConversationOpening(state, reading) {
    const nameOf = rosterNameOf(reading.context);
    const sections = memorySections(state, {
      involved: personCardsOf(reading.context).map((card) => card.id),
      nameOf,
      townMoney: townMoneyLines(reading.context),
    });
    const text = memoryText(sections, reading.budget.memoryTokens, reading.budget.episodeTokens);
    const tail = state.checkpoint?.tail;
    return [
      MEMORY_CONTINUITY_NOTE,
      "MY MEMORY (your own words and acts, not the town's records; [E12] is your twelfth wake; memory_search reads the original records):",
      text === '' ? '（还没有记忆：这是你第一次醒来。）' : text,
      ...(tail === undefined || tail === ''
        ? []
        : [`【上一段对话收起前最后几次醒来】（几乎原样，结果截短）\n${tail}`]),
      `MEMORY: this wake is E${reading.seq}.`,
    ].join('\n\n');
  },
  continuedWakeSuffix(state, reading) {
    const nameOf = rosterNameOf(reading.context);
    const missed = state.episodes.filter(
      (episode) => reading.through !== undefined && episode.seq > reading.through,
    );
    return [
      ...(missed.length === 0
        ? []
        : [
            `LIVED OUTSIDE THIS CONVERSATION since your last wake here (your memory entries, as you wrote them):\n${missed
              .map((episode) => episodeLine(episode, nameOf))
              .join('\n')}`,
          ]),
      `MEMORY: this wake is E${reading.seq}.`,
    ].join('\n');
  },
  compactionPrompt(state, reading) {
    return foldRequest(state, {
      checkpointChars: reading.budget.checkpointChars,
      // Flush experiences with their record ids and commitments intact; the conversation holds
      // the full text, this is the citable line each episode contributes to memory.
      episodeTokens: Math.min(300, reading.budget.episodeTokens),
      inConversation: true,
      known: townRoster(reading.context),
      townMoney: townMoneyLines(reading.context),
    });
  },
  recordWake(input) {
    const ownEnd = input.closingAt ?? input.messages.length;
    const episode = episodeOf({
      seq: input.current.nextSeq,
      turnId: input.turnId,
      context: input.context,
      end: input.end,
      handoff: input.status === 'completed' ? input.summary || input.lastText : input.lastText,
      wake: input.messages.slice(input.startIndex, ownEnd),
      heldCalls: input.heldCalls
        .filter((call) => call.message < ownEnd)
        .map((call) => ({ ...call, message: call.message - input.startIndex })),
      tier: 'continuing',
    });
    appendMemoryEvent(input.directory, episode);
    const trace: {
      policy: string;
      episode: number;
      checkpoint?: Record<string, unknown>;
    } = { policy: input.policy, episode: episode.seq };
    if (input.closingText !== undefined) {
      const checkpoint = parseCheckpoint(input.closingText, {
        lastSeq: episode.seq,
        material: JSON.stringify(input.messages.slice(0, ownEnd)),
        roster: rosterOf(input.current, townRoster(input.context)),
      });
      if (checkpoint.ok)
        appendMemoryEvent(input.directory, {
          type: 'checkpoint',
          through: episode.seq,
          turnId: input.turnId,
          at: episode.at,
          ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
          text: checkpoint.text,
          tail: recentTranscript(input.messages.slice(0, ownEnd), input.tailTokens, estimateTokens),
          unknownRefs: checkpoint.unknownRefs,
          ...(checkpoint.wrongNames.length === 0 ? {} : { wrongNames: checkpoint.wrongNames }),
          promptVersion: input.promptVersion,
        });
      trace.checkpoint = checkpoint.ok
        ? { kept: true, unknownRefs: checkpoint.unknownRefs }
        : { kept: false, missing: checkpoint.missing };
    }
    return {
      trace,
      state: loadWorkingMemory(input.directory),
      episodeSeq: episode.seq,
    };
  },
  compactionOpening(state, reading) {
    const nameOf = rosterNameOf(reading.context);
    const sections = memorySections(state, {
      involved: personCardsOf(reading.context).map((card) => card.id),
      nameOf,
      townMoney: townMoneyLines(reading.context),
    });
    const text = memoryText(sections, reading.budget.memoryTokens, reading.budget.episodeTokens);
    const latest = state.episodes.at(-1)?.seq ?? 0;
    return [
      MEMORY_CONTINUITY_NOTE,
      `MY MEMORY (your own words and acts, not the town's records; refreshed from disk when this conversation was softly compacted in place, through E${latest}; memory_search reads the original records):`,
      text === '' ? '（还没有记忆：这是你第一次醒来。）' : text,
      `MEMORY: this conversation holds your memory through E${latest}.`,
    ].join('\n\n');
  },
};

const MEMORY_V2_NOTE =
  "HOW YOUR MEMORY WORKS IN THIS TOWN: you keep your own memory with remember (one append-only sentence: an impression, a plan, a promise) and search it with recall. Each wake also becomes one experience (E1, E2, …): your handoff, what the town accepted from you and who was involved. When you sleep, or a simulated day passes with new material, your own model consolidates your experiences and remembered sentences into four blocks (我、人、门道、心事) in the background; the original log stays and recall reads it. When this conversation grows long, bulky earlier tool results are shortened, your memory is refreshed from disk, and your most recent turns are kept nearly verbatim while the same conversation continues. Your memory is yours, not the town's record; facts are the town's records.";

function clockOf(context: Readonly<Record<string, unknown>>) {
  const clock =
    context.clock !== null && typeof context.clock === 'object'
      ? (context.clock as { nowMs?: unknown; dayLengthMs?: unknown })
      : undefined;
  const at =
    typeof context.simulationTime === 'number'
      ? context.simulationTime
      : typeof clock?.nowMs === 'number'
        ? clock.nowMs
        : 0;
  const dayLengthMs =
    typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
      ? clock.dayLengthMs
      : 86_400_000;
  return { at, dayLengthMs };
}

/**
 * resident-memory-v2's memory view for the unified continuing conversation: the four consolidated
 * blocks, the not-yet-consolidated `remember` sentences and the recent experiences as written,
 * bounded by the same memory budget. Facts stay in the town's records.
 */
function memoryV2Text(state: WorkingMemory, reading: MemoryReading): string {
  const nameOf = rosterNameOf(reading.context);
  const sections: MemorySection[] = [];
  const accepted = state.consolidation?.accepted === true ? state.consolidation : undefined;
  if (accepted !== undefined) {
    const blocks = accepted.blocks;
    const lines = [
      ...(blocks.self.trim() === '' ? [] : [`我：${blocks.self.trim()}`]),
      ...blocks.people.map(
        (person) =>
          `人｜${person.name}${person.id === undefined ? '' : `（${person.id}）`}：${person.text}`,
      ),
      ...blocks.doors.map((line) => `门道：${line}`),
      ...blocks.worries.map((line) => `心事：${line}`),
    ];
    if (lines.length > 0)
      sections.push({
        title: `【我整理过的记忆】（我自己的四块，截至 E${accepted.through}；不是镇上的记录）`,
        lines,
      });
  }
  const unconsolidatedJots = state.jots
    .filter((jot) => jot.seq > (accepted?.throughJot ?? 0))
    .slice(-12);
  if (unconsolidatedJots.length > 0)
    sections.push({
      title: '【还没整理进四块的 remember】（我自己记下的原话）',
      lines: unconsolidatedJots.map(
        (jot) => `J${jot.seq}${jot.atLabel === undefined ? '' : ` ${jot.atLabel}`}：${jot.text}`,
      ),
    });
  const recent = [...state.pending].reverse().slice(0, 12);
  if (recent.length > 0)
    sections.push({
      title: '【最近几次醒来】（新→旧，当时我写的原话和做成的事）',
      lines: recent.map((episode) => episodeLine(episode, nameOf)),
    });
  return memoryText(sections, reading.budget.memoryTokens, reading.budget.episodeTokens);
}

const memoryV2Hook: ResidentMemoryHook = {
  policy: RESIDENT_MEMORY_V2_VERSION,
  load: loadWorkingMemory,
  newConversationOpening(state, reading) {
    const text = memoryV2Text(state, reading);
    return [
      MEMORY_V2_NOTE,
      "MY MEMORY (your own experiences, remember sentences and consolidated four blocks, not the town's records; recall reads the original log):",
      text === '' ? '（还没有记忆：这是你第一次醒来。）' : text,
      `MEMORY: this wake is E${reading.seq}.`,
    ].join('\n\n');
  },
  continuedWakeSuffix(state, reading) {
    const nameOf = rosterNameOf(reading.context);
    const missed = state.episodes.filter(
      (episode) => reading.through !== undefined && episode.seq > reading.through,
    );
    return [
      ...(missed.length === 0
        ? []
        : [
            `LIVED OUTSIDE THIS CONVERSATION since your last wake here (your memory entries, as you wrote them):\n${missed
              .map((episode) => episodeLine(episode, nameOf))
              .join('\n')}`,
          ]),
      `MEMORY: this wake is E${reading.seq}.`,
    ].join('\n');
  },
  compactionPrompt() {
    // v2 has no model-written checkpoint to fold at compaction: it appends episodes and jots,
    // and sleep consolidation runs on its own background schedule. The standard closing handoff
    // is still requested by the wake loop, and the refreshed memory is reloaded after this wake.
    return undefined;
  },
  recordWake(input) {
    const ownEnd = input.closingAt ?? input.messages.length;
    const completed = input.status === 'completed';
    const episode = episodeOf({
      seq: input.current.nextSeq,
      turnId: input.turnId,
      context: input.context,
      end: input.end,
      handoff: completed ? input.summary || input.lastText : input.lastText,
      wake: input.messages.slice(input.startIndex, ownEnd),
      heldCalls: input.heldCalls
        .filter((call) => call.message < ownEnd)
        .map((call) => ({ ...call, message: call.message - input.startIndex })),
      tier: 'continuing',
    });
    appendMemoryEvent(input.directory, episode);
    // Reload from disk so the jots `remember` wrote during this wake are included.
    const state = loadWorkingMemory(input.directory);
    const trace: {
      policy: string;
      episode: number;
      pending: number;
      consolidation?: { scheduled: true; sleeping: boolean };
    } = { policy: input.policy, episode: episode.seq, pending: state.pending.length };
    const { dayLengthMs } = clockOf(input.context);
    const own = input.messages.slice(input.startIndex, ownEnd);
    const sleeping = wentToSleep(own);
    const background = input.background;
    if (
      background !== undefined &&
      completed &&
      consolidationDue({ memory: state, sleeping, at: episode.at, dayLengthMs })
    ) {
      const people = townRoster(input.context);
      const nameOf = (id: string) => {
        const name = people.get(id);
        return name === undefined || name === id ? id : `${name}（${id}）`;
      };
      trace.consolidation = { scheduled: true, sleeping };
      scheduleConsolidation({
        directory: input.directory,
        client: background.client,
        model: background.model,
        system: background.system,
        tools: background.tools,
        promptVersion: background.promptVersion,
        turnId: input.turnId,
        context: input.context,
        memory: state,
        at: episode.at,
        ...(episode.atLabel === undefined ? {} : { atLabel: episode.atLabel }),
        dayLengthMs,
        nameOf,
        roster: rosterOf(state, people),
      });
    }
    return { trace, state, episodeSeq: episode.seq };
  },
  compactionOpening(state, reading) {
    const text = memoryV2Text(state, reading);
    const latest = state.episodes.at(-1)?.seq ?? 0;
    return [
      MEMORY_V2_NOTE,
      `MY MEMORY (your own experiences, remember sentences and consolidated four blocks, not the town's records; refreshed from disk when this conversation was softly compacted in place, through E${latest}; recall reads the original log):`,
      text === '' ? '（还没有记忆：这是你第一次醒来。）' : text,
      `MEMORY: this conversation holds your memory through E${latest}.`,
    ].join('\n\n');
  },
};

/**
 * Resolves a memory policy to its adapter. A new policy (e.g. `resident-memory-v2`) adds its
 * implementation here; the unified compaction driver only calls this interface.
 */
export function memoryHookFor(policy: string): ResidentMemoryHook {
  if (policy === MEMORY_CONTINUITY_VERSION) return memoryContinuityHook;
  if (policy === RESIDENT_MEMORY_V2_VERSION) return memoryV2Hook;
  throw new Error(`unknown resident memory policy: ${policy}`);
}
