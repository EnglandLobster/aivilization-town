import { cutToTokens, estimateTokens } from '../brainInput/tokens';
import { provenanceTag, staleNote, type MemoryProvenance } from './provenance';

/**
 * memory-continuity-v1: a resident's working memory across wakes, the same for both model tiers
 * (a run setting, default off). It replaces the hard switch of a handoff with soft compaction, as
 * coding agents compact a long session (research and design: `specs/RESIDENT_MEMORY_CONTINUITY_V1.md`).
 *
 * - Every wake becomes one **episode** (E1, E2, …): the handoff as the resident wrote it, the acts
 *   the town accepted in that wake (with the ids it returned), the people involved, and the source
 *   ids `memory_search {"sourceId": …}` reads the original records by.
 * - Now and then the resident's own model folds the newest episodes into a **checkpoint**: their own
 *   structured account under fixed headings, each line citing an episode or a record. A fold updates
 *   the previous checkpoint from the raw episodes (never a summary of a summary only), and a fold
 *   that misses a heading is not kept: the episodes stay and the next fold tries again.
 * - A wake reads: the checkpoint, the episodes not yet folded (as written, newest first), older
 *   episodes about the people this wake involves (as written), and in the large tier the last wakes
 *   before a conversation was closed, nearly verbatim.
 *
 * Everything here is a pure function of the memory log (`memoryLog.ts`), so a replay of the log
 * reproduces the same memory byte for byte. Nothing here is a town fact: the text is the
 * resident's, the facts are the town's records.
 */
export const MEMORY_CONTINUITY_VERSION = 'memory-continuity-v1';
export const RESIDENT_MEMORY_V2_VERSION = 'resident-memory-v2';
export const RESIDENT_MEMORY_POLICIES = [
  MEMORY_CONTINUITY_VERSION,
  RESIDENT_MEMORY_V2_VERSION,
] as const;
export type ResidentMemoryPolicy = (typeof RESIDENT_MEMORY_POLICIES)[number];

export type Episode = {
  readonly type: 'episode';
  /** E<seq>, from 1, in the order the resident lived them. */
  readonly seq: number;
  readonly turnId: string;
  /** Simulation time the wake began, and the town clock's label for it where the town has one. */
  readonly at: number;
  readonly atLabel?: string;
  /** How the wake ended (`reply`, `waiting`, `step-limit`, …). */
  readonly end: string;
  /** The handoff as the resident wrote it (cut to `EPISODE_TEXT_CHARS`). */
  readonly text: string;
  /** Acts the town accepted in this wake: the function, its main arguments, the id it returned. */
  readonly acts: readonly string[];
  /** People this wake involved: those the town brought before the resident and those they addressed. */
  readonly people: readonly string[];
  /**
   * Their names as the town wrote them when the wake was lived (id → name). A later fold reads an
   * old episode without the context it was lived in; a bare id beside a name in the handoff was
   * paired by guess (round 3: "郭丽娟 (g2-r20)" for g2-r33, copied through three folds).
   */
  readonly names?: Readonly<Record<string, string>>;
  /** Source ids of this wake's records (`memory_search {"sourceId": …}`). */
  readonly sources: readonly string[];
  /** Which tier lived it. */
  readonly tier: 'continuing' | 'dossier';
  /** Deterministic weight of the wake (3 heavy, 2 medium, 1 light); v2 forgetting reads it. */
  readonly weight?: MemoryWeight;
  /** resident-memory-v2: where the handoff came from (first-hand / told / relayed / guess). */
  readonly provenance?: MemoryProvenance;
  /** resident-memory-v2: places involved in this wake, as names/ids. */
  readonly places?: readonly string[];
  /** resident-memory-v2: what kind of experience it was (promise / favor / ...). */
  readonly nature?: string;
  /** resident-memory-v2: related earlier experience seqs (E nos.). */
  readonly relatedSeqs?: readonly number[];
  /** resident-memory-v2.5: when the fact happened (defaults to `at`). */
  readonly occurredAt?: number;
  /** resident-memory-v2.5: when this resident actually learned the fact (defaults to occurredAt/at). */
  readonly learnedAt?: number;
  /** resident-memory-v2.5: a time after which the record is no longer current. */
  readonly validUntil?: number;
  /** resident-memory-v2.5: the later record that revised/superseded this one (e.g. J4). */
  readonly supersededBy?: string;
  /** resident-memory-v2.5: when the revision happened. */
  readonly revisedAt?: number;
  /** resident-memory-v2.5: a first-person turning point that consolidation must not erase. */
  readonly turningPoint?: boolean;
  /** resident-memory-v2.5: stance marker (guess is also reflected in provenance). */
  readonly stance?: MemoryStance;
};
export type MemoryStance = 'guess';
export type Checkpoint = {
  readonly type: 'checkpoint';
  /** The last episode this checkpoint folds in. */
  readonly through: number;
  readonly turnId: string;
  readonly at: number;
  readonly atLabel?: string;
  /** The resident's own text, under the fixed headings. */
  readonly text: string;
  /** Large tier: the last wakes of the conversation it closed, nearly verbatim. */
  readonly tail?: string;
  /** Citations that name neither a known episode nor an id in the material it was written from. */
  readonly unknownRefs: readonly string[];
  /** "名字（ID）" pairs the roster contradicts (`nameIdMismatches`), for the record. */
  readonly wrongNames?: readonly string[];
  readonly promptVersion: string;
};
export type JotAbout = {
  /** What the resident said the sentence is about, resolved against the roster when it can be. */
  readonly kind: 'person' | 'place' | 'agreement' | 'other';
  /** The resolved id, when the roster (or a record) names it. */
  readonly id?: string;
  /** The name as the resident wrote it, or the town's name for the id. */
  readonly name?: string;
};
/**
 * resident-memory-v2: one sentence a resident appended with `remember` during a wake. It is never
 * edited in place; a sleep consolidation folds it into the four blocks, and the original stays in
 * the log. `when` is a time or cue the resident attached ("明天 8 点", "下次见到他").
 */
