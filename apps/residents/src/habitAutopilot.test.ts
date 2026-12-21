import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import {
  CALM_HABIT_AUTOPILOT_ENV,
  CalmHabitAutopilotTracker,
  calmHabitAutopilotConfig,
  evaluateCalmHabitAutopilot,
  executeCalmHabitAutopilot,
  parseCalmHabitAutopilotMode,
  resolveCalmHabitAutopilotConfig,
  type AutopilotEvalState,
  type AutopilotRoutine,
} from './habitAutopilot';
import { runResidentOpportunities } from './opportunityRunner';
import {
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE,
  RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG,
  residentAgentStaticPrompt,
} from './residentAgentPrompt';
import {
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_TOOL_SET,
} from './residentAgentTools';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (day: number, hour: number, minute = 0) => day * DAY + hour * HOUR + minute * 60_000;
const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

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
    foods: [{ commodity: '大米', from: 'inventory' }],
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
    readonly publicCourtCases?: Record<string, unknown>;
    readonly agreements?: Record<string, unknown>;
    readonly w4Banking?: { readonly banks: Record<string, unknown> };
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
      publicCourts: { cases: overrides.publicCourtCases ?? {} },
      ...(overrides.w4Banking === undefined ? {} : { w4Banking: overrides.w4Banking }),
      activityTimeByAgent: {},
      transitByAgent: {},
    },
    ...(overrides.agreements === undefined ? {} : { agreements: overrides.agreements }),
  } as unknown as AutopilotEvalState;
}

describe('calm habit autopilot configuration', () => {
  test('defaults to on in free mode and off elsewhere; honors CLI flag over env', () => {
    expect(resolveCalmHabitAutopilotConfig({ runMode: 'free', env: undefined }).mode).toBe('on');
    expect(resolveCalmHabitAutopilotConfig({ runMode: 'verification', env: undefined }).mode).toBe(
      'off',
    );
    expect(
      resolveCalmHabitAutopilotConfig({
        runMode: 'free',
        env: 'off',
      }).mode,
    ).toBe('off');
    expect(
      resolveCalmHabitAutopilotConfig({
        runMode: 'free',
        flag: 'on',
        env: 'off',
      }).mode,
    ).toBe('on');
    expect(parseCalmHabitAutopilotMode('false', 'on')).toBe('off');
    expect(parseCalmHabitAutopilotMode('true', 'off')).toBe('on');
    expect(CALM_HABIT_AUTOPILOT_ENV).toBe('AIVILIZATION_CALM_HABIT_AUTOPILOT');
    expect(() => parseCalmHabitAutopilotMode('maybe', 'on')).toThrow('invalid-calm-autopilot:mode');
    expect(() =>
      resolveCalmHabitAutopilotConfig({ runMode: 'free', reviewHoursFlag: '0' }),
    ).toThrow('invalid-calm-autopilot:reviewHours');
  });
});

