import {
  PUBLIC_TOWN_RULE_PARAMETER_VERSION,
  type PublicProposal,
  type PublicTownRuleTerms,
} from '@aivilization/governance';
import { GATHERING_VERSION, type GatheringTerms } from '@aivilization/society';
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  TOWN_RULE_SET_VERSION,
  TOWN_RULES_VERSION,
  applyWorldEvent,
  createInitialLeisureState,
  createInitialTownRules,
  createWorldProjection,
  decideTownRuleAction,
  handleCancelGatheringCommand,
  handleJoinGatheringCommand,
  handleLeaveGatheringCommand,
  handleLinkGatheringCommand,
  handleOpenGatheringCommand,
  handlePlayGatheringCommand,
  leisureRulesOf,
  readLeisureState,
  readTownRule,
  townRuleValues,
  visibleGatheringsFor,
  writeLeisureState,
  writeTownRule,
  writeTownRulesState,
  type TownRuleSetTerms,
  type TownRulesTerms,
  type WorldEvent,
  type WorldProjection,
} from './index';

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
    initialRules: { version: 'leisure-rules-v1', mode: 'capped', maxStakeCents: 500 },
  },
};

const square = asLocationId('square');
const home = asLocationId('home');

const RULES: TownRulesTerms = {
  version: TOWN_RULES_VERSION,
  rules: [
    {
      key: 'leisure.stakes',
      label: '牌局输赢规则',
      description: '带输赢牌局的规矩',
      kind: 'record',
      defaultValue: { mode: 'capped', maxStakeCents: 500 },
      bounds: { keys: ['mode', 'maxStakeCents'] },
      changeBy: 'mayor',
    },
  ],
};

function projection(at = 1_000, withRules = true): WorldProjection {
  const place = (locationId: typeof square, kind: 'social' | 'residence') => ({
    locationId,
    name: locationId,
    kind,
    activityAffinities: ['leisure'],
    capacity: 20,
  });
  const agent = (agentId: string, locationId: typeof square) => ({
    agentId: asAgentId(agentId),
    locationId,
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: 10_000,
    residentialTier: 1,
    job: null,
    inventory: {},
  });
  let world = createWorldProjection({
    agents: [agent('a', square), agent('b', square), agent('c', home)],
    locations: [place(square, 'social'), place(home, 'residence')],
    clock: { now: at, tickDurationMs: 1_000 },
  });
  world = writeLeisureState(world, createInitialLeisureState(TERMS, at));
  if (withRules)
    world = writeTownRulesState(
      world,
      createInitialTownRules(
        [{ ruleId: 'leisure.stakes', value: { mode: 'capped', maxStakeCents: 500 } }],
        at,
      ),
    );
  return world;
}

function proposalFor(terms: unknown, expectedRevision = 1): PublicProposal {
  return {
    id: 'p1',
    revision: 1,
    authorId: 'a',
    text: '牌局规则',
    action: { kind: 'set-town-rule', expectedRevision, terms: terms as never },
    procedureRevision: 1,
    procedure: {
      electorate: ['a'],
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: false,
      minimumVotingMs: 1,
      maximumVotingMs: 10_000,
      executionWindowMs: 10_000,
      executors: 'electorate',
    },
    createdAt: 0,
    closesAt: 1,
    expiresAt: 10,
    votes: {},
    voteChanges: {},
    status: 'voting',
  };
}

const applyAll = (world: WorldProjection, events: readonly WorldEvent[]): WorldProjection =>
  events.reduce(applyWorldEvent, world);

