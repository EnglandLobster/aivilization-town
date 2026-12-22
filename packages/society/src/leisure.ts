/**
 * Generic social activities (`gathering-v1`) and small-stake card games inside them.
 *
 * An activity is a scheduled social occasion at a real place and time: who hosts it, whether it
 * is public or by invitation, who came, and how long it occupies its attendees. A free evening
 * dance or walk is just an activity with no game. A card table is the same activity with a
 * `cards-chance-skill-v1` game rule: everyone who joins agrees to the same small stake, and when
 * the table settles, a deterministic random draw plus a little practice decides one winner and
 * the zero-sum result each player owes or receives.
 *
 * This module is pure: it validates terms, decides refusals and computes the game result. Moving
 * money or writing obligations is the owning applications' job through ordinary agreements and
 * balanced transfers, so a loss is real, a poor loser can owe, and the debt reaches the court.
 */
import { createSeededRandom, refusal } from '@aivilization/sim-core';

export const GATHERING_VERSION = 'gathering-v1' as const;
export const LEISURE_RULES_VERSION = 'leisure-rules-v1' as const;
export const CARDS_GAME_VERSION = 'cards-chance-skill-v1' as const;

export type LeisureRuleMode = 'allowed' | 'banned' | 'capped';

export type LeisureRuleTerms = {
  readonly version: typeof LEISURE_RULES_VERSION;
  readonly mode: LeisureRuleMode;
  /** The most one player may lose in one game while `mode === 'capped'`. */
  readonly maxStakeCents: number;
};

export type GatheringGameTerms = {
  readonly version: typeof CARDS_GAME_VERSION;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  /** How much of the result comes from practice versus the random draw, in [0, 0.5]. */
  readonly skillEdge: number;
  /** Hours of practice credited to each player at a settled game. */
  readonly practiceHoursPerGame: number;
  /** The rule a new town opens with; residents may change it through the town's government. */
  readonly initialRules: LeisureRuleTerms;
};

export type GatheringTerms = {
  readonly version: typeof GATHERING_VERSION;
  /** How long a free activity lasts unless another duration is named. */
  readonly defaultDurationMs: number;
  readonly minDurationMs: number;
  readonly maxDurationMs: number;
  /** People may arrive and join a little early. */
  readonly earlyJoinWindowMs: number;
  readonly maxParticipants: number;
  readonly maxInvitees: number;
  readonly game: GatheringGameTerms;
};

export type GatheringGameSpec = {
  readonly version: typeof CARDS_GAME_VERSION;
  /** What each loser pays the winner. */
  readonly stakeCents: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly skillEdge: number;
  readonly practiceHoursPerGame: number;
};

export type GatheringAttendee = {
  readonly residentId: string;
  readonly joinedAt: number;
  readonly leftAt?: number;
};

export type GatheringGamePlayerResult = {
  readonly residentId: string;
  readonly score: number;
  readonly skillHoursBefore: number;
  readonly deltaCents: number;
};

export type GatheringGameResult = {
  readonly version: typeof CARDS_GAME_VERSION;
  readonly playedAt: number;
  readonly winnerId: string;
  readonly stakeCents: number;
  readonly players: readonly GatheringGamePlayerResult[];
};

export type GatheringLinkKind = 'agreement' | 'service-order' | 'transfer' | 'other';

/** A record of what paid for the gathering (agreement, service order, transfer or other). */
export type GatheringLinkedRecord = {
  readonly kind: GatheringLinkKind;
  readonly recordId: string;
  readonly linkedBy: string;
  readonly at: number;
};

