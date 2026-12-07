import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import {
  SKILLED_WORK_POLICY,
  applyMaterialEvent,
  createMaterialsPolicy,
  decideMaterialProduction,
  decideMaterialStock,
  emptyMaterialsState,
  type MaterialEvent,
  type MaterialPorts,
} from '@aivilization/materials';
import { afterEach, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { withInterruptSignals } from './interrupts/interruptDelivery';
import { moodSelfContext } from './mood/moodTypes';

const HOUR = 3_600_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

function moodTown(
  options: {
    readonly count?: number;
    readonly mood?: boolean;
    readonly study?: boolean;
    readonly seedMood?: 'stressed' | 'healthy';
    readonly location?: string;
    readonly job?: string | null;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'resident-mood-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const mood = options.mood ?? true;
  const manifest = createOpenSocietyManifest({
    count: options.count ?? 2,
    seed: 'resident-mood-test-seed',
    simulationId: 'resident-mood-test-simulation',
    continuity: true,
    elapsedRest: true,
    interrupts: true,
    messagePacing: true,
    wakeGrid: true,
    ...(mood ? { mood: true } : {}),
    ...(options.study ? { elapsedStudy: true } : {}),
    ...(options.location === undefined ? {} : { initialization: 'newcomers' }),
  });
  const now = manifest.initialWorld.clock.now;
  const agentIds = manifest.residents.map((resident) => resident.id);
  const world = {
    ...manifest.initialWorld,
    agents: Object.fromEntries(
      Object.entries(manifest.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          ...(options.location === undefined
            ? {}
            : { locationId: asLocationId(options.location), job: options.job ?? null }),
          ...(options.job === undefined || options.location !== undefined
            ? {}
            : { job: options.job }),
          physiology: { energy: 400, satiety: 400, health: 400 },
        },
      ]),
    ),
    ...(mood && options.seedMood !== undefined
      ? {
          moodByAgent: Object.fromEntries(
            agentIds.map((id) => [
              id,
              {
                mood: options.seedMood === 'stressed' ? 20 : 100,
                stress: options.seedMood === 'stressed' ? 100 : 0,
                moodSettledAt: now,
                recentLaborMs: options.seedMood === 'stressed' ? 20 * HOUR : 0,
                laborBuckets:
                  options.seedMood === 'stressed' ? [{ at: now, laborMs: 20 * HOUR }] : [],
                lastMeal: { at: now, dietTier: 2 },
              },
            ]),
          ),
        }
      : {}),
  };
  const runtime = new OpenSocietyRuntime(root, {
    ...manifest,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(manifest.seed, world, manifest.rhythm),
  });
  cleanup.push(() => runtime.close());
  const [a, b] = agentIds as [string, string];
  let call = 0;
  const invoke = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `mood-${++call}` });
    runtime.finishTurn(actor, { summary: 'mood test' });
    return result;
  };
  const advance = (ms: number) => {
    const result = runtime.advanceTime(ms, `mood-time-${++call}`);
    expect(result.ok, result.error).toBe(true);
    return result;
  };
  return { root, manifest, runtime, a, b, now, invoke, advance };
}

const moodEvents = (root: string): string[] => {
  const lines = readFileSync(join(root, 'journal.jsonl'), 'utf8').trim().split('\n');
  const types: string[] = [];
  for (const line of lines) {
    const commit = JSON.parse(line) as {
      worldEvents?: { type: string }[];
    };
    for (const event of commit.worldEvents ?? []) types.push(event.type);
  }
  return types;
};