describe('generic town rules and leisure rule reads', () => {
  test('set-town-rule validates the complete map and revision, and writes the shared sidecar', () => {
    const world = projection();
    const terms: TownRuleSetTerms = {
      version: TOWN_RULE_SET_VERSION,
      values: { 'leisure.stakes': { mode: 'banned', maxStakeCents: 0 } },
    };
    expect(decideTownRuleAction(world, proposalFor(terms), RULES)).toEqual({ accepted: true });
    expect(decideTownRuleAction(world, proposalFor(terms, 2), RULES)).toEqual({
      accepted: false,
      reason: 'public-parameter-revision-conflict',
    });
    expect(
      decideTownRuleAction(
        world,
        proposalFor({
          version: TOWN_RULE_SET_VERSION,
          values: { 'leisure.stakes': { mode: 'banned', maxStakeCents: 0, extra: 1 } },
        }),
        RULES,
      ),
    ).toEqual({
      accepted: false,
      reason: 'invalid-town-rule-value:leisure.stakes:record-unknown-key',
    });
    expect(
      decideTownRuleAction(
        world,
        proposalFor({
          version: TOWN_RULE_SET_VERSION,
          values: { 'leisure.stakes': { mode: 'banned', maxStakeCents: 0 }, other: true },
        }),
        RULES,
      ),
    ).toEqual({ accepted: false, reason: 'invalid-town-rule-set:unknown-rule:other' });
    expect(decideTownRuleAction(world, proposalFor(terms), undefined)).toEqual({
      accepted: false,
      reason: 'town-rules-not-defined',
    });

    const updated = writeTownRule(world, terms, 2_000, 'office:mayor');
    expect(readTownRule(updated, 'leisure.stakes')).toEqual({ mode: 'banned', maxStakeCents: 0 });
    expect(townRuleValues(RULES, updated)['leisure.stakes']).toEqual({
      mode: 'banned',
      maxStakeCents: 0,
    });
    expect(leisureRulesOf(updated)).toEqual({
      version: 'leisure-rules-v1',
      mode: 'banned',
      maxStakeCents: 0,
    });
    const withoutRules = projection(1_000, false);
    expect(writeTownRule(withoutRules, terms, 2_000)).toEqual(withoutRules);
  });

  test('legacy public-town-rule-v1 terms remain valid for archived journals only', () => {
    const world = projection();
    const legacy: PublicTownRuleTerms = {
      version: PUBLIC_TOWN_RULE_PARAMETER_VERSION,
      ruleId: 'leisure.stakes',
      value: { mode: 'banned', maxStakeCents: 0 },
    };
    expect(decideTownRuleAction(world, proposalFor(legacy), RULES)).toEqual({ accepted: true });
    expect(
      decideTownRuleAction(
        world,
        proposalFor({ ...legacy, ruleId: 'bad id' }),
        RULES,
      ),
    ).toEqual({ accepted: false, reason: 'invalid-public-town-rule:id' });
    const updated = writeTownRule(world, legacy, 2_000, 'office:mayor');
    expect(readTownRule(updated, 'leisure.stakes')).toEqual({ mode: 'banned', maxStakeCents: 0 });
  });

  test('missing or malformed rule values read as undefined rather than guessed policy', () => {
    const world = writeTownRulesState(
      projection(),
      createInitialTownRules([{ ruleId: 'leisure.stakes', value: { mode: 'weird' } }], 1_000),
    );
    expect(leisureRulesOf(world)).toBeUndefined();
    expect(leisureRulesOf(projection(1_000, false))).toBeUndefined();
  });
});