describe('autonomy invariant and calm zero-LLM habit execution', () => {
  const config = calmHabitAutopilotConfig({ mode: 'on' });

  test('resident without active habits ALWAYS wakes full LLM brain (zero forced scripts)', () => {
    const decision = evaluateCalmHabitAutopilot({
      state: makeState({ routines: [] }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(decision.kind).toBe('wake-llm');
    if (decision.kind === 'wake-llm') {
      expect(decision.reasons).toContain('first-wake-or-no-habit');
    }
  });

  test('first wake without prior LLM reflection always wakes full LLM brain', () => {
    const decision = evaluateCalmHabitAutopilot({
      state: makeState({
        routines: [defaultCommuteHabit(), defaultEatHabit(), defaultSleepHabit()],
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: undefined,
      config,
    });
    expect(decision.kind).toBe('wake-llm');
    if (decision.kind === 'wake-llm') {
      expect(decision.reasons).toContain('first-wake-or-no-habit');
    }
  });

  test('calm employed resident executes commute-work, eat, buy, and overnight sleep with 0 LLM calls', () => {
    const commuteDecision = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: [defaultCommuteHabit(), defaultEatHabit(), defaultSleepHabit()],
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(commuteDecision.kind).toBe('autopilot');
    if (commuteDecision.kind === 'autopilot') {
      expect(commuteDecision.habitKind).toBe('commute-work');
      expect(commuteDecision.actions).toEqual([
        { capability: 'ai.go', arguments: { to: 'factory-1', how: 'walk' } },
        {
          capability: 'ai.live',
          arguments: { act: 'work', target: '工人', quantity: 7.9, place: 'factory-1' },
        },
      ]);
      expect(commuteDecision.waitUntilMs).toBe(at(2, 16, 0));
    }

    const eatDecision = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 12, 0),
        satiety: 35,
        inventory: { 大米: 3 },
        routines: [defaultCommuteHabit(), defaultEatHabit(), defaultSleepHabit()],
      }),
      actorId: 'r1',
      now: at(2, 12, 0),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(eatDecision.kind).toBe('autopilot');
    if (eatDecision.kind === 'autopilot') {
      expect(eatDecision.habitKind).toBe('eat');
      expect(eatDecision.actions).toEqual([
        { capability: 'ai.live', arguments: { act: 'eat', target: '大米', quantity: 1 } },
      ]);
    }

    const buyDecision = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 17, 0),
        satiety: 80,
        inventory: { 大米: 1 },
        offers: {
          'offer-rice-1': {
            id: 'offer-rice-1',
            active: true,
            counter: true,
            sellerId: 'merchant-1',
            commodity: '大米',
            placeId: 'market-1',
            unitPrice: 550,
            shelf: 10,
          },
        },
        routines: [defaultBuyHabit()],
      }),
      actorId: 'r1',
      now: at(2, 17, 0),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(buyDecision.kind).toBe('autopilot');
    if (buyDecision.kind === 'autopilot') {
      expect(buyDecision.habitKind).toBe('buy');
      expect(buyDecision.actions).toEqual([
        { capability: 'ai.go', arguments: { to: 'market-1', how: 'walk' } },
        {
          capability: 'ai.trade',
          arguments: {
            act: 'buy',
            item: 'offer-rice-1',
            quantity: 4,
            priceYuan: 6,
            place: 'market-1',
          },
        },
      ]);
    }

    const sleepDecision = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 22, 40),
        locationId: 'factory-1',
        residenceLocationId: 'home-1',
        routines: [defaultSleepHabit()],
      }),
      actorId: 'r1',
      now: at(2, 22, 40),
      lastLlmWakeAt: at(2, 18, 0),
      config,
    });
    expect(sleepDecision.kind).toBe('autopilot');
    if (sleepDecision.kind === 'autopilot') {
      expect(sleepDecision.habitKind).toBe('sleep');
      expect(sleepDecision.actions[0]).toEqual({
        capability: 'ai.go',
        arguments: { to: 'home-1', how: 'walk' },
      });
      expect(sleepDecision.actions[1]).toEqual({
        capability: 'ai.live',
        arguments: { act: 'sleep', quantity: 7.8 },
      });
      expect(sleepDecision.waitUntilMs).toBe(at(3, 6, 30));
    }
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

  test('24h daily review window forces LLM wakeup even on a calm day', () => {
    const decision = evaluateCalmHabitAutopilot({
      state: makeState({ now: at(3, 8, 5), routines: baseRoutines }),
      actorId: 'r1',
      now: at(3, 8, 5),
      lastLlmWakeAt: at(2, 8, 0),
      config,
    });
    expect(decision.kind).toBe('wake-llm');
    if (decision.kind === 'wake-llm') expect(decision.reasons).toContain('daily-review-due');
  });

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
            A1: { id: 'A1', status: 'open', proposerId: 'r2', counterpartyId: 'r1' },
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
        publicCourtCases: {
          c1: { id: 'c1', status: 'pending', filerId: 'r2', respondentId: 'r1' },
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

  test('low health, low cash, maturing commercial loan, open election, and price above maxPriceYuan wake LLM', () => {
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

    const loanDue = evaluateCalmHabitAutopilot({
      state: makeState({
        now: at(2, 8, 5),
        routines: baseRoutines,
        w4Banking: {
          banks: {
            b1: {
              ledger: {
                loans: {
                  l1: {
                    loanId: 'l1',
                    borrowerId: 'r1',
                    outstandingCents: 50_000,
                    maturesAt: at(2, 18, 0),
                  },
                },
              },
            },
          },
        },
      }),
      actorId: 'r1',
      now: at(2, 8, 5),
      lastLlmWakeAt: at(2, 6, 0),
      config,
    });
    expect(loanDue.kind).toBe('wake-llm');
    if (loanDue.kind === 'wake-llm') expect(loanDue.reasons).toContain('upcoming-bill');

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
        if (req.name === 'ai.live') {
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
      executed: 1,
      failedCapability: 'ai.live',
      error: 'workplace-closed',
    });
    expect(calls).toEqual(['ai.go', 'ai.live']);
  });
});