export type Gathering = {
  readonly version: typeof GATHERING_VERSION;
  readonly gatheringId: string;
  readonly hostId: string;
  readonly title: string;
  readonly placeId: string;
  readonly startsAt: number;
  readonly endsAt: number;
  readonly visibility: 'public' | 'invited';
  readonly inviteeIds?: readonly string[];
  readonly maxParticipants: number;
  readonly attendees: readonly GatheringAttendee[];
  readonly status: 'scheduled' | 'cancelled' | 'settled';
  /** When the host opened the record (optional for archived pre-link gatherings). */
  readonly openedAt?: number;
  /** Records linked by the host as having paid for the gathering; never money itself. */
  readonly linkedRecords?: Readonly<Record<string, GatheringLinkedRecord>>;
  readonly game?: GatheringGameSpec;
  readonly result?: GatheringGameResult;
  readonly cancelledAt?: number;
  readonly cancelledBy?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= 120 &&
  !/[\n\r]/u.test(value);
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isCents = (value: unknown): value is number => isWhole(value) && value >= 0;

export function assertLeisureRuleTerms(terms: LeisureRuleTerms): void {
  if (!isRecord(terms) || terms.version !== LEISURE_RULES_VERSION)
    throw new Error('leisure-rules:version');
  if (terms.mode !== 'allowed' && terms.mode !== 'banned' && terms.mode !== 'capped')
    throw new Error('leisure-rules:mode');
  if (!isCents(terms.maxStakeCents) || terms.maxStakeCents > 1_000_000)
    throw new Error('leisure-rules:max-stake');
  if (terms.mode === 'banned' && terms.maxStakeCents !== 0)
    throw new Error('leisure-rules:banned-needs-zero-stake');
  if (terms.mode === 'capped' && terms.maxStakeCents < 1)
    throw new Error('leisure-rules:capped-needs-stake');
}

export function assertGatheringTerms(terms: GatheringTerms): void {
  if (!isRecord(terms) || terms.version !== GATHERING_VERSION) throw new Error('gathering:version');
  if (
    !isWhole(terms.defaultDurationMs) ||
    terms.defaultDurationMs < 1 ||
    !isWhole(terms.minDurationMs) ||
    terms.minDurationMs < 1 ||
    !isWhole(terms.maxDurationMs) ||
    terms.maxDurationMs < terms.minDurationMs ||
    terms.defaultDurationMs < terms.minDurationMs ||
    terms.defaultDurationMs > terms.maxDurationMs
  )
    throw new Error('gathering:durations');
  if (!isWhole(terms.earlyJoinWindowMs) || terms.earlyJoinWindowMs < 0)
    throw new Error('gathering:early-window');
  if (!isWhole(terms.maxParticipants) || terms.maxParticipants < 2)
    throw new Error('gathering:max-participants');
  if (!isWhole(terms.maxInvitees) || terms.maxInvitees < 0)
    throw new Error('gathering:max-invitees');
  const game = terms.game;
  if (!isRecord(game) || game.version !== CARDS_GAME_VERSION)
    throw new Error('gathering:game-version');
  if (
    !isWhole(game.minPlayers) ||
    game.minPlayers < 2 ||
    !isWhole(game.maxPlayers) ||
    game.maxPlayers < game.minPlayers ||
    game.maxPlayers > terms.maxParticipants
  )
    throw new Error('gathering:game-players');
  if (
    typeof game.skillEdge !== 'number' ||
    !Number.isFinite(game.skillEdge) ||
    game.skillEdge < 0 ||
    game.skillEdge > 0.5
  )
    throw new Error('gathering:game-skill-edge');
  if (typeof game.practiceHoursPerGame !== 'number' || !(game.practiceHoursPerGame > 0))
    throw new Error('gathering:game-practice');
  assertLeisureRuleTerms(game.initialRules);
}

/** Why a stake cannot be played under the town's rule, or undefined when it can. */
export function leisureStakeRefusal(
  rules: LeisureRuleTerms | undefined,
  stakeCents: number,
): string | undefined {
  if (!isCents(stakeCents)) return 'leisure:stake';
  if (stakeCents === 0) return undefined;
  if (rules === undefined) return undefined;
  if (rules.mode === 'banned') return 'leisure:gambling-banned';
  if (rules.mode === 'capped' && stakeCents > rules.maxStakeCents) return 'leisure:stake-above-cap';
  return undefined;
}

const activeAttendees = (gathering: Gathering): readonly GatheringAttendee[] =>
  gathering.attendees.filter((attendee) => attendee.leftAt === undefined);

export function gatheringAttendeeIds(gathering: Gathering): readonly string[] {
  return activeAttendees(gathering).map((attendee) => attendee.residentId);
}

/** Why a resident cannot join a gathering now, or undefined when they can. */
export function gatheringJoinRefusal(
  gathering: Gathering,
  residentId: string,
  at: number,
  terms: GatheringTerms,
  rules: LeisureRuleTerms | undefined,
): string | undefined {
  if (gathering.status === 'cancelled') return refusal('gathering:cancelled');
  if (gathering.status === 'settled') return 'gathering:settled';
  if (at < gathering.startsAt - terms.earlyJoinWindowMs || at >= gathering.endsAt)
    return 'gathering:outside-window';
  if (
    gathering.visibility === 'invited' &&
    residentId !== gathering.hostId &&
    !(gathering.inviteeIds ?? []).includes(residentId)
  )
    return 'gathering:not-invited';
  if (activeAttendees(gathering).some((attendee) => attendee.residentId === residentId))
    return 'gathering:already-joined';
  if (activeAttendees(gathering).length >= gathering.maxParticipants)
    return refusal('gathering:full');
  if (gathering.game !== undefined) {
    const refused = leisureStakeRefusal(rules, gathering.game.stakeCents);
    if (refused !== undefined) return refused;
  }
  return undefined;
}

/**
 * Who plays when a card table settles, or why it cannot settle now. `presentIds` is the set of
 * active attendees physically at the place at this instant.
 */
export function gatheringPlayRefusal(
  gathering: Gathering,
  actorId: string,
  at: number,
  presentIds: readonly string[],
  rules: LeisureRuleTerms | undefined,
): { readonly refusal: string } | { readonly players: readonly string[] } {
  if (gathering.game === undefined) return { refusal: 'gathering:not-a-game' };
  if (gathering.status === 'cancelled') return { refusal: refusal('gathering:cancelled') };
  if (gathering.status === 'settled') return { refusal: 'gathering:settled' };
  if (at < gathering.startsAt) return { refusal: 'gathering:not-started' };
  const joined = gatheringAttendeeIds(gathering);
  if (!joined.includes(actorId)) return { refusal: refusal('gathering:not-attending') };
  const present = new Set(presentIds);
  if (!present.has(actorId)) return { refusal: refusal('gathering:not-here') };
  const refused = leisureStakeRefusal(rules, gathering.game.stakeCents);
  if (refused !== undefined) return { refusal: refused };
  const players = joined.filter((id) => present.has(id));
  if (players.length < gathering.game.minPlayers)
    return { refusal: 'gathering:not-enough-players' };
  if (players.length > gathering.game.maxPlayers) return { refusal: 'gathering:too-many-players' };
  return { players };
}

/**
 * Settle one card table: deterministic pseudo-random draw plus a little practice. The player with
 * the highest score wins; every other player loses one stake to them, so the deltas sum to zero.
 * A practised player (more recorded game hours) has a small, bounded edge; the random draw stays
 * the main part of the result. No cards or hands are simulated.
 */
export function settleCardsGame(input: {
  readonly gatheringId: string;
  readonly seed: string;
  readonly players: readonly { readonly residentId: string; readonly skillHours: number }[];
  readonly stakeCents: number;
  readonly skillEdge: number;
  readonly practiceHoursPerGame: number;
  readonly at: number;
}): GatheringGameResult {
  if (input.players.length < 2) throw new Error('gathering:not-enough-players');
  if (!isCents(input.stakeCents) || input.stakeCents < 1) throw new Error('gathering:stake');
  if (!(input.skillEdge >= 0 && input.skillEdge <= 0.5)) throw new Error('gathering:skill-edge');
  if (!(input.practiceHoursPerGame > 0)) throw new Error('gathering:practice');
  const scored = input.players.map((player) => {
    const rng = createSeededRandom(`${input.seed}:${input.gatheringId}:${player.residentId}`);
    const draw = rng.nextFloat();
    const practiceHours = Math.max(0, player.skillHours);
    const practiced = Math.min(1, Math.log1p(practiceHours) / Math.log1p(100));
    const score = (1 - input.skillEdge) * draw + input.skillEdge * practiced;
    return {
      residentId: player.residentId,
      score,
      skillHoursBefore: practiceHours,
    };
  });
  const ordered = [...scored].sort(
    (left, right) =>
      right.score - left.score || left.residentId.localeCompare(right.residentId, 'en'),
  );
  const winnerId = ordered[0]!.residentId;
  const players = scored.map((player) => ({
    residentId: player.residentId,
    score: player.score,
    skillHoursBefore: player.skillHoursBefore,
    deltaCents:
      player.residentId === winnerId ? input.stakeCents * (scored.length - 1) : -input.stakeCents,
  }));
  return {
    version: CARDS_GAME_VERSION,
    playedAt: input.at,
    winnerId,
    stakeCents: input.stakeCents,
    players,
  };
}

/** Whether a plain record is a structurally valid gathering (used at replay boundaries). */
export function assertGathering(gathering: Gathering): void {
  if (!isRecord(gathering) || gathering.version !== GATHERING_VERSION)
    throw new Error('gathering:record-version');
  if (
    !isName(gathering.gatheringId) ||
    !isName(gathering.hostId) ||
    !isText(gathering.title) ||
    !isName(gathering.placeId)
  )
    throw new Error('gathering:record-identity');
  if (
    !isTime(gathering.startsAt) ||
    !isTime(gathering.endsAt) ||
    gathering.endsAt <= gathering.startsAt
  )
    throw new Error('gathering:record-window');
  if (gathering.visibility !== 'public' && gathering.visibility !== 'invited')
    throw new Error('gathering:record-visibility');
  if (
    !isWhole(gathering.maxParticipants) ||
    gathering.maxParticipants < 1 ||
    !Array.isArray(gathering.attendees) ||
    !['scheduled', 'cancelled', 'settled'].includes(gathering.status)
  )
    throw new Error('gathering:record-state');
  if (gathering.openedAt !== undefined && !isTime(gathering.openedAt))
    throw new Error('gathering:record-opened-at');
  if (gathering.linkedRecords !== undefined) {
    if (!isRecord(gathering.linkedRecords)) throw new Error('gathering:record-links');
    for (const [recordId, raw] of Object.entries(gathering.linkedRecords)) {
      if (!isName(recordId) || !isRecord(raw) || !isName(raw.recordId) || raw.recordId !== recordId)
        throw new Error('gathering:record-link');
      if (
        raw.kind !== 'agreement' &&
        raw.kind !== 'service-order' &&
        raw.kind !== 'transfer' &&
        raw.kind !== 'other'
      )
        throw new Error('gathering:record-link-kind');
      if (!isName(raw.linkedBy) || !isTime(raw.at)) throw new Error('gathering:record-link');
    }
  }
  if (gathering.game !== undefined) {
    const game = gathering.game;
    if (
      !isRecord(game) ||
      game.version !== CARDS_GAME_VERSION ||
      !isCents(game.stakeCents) ||
      !isWhole(game.minPlayers) ||
      game.minPlayers < 2 ||
      !isWhole(game.maxPlayers) ||
      game.maxPlayers < game.minPlayers
    )
      throw new Error('gathering:record-game');
  }
}