describe('gathering-v1 world handlers', () => {
  test('open, join, play and replay the card table result and game hours', () => {
    let world = projection(1_000);
    const open = handleOpenGatheringCommand({
      command: {
        id: 'open-1',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'a',
        payload: { title: '桥牌桌', placeId: square, game: { stakeCents: 500 } },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 1,
    });
    expect(open.status).toBe('accepted');
    if (open.status !== 'accepted') return;
    world = applyAll(world, open.events);
    const gatheringId = open.value.gathering.gatheringId;

    for (const [index, actorId] of (['a', 'b'] as const).entries()) {
      const join = handleJoinGatheringCommand({
        command: {
          id: `join-${actorId}`,
          simulationId: 'sim-1',
          issuedAt: 1_000,
          actorId,
          payload: { gatheringId },
        },
        projection: world,
        terms: TERMS,
        nextSequence: 10 + index * 2,
      });
      expect(join.status).toBe('accepted');
      if (join.status !== 'accepted') return;
      expect(join.events.map((event) => event.type)).toEqual([
        'AgentActivityTimeCommitted',
        'GatheringJoined',
      ]);
      world = applyAll(world, join.events);
      expect(world.activityTimeByAgent[actorId]?.availableAt).toBe(open.value.gathering.endsAt);
    }

    world = { ...world, clock: { ...world.clock, now: 2_000 } };
    const notAttending = handlePlayGatheringCommand({
      command: {
        id: 'play-c',
        simulationId: 'sim-1',
        issuedAt: 2_000,
        actorId: 'c',
        payload: { gatheringId },
      },
      projection: world,
      terms: TERMS,
      seed: 'seed-1',
      nextSequence: 20,
    });
    expect(notAttending).toEqual({ status: 'rejected', reason: 'gathering:not-attending' });

    const play = handlePlayGatheringCommand({
      command: {
        id: 'play-1',
        simulationId: 'sim-1',
        issuedAt: 2_000,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      terms: TERMS,
      seed: 'seed-1',
      nextSequence: 20,
    });
    expect(play.status).toBe('accepted');
    if (play.status !== 'accepted') return;
    expect(play.value.result.players).toHaveLength(2);
    expect(play.value.result.players.reduce((sum, player) => sum + player.deltaCents, 0)).toBe(0);
    world = applyAll(world, play.events);
    const leisure = readLeisureState(world);
    expect(leisure?.gatherings[gatheringId]?.status).toBe('settled');
    expect(leisure?.gameHours['a']).toBe(1);
    expect(leisure?.gameHours['b']).toBe(1);

    const again = handlePlayGatheringCommand({
      command: {
        id: 'play-2',
        simulationId: 'sim-1',
        issuedAt: 2_100,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      terms: TERMS,
      seed: 'seed-1',
      nextSequence: 30,
    });
    expect(again).toEqual({ status: 'rejected', reason: 'gathering:settled' });
  });

  test('joining reserves body time and leaving releases only that reservation', () => {
    let world = projection(1_000);
    const open = handleOpenGatheringCommand({
      command: {
        id: 'open-2',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'a',
        payload: { title: '广场舞', placeId: square, durationMs: 3_600_000 },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 1,
    });
    expect(open.status).toBe('accepted');
    if (open.status !== 'accepted') return;
    world = applyAll(world, open.events);
    const gatheringId = open.value.gathering.gatheringId;
    const join = handleJoinGatheringCommand({
      command: {
        id: 'join-a',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 2,
    });
    expect(join.status).toBe('accepted');
    if (join.status !== 'accepted') return;
    world = applyAll(world, join.events);
    world = { ...world, clock: { ...world.clock, now: 2_000 } };
    const leave = handleLeaveGatheringCommand({
      command: {
        id: 'leave-a',
        simulationId: 'sim-1',
        issuedAt: 2_000,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      nextSequence: 10,
    });
    expect(leave.status).toBe('accepted');
    if (leave.status !== 'accepted') return;
    expect(leave.events.map((event) => event.type)).toEqual([
      'ResidentParticipationEnded',
      'GatheringLeft',
    ]);
    world = applyAll(world, leave.events);
    expect(world.activityTimeByAgent['a']?.availableAt).toBe(2_000);
    expect(readLeisureState(world)?.gatherings[gatheringId]?.attendees[0]?.leftAt).toBe(2_000);
    const secondLeave = handleLeaveGatheringCommand({
      command: {
        id: 'leave-again',
        simulationId: 'sim-1',
        issuedAt: 2_100,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      nextSequence: 20,
    });
    expect(secondLeave).toEqual({ status: 'rejected', reason: 'gathering:not-attending' });
  });

  test('opening checks place, visibility and the town stake rule; visibility filters reads', () => {
    const world = projection(1_000);
    const base = {
      id: 'open-x',
      simulationId: 'sim-1',
      issuedAt: 1_000,
      actorId: 'a',
    };
    expect(
      handleOpenGatheringCommand({
        command: {
          ...base,
          payload: { title: '牌局', placeId: square, game: { stakeCents: 600 } },
        },
        projection: world,
        terms: TERMS,
        nextSequence: 1,
      }),
    ).toEqual({ status: 'rejected', reason: 'leisure:stake-above-cap' });
    expect(
      handleOpenGatheringCommand({
        command: { ...base, payload: { title: '家里', placeId: home } },
        projection: world,
        terms: TERMS,
        nextSequence: 1,
      }),
    ).toEqual({ status: 'rejected', reason: 'gathering:not-here' });
    const invited = handleOpenGatheringCommand({
      command: {
        ...base,
        payload: {
          title: '私人牌局',
          placeId: square,
          visibility: 'invited',
          inviteeIds: ['b'],
          game: { stakeCents: 100 },
        },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 1,
    });
    expect(invited.status).toBe('accepted');
    if (invited.status !== 'accepted') return;
    const next = applyAll(world, invited.events);
    expect(visibleGatheringsFor(next, 'b')).toHaveLength(1);
    expect(visibleGatheringsFor(next, 'a')).toHaveLength(1);
    expect(visibleGatheringsFor(next, 'c')).toHaveLength(0);
  });

  test('host links paid records and cancels a scheduled activity, releasing attendee time', () => {
    let world = projection(1_000);
    const open = handleOpenGatheringCommand({
      command: {
        id: 'open-3',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'a',
        payload: { title: '广场舞', placeId: square, durationMs: 3_600_000 },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 1,
    });
    expect(open.status).toBe('accepted');
    if (open.status !== 'accepted') return;
    expect(open.value.gathering.openedAt).toBe(1_000);
    expect(open.value.gathering.linkedRecords).toEqual({});
    world = applyAll(world, open.events);
    const gatheringId = open.value.gathering.gatheringId;

    const join = handleJoinGatheringCommand({
      command: {
        id: 'join-b',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'b',
        payload: { gatheringId },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 2,
    });
    expect(join.status).toBe('accepted');
    if (join.status !== 'accepted') return;
    world = applyAll(world, join.events);

    const outsiderLink = handleLinkGatheringCommand({
      command: {
        id: 'link-b',
        simulationId: 'sim-1',
        issuedAt: 1_500,
        actorId: 'b',
        payload: { gatheringId, kind: 'transfer', recordId: 'transfer-1' },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 10,
    });
    expect(outsiderLink).toEqual({ status: 'rejected', reason: 'gathering:organizer-required' });

    const link = handleLinkGatheringCommand({
      command: {
        id: 'link-a',
        simulationId: 'sim-1',
        issuedAt: 1_500,
        actorId: 'a',
        payload: { gatheringId, kind: 'transfer', recordId: 'transfer-1' },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 10,
    });
    expect(link.status).toBe('accepted');
    if (link.status !== 'accepted') return;
    expect(link.events.map((event) => event.type)).toEqual(['GatheringLinked']);
    world = applyAll(world, link.events);
    expect(readLeisureState(world)?.gatherings[gatheringId]?.linkedRecords?.['transfer-1']).toEqual(
      {
        kind: 'transfer',
        recordId: 'transfer-1',
        linkedBy: 'a',
        at: 1_500,
      },
    );
    const duplicate = handleLinkGatheringCommand({
      command: {
        id: 'link-a-again',
        simulationId: 'sim-1',
        issuedAt: 1_600,
        actorId: 'a',
        payload: { gatheringId, kind: 'transfer', recordId: 'transfer-1' },
      },
      projection: world,
      terms: TERMS,
      nextSequence: 20,
    });
    expect(duplicate).toEqual({ status: 'rejected', reason: 'gathering:already-linked' });

    world = { ...world, clock: { ...world.clock, now: 2_000 } };
    const outsiderCancel = handleCancelGatheringCommand({
      command: {
        id: 'cancel-b',
        simulationId: 'sim-1',
        issuedAt: 2_000,
        actorId: 'b',
        payload: { gatheringId },
      },
      projection: world,
      nextSequence: 30,
    });
    expect(outsiderCancel).toEqual({ status: 'rejected', reason: 'gathering:organizer-required' });
    const cancel = handleCancelGatheringCommand({
      command: {
        id: 'cancel-a',
        simulationId: 'sim-1',
        issuedAt: 2_000,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      nextSequence: 30,
    });
    expect(cancel.status).toBe('accepted');
    if (cancel.status !== 'accepted') return;
    expect(cancel.events.map((event) => event.type)).toEqual([
      'ResidentParticipationEnded',
      'GatheringCancelled',
    ]);
    world = applyAll(world, cancel.events);
    const cancelled = readLeisureState(world)?.gatherings[gatheringId];
    expect(cancelled?.status).toBe('cancelled');
    expect(cancelled?.cancelledBy).toBe('a');
    expect(cancelled?.cancelledAt).toBe(2_000);
    expect(world.activityTimeByAgent['b']?.availableAt).toBe(2_000);
    const again = handleCancelGatheringCommand({
      command: {
        id: 'cancel-a-again',
        simulationId: 'sim-1',
        issuedAt: 2_100,
        actorId: 'a',
        payload: { gatheringId },
      },
      projection: world,
      nextSequence: 40,
    });
    expect(again).toEqual({ status: 'rejected', reason: 'gathering:cancelled' });
  });
});