describe('resident-mood-v1: overwork -> illness -> own doctor visit', () => {
  test('deterministic onset, immediate owner signal, paid treatment ends the episode and restores efficiency', () => {
    const t = moodTown({ seedMood: 'stressed' });
    const beforeBalance = t.runtime.state.world.agents[t.a]!.balance;
    const beforeSupply = t.runtime.state.world.moneySupply;

    let illnessAt: number | undefined;
    for (let hour = 0; hour < 24; hour += 1) {
      t.advance(HOUR);
      if (t.runtime.state.world.moodByAgent?.[t.a]?.illness !== undefined) {
        illnessAt = hour;
        break;
      }
    }
    expect(illnessAt, 'overwork and stress must produce a deterministic illness').toBeDefined();
    // resident-mood-v1 replaces the constant stochastic-illness roll entirely.
    expect(readFileSync(join(t.root, 'journal.jsonl'), 'utf8')).not.toContain(
      '"reason":"stochastic-illness"',
    );
    const illness = t.runtime.state.world.moodByAgent![t.a]!.illness!;
    expect(illness.trigger).toBe('overwork');
    expect(illness.severity).toBeGreaterThan(0);

    // The owner's own attention carries an immediate illness signal; no doctor was sent.
    const pending = t.runtime.state.residents[t.a]!.attention?.pending ?? [];
    const signal = pending.find((candidate) => candidate.type === 'illness');
    expect(signal).toBeDefined();
    expect(signal!.urgency).toBe('immediate');
    expect(t.runtime.state.world.agents[t.a]!.balance).toBe(beforeBalance);
    expect(t.runtime.state.world.moneySupply).toBe(beforeSupply);

    // The illness is a continuous state: health falls by its recorded rate.
    const beforeHealth = t.runtime.state.world.agents[t.a]!.physiology.health;
    t.advance(HOUR);
    const afterHealth = t.runtime.state.world.agents[t.a]!.physiology.health;
    expect(afterHealth).toBeCloseTo(beforeHealth - illness.healthDecayPerSecond * (HOUR / 1000), 6);
    expect(moodSelfContext(t.runtime.state, t.a)!.efficiency.multiplier).toBeLessThan(1);

    // The resident decides; the clinic charges through the existing treatment path and ends the episode.
    const treat = t.invoke(t.a, 'world.doctor', { durationSeconds: 600 });
    expect(treat.ok, treat.error).toBe(true);
    expect(t.runtime.state.world.moodByAgent![t.a]!.illness).toBeUndefined();
    expect(t.runtime.state.world.agents[t.a]!.balance).toBeLessThan(beforeBalance);
    expect(t.runtime.state.world.moneySupply).toBeLessThan(beforeSupply);
    expect(moodSelfContext(t.runtime.state, t.a)!.ill).toBe(false);
    expect(moodSelfContext(t.runtime.state, t.a)!.efficiency.multiplier).toBeGreaterThan(0.6);

    // Nobody else's context or state can see the owner's mood.
    expect(moodSelfContext(t.runtime.state, t.b)).toBeDefined();
    expect(t.runtime.state.world.moodByAgent?.[t.a]).not.toEqual(
      t.runtime.state.world.moodByAgent?.[t.b],
    );
    expect(JSON.stringify(t.runtime.state.world.moodByAgent?.[t.b])).not.toContain(t.a);
    const bSignals = t.runtime.state.residents[t.b]!.attention?.pending ?? [];
    for (const candidate of bSignals) {
      expect(JSON.stringify(candidate)).not.toContain(t.a);
    }

    // Replay from the journal reproduces the state and the exact bytes.
    const state = structuredClone(t.runtime.state);
    const bytes = readFileSync(join(t.root, 'journal.jsonl'));
    t.runtime.close();
    const reopened = new OpenSocietyRuntime(t.root);
    cleanup.push(() => reopened.close());
    expect(reopened.state).toEqual(state);
    expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
  });
});

describe('resident-mood-v1: efficiency multiplies study and labour', () => {
  test('a good mood learns faster than a neutral one in the elapsed study path', () => {
    const good = moodTown({ count: 1, study: true, seedMood: 'healthy', location: 'school' });
    const control = moodTown({ count: 1, study: true, mood: false, location: 'school' });
    for (const t of [good, control]) {
      expect(t.invoke(t.a, 'world.study', { durationSeconds: 3600 }).ok).toBe(true);
      t.advance(900_000);
    }
    const goodScore = good.runtime.state.world.agents[good.a]!.educationScore;
    const controlScore = control.runtime.state.world.agents[control.a]!.educationScore;
    expect(controlScore).toBeGreaterThan(0);
    expect(goodScore).toBeCloseTo(controlScore * 1.1, 6);
  });

  test('a good mood earns more for the same legacy work spell', () => {
    const good = moodTown({ count: 1, seedMood: 'healthy', job: 'Cleaner' });
    const control = moodTown({ count: 1, mood: false, job: 'Cleaner' });
    const before = new Map<string, number>();
    for (const t of [good, control]) {
      const start = t.runtime.state.world.agents[t.a]!.balance;
      before.set(t.a, start);
      const work = t.invoke(t.a, 'world.work', {
        occupationName: 'Cleaner',
        laborSeconds: 3600,
      });
      expect(work.ok, work.error).toBe(true);
      expect(t.runtime.state.world.agents[t.a]!.balance).toBeGreaterThan(start);
    }
    const goodGain = good.runtime.state.world.agents[good.a]!.balance - before.get(good.a)!;
    const controlGain =
      control.runtime.state.world.agents[control.a]!.balance - before.get(control.a)!;
    expect(controlGain).toBeGreaterThan(0);
    expect(goodGain / controlGain).toBeCloseTo(1.1, 6);
  });
});

