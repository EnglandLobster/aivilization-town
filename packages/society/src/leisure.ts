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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);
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