export type Jot = {
  readonly type: 'jot';
  /** J<seq>, from 1, in the order the resident wrote them. */
  readonly seq: number;
  readonly turnId: string;
  readonly at: number;
  readonly atLabel?: string;
  /** The sentence, cut to `JOT_TEXT_CHARS`. */
  readonly text: string;
  readonly about?: JotAbout;
  readonly when?: string;
  /** People and places resolved from the roster/context (ids). */
  readonly people?: readonly string[];
  readonly places?: readonly string[];
  /** Deterministic weight (3 when `when` is set, else 2); v2 forgetting reads it. */
  readonly weight?: MemoryWeight;
  /** resident-memory-v2: where the remembered sentence came from. */
  readonly provenance?: MemoryProvenance;
  /** resident-memory-v2: what kind of memory it is (promise / favor / ...). */
  readonly nature?: string;
  /** resident-memory-v2: related earlier experience seqs (E nos.). */
  readonly relatedSeqs?: readonly number[];
  /** resident-memory-v2.5: when the fact happened (defaults to `at`). */
  readonly occurredAt?: number;
  /** resident-memory-v2.5: when this resident actually learned the fact (defaults to occurredAt/at). */
  readonly learnedAt?: number;
  /** resident-memory-v2.5: a time after which the record is no longer current. */
  readonly validUntil?: number;
  /** resident-memory-v2.5: explicit or natural revision of an earlier record (J#/E# or text). */
  readonly supersedes?: string;
  /** resident-memory-v2.5: the later record that revised/superseded this one (e.g. J4). */
  readonly supersededBy?: string;
  /** resident-memory-v2.5: when the revision happened. */
  readonly revisedAt?: number;
  /** resident-memory-v2.5: a first-person turning point protected from consolidation loss. */
  readonly turningPoint?: boolean;
  /** resident-memory-v2.5: stance marker (guess is also reflected in provenance). */
  readonly stance?: MemoryStance;
};

export type MemoryWeight = 1 | 2 | 3;

export type ConsolidationPersonCard = {
  /** The person's roster id, when the roster or a card header names one. */
  readonly id?: string;
  readonly name: string;
  /** My view of them, at most `CONSOLIDATION_PERSON_CHARS` characters. */
  readonly text: string;
  /** resident-memory-v2: origin of uncertain impressions (hearsay / guess). */
  readonly provenance?: MemoryProvenance;
  /** resident-memory-v2: places tied to this person. */
  readonly places?: readonly string[];
  /** resident-memory-v2: nature of the shared history / unfinished favor. */
  readonly nature?: string;
  /** resident-memory-v2: related experience seqs (E nos.). */
  readonly relatedSeqs?: readonly number[];
  /** resident-memory-v2.5: optional separate "guess" impression (shown as 猜测, never as fact). */
  readonly guess?: string;
  /** resident-memory-v2.5: temporal validity fields for a card. */
  readonly occurredAt?: number;
  readonly learnedAt?: number;
  readonly validUntil?: number;
  readonly supersededBy?: string;
  readonly revisedAt?: number;
};

/** resident-memory-v2's four blocks after one night's consolidation. */
export type ConsolidationBlocks = {
  /** 我: who I am, what I care about, my mood and long plans (<= 300 characters). */
  readonly self: string;
  /** 人: one card per person I know (each <= 150 characters). */
  readonly people: readonly ConsolidationPersonCard[];
  /** 门道: how to get things done, where it is cheap, whom to trust (<= 10 entries). */
  readonly doors: readonly string[];
  /** 心事: plans, spoken promises, things I wait for (<= 8 entries, each with its cue). */
  readonly worries: readonly string[];
};

type ConsolidationBase = {
  readonly type: 'consolidation';
  readonly turnId: string;
  readonly at: number;
  readonly atLabel?: string;
  /** The last episode and jot this attempt took in. */
  readonly through: number;
  readonly throughJot: number;
  /** The model's reply exactly as returned (kept for the observer and replay). */
  readonly raw: string;
  /** sha256 of the request text the model was given. */
  readonly requestSha256: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly unknownRefs: readonly string[];
  readonly wrongNames?: readonly string[];
  /** Number of over-limit retries made before this answer was accepted or rejected. */
  readonly retries?: number;
};

