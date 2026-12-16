import { describe, expect, it } from 'vitest';
import {
  assertGathering,
  assertGatheringTerms,
  assertLeisureRuleTerms,
  gatheringJoinRefusal,
  gatheringPlayRefusal,
  leisureStakeRefusal,
  settleCardsGame,
  GATHERING_VERSION,
  LEISURE_RULES_VERSION,
  type Gathering,
  type GatheringTerms,
  type LeisureRuleTerms,
} from './leisure';

const TERMS: GatheringTerms = {
  version: GATHERING_VERSION,
  defaultDurationMs: 2 * 3_600_000,
  minDurationMs: 30 * 60_000,
  maxDurationMs: 6 * 3_600_000,
  earlyJoinWindowMs: 30 * 60_000,
  maxParticipants: 8,
  maxInvitees: 4,
  game: {
    version: 'cards-chance-skill-v1',
    minPlayers: 2,
    maxPlayers: 4,
    skillEdge: 0.15,
    practiceHoursPerGame: 1,
    initialRules: { version: LEISURE_RULES_VERSION, mode: 'capped', maxStakeCents: 500 },
  },
};

const RULES: LeisureRuleTerms = {
  version: LEISURE_RULES_VERSION,
  mode: 'capped',
  maxStakeCents: 500,
};

function gathering(over: Partial<Gathering> = {}): Gathering {
  return {
    version: GATHERING_VERSION,
    gatheringId: 'g1',
    hostId: 'host',
    title: '广场舞',
    placeId: 'square',
    startsAt: 1_000,
    endsAt: 1_000 + 2 * 3_600_000,
    visibility: 'public',
    maxParticipants: 8,
    attendees: [],
    status: 'scheduled',
    ...over,
  };
}

describe('leisure terms and rules', () => {
  it('validates terms and rule bounds', () => {
    expect(() => assertGatheringTerms(TERMS)).not.toThrow();
    expect(() => assertLeisureRuleTerms(RULES)).not.toThrow();
    expect(() =>
      assertLeisureRuleTerms({ ...RULES, mode: 'banned', maxStakeCents: 100 }),
    ).toThrow();
    expect(() => assertLeisureRuleTerms({ ...RULES, mode: 'capped', maxStakeCents: 0 })).toThrow();
  });

  it('enforces allowed / capped / banned stakes while keeping free games playable', () => {
    expect(leisureStakeRefusal(RULES, 0)).toBeUndefined();
    expect(leisureStakeRefusal(RULES, 500)).toBeUndefined();
    expect(leisureStakeRefusal(RULES, 501)).toBe('leisure:stake-above-cap');
    expect(
      leisureStakeRefusal(
        { version: LEISURE_RULES_VERSION, mode: 'banned', maxStakeCents: 0 },
        100,
      ),
    ).toBe('leisure:gambling-banned');
    expect(
      leisureStakeRefusal({ version: LEISURE_RULES_VERSION, mode: 'banned', maxStakeCents: 0 }, 0),
    ).toBeUndefined();
  });
});

describe('gathering attendance and play', () => {
  it('allows joining only inside the window, invites and capacity', () => {
    const g = gathering({ visibility: 'invited', inviteeIds: ['a'], maxParticipants: 2 });
    expect(gatheringJoinRefusal(g, 'a', 2_000, TERMS, RULES)).toBeUndefined();
    expect(gatheringJoinRefusal(g, 'b', 2_000, TERMS, RULES)).toBe('gathering:not-invited');
    expect(
      gatheringJoinRefusal(g, 'a', g.startsAt - TERMS.earlyJoinWindowMs - 1, TERMS, RULES),
    ).toBe('gathering:outside-window');
    expect(gatheringJoinRefusal(g, 'a', g.endsAt, TERMS, RULES)).toBe('gathering:outside-window');
    const full = gathering({
      maxParticipants: 2,
      attendees: [
        { residentId: 'a', joinedAt: 1_000 },
        { residentId: 'b', joinedAt: 1_000 },
      ],
    });
    expect(gatheringJoinRefusal(full, 'c', 2_000, TERMS, RULES)).toBe('gathering:full');
  });

  it('requires the actor attending, physically present, the minimum players and a legal stake', () => {
    const g = gathering({
      attendees: [
        { residentId: 'a', joinedAt: 1_000 },
        { residentId: 'b', joinedAt: 1_000 },
      ],
      game: {
        version: 'cards-chance-skill-v1',
        stakeCents: 500,
        minPlayers: 2,
        maxPlayers: 4,
        skillEdge: 0.15,
        practiceHoursPerGame: 1,
      },
    });
    expect(gatheringPlayRefusal(g, 'a', 2_000, ['a', 'b'], RULES)).toEqual({ players: ['a', 'b'] });
    expect(gatheringPlayRefusal(g, 'x', 2_000, ['a', 'b'], RULES)).toEqual({
      refusal: 'gathering:not-attending',
    });
    expect(gatheringPlayRefusal(g, 'a', 2_000, ['a'], RULES)).toEqual({
      refusal: 'gathering:not-enough-players',
    });
    expect(
      gatheringPlayRefusal(g, 'a', 2_000, ['a', 'b'], { ...RULES, maxStakeCents: 100 }),
    ).toEqual({
      refusal: 'leisure:stake-above-cap',
    });
    expect(gatheringPlayRefusal(gathering(), 'a', 2_000, ['a', 'b'], RULES)).toEqual({
      refusal: 'gathering:not-a-game',
    });
  });
});

describe('cards-chance-skill-v1 result', () => {
  it('is deterministic, zero-sum, pays the winner and records practice', () => {
    const input = {
      gatheringId: 'g1',
      seed: 'town:s1',
      players: [
        { residentId: 'a', skillHours: 0 },
        { residentId: 'b', skillHours: 10 },
        { residentId: 'c', skillHours: 0.5 },
        { residentId: 'd', skillHours: 2 },
      ],
      stakeCents: 500,
      skillEdge: 0.15,
      practiceHoursPerGame: 1,
      at: 9_999,
    };
    const first = settleCardsGame(input);
    const second = settleCardsGame(input);
    expect(second).toEqual(first);
    expect(first.players).toHaveLength(4);
    expect(first.players.reduce((sum, p) => sum + p.deltaCents, 0)).toBe(0);
    expect(first.players.find((p) => p.residentId === first.winnerId)?.deltaCents).toBe(1_500);
    expect(
      first.players
        .filter((p) => p.residentId !== first.winnerId)
        .every((p) => p.deltaCents === -500),
    ).toBe(true);
    expect(first.players.find((p) => p.residentId === 'b')?.skillHoursBefore).toBe(10);
    expect(assertGathering(gathering({ status: 'settled', result: first }))).toBeUndefined();
  });

  it('gives practised players a small edge without removing the random draw', () => {
    let practicedWins = 0;
    let unpracticedWins = 0;
    for (let index = 0; index < 400; index += 1) {
      const result = settleCardsGame({
        gatheringId: `g${index}`,
        seed: `seed-${index}`,
        players: [
          { residentId: 'new', skillHours: 0 },
          { residentId: 'old', skillHours: 100 },
        ],
        stakeCents: 100,
        skillEdge: 0.15,
        practiceHoursPerGame: 1,
        at: 1,
      });
      if (result.winnerId === 'old') practicedWins += 1;
      else unpracticedWins += 1;
    }
    expect(practicedWins).toBeGreaterThan(unpracticedWins);
    expect(unpracticedWins).toBeGreaterThan(0);
  });
});