describe('opportunityRunner integration and prefix hash invariance', () => {
  test('runner bypasses LLM driver on calm habit turn and tracks savedLlmWakeRatio', async () => {
    const root = mkdtempSync(join(tmpdir(), 'habit-autopilot-runner-'));
    roots.push(root);
    const manifest = createOpenSocietyManifest({
      count: 1,
      seed: 'habit-autopilot-runner',
      simulationId: 'habit-autopilot-runner',
      wakeGrid: true,
    });
    const runtime = new OpenSocietyRuntime(root, manifest);
    const actorId = manifest.residents[0]!.id;
    try {
      const tracker = new CalmHabitAutopilotTracker(calmHabitAutopilotConfig({ mode: 'on' }));
      // Pretend this resident already had their morning LLM wake and set an active eat habit.
      const now = runtime.state.world.clock.now;
      tracker.recordLlmWake(actorId, now - HOUR, ['first-wake-or-no-habit']);
      const mutableState = runtime.state as unknown as {
        residents: Record<string, { routines?: AutopilotRoutine[]; wakeReason?: string }>;
        world: {
          agents: Record<
            string,
            {
              balance: number;
              job: string | null;
              inventory: Record<string, number>;
              physiology: { satiety: number; energy: number; health: number };
            }
          >;
        };
      };
      mutableState.residents[actorId]!.routines = [
        defaultEatHabit({
          whenSatietyBelow: 90,
          foods: [{ commodity: 'Apple', from: 'inventory' }],
        }),
      ];
      mutableState.residents[actorId]!.wakeReason = 'free-time';
      mutableState.world.agents[actorId]!.balance = 100_000;
      mutableState.world.agents[actorId]!.job = '工人';
      mutableState.world.agents[actorId]!.inventory = { Apple: 5 };
      mutableState.world.agents[actorId]!.physiology = { satiety: 40, energy: 90, health: 95 };

      let llmCalls = 0;
      const events: { autopilot?: true; requeued?: boolean }[] = [];
      const res = await runResidentOpportunities({
        runtime,
        endpoint: 'http://127.0.0.1:1',
        token: () => 'unused',
        directory: (id) => join(root, 'driver', id),
        concurrency: 1,
        limit: { turns: 1 },
        timeoutMs: 30_000,
        failure: {
          kind: 'hand-back',
          outage: { backoffBaseMs: 1_000, maxBackoffMs: 1_000, maxOutageMs: 60_000 },
        },
        calmHabitAutopilotTracker: tracker,
        onEvent: (event) => {
          if (event.kind === 'finished') {
            events.push({
              ...(event.autopilot ? { autopilot: true as const } : {}),
              requeued: event.requeued,
            });
          }
        },
        createDriver: () => ({
          id: 'stub-llm',
          run() {
            llmCalls += 1;
            return Promise.resolve({ status: 'completed' as const, summary: 'llm-acted' });
          },
        }),
      });

      expect(res.status).toBe('limit-reached');
      expect(llmCalls).toBe(0);
      expect(events).toEqual([{ autopilot: true, requeued: false }]);
      expect(res.calmAutopilot).toMatchObject({
        mode: 'on',
        totalOpportunities: 2,
        llmBrainWakes: 1,
        calmAutopilotTurns: 1,
        autopilotFallbacksToLlm: 0,
        savedLlmWakeRatio: 0.5,
      });
    } finally {
      runtime.close();
    }
  });

  test('runner falls back seamlessly to LLM brain when calm autopilot action is refused', async () => {
    const root = mkdtempSync(join(tmpdir(), 'habit-autopilot-fallback-'));
    roots.push(root);
    const manifest = createOpenSocietyManifest({
      count: 1,
      seed: 'habit-autopilot-fallback',
      simulationId: 'habit-autopilot-fallback',
      wakeGrid: true,
    });
    const runtime = new OpenSocietyRuntime(root, manifest);
    const actorId = manifest.residents[0]!.id;
    try {
      const tracker = new CalmHabitAutopilotTracker(calmHabitAutopilotConfig({ mode: 'on' }));
      const now = runtime.state.world.clock.now;
      tracker.recordLlmWake(actorId, now - HOUR, ['first-wake-or-no-habit']);
      const mutableState = runtime.state as unknown as {
        residents: Record<string, { routines?: AutopilotRoutine[]; wakeReason?: string }>;
        world: {
          agents: Record<
            string,
            {
              balance: number;
              job: string | null;
              inventory: Record<string, number>;
              physiology: { satiety: number; energy: number; health: number };
            }
          >;
        };
      };
      // Unknown commodity 'NotAFood' triggers refusal in world.eat -> seamless LLM fallback.
      mutableState.residents[actorId]!.routines = [
        defaultEatHabit({
          whenSatietyBelow: 90,
          foods: [{ commodity: 'NotAFood', from: 'inventory' }],
        }),
      ];
      mutableState.residents[actorId]!.wakeReason = 'free-time';
      mutableState.world.agents[actorId]!.balance = 100_000;
      mutableState.world.agents[actorId]!.job = '工人';
      mutableState.world.agents[actorId]!.inventory = { NotAFood: 2 };
      mutableState.world.agents[actorId]!.physiology = { satiety: 40, energy: 90, health: 95 };

      let llmCalls = 0;
      const res = await runResidentOpportunities({
        runtime,
        endpoint: 'http://127.0.0.1:1',
        token: () => 'unused',
        directory: (id) => join(root, 'driver', id),
        concurrency: 1,
        limit: { turns: 1 },
        timeoutMs: 30_000,
        failure: {
          kind: 'hand-back',
          outage: { backoffBaseMs: 1_000, maxBackoffMs: 1_000, maxOutageMs: 60_000 },
        },
        calmHabitAutopilotTracker: tracker,
        createDriver: () => ({
          id: 'stub-llm-fallback',
          run() {
            llmCalls += 1;
            return Promise.resolve({
              status: 'completed' as const,
              summary: 'llm-handled-refusal',
            });
          },
        }),
      });

      expect(res.status).toBe('limit-reached');
      expect(llmCalls).toBe(1);
      expect(res.calmAutopilot).toMatchObject({
        mode: 'on',
        totalOpportunities: 2,
        llmBrainWakes: 2,
        calmAutopilotTurns: 0,
        autopilotFallbacksToLlm: 1,
        savedLlmWakeRatio: 0,
      });
    } finally {
      runtime.close();
    }
  });

  test('same open election or proposal wakes LLM once, then abstention allows calm autopilot until a new ballot opens', () => {
    const config = calmHabitAutopilotConfig({ mode: 'on' });
    const tracker = new CalmHabitAutopilotTracker(config);
    const now = 10 * HOUR;
    const baseState = makeState({
      actorId: 'r-1',
      now,
      balance: 200_000,
      job: '工人',
      satiety: 40,
      energy: 90,
      health: 95,
      inventory: { 大米: 3 },
      routines: [defaultEatHabit({ whenSatietyBelow: 80 })],
      wakeReason: 'free-time',
    });
    const withElection = (proposals: Record<string, unknown>, seats: Record<string, unknown>) =>
      ({
        ...baseState,
        world: {
          ...baseState.world,
          publicGovernance: {
            authority: {
              proposals,
              offices: { seats },
            },
          },
        },
      }) as unknown as AutopilotEvalState;

    const stateElection1 = withElection(
      {},
      {
        mayor: {
          electionClosesAt: now + 24 * HOUR,
          candidates: { 'r-2': {} },
          ballots: {},
        },
      },
    );

    // Seed prior LLM wake so `first-wake-or-no-habit` is cleared.
    tracker.recordLlmWake('r-1', now - HOUR, ['first-wake-or-no-habit']);

    // 1. First time seeing election `mayor` -> MUST wake LLM brain once.
    const first = tracker.evaluate({
      state: stateElection1,
      actorId: 'r-1',
      now,
      wakeReason: 'free-time',
    });
    expect(first.kind).toBe('wake-llm');
    if (first.kind === 'wake-llm') {
      expect(first.reasons).toContain('election-or-vote');
      expect(first.openBallotIds).toEqual([`election:mayor:${now + 24 * HOUR}`]);
    }
    tracker.recordLlmWake(
      'r-1',
      now,
      first.kind === 'wake-llm' ? first.reasons : ['election-or-vote'],
    );

    // 2. Resident abstained; same election still open 1h later -> calm autopilot runs!
    const second = tracker.evaluate({
      state: stateElection1,
      actorId: 'r-1',
      now: now + HOUR,
      wakeReason: 'free-time',
    });
    expect(second.kind).toBe('autopilot');
    if (second.kind === 'autopilot') {
      expect(second.habitKind).toBe('eat');
    }

    // 3. Stale `governance-vote` wakeReason while only seen ballots exist -> still autopilot.
    const staleWake = tracker.evaluate({
      state: stateElection1,
      actorId: 'r-1',
      now: now + 2 * HOUR,
      wakeReason: 'interrupt:governance-vote',
    });
    expect(staleWake.kind).toBe('autopilot');

    // 4. A brand-new proposal opens -> MUST wake LLM brain again!
    const stateWithNewProposal = withElection(
      {
        'prop-2': {
          id: 'prop-2',
          status: 'voting',
          closesAt: now + 48 * HOUR,
          votes: {},
        },
      },
      {
        mayor: {
          electionClosesAt: now + 24 * HOUR,
          candidates: { 'r-2': {} },
          ballots: {},
        },
      },
    );
    const third = tracker.evaluate({
      state: stateWithNewProposal,
      actorId: 'r-1',
      now: now + 3 * HOUR,
      wakeReason: 'free-time',
    });
    expect(third.kind).toBe('wake-llm');
    if (third.kind === 'wake-llm') {
      expect(third.reasons).toContain('election-or-vote');
      expect(third.openBallotIds).toContain('proposal:prop-2');
    }
  });

  test('Item 152: lr42/lr44 false-positive vetoes cleared while real inflections still wake LLM', () => {
    const config = calmHabitAutopilotConfig({ mode: 'on' });
    const now = 6 * DAY + 10 * HOUR;

    const makeCalmState = (overrides: {
      readonly unreadMessageIds?: readonly string[];
      readonly messages?: Readonly<Record<string, unknown>>;
      readonly pending?: readonly Record<string, unknown>[];
      readonly seats?: Readonly<Record<string, unknown>>;
      readonly restockAlerts?: Readonly<Record<string, unknown>>;
      readonly outworkByAgent?: Readonly<Record<string, unknown>>;
      readonly lifeStage?: string;
      readonly job?: string | null;
      readonly ownEnterprise?: boolean;
      readonly shelf?: number;
      readonly displayName?: string;
    }) => {
      const enterprises = overrides.ownEnterprise
        ? {
            'ent-1': {
              enterpriseId: 'ent-1',
              ownerAgentId: 'r-1',
              placeId: 'shop-1',
              status: 'active',
              balance: 5_000_000,
              operatingPolicy: { cashReserveCents: 1_000_000 },
            },
          }
        : {};
      const offers =
        overrides.shelf === undefined
          ? {}
          : {
              'off-1': {
                id: 'off-1',
                active: true,
                counter: true,
                sellerId: 'r-1',
                sellerAccount: { kind: 'enterprise', id: 'ent-1' },
                placeId: 'shop-1',
                commodity: '大米',
                shelf: overrides.shelf,
                unitPrice: 500,
              },
            };
      return {
        residents: {
          'r-1': {
            actorId: 'r-1',
            unreadMessageIds: overrides.unreadMessageIds ?? [],
            attention: { pending: overrides.pending ?? [] },
            routines: [
              {
                id: 'eat-1',
                status: 'active',
                spec: {
                  kind: 'eat',
                  whenSatietyBelow: 80,
                  foods: [{ commodity: '馒头', from: 'inventory' }],
                  quantityPerMeal: 1,
                },
              },
            ],
          },
        },
        arrivedResidents:
          overrides.displayName === undefined
            ? undefined
            : { 'r-1': { displayName: overrides.displayName } },
        information:
          overrides.messages === undefined ? undefined : { messages: overrides.messages },
        world: {
          agents: {
            'r-1': {
              agentId: 'r-1',
              locationId: 'home-1',
              residenceLocationId: 'home-1',
              balance: 50_000,
              job: overrides.job === undefined ? 'Clerk' : overrides.job,
              ...(overrides.lifeStage === undefined ? {} : { lifeStage: overrides.lifeStage }),
              inventory: { 馒头: 3 },
              physiology: { energy: 80, satiety: 40, health: 95 },
            },
          },
          enterprises,
          activityTimeByAgent: {},
          residentCommerce: { offers, requests: {} },
          publicCourts: { cases: {} },
          publicGovernance: {
            authority: {
              proposals: {},
              offices: { seats: overrides.seats ?? {} },
            },
          },
          ...(overrides.restockAlerts === undefined
            ? {}
            : { enterpriseRestockAlerts: overrides.restockAlerts }),
          ...(overrides.outworkByAgent === undefined
            ? {}
            : { outworkByAgent: overrides.outworkByAgent }),
        },
      } as unknown as AutopilotEvalState;
    };

    // 1. Calm employed habit-holder with:
    //    - wakeReason = 'free-activity' (exact lr44 scheduler value!)
    //    - already-voted open election + stale closed governance-vote pending signal
    //    - stale (3h ago), budgetSuppressed, and ambient broadcast in-person signals
    //    - already-read addressed message + future deliverAt social signal
    //    - healthy cash-reserve restock alert from yesterday
    //    -> MUST fire calmAutopilot with 0 LLM wakes!
    const calmDecision = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        ownEnterprise: true,
        shelf: 10,
        displayName: '王海燕',
        messages: {
          'msg-read': { id: 'msg-read', senderId: 'r-2', recipientId: 'r-1', content: 'hi' },
          'msg-pub': { id: 'msg-pub', senderId: 'r-3', channel: 'public', content: 'notice' },
        },
        unreadMessageIds: ['msg-pub'],
        seats: {
          mayor: {
            electionClosesAt: now + 48 * HOUR,
            candidates: { 'r-2': {} },
            ballots: { 'r-1': 'r-2' }, // already voted!
          },
        },
        pending: [
          {
            type: 'governance-vote',
            key: 'election:judge:259200000',
            deliverAt: now - 48 * HOUR,
            detectedAt: now - 48 * HOUR,
          },
          {
            type: 'governance-vote',
            key: `election:mayor:${now + 48 * HOUR}`,
            deliverAt: now - HOUR,
            detectedAt: now - HOUR,
          },
          {
            type: 'in-person',
            key: 'speaker:r-2:old',
            deliverAt: now - 4 * HOUR,
            detectedAt: now - 4 * HOUR,
            summary: 'r-2 said to you: 王海燕在吗',
          },
          {
            type: 'in-person',
            key: 'speaker:r-3:sup',
            deliverAt: now,
            detectedAt: now,
            budgetSuppressed: true,
            summary: 'r-3 said to you: 王海燕',
          },
          {
            type: 'in-person',
            key: 'speaker:r-4:amb',
            deliverAt: now,
            detectedAt: now,
            summary: 'r-4 said to you: 各位，我是吴家搬运服务的，有需要随时找我',
          },
          {
            type: 'addressed',
            key: 'message:msg-read',
            deliverAt: now - HOUR,
            detectedAt: now - HOUR,
            summary: 'Addressed',
          },
          {
            type: 'addressed',
            key: 'message:msg-future',
            deliverAt: now + HOUR,
            detectedAt: now,
            summary: 'Future',
          },
        ],
        restockAlerts: {
          'a-old': { enterpriseId: 'ent-1', dayIndex: 5, reason: 'price-above-cap' },
          'a-healthy': {
            enterpriseId: 'ent-1',
            dayIndex: 6,
            reason: 'cash-reserve',
            availableCashCents: 5_000_000,
            cashReserveCents: 1_000_000,
          },
        },
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(calmDecision.kind).toBe('autopilot');
    if (calmDecision.kind === 'autopilot') {
      expect(calmDecision.habitKind).toBe('eat');
    }

    // 2. Active outwork worker is NOT falsely flagged unemployed.
    const outworkDecision = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        job: null,
        outworkByAgent: { 'r-1': { phase: 'working', destinationId: 'provincial-construction' } },
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(outworkDecision.kind).toBe('autopilot');

    // 3. Minor is NOT vetoed by unvoted election (unless candidate) and NOT flagged unemployed.
    const minorDecision = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        job: null,
        lifeStage: 'child',
        seats: {
          mayor: { electionClosesAt: now + 24 * HOUR, candidates: { 'r-2': {} }, ballots: {} },
        },
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(minorDecision.kind).toBe('autopilot');

    // 4. Real inflections STILL immediately wake the LLM brain:
    //    4a. Directed unread message
    const dmWake = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        unreadMessageIds: ['msg-dm'],
        messages: {
          'msg-dm': { id: 'msg-dm', senderId: 'r-2', recipientId: 'r-1', content: '急事' },
        },
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(dmWake.kind).toBe('wake-llm');
    if (dmWake.kind === 'wake-llm') expect(dmWake.reasons).toContain('unread-message-or-social');

    //    4b. Unvoted open eligible election
    const voteWake = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        seats: {
          mayor: { electionClosesAt: now + 24 * HOUR, candidates: { 'r-2': {} }, ballots: {} },
        },
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(voteWake.kind).toBe('wake-llm');
    if (voteWake.kind === 'wake-llm') expect(voteWake.reasons).toContain('election-or-vote');

    //    4c. Real sold-out counter for owned enterprise
    const stockoutWake = evaluateCalmHabitAutopilot({
      state: makeCalmState({ ownEnterprise: true, shelf: 0 }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(stockoutWake.kind).toBe('wake-llm');
    if (stockoutWake.kind === 'wake-llm')
      expect(stockoutWake.reasons).toContain('enterprise-alert');

    //    4d. Fresh unpaid wage arrears signal
    const wageWake = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        pending: [
          {
            type: 'wage-unpaid',
            key: 'w:1',
            deliverAt: now - 10 * 60_000,
            detectedAt: now - 10 * 60_000,
          },
        ],
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(wageWake.kind).toBe('wake-llm');
    if (wageWake.kind === 'wake-llm') expect(wageWake.reasons).toContain('unemployment-or-wage');

    //    4e. Fresh non-suppressed directed in-person speech
    const speechWake = evaluateCalmHabitAutopilot({
      state: makeCalmState({
        displayName: '王海燕',
        pending: [
          {
            type: 'in-person',
            key: 'speaker:r-2:s1',
            deliverAt: now,
            detectedAt: now,
            summary: 'r-2 said to you: 王海燕，来一下',
          },
        ],
      }),
      actorId: 'r-1',
      now,
      lastLlmWakeAt: now - HOUR,
      wakeReason: 'free-activity',
      config,
    });
    expect(speechWake.kind).toBe('wake-llm');
    if (speechWake.kind === 'wake-llm')
      expect(speechWake.reasons).toContain('unread-message-or-social');
  });

  test('16-tool core and 17-tool debug prefix SHA-256 hashes remain byte-identical', () => {
    expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(
      '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275',
    );
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE.startsWith('bf6c2bf4')).toBe(true);
    expect(
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, false).sha256,
    ).toBe(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE);
    expect(
      residentAgentStaticPrompt(AI_NATIVE_TOOL_SET, 'resident-memory-v2', true, true, true).sha256,
    ).toBe(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE_DEBUG);
    expect(AI_NATIVE_RESIDENT_TOOLS_DEBUG).toHaveLength(17);
  });
});