/**
 * Stable short identity and revision of one old recognition entry. Old archives have no stamps;
 * readers normalize them to sequential `我1` / `人1` / `门1` / `心1` entries at version 1, so the
 * historical bytes and interpretation stay unchanged.
 */
export type ConsolidationEntryStamp = {
  readonly id: string;
  readonly version: number;
};

export type ConsolidationEntryStamps = {
  readonly self: readonly ConsolidationEntryStamp[];
  readonly people: readonly ConsolidationEntryStamp[];
  readonly doors: readonly ConsolidationEntryStamp[];
  readonly worries: readonly ConsolidationEntryStamp[];
};

export const CONSOLIDATION_ENTRY_PREFIXES = {
  self: '我',
  people: '人',
  doors: '门',
  worries: '心',
} as const;

export type ConsolidationBlockKind = keyof typeof CONSOLIDATION_ENTRY_PREFIXES;

const stampList = (
  prefix: string,
  count: number,
  provided: readonly ConsolidationEntryStamp[] | undefined,
): ConsolidationEntryStamp[] => {
  const out: ConsolidationEntryStamp[] = [];
  const used = new Set<string>();
  const fallback = () => {
    let number = 1;
    while (used.has(`${prefix}${number}`)) number++;
    return { id: `${prefix}${number}`, version: 1 };
  };
  for (let index = 0; index < count; index++) {
    const candidate = provided?.[index];
    if (
      candidate !== undefined &&
      typeof candidate.id === 'string' &&
      candidate.id.startsWith(prefix) &&
      Number.isInteger(candidate.version) &&
      candidate.version >= 1 &&
      !used.has(candidate.id)
    ) {
      out.push({ id: candidate.id, version: candidate.version });
      used.add(candidate.id);
      continue;
    }
    const next = fallback();
    out.push(next);
    used.add(next.id);
  }
  return out;
};

/**
 * Stable short ids and versions of the four blocks. New logs store them on the accepted
 * consolidation event; old archives have none and are normalized deterministically to sequential
 * version-1 entries without rewriting the historical event.
 */
export function normalizeConsolidationEntryStamps(
  blocks: ConsolidationBlocks,
  stamps?: ConsolidationEntryStamps,
): ConsolidationEntryStamps {
  return {
    self: stampList(CONSOLIDATION_ENTRY_PREFIXES.self, blocks.self === '' ? 0 : 1, stamps?.self),
    people: stampList(CONSOLIDATION_ENTRY_PREFIXES.people, blocks.people.length, stamps?.people),
    doors: stampList(CONSOLIDATION_ENTRY_PREFIXES.doors, blocks.doors.length, stamps?.doors),
    worries: stampList(
      CONSOLIDATION_ENTRY_PREFIXES.worries,
      blocks.worries.length,
      stamps?.worries,
    ),
  };
}

export function nextConsolidationEntryId(
  kind: ConsolidationBlockKind,
  stamps: readonly ConsolidationEntryStamp[],
): string {
  const prefix = CONSOLIDATION_ENTRY_PREFIXES[kind];
  let max = 0;
  for (const stamp of stamps) {
    const match = /^([^\d]+)(\d+)$/u.exec(stamp.id);
    if (match !== null && match[1] === prefix) max = Math.max(max, Number(match[2]));
  }
  return `${prefix}${max + 1}`;
}

/**
 * One sleep consolidation in the log. An accepted one replaces the four blocks in the pure
 * projection; a rejected one keeps the old blocks and goes into the log marked `accepted: false`
 * (the raw reply and reason stay visible, and the next trigger does not fire on every wake).
 * `entryStamps` is optional so old logs keep exactly their keys.
 */
export type Consolidation =
  | (ConsolidationBase & {
      readonly accepted: true;
      readonly blocks: ConsolidationBlocks;
      readonly entryStamps?: ConsolidationEntryStamps;
    })
  | (ConsolidationBase & {
      readonly accepted: false;
      readonly reason: string;
    });

/**
 * resident-intentions-v1: four natural horizons and the states an intention may take. Several
 * intentions may conflict and coexist; nothing in the engine resolves a conflict, changes a
 * status, or scores an intention. The resident alone decides.
 */