describe('resident-mood-v1: efficiency multiplies production on top of skilled work', () => {
  test('the recorded batch time is base × education × mood, and the mood pace is stored', () => {
    const recipes = [
      {
        id: 'boards',
        version: 'boards-v1',
        inputs: { Wood: 1 },
        outputs: { Boards: 1 },
        workMs: 108_000,
        energyCost: 10,
        satietyCost: 2,
        minResidentialTier: 1,
      },
    ] as const;
    let state = applyMaterialEvent(emptyMaterialsState(createMaterialsPolicy(recipes)), {
      type: 'MaterialSkilledWorkEnabled',
      policy: SKILLED_WORK_POLICY,
    });
    const bodies = { a: { energy: 400, satiety: 400, residentialTier: 1, capable: true } };
    const at = 0;
    const ports: MaterialPorts = {
      exists: (id) => id === 'a',
      present: () => true,
      idle: () => true,
      mayStoreAt: () => true,
      inventory: () => ({ Wood: 10 }),
      body: (id) => (id === 'a' ? bodies.a : undefined),
      educationScore: () => 500,
      moodPace: () => ({
        version: 'resident-mood-v1',
        multiplier: 1 / 1.1,
      }),
      controlAvailable: () => true,
      authorize: () => undefined,
      hasExternalObligation: () => false,
      sessionReserved: () => true,
    };
    const apply = (decision: ReturnType<typeof decideMaterialStock>) => {
      expect(decision.accepted, decision.accepted ? '' : decision.reason).toBe(true);
      if (!decision.accepted) throw new Error(decision.reason);
      const events: readonly MaterialEvent[] = decision.events;
      for (const event of events) state = applyMaterialEvent(state, event);
    };
    apply(
      decideMaterialStock(
        state,
        'a',
        at,
        'r0',
        {
          type: 'create-stock',
          id: 's',
          title: 'test stock',
          locationId: 'site',
        },
        ports,
      ),
    );
    apply(
      decideMaterialStock(
        state,
        'a',
        at,
        'r1',
        {
          type: 'deposit',
          id: 's',
          expectedRevision: state.stocks.s!.revision,
          items: { Wood: 10 },
        },
        ports,
      ),
    );
    const decision = decideMaterialProduction(
      state,
      'a',
      at,
      'r2',
      {
        type: 'create-production',
        id: 'j',
        stockId: 's',
        expectedRevision: state.stocks.s!.revision,
        recipeId: 'boards',
        quantity: 1,
        workers: ['a'],
        productName: 'Boards',
        description: 'mood pace test',
      },
      ports,
    );
    expect(decision.accepted, decision.accepted ? '' : decision.reason).toBe(true);
    if (!decision.accepted) return;
    const production = decision.events.find((event) => event.type === 'MaterialProductionChanged');
    expect(production?.type).toBe('MaterialProductionChanged');
    if (production?.type !== 'MaterialProductionChanged') return;
    expect(production.production.skilledWork).toEqual({
      version: SKILLED_WORK_POLICY.version,
      multiplier: 0.5,
    });
    expect(production.production.mood).toEqual({
      version: 'resident-mood-v1',
      multiplier: 1 / 1.1,
    });
    expect(production.production.recipe.workMs).toBe(
      Math.max(1, Math.round(108_000 * 0.5 * (1 / 1.1))),
    );
  });
});

