import { rmSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import {
  calmHabitAutopilotConfig,
  evaluateCalmHabitAutopilot,
  executeCalmHabitAutopilot,
  type AutopilotEvalState,
  type AutopilotRoutine,
} from './habitAutopilot';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (day: number, hour: number, minute = 0) => day * DAY + hour * HOUR + minute * 60_000;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const defaultEatHabit = (
  overrides: Partial<Extract<AutopilotRoutine['spec'], { kind: 'eat' }>> = {},
): AutopilotRoutine => ({
  id: 'h-eat',
  status: 'active',
  spec: {
    kind: 'eat',
    whenSatietyBelow: 50,
    foods: [{ commodity: '大米' }],
    quantityPerMeal: 1,
    ...overrides,
  },
});

const defaultSleepHabit = (
  overrides: Partial<Extract<AutopilotRoutine['spec'], { kind: 'sleep' }>> = {},
): AutopilotRoutine => ({
  id: 'h-sleep',
  status: 'active',
  spec: {
    kind: 'sleep',
    trigger: { at: '22:30' },
    until: '06:30',
    where: 'residence',
    travel: { mode: 'walk' },
    ...overrides,
  },
});

const defaultCommuteHabit = (
  overrides: Partial<Extract<AutopilotRoutine['spec'], { kind: 'commute-work' }>> = {},
): AutopilotRoutine => ({
  id: 'h-work',
  status: 'active',
  spec: {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '16:00',
    occupationName: '工人',
    placeId: 'factory-1',
    travel: { mode: 'walk' },
    returnHome: true,
    ...overrides,
  },
});

const defaultBuyHabit = (
  overrides: Partial<Extract<AutopilotRoutine['spec'], { kind: 'buy' }>> = {},
): AutopilotRoutine => ({
  id: 'h-buy',
  status: 'active',
  spec: {
    kind: 'buy',
    commodity: '大米',
    offerId: 'offer-rice-1',
    placeId: 'market-1',
    whenBelow: 2,
    upTo: 5,
    maxUnitPrice: 600,
    orSamePlace: true,
    travel: { mode: 'walk' },
    ...overrides,
  },
});

function makeState(
  overrides: {
    readonly actorId?: string;
    readonly now?: number;
    readonly job?: string | null;
    readonly balance?: number;
    readonly locationId?: string;
    readonly workedAt?: number;
    readonly residenceLocationId?: string;
    readonly inventory?: Record<string, number>;
    readonly satiety?: number;
    readonly energy?: number;
    readonly health?: number;
    readonly routines?: readonly AutopilotRoutine[];
    readonly unreadMessageIds?: readonly string[];
    readonly wakeReason?: string;
    readonly pendingInterrupts?: readonly {
      readonly type: string;
      readonly key: string;
      readonly urgency: 'immediate' | 'next-checkpoint';
      readonly deliverAt: number;
      readonly summary: string;
      readonly sourceIds: readonly string[];
    }[];
    readonly enterprises?: Record<string, unknown>;
    readonly restockAlerts?: Record<
      string,
      { readonly enterpriseId: string; readonly dayIndex: number }
    >;
    readonly offers?: Record<string, unknown>;
    readonly requests?: Record<string, unknown>;
    readonly proposals?: Record<string, unknown>;
    readonly seats?: Record<string, unknown>;
    readonly agreements?: Record<string, unknown>;
  } = {},
): AutopilotEvalState {
  const actorId = overrides.actorId ?? 'r1';
  const now = overrides.now ?? at(2, 8, 5);
  return {
    residents: {
      [actorId]: {
        unreadMessageIds: overrides.unreadMessageIds ?? [],
        ...(overrides.wakeReason === undefined ? {} : { wakeReason: overrides.wakeReason }),
        ...(overrides.routines === undefined ? {} : { routines: overrides.routines }),
        ...(overrides.pendingInterrupts === undefined
          ? {}
          : {
              attention: {
                pending: overrides.pendingInterrupts,
                delivered: [],
                suppressed: 0,
                deliveredToday: { day: 2, count: 0 },
                reflection: { dayFraction: 0.8 },
              },
            }),
      },
    },
    world: {
      ...(overrides.workedAt === undefined
        ? {}
        : {
            moodByAgent: {
              [actorId]: { laborBuckets: [{ at: overrides.workedAt, laborMs: 3_600_000 }] },
            },
          }),
      clock: { now },
      agents: {
        [actorId]: {
          agentId: actorId,
          balance: overrides.balance ?? 100_000,
          job: overrides.job === undefined ? '工人' : overrides.job,
          locationId: overrides.locationId ?? 'home-1',
          residenceLocationId: overrides.residenceLocationId ?? 'home-1',
          inventory: overrides.inventory ?? { 大米: 4 },
          physiology: {
            satiety: overrides.satiety ?? 80,
            energy: overrides.energy ?? 85,
            health: overrides.health ?? 95,
          },
        },
      },
      enterprises: overrides.enterprises ?? {},
      ...(overrides.restockAlerts === undefined
        ? {}
        : { enterpriseRestockAlerts: overrides.restockAlerts }),
      residentCommerce: {
        offers: overrides.offers ?? {},
        requests: overrides.requests ?? {},
        orders: {},
        deposits: {},
      },
      publicGovernance: {
        authority: {
          proposals: overrides.proposals ?? {},
          offices: { offices: [], seats: overrides.seats ?? {} },
        },
      },
      activityTimeByAgent: {},
      transitByAgent: {},
    },
    ...(overrides.agreements === undefined ? {} : { agreements: overrides.agreements }),
  } as unknown as AutopilotEvalState;
}

describe('autonomy invariant and calm zero-LLM habit execution', () => {
  const config = calmHabitAutopilotConfig({ mode: 'on' });

  /** The decision for a calm resident with these habits, last awake at `woke`. */
  const decide = (now: number, state: Parameters<typeof makeState>[0], woke = at(2, 6, 0)) => {
    const decision = evaluateCalmHabitAutopilot({
      state: makeState({ now, ...state }),
      actorId: 'r1',
      now,
      lastLlmWakeAt: woke,
      config,
    });
    if (decision.kind !== 'autopilot') throw new Error(JSON.stringify(decision));
    return decision;
  };
  const riceOnTheShelf = {
    'offer-rice-1': {
      id: 'offer-rice-1',
      active: true,
      counter: true as const,
      sellerId: 'merchant-1',
      commodity: '大米',
      placeId: 'market-1',
      unitPrice: 550,
      shelf: 10,
    },
  };

  test('a habit elsewhere first sets out, and acts once there', () => {
    const work = { routines: [defaultCommuteHabit(), defaultEatHabit(), defaultSleepHabit()] };
    expect(decide(at(2, 8, 5), work)).toMatchObject({
      habitKind: 'commute-work',
      actions: [{ capability: 'go_to', arguments: { destination: 'factory-1', mode: 'walk' } }],
    });
    expect(decide(at(2, 8, 5), { ...work, locationId: 'factory-1' })).toMatchObject({
      habitKind: 'commute-work',
      actions: [
        {
          capability: 'work_shift',
          arguments: { action: 'start', firm_id: 'factory-1', hours: 7.9 },
        },
      ],
      waitUntilMs: at(2, 16, 0),
    });

    // Whoever has been at work today and went elsewhere since is not sent back.
    const been = evaluateCalmHabitAutopilot({
      state: makeState({ now: at(2, 13, 25), ...work, workedAt: at(2, 9) }),
      actorId: 'r1',
      now: at(2, 13, 25),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(been).toMatchObject({ kind: 'wake-llm', reasons: ['no-habit-due'] });

    const shop = { inventory: { 大米: 1 }, offers: riceOnTheShelf, routines: [defaultBuyHabit()] };
    expect(decide(at(2, 17, 0), shop).actions).toEqual([
      { capability: 'go_to', arguments: { destination: 'market-1', mode: 'walk' } },
    ]);
    expect(decide(at(2, 17, 0), { ...shop, locationId: 'market-1' }).actions).toEqual([
      {
        capability: 'market_buy',
        arguments: { item_or_offer_id: 'offer-rice-1', quantity: 4, max_price_yuan: 6 },
      },
    ]);

    const night = { residenceLocationId: 'home-1', routines: [defaultSleepHabit()] };
    expect(decide(at(2, 22, 40), { ...night, locationId: 'factory-1' }).actions).toEqual([
      { capability: 'go_to', arguments: { destination: 'home-1', mode: 'walk' } },
    ]);
    expect(decide(at(2, 22, 40), { ...night, locationId: 'home-1' })).toMatchObject({
      actions: [{ capability: 'sleep_or_rest', arguments: { action: 'sleep', hours: 7.8 } }],
      waitUntilMs: at(3, 6, 0),
    });
  });

  test('who went somewhere themselves is awake there, whatever habit is due', () => {
    const arrived = (locationId: string, wasAwakeLast: boolean) =>
      evaluateCalmHabitAutopilot({
        state: makeState({ now: at(2, 12, 0), locationId, routines: [defaultCommuteHabit()] }),
        actorId: 'r1',
        now: at(2, 12, 0),
        lastLlmWakeAt: at(2, 11, 0),
        wasAwakeLast,
        wakeReason: 'body-completed:go',
        config,
      });
    expect(arrived('new-home', true)).toMatchObject({ reasons: ['arrived-on-own-errand'] });
    expect(arrived('factory-1', true).kind).toBe('autopilot');
    expect(arrived('new-home', false).kind).toBe('autopilot');
  });

  test('a hungry resident eats what they carry', () => {
    expect(
      decide(at(2, 12, 0), {
        satiety: 35,
        inventory: { 大米: 3 },
        routines: [defaultCommuteHabit(), defaultEatHabit()],
      }),
    ).toMatchObject({
      habitKind: 'eat',
      actions: [{ capability: 'eat_or_use', arguments: { item: '大米', quantity: 1 } }],
    });
  });
});

describe('life-inflection signals immediately wake full LLM brain', () => {
  const config = calmHabitAutopilotConfig({ mode: 'on' });
  const baseRoutines = [
    defaultCommuteHabit(),
    defaultEatHabit(),
    defaultSleepHabit(),
    defaultBuyHabit(),
  ];

  test('social message, pending agreement, and court case immediately wake LLM', () => {
    const social = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: baseRoutines,
        unreadMessageIds: ['msg-1'],
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(social.kind).toBe('wake-llm');
    if (social.kind === 'wake-llm') expect(social.reasons).toContain('unread-message-or-social');

    const agreement = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: baseRoutines,
        agreements: {
          openAgreements: ['A1'],
          agreements: {
            A1: { id: 'A1', status: 'open', proposerId: 'r2', counterpartyIds: ['r1'] },
          },
          openObligations: [],
          obligations: {},
          openCases: [],
          cases: {},
        },
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(agreement.kind).toBe('wake-llm');
    if (agreement.kind === 'wake-llm') expect(agreement.reasons).toContain('pending-agreement');

    const court = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: baseRoutines,
        agreements: {
          openAgreements: [],
          agreements: {},
          openObligations: [],
          obligations: {},
          openCases: ['C1'],
          cases: { C1: { id: 'C1', status: 'open', filerId: 'r2', respondentId: 'r1' } },
        },
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(court.kind).toBe('wake-llm');
    if (court.kind === 'wake-llm') expect(court.reasons).toContain('court-notice');
  });

  test('boss restock alert and unemployment/unpaid wage immediately wake LLM', () => {
    const restock = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        job: null,
        routines: baseRoutines,
        enterprises: {
          'firm-1': {
            enterpriseId: 'firm-1',
            ownerAgentId: 'r1',
            status: 'active',
            balance: 50_000,
            placeId: 'shop-1',
          },
        },
        restockAlerts: {
          a1: { enterpriseId: 'firm-1', dayIndex: 2 },
        },
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(restock.kind).toBe('wake-llm');
    if (restock.kind === 'wake-llm') expect(restock.reasons).toContain('enterprise-alert');

    const unemployed = evaluateCalmHabitAutopilot({
      state: makeState({ now: at(2, 8, 5), job: null, routines: baseRoutines }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(unemployed.kind).toBe('wake-llm');
    if (unemployed.kind === 'wake-llm')
      expect(unemployed.reasons).toContain('unemployment-or-wage');
  });

  test('low health, low cash, open election, and price above maxPriceYuan wake LLM', () => {
    const sick = evaluateCalmHabitAutopilot({
      state: makeState({ now: at(2, 8, 5), health: 72, routines: baseRoutines }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(sick.kind).toBe('wake-llm');
    if (sick.kind === 'wake-llm') expect(sick.reasons).toContain('health-low');

    const poor = evaluateCalmHabitAutopilot({
      state: makeState({ now: at(2, 8, 5), balance: 10_000, routines: baseRoutines }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(poor.kind).toBe('wake-llm');
    if (poor.kind === 'wake-llm') expect(poor.reasons).toContain('cash-low');

    const election = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: baseRoutines,
        seats: {
          mayor: {
            officeId: 'mayor',
            electionClosesAt: at(2, 20, 0),
            candidates: { r2: { statement: 'vote me' } },
            ballots: {},
          },
        },
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(election.kind).toBe('wake-llm');
    if (election.kind === 'wake-llm') expect(election.reasons).toContain('election-or-vote');

    const overCap = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 17, 0),
        inventory: { 大米: 0 },
        offers: {
          'offer-rice-1': {
            id: 'offer-rice-1',
            active: true,
            counter: true,
            sellerId: 'merchant-1',
            commodity: '大米',
            placeId: 'market-1',
            unitPrice: 950,
            shelf: 5,
          },
        },
        routines: [defaultBuyHabit({ maxUnitPrice: 600 })],
      }),
      actorId: 'r1',
      now: at(2, 17, 0),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(overCap.kind).toBe('wake-llm');
    if (overCap.kind === 'wake-llm') {
      expect(overCap.details.some((d) => d.includes('buy-habit-price-above-cap'))).toBe(true);
    }
  });

  test('executeCalmHabitAutopilot stops and signals fallback when town refuses an action', async () => {
    const decision = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        locationId: 'factory-1',
        routines: [defaultCommuteHabit()],
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(decision.kind).toBe('autopilot');
    if (decision.kind !== 'autopilot') return;
    const calls: string[] = [];
    const exec = await executeCalmHabitAutopilot({
      decision,
      invoke: (req) => {
        calls.push(req.name);
        if (req.name === 'work_shift') {
          return Promise.resolve({
            ok: false,
            error: 'workplace-closed',
            revision: 1,
            simulationTime: at(2, 8, 5),
          });
        }
        return Promise.resolve({
          ok: true,
          data: {},
          revision: 1,
          simulationTime: at(2, 8, 5),
        });
      },
    });
    expect(exec).toMatchObject({
      ok: false,
      executed: 0,
      failedCapability: 'work_shift',
      error: 'workplace-closed',
    });
    expect(calls).toEqual(['work_shift']);
  });
});