export const RESIDENT_INTENTIONS_VERSION = 'resident-intentions-v1';
export const INTENTION_HORIZONS = ['now', 'short', 'medium', 'long'] as const;
export type IntentionHorizon = (typeof INTENTION_HORIZONS)[number];
export const INTENTION_STATUSES = ['active', 'shelved', 'achieved', 'failed', 'abandoned'] as const;
export type IntentionStatus = (typeof INTENTION_STATUSES)[number];
export type IntentionCues = {
  /** People ids or names whose presence recalls the intention. */
  readonly people?: readonly string[];
  /** A place id or name whose arrival recalls the intention. */
  readonly place?: string;
  /** Words naming an opportunity seen in this wake's menu or pending requests. */
  readonly opportunity?: string;
  /** A town time or cue phrase; a town time also sets a best-effort reminder. */
  readonly time?: string;
};
export type Intention = {
  /** I<seq>, stable for the life of the log entry. */
  readonly id: string;
  readonly seq: number;
  readonly text: string;
  readonly horizon: IntentionHorizon;
  readonly status: IntentionStatus;
  readonly cues?: IntentionCues;
  readonly createdAt: number;
  readonly updatedAt: number;
};
export type IntentionAction =
  | 'set'
  | 'revise'
  | 'shelve'
  | 'resume'
  | 'achieve'
  | 'fail'
  | 'abandon';
/** One intention change; the payload carries the whole intention after the change for replay. */
export type IntentionEvent = {
  readonly type: 'intention';
  readonly turnId: string;
  readonly at: number;
  readonly atLabel?: string;
  readonly action: IntentionAction;
  readonly intention: Intention;
};

/** resident-temperament-v1: the four natural-language temperament dimensions. */
export const RESIDENT_TEMPERAMENT_VERSION = 'resident-temperament-v1';
export const TEMPERAMENT_DIMENSIONS = ['risk', 'curiosity', 'material', 'competition'] as const;
export type TemperamentDimension = (typeof TEMPERAMENT_DIMENSIONS)[number];
/** A resident's own slow revision of one temperament phrase (natural language, no score). */
export type TemperamentChange = {
  readonly type: 'temperament';
  readonly turnId: string;
  readonly at: number;
  readonly atLabel?: string;
  readonly dimension: TemperamentDimension;
  readonly wording: string;
};

export type MemoryEvent =
  | Episode
  | Checkpoint
  | Jot
  | Consolidation
  | IntentionEvent
  | TemperamentChange;

export const CONSOLIDATION_SELF_CHARS = 300;
export const CONSOLIDATION_PERSON_CHARS = 150;
export const CONSOLIDATION_DOORS_MAX = 10;
export const CONSOLIDATION_WORRIES_MAX = 8;

export type WorkingMemory = {
  readonly checkpoint: Checkpoint | undefined;
  /** Every episode, oldest first. */
  readonly episodes: readonly Episode[];
  /** Episodes after the checkpoint, oldest first. */
  readonly pending: readonly Episode[];
  /** The seq the next episode gets. */
  readonly nextSeq: number;
  /** Every `remember` sentence in the log, oldest first. */
  readonly jots: readonly Jot[];
  /** The seq the next jot gets. */
  readonly nextJotSeq: number;
  /** The latest accepted v2 sleep consolidation (four blocks), if any. */
  readonly consolidation: Consolidation | undefined;
  /** When the latest consolidation attempt (accepted or rejected) ran, if any. */
  readonly consolidationAt: number | undefined;
  /**
   * resident-intentions-v1: current snapshot of each intention, oldest first. Absent when the log
   * has no intention events (old archives keep exactly the keys they had).
   */
  readonly intentions?: readonly Intention[];
  readonly nextIntentionSeq?: number;
  /** resident-temperament-v1: slow revisions in log order. Absent when none exist. */
  readonly temperamentChanges?: readonly TemperamentChange[];
};

type Superseded = { readonly supersededBy: string; readonly revisedAt: number };

/** Derive stale/superseded markers on old records from append-only `supersedes` links on jots. */
function applySupersessions(
  episodes: readonly Episode[],
  jots: readonly Jot[],
): { readonly episodes: readonly Episode[]; readonly jots: readonly Jot[] } {
  const episodeMarks = new Map<number, Superseded>();
  const jotMarks = new Map<number, Superseded>();
  const markEpisode = (seq: number, mark: Superseded) => {
    if (!episodeMarks.has(seq)) episodeMarks.set(seq, mark);
  };
  const markJot = (seq: number, mark: Superseded) => {
    if (!jotMarks.has(seq)) jotMarks.set(seq, mark);
  };
  for (const jot of jots) {
    const raw = jot.supersedes?.trim();
    if (raw === undefined || raw === '') continue;
    const ref = raw.replace(/^\s*\[|\]\s*$/gu, '').trim();
    const by = `J${jot.seq}`;
    const mark = { supersededBy: by, revisedAt: jot.at };
    const jRef = /^J(\d+)$/iu.exec(ref);
    if (jRef !== null) {
      const target = Number(jRef[1]);
      if (target !== jot.seq && jots.some((entry) => entry.seq === target)) {
        markJot(target, mark);
        continue;
      }
    }
    const eRef = /^E(\d+)$/iu.exec(ref);
    if (eRef !== null) {
      const target = Number(eRef[1]);
      if (episodes.some((entry) => entry.seq === target)) {
        markEpisode(target, mark);
        continue;
      }
    }
    if (ref === '') continue;
    // Natural-language correction: revise the latest earlier record whose text names the target.
    let foundJot: Jot | undefined;
    for (const entry of jots) if (entry.seq < jot.seq && entry.text.includes(ref)) foundJot = entry;
    if (foundJot !== undefined) {
      markJot(foundJot.seq, mark);
      continue;
    }
    let foundEpisode: Episode | undefined;
    for (const entry of episodes)
      if (entry.at <= jot.at && entry.text.includes(ref)) foundEpisode = entry;
    if (foundEpisode !== undefined) markEpisode(foundEpisode.seq, mark);
  }
  const nextEpisodes =
    episodeMarks.size === 0
      ? episodes
      : episodes.map((entry) => {
          const mark = episodeMarks.get(entry.seq);
          if (mark === undefined) return entry;
          return {
            ...entry,
            ...(entry.supersededBy === undefined ? { supersededBy: mark.supersededBy } : {}),
            ...(entry.revisedAt === undefined ? { revisedAt: mark.revisedAt } : {}),
          };
        });
  const nextJots =
    jotMarks.size === 0
      ? jots
      : jots.map((entry) => {
          const mark = jotMarks.get(entry.seq);
          if (mark === undefined) return entry;
          return {
            ...entry,
            ...(entry.supersededBy === undefined ? { supersededBy: mark.supersededBy } : {}),
            ...(entry.revisedAt === undefined ? { revisedAt: mark.revisedAt } : {}),
          };
        });
  return { episodes: nextEpisodes, jots: nextJots };
}