describe('resident-mood-v1: work buckets survive a non-hour advance end', () => {
  test('one two-minute advance and two one-minute advances record the same labour window', () => {
    const one = moodTown({ count: 1, seedMood: 'healthy', job: 'Cleaner' });
    one.invoke(one.a, 'world.work', { occupationName: 'Cleaner', laborSeconds: 60 });
    one.advance(2 * 60_000);
    const afterOne = one.runtime.state.world.moodByAgent![one.a]!.recentLaborMs;

    const two = moodTown({ count: 1, seedMood: 'healthy', job: 'Cleaner' });
    two.invoke(two.a, 'world.work', { occupationName: 'Cleaner', laborSeconds: 60 });
    two.advance(60_000);
    two.advance(60_000);
    const afterTwo = two.runtime.state.world.moodByAgent![two.a]!.recentLaborMs;

    expect(afterOne).toBe(60_000);
    expect(afterTwo).toBe(afterOne);
  });
});

describe('resident-mood-v1: determinism and privacy', () => {
  test('two identical runs settle the same mood, work window and illness', () => {
    const first = moodTown({ seedMood: 'stressed' });
    const second = moodTown({ seedMood: 'stressed' });
    for (let hour = 0; hour < 8; hour += 1) {
      first.advance(HOUR);
      second.advance(HOUR);
    }
    expect(first.runtime.state.world.moodByAgent).toEqual(second.runtime.state.world.moodByAgent);
  });

  test("another resident's self view never contains this resident's mood or illness", () => {
    const t = moodTown({ seedMood: 'stressed' });
    const state = structuredClone(t.runtime.state);
    const withoutB = {
      ...state.world,
      moodByAgent: { [t.a]: state.world.moodByAgent![t.a]! },
    };
    const isolated = { ...state, world: withoutB };
    expect(moodSelfContext(isolated, t.a)).toBeDefined();
    expect(moodSelfContext(isolated, t.b)).toBeUndefined();
    expect(JSON.stringify(isolated.world.moodByAgent)).not.toContain(t.b);
  });
});

describe('resident-mood-v1: settlement stays on its own cadence', () => {
  test('one hourly boundary per hour, not one event per resident-rest interval', () => {
    const t = moodTown({ count: 1, seedMood: 'healthy' });
    t.advance(HOUR);
    t.advance(HOUR);
    const types = moodEvents(t.root).filter((type) => type === 'MoodChanged');
    expect(types).toHaveLength(2);
  });
});

describe('resident-mood-v1: off is byte-for-byte the old town', () => {
  test('without the policy there is no mood state, no mood event and no new projection key', () => {
    const t = moodTown({ mood: false });
    t.advance(HOUR);
    expect('moodByAgent' in t.runtime.state.world).toBe(false);
    const types = moodEvents(t.root);
    expect(types).not.toContain('MoodChanged');
    expect(types).not.toContain('ResidentIllnessChanged');
    expect(types).not.toContain('ResidentMealRecorded');
  });
});

describe('resident-mood-v1: owner threshold signals', () => {
  test('a mood or stress crossing becomes an immediate signal through the shared delivery hook', () => {
    const t = moodTown({ seedMood: 'healthy' });
    const state = structuredClone(t.runtime.state);
    const effects = {
      worldEvents: [
        {
          type: 'MoodChanged',
          payload: {
            agentId: t.a,
            previous: { mood: 40, stress: 60 },
            next: { mood: 20, stress: 80 },
            target: { mood: 20, stress: 80 },
            recentLaborMs: 0,
            laborBuckets: [],
            policyVersion: 'resident-mood-v1',
            settledAt: state.world.clock.now,
            reason: 'time-settlement',
          },
        },
      ],
    } as unknown as Parameters<typeof withInterruptSignals>[2];
    const withSignals = withInterruptSignals(
      state,
      t.manifest.policy,
      effects,
      'system',
      state.world.clock.now,
    );
    const updated = withSignals.residents?.find((resident) => resident.actorId === t.a);
    const types = (updated?.attention?.pending ?? []).map((signal) => signal.type);
    expect(types).toContain('illness');
    expect(withSignals.residents?.some((resident) => resident.actorId === t.b)).toBe(false);
  });
});
