import type { ChatCompletionClient, ChatMessage, ChatTool } from '@aivilization/llm';
import type { HeldCall } from '../conversationRecords';
import {
  appendMemoryEvent,
  episodeOf,
  loadWorkingMemory,
  townRoster,
  wentToSleep,
} from './memoryLog';
import { consolidationDue } from './consolidation';
import { scheduleConsolidation } from './consolidationScheduler';
import {
  RESIDENT_MEMORY_V2_VERSION,
  rosterOf,
  type Episode,
  type MemoryBudget,
  type WorkingMemory,
} from './workingMemory';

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
    /** The wake/run signal; a stop aborts background work instead of starting or retrying it. */
    readonly signal?: AbortSignal;
  };
};

export type MemoryWakeResult = {
  readonly trace: {
    readonly policy: string;
    readonly episode: number;
    readonly checkpoint?: Record<string, unknown>;
    readonly pending?: number;
    readonly consolidation?: { readonly scheduled: true; readonly sleeping: boolean };
  };
  /** The state reloaded from disk after this wake's episode/checkpoint were appended. */
  readonly state: WorkingMemory;
  readonly episodeSeq: number;
};

export interface ResidentMemoryHook {
  readonly policy: string;
  load(directory: string): WorkingMemory;
  /** Append this wake's episode and optional closing checkpoint; reload state from disk. */
  recordWake(input: MemoryWakeRecord): MemoryWakeResult;
}

function dayLengthOf(context: Readonly<Record<string, unknown>>): number {
  const { clock } = context as { clock?: { readonly dayLengthMs?: unknown } | null };
  return typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
    ? clock.dayLengthMs
    : 86_400_000;
}

const memoryV2Hook: ResidentMemoryHook = {
  policy: RESIDENT_MEMORY_V2_VERSION,
  load: loadWorkingMemory,
  recordWake(input) {
    const ownEnd = input.closingAt ?? input.messages.length;
    const completed = input.status === 'completed';
    const baseEpisode = episodeOf({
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
      enrich: true,
    });
    const relatedSeqs: number[] = [];
    const placeNames = baseEpisode.places ?? [];
    for (const earlier of [...input.current.episodes].reverse()) {
      if (relatedSeqs.length >= 3) break;
      if (
        earlier.people.some((id) => baseEpisode.people.includes(id)) ||
        (earlier.places ?? []).some((place) => placeNames.includes(place)) ||
        (earlier.people.length > 0 && earlier.people.some((id) => baseEpisode.text.includes(id)))
      )
        relatedSeqs.push(earlier.seq);
    }
    const episode: Episode =
      relatedSeqs.length === 0 ? baseEpisode : { ...baseEpisode, relatedSeqs };
    appendMemoryEvent(input.directory, episode);
    // Reload from disk so the jots `remember` wrote during this wake are included.
    const state = loadWorkingMemory(input.directory);
    const trace: {
      policy: string;
      episode: number;
      pending: number;
      consolidation?: { scheduled: true; sleeping: boolean };
    } = { policy: input.policy, episode: episode.seq, pending: state.pending.length };
    const dayLengthMs = dayLengthOf(input.context);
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
        ...(background.signal === undefined ? {} : { signal: background.signal }),
      });
    }
    return { trace, state, episodeSeq: episode.seq };
  },
};

/**
 * Resolves to the single active memory adapter (`memoryV2Hook` / experience graph).
 */
export function memoryHookFor(_policy?: string): ResidentMemoryHook {
  void _policy;
  return memoryV2Hook;
}