/** The moment a memory record entered the resident's subjective memory (defaults to when lived). */
export function recordLearnedAt(record: {
  readonly learnedAt?: number;
  readonly occurredAt?: number;
  readonly at?: number;
}): number | undefined {
  // A memory record enters subjective memory when it is lived/written (at) unless an explicit
  // learnedAt says the resident only heard of it later; occurredAt is when the fact happened.
  return record.learnedAt ?? record.at ?? record.occurredAt;
}

/** Whether a record may be seen/recalled at `now` (never before the resident learned it). */
export function recordVisibleAt(
  record: { readonly learnedAt?: number; readonly occurredAt?: number; readonly at?: number },
  now: number | undefined,
): boolean {
  if (now === undefined) return true;
  const learned = recordLearnedAt(record);
  return learned === undefined || learned <= now;
}

/** Compact stale annotation for a superseded/expired record, empty while current. */
export function recordStaleNote(
  record: {
    readonly supersededBy?: string;
    readonly revisedAt?: number;
    readonly validUntil?: number;
  },
  input: { readonly now?: number; readonly dayLengthMs?: number } = {},
): string {
  return staleNote({
    ...(record.supersededBy === undefined ? {} : { supersededBy: record.supersededBy }),
    ...(record.revisedAt === undefined ? {} : { revisedAt: record.revisedAt }),
    ...(record.validUntil === undefined ? {} : { validUntil: record.validUntil }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.dayLengthMs === undefined ? {} : { dayLengthMs: input.dayLengthMs }),
  });
}

/** The memory a log holds: the last checkpoint, the episodes and the jots, each turn/seq once. */
export function projectWorkingMemory(events: readonly MemoryEvent[]): WorkingMemory {
  const byTurn = new Map<string, Episode>();
  const byJot = new Map<number, Jot>();
  const intentionsById = new Map<string, Intention>();
  const temperamentChanges: TemperamentChange[] = [];
  let hasIntention = false;
  let checkpoint: Checkpoint | undefined;
  let consolidation: Consolidation | undefined;
  let consolidationAt: number | undefined;
  for (const event of events) {
    if (event.type === 'episode') {
      if (!byTurn.has(event.turnId)) byTurn.set(event.turnId, event);
    } else if (event.type === 'jot') {
      if (!byJot.has(event.seq)) byJot.set(event.seq, event);
    } else if (event.type === 'consolidation') {
      consolidationAt = event.at;
      if (event.accepted) consolidation = event;
    } else if (event.type === 'intention') {
      hasIntention = true;
      if (event.intention !== undefined && typeof event.intention.id === 'string')
        intentionsById.set(event.intention.id, event.intention);
    } else if (event.type === 'temperament') {
      temperamentChanges.push(event);
    } else if (checkpoint === undefined || event.through >= checkpoint.through) checkpoint = event;
  }
  const episodesBase = [...byTurn.values()].sort((a, b) => a.seq - b.seq);
  const jotsBase = [...byJot.values()].sort((a, b) => a.seq - b.seq);
  const { episodes, jots } = applySupersessions(episodesBase, jotsBase);
  const intentions = [...intentionsById.values()].sort((a, b) => a.seq - b.seq);
  const through = Math.max(
    checkpoint?.through ?? 0,
    consolidation?.accepted === true ? consolidation.through : 0,
  );
  return {
    checkpoint,
    episodes,
    pending: episodes.filter((episode) => episode.seq > through),
    nextSeq: (episodes.at(-1)?.seq ?? 0) + 1,
    jots,
    nextJotSeq: (jots.at(-1)?.seq ?? 0) + 1,
    consolidation,
    consolidationAt,
    ...(hasIntention
      ? {
          intentions,
          nextIntentionSeq: (intentions.at(-1)?.seq ?? 0) + 1,
        }
      : {}),
    ...(temperamentChanges.length === 0 ? {} : { temperamentChanges }),
  };
}

