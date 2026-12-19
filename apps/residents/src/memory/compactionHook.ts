import type { ChatCompletionClient, ChatMessage, ChatTool } from '@aivilization/llm';
import type { HeldCall } from '../conversationRecords';
import { MEMORY_CONTINUITY_NOTE } from '../residentAgentPrompt';
import { personCardsOf } from '../residentAgentBrief';
import { estimateTokens } from '../brainInput/tokens';
import {
  appendMemoryEvent,
  contextPlaceNames,
  episodeOf,
  knownPeople,
  loadWorkingMemory,
  recentTranscript,
  townRoster,
  wentToSleep,
} from './memoryLog';
import { consolidationDue } from './consolidation';
import { scheduleConsolidation } from './consolidationScheduler';
import { provenanceTag } from './provenance';
import { compactLifeSpine, lifeSpineLine, lifeSpineOfContext } from './lifeSpine';
import {
  dailyIncomeOf,
  episodeLine,
  episodeVisible,
  foldRequest,
  memorySections,
  memoryText,
  MEMORY_CONTINUITY_VERSION,
  recordStaleNote,
  referencedEpisodeSeqs,
  RESIDENT_MEMORY_V2_VERSION,
  parseCheckpoint,
  rosterOf,
  type Episode,
  type Jot,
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
  /** The opening appended to a new conversation's full context. */
  newConversationOpening(state: WorkingMemory, reading: MemoryReading): string;
  /** The suffix appended to a continued conversation's wake message. */
  continuedWakeSuffix(state: WorkingMemory, reading: MemoryReading): string;
  /**
   * Level 2 before compaction: the prompt asking the resident to flush/organize memory (one
   * text-only completion on the shared tools prefix); undefined when the policy needs no extra
   * request.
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

const contextTextOf = (context: Readonly<Record<string, unknown>>): string => {
  const parts: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') parts.push(value);
  };
  for (const key of ['wakeReason', 'previousHandoff', 'previousWakeNote', 'task'])
    add(context[key]);
  const blockLines = (value: unknown, key: string) => {
    if (value === null || typeof value !== 'object') return;
    const list = (value as Record<string, unknown>)[key];
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item === 'string') add(item);
      else if (item !== null && typeof item === 'object')
        for (const field of ['text', 'summary', 'note', 'fact', 'preview'])
          add((item as Record<string, unknown>)[field]);
    }
  };
  blockLines(context.stakes, 'lines');
  blockLines(context.appointments, 'items');
  blockLines(context.reminders, 'items');
  blockLines(context.personCards, 'items');
  blockLines(context.personCards, 'lines');
  if (Array.isArray(context.personCards)) {
    for (const card of context.personCards) {
      if (card === null || typeof card !== 'object') continue;
      const record = card as Record<string, unknown>;
      add(record.name);
      add(record.id);
      const facts = record.facts;
      if (Array.isArray(facts))
        for (const fact of facts)
          if (fact !== null && typeof fact === 'object')
            add((fact as Record<string, unknown>).fact);
    }
  }
  blockLines(context.nearbyPeople, 'items');
  blockLines(context.inbox, 'items');
  blockLines(context.memories, 'items');
  return parts.join('\n');
};

function contextTerms(context: Readonly<Record<string, unknown>>, contextText: string) {
  const people = townRoster(context);
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const [id, name] of people) {
    if (contextText.includes(name) || contextText.includes(id)) {
      ids.add(id);
      if (name !== id && name.length >= 2) names.add(name);
    }
  }
  // People explicitly listed in this wake's context (nearby, cards, stakes) count as relevant.
  const nearby = knownPeople(context);
  for (const [id, name] of nearby) {
    if (!ids.has(id)) continue;
    if (name !== id && name.length >= 2) names.add(name);
  }
  const places = contextPlaceNames(context);
  const keywords = new Set<string>();
  for (const match of contextText.matchAll(/[\p{Script=Han}]{2,}/gu)) {
    const run = match[0];
    if (run.length <= 8) keywords.add(run);
    for (let index = 0; index + 2 <= run.length && keywords.size < 80; index++)
      keywords.add(run.slice(index, index + 2));
  }
  return { ids, names, places, keywords };
}

function lineRelevance(
  text: string,
  people: readonly string[],
  places: readonly string[],
  terms: ReturnType<typeof contextTerms>,
): number {
  let score = 0;
  for (const id of people) if (terms.ids.has(id)) score += 4;
  if (people.some((id) => terms.ids.has(id))) score += 2;
  for (const name of terms.names) if (text.includes(name)) score += 3;
  if (places.some((place) => terms.places.includes(place))) score += 3;
  for (const place of terms.places) if (place.length >= 2 && text.includes(place)) score += 2;
  for (const keyword of terms.keywords) if (text.includes(keyword)) score += 1;
  return score;
}

/**
 * resident-memory-v2's memory view for the unified continuing conversation: the four consolidated
 * blocks, the not-yet-consolidated `remember` sentences and the visible experiences as written,
 * filtered by what this wake is about (even a large window only sees relevant lines), labelled
 * with provenance and citable `[E#]`/`[J#]` refs, bounded by the same memory budget. Facts stay
 * in the town's records.
 */
function memoryV2Text(state: WorkingMemory, reading: MemoryReading): string {
  const nameOf = rosterNameOf(reading.context);
  const context = reading.context;
  const contextText = contextTextOf(context);
  const terms = contextTerms(context, contextText);
  const dayLengthMs =
    context.clock !== null &&
    typeof context.clock === 'object' &&
    typeof (context.clock as { dayLengthMs?: unknown }).dayLengthMs === 'number' &&
    (context.clock as { dayLengthMs: number }).dayLengthMs > 0
      ? (context.clock as { dayLengthMs: number }).dayLengthMs
      : 86_400_000;
  const now =
    typeof context.simulationTime === 'number'
      ? context.simulationTime
      : context.clock !== null &&
          typeof context.clock === 'object' &&
          typeof (context.clock as { nowMs?: unknown }).nowMs === 'number'
        ? (context.clock as { nowMs: number }).nowMs
        : 0;
  const upcoming = (text: string) => {
    if (/(到期|到点|今天|明天|今晚|明早|明晚)/u.test(text)) return 3;
    const match = /(?:Day\s*|第\s*)(\d+)/u.exec(text);
    if (match !== null) {
      const day = Number(match[1]);
      const currentDay = Math.floor(now / dayLengthMs) + 1;
      if (day >= currentDay && day <= currentDay + 2) return 3;
    }
    return 0;
  };
  const sections: MemorySection[] = [];
  const spine = lifeSpineOfContext(context);
  if (spine.length > 0) {
    const lines = compactLifeSpine(spine, { now, limit: 4 }).map((milestone) =>
      lifeSpineLine(milestone, { dayLengthMs, nameOf }),
    );
    if (lines.length > 0)
      sections.push({
        title: '【人生脉络】（只读的已发生人生里程碑，可凭 [L编号] 用 recall 查）',
        lines,
      });
  }
  const accepted = state.consolidation?.accepted === true ? state.consolidation : undefined;
  if (accepted !== undefined) {
    const blocks = accepted.blocks;
    const lines: string[] = [];
    if (blocks.self.trim() !== '') lines.push(`我：${blocks.self.trim()}`);
    const people = blocks.people
      .filter((person) => person.learnedAt === undefined || person.learnedAt <= now)
      .map((person, index) => ({
        person,
        index,
        score: lineRelevance(
          `${person.name} ${person.id ?? ''} ${person.text}`,
          person.id === undefined ? [] : [person.id],
          person.places ?? [],
          terms,
        ),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 6)
      .filter((entry) => entry.score > 0 || blocks.people.length <= 3);
    for (const { person } of people) {
      const tag = provenanceTag(person.provenance);
      const stale = recordStaleNote(person, { now, dayLengthMs });
      lines.push(
        `人｜${person.name}${person.id === undefined ? '' : `（${person.id}）`}：${person.text}${tag === '' ? '' : ` ${tag}`}${stale === '' ? '' : ` ${stale}`}`,
      );
      if (person.guess !== undefined && person.guess.trim() !== '')
        lines.push(
          `人｜${person.name}｜猜测：${person.guess.trim()}〔来源：自己猜测〕${stale === '' ? '' : ` ${stale}`}`,
        );
    }
    const ranked = (entries: readonly string[]) =>
      entries
        .map((line, index) => ({
          line,
          index,
          score: lineRelevance(line, [], [], terms) + upcoming(line),
        }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, 6)
        .map((entry) => entry.line);
    for (const line of ranked(blocks.doors)) lines.push(`门道：${line}`);
    for (const line of ranked(blocks.worries)) lines.push(`心事：${line}`);
    if (lines.length > 0)
      sections.push({
        title: `【我整理过的记忆】（我自己的四块，按此刻相关挑出，截至 E${accepted.through}；不是镇上的记录）`,
        lines,
      });
  }
  const unconsolidated = state.jots
    .filter((jot) => jot.seq > (accepted?.throughJot ?? 0))
    .filter((jot) => jot.learnedAt === undefined || jot.learnedAt <= now)
    .map((jot) => ({
      jot,
      score:
        lineRelevance(
          `${jot.text} ${jot.when ?? ''} ${jot.about?.name ?? ''}`,
          [
            ...(jot.people ?? []),
            ...(jot.about?.kind === 'person' && jot.about.id !== undefined ? [jot.about.id] : []),
          ],
          jot.places ?? [],
          terms,
        ) + upcoming(`${jot.text} ${jot.when ?? ''}`),
    }))
    .sort((a, b) => b.jot.seq - a.jot.seq);
  const jots: Jot[] = [
    ...unconsolidated.filter((entry) => entry.score > 0).slice(0, 8),
    ...unconsolidated.slice(0, 3),
  ]
    .map((entry) => entry.jot)
    .filter((jot, index, all) => all.findIndex((other) => other.seq === jot.seq) === index)
    .sort((a, b) => a.seq - b.seq);
  if (jots.length > 0)
    sections.push({
      title: '【还没整理进四块的 remember】（我自己记下的原话，按此刻相关挑出）',
      lines: jots.map((jot) => {
        const tag = provenanceTag(jot.stance === 'guess' ? 'guess' : jot.provenance);
        const nature = jot.nature === undefined ? '' : `｜性质：${jot.nature}`;
        const related =
          jot.relatedSeqs === undefined || jot.relatedSeqs.length === 0
            ? ''
            : `｜关联：${jot.relatedSeqs.map((seq) => `[E${seq}]`).join('')}`;
        const turning = jot.turningPoint === true ? '〔转折〕' : '';
        const occurred = jot.occurredAt === undefined ? '' : `｜发生：${jot.occurredAt}`;
        const learned = jot.learnedAt === undefined ? '' : `｜得知：${jot.learnedAt}`;
        const stale = recordStaleNote(jot, { now, dayLengthMs });
        return `[J${jot.seq}]${jot.atLabel === undefined ? '' : ` ${jot.atLabel}`}：${jot.text}${nature}${related}${occurred}${learned}${turning === '' ? '' : ` ${turning}`}${tag === '' ? '' : ` ${tag}`}${stale === '' ? '' : ` ${stale}`}`;
      }),
    });
  const referenced = referencedEpisodeSeqs(state);
  const dailyIncome = dailyIncomeOf(context);
  const visible = state.episodes.filter(
    (episode) =>
      (episode.learnedAt === undefined || episode.learnedAt <= now) &&
      episodeVisible(episode, {
        now,
        dayLengthMs,
        referenced,
        ...(dailyIncome === undefined ? {} : { dailyIncome }),
      }),
  );
  const recentSeqs = new Set(
    visible
      .slice()
      .sort((a, b) => b.seq - a.seq)
      .slice(0, 4)
      .map((episode) => episode.seq),
  );
  const episodes: Episode[] = visible
    .map((episode) => ({
      episode,
      score:
        lineRelevance(
          `${episode.text} ${episode.acts.join(' ')} ${episode.people.map(nameOf).join(' ')}`,
          episode.people,
          episode.places ?? [],
          terms,
        ) +
        (recentSeqs.has(episode.seq) ? 2 : 0) +
        (episode.provenance === 'hearsay' || episode.provenance === 'guess' ? 1 : 0),
    }))
    .filter((entry) => entry.score > 0 || recentSeqs.has(entry.episode.seq))
    .sort((a, b) => b.episode.seq - a.episode.seq)
    .slice(0, 8)
    .map((entry) => entry.episode)
    .sort((a, b) => a.seq - b.seq);
  if (episodes.length > 0)
    sections.push({
      title: '【最近几次醒来】（按此刻相关挑出的经历原文，可凭 [E编号] 用 recall 查）',
      lines: episodes.map((episode) => episodeLine(episode, nameOf, { now, dayLengthMs })),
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
    const clock =
      reading.context.clock !== null && typeof reading.context.clock === 'object'
        ? (reading.context.clock as { dayLengthMs?: unknown; nowMs?: unknown })
        : undefined;
    const dayLengthMs =
      typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
        ? clock.dayLengthMs
        : 86_400_000;
    const now =
      typeof reading.context.simulationTime === 'number'
        ? reading.context.simulationTime
        : typeof clock?.nowMs === 'number'
          ? clock.nowMs
          : 0;
    return [
      ...(missed.length === 0
        ? []
        : [
            `LIVED OUTSIDE THIS CONVERSATION since your last wake here (your memory entries, as you wrote them):\n${missed
              .map((episode) => episodeLine(episode, nameOf, { now, dayLengthMs }))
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
        ...(background.signal === undefined ? {} : { signal: background.signal }),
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