const plainWeight = (value: unknown): MemoryWeight | undefined =>
  value === 1 || value === 2 || value === 3 ? value : undefined;

const HEAVY_TEXT =
  /(去世|过世|死了|病逝|丧事|办丧|结婚|婚嫁|成亲|出嫁|娶妻|娶媳妇|生下|生了孩子|出生|流产|坠胎|上法庭|起诉|提告|打官司|违约|绝交|打架|被打|挨打|被开除|被辞退|被赶出|赶出家门|拒婚|退婚)/u;
const HEAVY_ACT =
  /〔(?:propose_agreement|respond_agreement|court_case|build_on_land|manage_property|manage_enterprise action=(?:found|close)|job_employment)\b/u;
const MEDIUM_TEXT =
  /(认识|头一回|第一次|送礼|礼物|随礼|帮了|帮忙|被帮|照顾|请客|拒绝|被拒|不同意|没收下|不收下|送给我|借给|借我)/u;
const MEDIUM_ACT = /〔(?:transfer_pay|bank_account|civic_governance|vote|leave_town)\b/u;
const CONFLICT_HEAVY =
  /(被打|挨打|打架|吵架|冲突|被开除|被辞退|开除|辞退|被拒婚|拒婚|退婚|绝交|被赶出|赶出)/u;

/** The resident's one-day income in 元, when the context has one. */
export function dailyIncomeOf(context: Readonly<Record<string, unknown>>): number | undefined {
  const direct = context.dailyIncome;
  if (typeof direct === 'number' && direct > 0) return direct;
  const standing = context.standing;
  if (standing !== null && typeof standing === 'object' && !Array.isArray(standing)) {
    const income = (standing as Record<string, unknown>).dailyIncome;
    if (typeof income === 'number' && income > 0) return income;
  }
  return undefined;
}

/**
 * Deterministic weight of an experience (3 heavy, 2 medium, 1 light): computed from committed acts
 * and the resident's own words, never from a model call. `remember` with `when` is heavy; an
 * ordinary `remember` is medium.
 */
export function episodeWeight(
  episode: {
    readonly acts: readonly string[];
    readonly text: string;
    readonly weight?: MemoryWeight | undefined;
    readonly sources?: readonly string[];
  },
  dailyIncome?: number,
): MemoryWeight {
  const stored = plainWeight(episode.weight);
  if (stored !== undefined) return stored;
  const text = episode.text ?? '';
  const acts = episode.acts.join(' ');
  if (HEAVY_TEXT.test(text) || HEAVY_ACT.test(acts) || CONFLICT_HEAVY.test(text)) return 3;
  if (dailyIncome !== undefined && dailyIncome > 0) {
    for (const match of acts.matchAll(/\bamount_yuan=([\d.]+)/gu)) {
      if (Number(match[1]) >= dailyIncome) return 3;
    }
  }
  if (MEDIUM_TEXT.test(text) || MEDIUM_ACT.test(acts)) return 2;
  return 1;
}

export function jotWeight(jot: {
  readonly when?: string | undefined;
  readonly weight?: MemoryWeight | undefined;
}): MemoryWeight {
  const stored = plainWeight(jot.weight);
  if (stored !== undefined) return stored;
  return jot.when === undefined ? 2 : 3;
}

/** How many simulated days each weight stays in automatic scenario retrieval (heavy never). */
export const WEIGHT_FORGET_DAYS: Readonly<Record<MemoryWeight, number | undefined>> = {
  1: 2,
  2: 14,
  3: undefined,
};

/** Episode refs the accepted memory blocks cite; cited experiences never fade. */
export function referencedEpisodeSeqs(
  memory: Pick<WorkingMemory, 'consolidation' | 'checkpoint'>,
): Set<number> {
  const text = [
    ...(memory.consolidation?.accepted === true
      ? [
          memory.consolidation.blocks.self,
          ...memory.consolidation.blocks.people.map((person) => person.text),
          ...memory.consolidation.blocks.doors,
          ...memory.consolidation.blocks.worries,
        ]
      : []),
    memory.checkpoint?.text ?? '',
  ].join('\n');
  const out = new Set<number>();
  for (const match of text.matchAll(/\[E(\d+)\]/gu)) out.add(Number(match[1]));
  return out;
}

/**
 * Whether an experience is still brought into automatic context at `now`: weight 1 fades after
 * 2 simulated days, weight 2 after 14, weight 3 never; anything the blocks cite never fades.
 * Expired episodes remain in the log and `recall` still finds them.
 */
export function episodeVisible(
  episode: Pick<Episode, 'seq' | 'at' | 'acts' | 'text' | 'weight'>,
  input: {
    readonly now: number;
    readonly dayLengthMs: number;
    readonly referenced?: ReadonlySet<number> | undefined;
    readonly dailyIncome?: number | undefined;
  },
): boolean {
  if (input.referenced?.has(episode.seq) === true) return true;
  const weight = episodeWeight(episode, input.dailyIncome);
  const days = WEIGHT_FORGET_DAYS[weight];
  if (days === undefined) return true;
  if (input.dayLengthMs <= 0) return true;
  return input.now - episode.at <= days * input.dayLengthMs;
}

export const JOT_TEXT_CHARS = 120;

/** The simulated day of a moment (0-based, the clock's Day N counts from 1). */
export function townDayOf(at: number, dayLengthMs: number): number {
  return dayLengthMs > 0 ? Math.floor(at / dayLengthMs) : 0;
}

/** Jots written on the same simulated day as `at` (oldest first). */
export function jotsOfDay(
  memory: Pick<WorkingMemory, 'jots'>,
  input: { readonly at: number; readonly dayLengthMs: number; readonly afterSeq?: number },
): readonly Jot[] {
  const day = townDayOf(input.at, input.dayLengthMs);
  return memory.jots.filter(
    (jot) => townDayOf(jot.at, input.dayLengthMs) === day && jot.seq > (input.afterSeq ?? 0),
  );
}

/** Today's unconsolidated `remember` sentences, as the dossier's 【今天记下的】 shows them. */
export function todayJotTexts(
  memory: Pick<WorkingMemory, 'jots'>,
  input: {
    readonly at: number;
    readonly dayLengthMs: number;
    readonly afterSeq?: number;
    readonly limit?: number;
  },
): readonly string[] {
  return jotsOfDay(memory, input)
    .slice(0, input.limit ?? 3)
    .map((jot) => jot.text);
}

/** Headings of a checkpoint, in order; a fold whose text lacks one is not kept. */
export const CHECKPOINT_HEADINGS = [
  '## 在做的事和打算',
  '## 欠账与说好的事',
  '## 对人的看法',
  '## 摸清的门道',
  '## 经过',
  '## 拿不准的',
] as const;
export const EPISODE_TEXT_CHARS = 2_000;

/** The budgets of one tier. */
export type MemoryBudget = {
  /** Tokens of the memory a wake reads (checkpoint, related and recent episodes). */
  readonly memoryTokens: number;
  /** Large tier: tokens of the last wakes kept nearly verbatim at a compaction. */
  readonly tailTokens: number;
  /** About how many characters a checkpoint may take (asked of the resident). */
  readonly checkpointChars: number;
  /** One episode as a wake reads it or a fold takes it in, in tokens (longer ones are cut). */
  readonly episodeTokens: number;
  /**
   * Small tier: fold once this many episodes wait, or their lines reach `foldTokens` (so the fold
   * request stays within the cold budget), or before sleep once `sleepFoldEpisodes` do.
   */
  readonly foldEpisodes: number;
  readonly foldTokens: number;
  readonly sleepFoldEpisodes: number;
};
export const LARGE_TIER_MEMORY_BUDGET: MemoryBudget = {
  memoryTokens: 6_000,
  tailTokens: 12_000,
  checkpointChars: 4_000,
  episodeTokens: 600,
  foldEpisodes: 8,
  foldTokens: 12_000,
  sleepFoldEpisodes: 3,
};

const oneLine = (text: string) => text.replace(/\s*\n+\s*/gu, ' / ').trim();
const when = (episode: { readonly at: number; readonly atLabel?: string }) =>
  episode.atLabel ?? `模拟时刻 ${episode.at}`;

const ACTS_SHOWN = 6;
const ACT_CHARS = 90;
/**
 * One episode as a line: when, what the town accepted (the record anchors, first, so a cut line
 * keeps them), the handoff as written, who was involved.
 */
export function episodeLine(
  episode: Episode,
  nameOf: (id: string) => string = (id) => id,
  input: { readonly now?: number; readonly dayLengthMs?: number } = {},
) {
  const named = (id: string) => {
    const name = episode.names?.[id];
    return name === undefined ? nameOf(id) : `${name}（${id}）`;
  };
  const acts = episode.acts
    .slice(0, ACTS_SHOWN)
    .map((act) => (act.length > ACT_CHARS ? `${act.slice(0, ACT_CHARS - 1)}…` : act));
  const more = episode.acts.length - acts.length;
  const parts = [
    `[E${episode.seq}] ${when(episode)}`,
    ...(acts.length === 0 ? [] : [`做成：${acts.join('；')}${more > 0 ? `；另 ${more} 项` : ''}`]),
    episode.text === '' ? '（没写交接）' : `我写的：${oneLine(episode.text)}`,
    ...(episode.people.length === 0 ? [] : [`牵涉：${episode.people.map(named).join('、')}`]),
    ...(episode.provenance === undefined ? [] : [provenanceTag(episode.provenance)]),
    ...(episode.nature === undefined ? [] : [`性质：${episode.nature}`]),
    ...(episode.places === undefined || episode.places.length === 0
      ? []
      : [`地点：${episode.places.join('、')}`]),
    ...(episode.relatedSeqs === undefined || episode.relatedSeqs.length === 0
      ? []
      : [`关联：${episode.relatedSeqs.map((seq) => `[E${seq}]`).join('')}`]),
    ...(episode.turningPoint === true ? ['〔转折〕'] : []),
    ...(() => {
      const note = recordStaleNote(episode, input);
      return note === '' ? [] : [note];
    })(),
  ];
  return parts.join('｜');
}

export type MemorySection = { readonly title: string; readonly lines: readonly string[] };

/**
 * The sections as text within `budget` tokens, in their order. Each first gets up to its share
 * (the checkpoint 45%, related episodes 15%, recent episodes 40%); what one leaves unused goes to
 * the recent episodes, then the checkpoint, then the related ones. A section is cut from its tail;
 * a line longer than `lineTokens` is cut.
 */
export function memoryText(
  input: readonly MemorySection[],
  budget: number,
  lineTokens = 400,
): string {
  const sections = input.map((section) => ({
    title: section.title,
    lines: section.lines.map((line) => cutToTokens(line, lineTokens)),
  }));
  const kind = (title: string) =>
    title.startsWith('【我整理过的记忆】') ? 0 : title.startsWith('【和这次') ? 1 : 2;
  const SHARE = [0.45, 0.15, 0.4];
  const costs = sections.map((section) => section.lines.map((line) => estimateTokens(line) + 1));
  const base = sections.map((section) => estimateTokens(section.title) + 1);
  const taken = sections.map(() => 0);
  const grant = (index: number, cap: number) => {
    let used = taken[index] === 0 ? base[index]! : 0;
    for (const cost of costs[index]!.slice(taken[index])) {
      if (used + cost > cap) break;
      used += cost;
      taken[index]!++;
    }
    return taken[index] === 0 ? 0 : used;
  };
  let left = budget;
  for (const [index, section] of sections.entries())
    left -= grant(index, Math.floor(budget * SHARE[kind(section.title)]!));
  for (const wanted of [2, 0, 1])
    for (const [index, section] of sections.entries())
      if (kind(section.title) === wanted && left > 0) left -= grant(index, left);
  return sections
    .flatMap((section, index) =>
      taken[index] === 0
        ? []
        : [
            [
              section.title,
              ...section.lines.slice(0, taken[index]),
              ...(taken[index]! < section.lines.length
                ? [`（这一栏另有 ${section.lines.length - taken[index]!} 行没放下）`]
                : []),
            ].join('\n'),
          ],
    )
    .join('\n\n');
}

/** A resident id as the towns write them: g2-r07, ctv2-r114, bl:ctv2-r052. */
const PERSON_ID = String.raw`[a-z][a-z0-9:]*(?:-[a-z0-9]+)*-r\d+`;
const NAME_THEN_ID = new RegExp(
  String.raw`(\p{Script=Han}{2,6})\s*[（(]\s*(${PERSON_ID})\s*[）)]`,
  'gu',
);
const ID_THEN_NAME = new RegExp(
  String.raw`(?<![a-z0-9:-])(${PERSON_ID})\s*[：:]?\s*(\p{Script=Han}{2,6})`,
  'gu',
);

/** The "名字（ID）" pairs a text writes, as written (the name may carry words before it). */
export function namedPairs(text: string): { readonly name: string; readonly id: string }[] {
  return [...text.matchAll(NAME_THEN_ID)].map((m) => ({ name: m[1]!, id: m[2]! }));
}

/** Everyone the memory's episodes name, id → name as the town wrote it (the latest wins). */
export function rosterOf(
  memory: Pick<WorkingMemory, 'episodes'>,
  more: ReadonlyMap<string, string> = new Map(),
): Map<string, string> {
  const roster = new Map<string, string>();
  for (const episode of memory.episodes)
    for (const [id, name] of Object.entries(episode.names ?? {})) roster.set(id, name);
  for (const [id, name] of more) if (name !== id && name !== '') roster.set(id, name);
  return roster;
}

/**
 * The name/ID pairs in a text that the roster contradicts: "郭丽娟（g2-r20）" where g2-r20 is someone
 * else and 郭丽娟 is on the roster under another id. A name the roster does not know is not judged.
 */
export function nameIdMismatches(text: string, roster: ReadonlyMap<string, string>): string[] {
  const idOf = new Map<string, string>();
  for (const [id, name] of roster) if (!idOf.has(name)) idOf.set(name, id);
  const names = [...idOf.keys()].sort((a, b) => b.length - a.length);
  const out = new Set<string>();
  const judge = (id: string, fits: (name: string) => boolean) => {
    const name = names.find(fits);
    const real = roster.get(id);
    if (name === undefined || real === undefined || real === name) return;
    out.add(`${name}（${id}）：${id} 是 ${real}，${name} 是 ${idOf.get(name)}`);
  };
  for (const m of text.matchAll(NAME_THEN_ID)) judge(m[2]!, (name) => m[1]!.endsWith(name));
  for (const m of text.matchAll(ID_THEN_NAME)) judge(m[1]!, (name) => m[2]!.startsWith(name));
  return [...out];
}
