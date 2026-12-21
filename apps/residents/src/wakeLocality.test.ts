import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  COUNTY_TOWN_2024_G2_DEFINITION,
  createTownManifest,
  OpenSocietyRuntime,
} from '@aivilization/worker';
import { runResidentOpportunities } from './opportunityRunner';
import {
  parseWakeLocalityFairnessLagMs,
  parseWakeLocalityHotCohortSize,
  parseWakeLocalityHotWindowMs,
  parseWakeLocalityMaxConsecutiveHotSteps,
  parseWakeLocalityMaxDeferrals,
  parseWakeLocalityMode,
  resolveWakeLocalityConfig,
  WakeLocalityScheduler,
  wakeLocalityConfig,
  wakeLocalitySummary,
  type WakeLocalityConfig,
  type WakeLocalityReady,
} from './wakeLocality';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const MINUTE = 60_000;

describe('wakeLocality configuration', () => {
  test('defaults derive the hot cohort from concurrency and stay bounded in free mode only', () => {
    const free = resolveWakeLocalityConfig({ runMode: 'free', concurrency: 40 });
    expect(free.mode).toBe('mru');
    expect(free.hotCohortSize).toBe(Math.ceil(40 * 1.5));
    expect(free.hotWindowMs).toBe(0);
    expect(free.maxDeferrals).toBe(2);
    expect(free.fairnessLagMs).toBe(30 * MINUTE);
    expect(free.maxConsecutiveHotSteps).toBeGreaterThan(0);
    expect(wakeLocalitySummary(free).hotWindowMs).toBe(0);

    expect(resolveWakeLocalityConfig({ runMode: 'verification', concurrency: 1 }).mode).toBe('off');
    expect(resolveWakeLocalityConfig({ runMode: 'clock', concurrency: 4 }).mode).toBe('off');
    // The explicit flag wins over the environment and over the mode default.
    expect(
      resolveWakeLocalityConfig({
        runMode: 'verification',
        flag: 'mru',
        env: 'off',
        concurrency: 4,
      }).mode,
    ).toBe('mru');
    expect(resolveWakeLocalityConfig({ runMode: 'free', env: 'off', concurrency: 4 }).mode).toBe(
      'off',
    );
    expect(() => parseWakeLocalityMode('round-robin', 'off')).toThrow('invalid-wake-locality');
    expect(() => wakeLocalityConfig({ mode: 'mru', concurrency: 0 })).toThrow(
      'invalid-wake-locality',
    );
  });

  test('hotCohortSize is adjustable by flag/env with flag precedence', () => {
    expect(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 64,
        hotCohortSizeEnv: '90',
      }).hotCohortSize,
    ).toBe(90);
    expect(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 64,
        hotCohortSizeFlag: '120',
        hotCohortSizeEnv: '90',
      }).hotCohortSize,
    ).toBe(120);
    // Explicit numeric input remains available to programmatic callers.
    expect(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 64,
        hotCohortSize: 48,
      }).hotCohortSize,
    ).toBe(48);
    expect(() => parseWakeLocalityHotCohortSize('0')).toThrow(
      'invalid-wake-locality:hotCohortSize',
    );
    expect(() => parseWakeLocalityHotCohortSize('1.5')).toThrow(
      'invalid-wake-locality:hotCohortSize',
    );
    expect(() => parseWakeLocalityHotCohortSize('many')).toThrow(
      'invalid-wake-locality:hotCohortSize',
    );
    expect(parseWakeLocalityHotCohortSize('')).toBeUndefined();
  });

  test('hotWindowMs, maxDeferrals, and fairnessLagMs are parsed from env and reported in summary', () => {
    const resolved = resolveWakeLocalityConfig({
      runMode: 'free',
      concurrency: 16,
      hotWindowMsEnv: '3600000',
      maxDeferralsEnv: '32',
      fairnessLagMsEnv: '7200000',
    });
    expect(resolved.hotWindowMs).toBe(3_600_000);
    expect(resolved.maxDeferrals).toBe(32);
    expect(resolved.fairnessLagMs).toBe(7_200_000);
    expect(wakeLocalitySummary(resolved)).toMatchObject({
      hotWindowMs: 3_600_000,
      maxDeferrals: 32,
      fairnessLagMs: 7_200_000,
    });
    expect(parseWakeLocalityHotWindowMs('')).toBeUndefined();
    expect(parseWakeLocalityHotWindowMs('0')).toBe(0);
    expect(() => parseWakeLocalityHotWindowMs('-1')).toThrow('invalid-wake-locality:hotWindowMs');
    expect(() => parseWakeLocalityMaxDeferrals('0')).toThrow('invalid-wake-locality:maxDeferrals');
    expect(() => parseWakeLocalityFairnessLagMs('-5')).toThrow(
      'invalid-wake-locality:fairnessLagMs',
    );
  });

  test('maxConsecutiveHotSteps is parsed from env, defaults to 16, and allows 0 or large caps', () => {
    expect(
      resolveWakeLocalityConfig({ runMode: 'free', concurrency: 16 }).maxConsecutiveHotSteps,
    ).toBe(16);
    const resolved = resolveWakeLocalityConfig({
      runMode: 'free',
      concurrency: 16,
      maxConsecutiveHotStepsEnv: '256',
    });
    expect(resolved.maxConsecutiveHotSteps).toBe(256);
    expect(wakeLocalitySummary(resolved).maxConsecutiveHotSteps).toBe(256);
    expect(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 16,
        maxConsecutiveHotStepsEnv: '0',
      }).maxConsecutiveHotSteps,
    ).toBe(0);
    expect(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 16,
        maxConsecutiveHotSteps: 32,
        maxConsecutiveHotStepsEnv: '256',
      }).maxConsecutiveHotSteps,
    ).toBe(32);
    expect(parseWakeLocalityMaxConsecutiveHotSteps('')).toBeUndefined();
    expect(parseWakeLocalityMaxConsecutiveHotSteps('0')).toBe(0);
    expect(parseWakeLocalityMaxConsecutiveHotSteps('256')).toBe(256);
    expect(() => parseWakeLocalityMaxConsecutiveHotSteps('-1')).toThrow(
      'invalid-wake-locality:maxConsecutiveHotSteps',
    );
    expect(() => parseWakeLocalityMaxConsecutiveHotSteps('1.5')).toThrow(
      'invalid-wake-locality:maxConsecutiveHotSteps',
    );
    expect(() => parseWakeLocalityMaxConsecutiveHotSteps('many')).toThrow(
      'invalid-wake-locality:maxConsecutiveHotSteps',
    );
  });
});

describe('wakeLocality ready-queue ordering', () => {
  test('off returns the base order unchanged and never touches the hot cohort', () => {
    const scheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({ mode: 'off', concurrency: 4 }),
    );
    const ready: WakeLocalityReady[] = ['d', 'a', 'c', 'b'].map((actorId, index) => ({
      actorId,
      nextWakeAt: 1_000 + index,
    }));
    expect(scheduler.rank(ready, 2_000, 2)).toEqual(['d', 'a']);
    expect(scheduler.rank(ready, 2_000, 10)).toEqual(['d', 'a', 'c', 'b']);
    expect(scheduler.hotActors()).toEqual([]);
    expect(scheduler.stats().dispatched).toBe(0);
  });

  test('frontier opportunity is never starved ahead of hot later-due residents', () => {
    // One cold resident due much earlier is the clock frontier; hot residents are due later.
    const scheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({ mode: 'mru', concurrency: 4, hotCohortSize: 2 }),
    );
    scheduler.finished('hot-1');
    scheduler.finished('hot-2');
    const ready: WakeLocalityReady[] = [
      { actorId: 'hot-1', nextWakeAt: 100 * MINUTE },
      { actorId: 'cold-frontier', nextWakeAt: 90 * MINUTE },
      { actorId: 'hot-2', nextWakeAt: 100 * MINUTE },
    ];
    expect(scheduler.rank(ready, 100 * MINUTE, 1)).toEqual(['cold-frontier']);
  });

  test('hot residents take the first slots, then rotate cold ones in and honour the deferral bound', () => {
    const scheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 5,
        hotCohortSize: 3,
        maxDeferrals: 1,
        fairnessLagMs: 10 * MINUTE,
        maxConsecutiveHotSteps: 2,
      }),
    );
    for (const actorId of ['hot-1', 'hot-2', 'hot-3']) scheduler.finished(actorId);
    const ready: WakeLocalityReady[] = [
      { actorId: 'hot-1', nextWakeAt: 100 * MINUTE },
      { actorId: 'hot-2', nextWakeAt: 100 * MINUTE },
      { actorId: 'hot-3', nextWakeAt: 100 * MINUTE },
      { actorId: 'cold-1', nextWakeAt: 100 * MINUTE },
      { actorId: 'cold-2', nextWakeAt: 100 * MINUTE },
    ];
    // Two consecutive optional hot picks, then the longest-waiting cold resident, then repeat.
    expect(scheduler.rank(ready, 100 * MINUTE, 5)).toEqual([
      'hot-3',
      'hot-2',
      'cold-1',
      'hot-1',
      'cold-2',
    ]);

    const fair = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 2,
        hotCohortSize: 2,
        maxDeferrals: 1,
        maxConsecutiveHotSteps: 99,
      }),
    );
    fair.finished('hot-a');
    fair.finished('hot-b');
    const firstBatch: WakeLocalityReady[] = [
      { actorId: 'cold', nextWakeAt: 100 * MINUTE },
      { actorId: 'hot-a', nextWakeAt: 100 * MINUTE },
      { actorId: 'hot-b', nextWakeAt: 100 * MINUTE },
    ];
    expect(fair.rank(firstBatch, 100 * MINUTE, 1)).toEqual(['hot-b']);
    // cold was deferred once: mandatory now, ahead of the remaining hot resident.
    expect(
      fair.rank(
        firstBatch.filter((entry) => entry.actorId !== 'hot-b'),
        100 * MINUTE,
        1,
      ),
    ).toEqual(['cold']);
    expect(fair.stats().maxObservedDeferrals).toBeGreaterThanOrEqual(1);
  });

  test('overdue lag makes a resident mandatory even before the deferral count is reached', () => {
    const scheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 2,
        hotCohortSize: 2,
        maxDeferrals: 99,
        fairnessLagMs: 5 * MINUTE,
      }),
    );
    scheduler.finished('hot');
    const ready: WakeLocalityReady[] = [
      { actorId: 'hot', nextWakeAt: 100 * MINUTE },
      { actorId: 'cold', nextWakeAt: 94 * MINUTE },
    ];
    // The cold resident is both the frontier and overdue by 6 minutes > 5: mandatory.
    expect(scheduler.rank(ready, 100 * MINUTE, 1)).toEqual(['cold']);
  });

  test('hotWindowMs pins later-due hot residents within the window until maxDeferrals or fairnessLagMs fires', () => {
    const scheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 4,
        hotCohortSize: 2,
        hotWindowMs: 60 * MINUTE,
        maxDeferrals: 2,
        fairnessLagMs: 120 * MINUTE,
        maxConsecutiveHotSteps: 16,
      }),
    );
    scheduler.finished('hot');
    const base = 1_000;
    const ready: WakeLocalityReady[] = [
      { actorId: 'cold', nextWakeAt: base },
      { actorId: 'hot', nextWakeAt: base + 5 * MINUTE },
    ];
    // Cold is deferred twice while hot (5 min later, inside 60-min window) keeps running.
    expect(scheduler.rank(ready, base + 5 * MINUTE, 1)).toEqual(['hot']);
    expect(scheduler.rank(ready, base + 5 * MINUTE, 1)).toEqual(['hot']);
    // Third dispatch hits maxDeferrals=2 -> cold is mandatory and never starved.
    expect(scheduler.rank(ready, base + 5 * MINUTE, 1)).toEqual(['cold']);
    expect(scheduler.stats().maxObservedDeferrals).toBe(2);

    // fairnessLagMs also forces cold ahead of a hot resident inside hotWindowMs.
    const lagScheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 4,
        hotCohortSize: 2,
        hotWindowMs: 60 * MINUTE,
        maxDeferrals: 99,
        fairnessLagMs: 10 * MINUTE,
      }),
    );
    lagScheduler.finished('hot');
    expect(lagScheduler.rank(ready, base + 10 * MINUTE, 1)).toEqual(['cold']);

    // A hot resident beyond frontierDue + hotWindowMs is NOT pulled ahead of the cold frontier.
    const outside: WakeLocalityReady[] = [
      { actorId: 'cold', nextWakeAt: base },
      { actorId: 'hot-far', nextWakeAt: base + 61 * MINUTE },
    ];
    lagScheduler.finished('hot-far');
    expect(lagScheduler.rank(outside, base + 5 * MINUTE, 1)).toEqual(['cold']);

    // Even when hotWindowMs is enabled, an overdue non-frontier resident becomes mandatory.
    const overdueNonFrontier: WakeLocalityReady[] = [
      { actorId: 'cold-frontier', nextWakeAt: base },
      { actorId: 'cold-overdue', nextWakeAt: base + 1_000 },
      { actorId: 'hot', nextWakeAt: base + 5 * MINUTE },
    ];
    const overdueScheduler = new WakeLocalityScheduler(
      wakeLocalityConfig({
        mode: 'mru',
        concurrency: 4,
        hotCohortSize: 2,
        hotWindowMs: 60 * MINUTE,
        maxDeferrals: 99,
        fairnessLagMs: 10 * MINUTE,
      }),
    );
    overdueScheduler.finished('hot');
    expect(overdueScheduler.rank(overdueNonFrontier, base + 10 * MINUTE + 1_000, 2)).toEqual([
      'cold-frontier',
      'cold-overdue',
    ]);
  });

  test('maxConsecutiveHotSteps=256 keeps hot cohort pinned past step 16 and replaces due cold residents one by one', () => {
    const scheduler = new WakeLocalityScheduler(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 4,
        hotCohortSizeEnv: '3',
        hotWindowMsEnv: String(60 * MINUTE),
        maxDeferralsEnv: '20',
        fairnessLagMsEnv: String(120 * MINUTE),
        maxConsecutiveHotStepsEnv: '256',
      }),
    );
    scheduler.finished('hot-1');
    scheduler.finished('hot-2');
    scheduler.finished('hot-3');
    const base = 1_000;
    const ready: WakeLocalityReady[] = [
      { actorId: 'cold-1', nextWakeAt: base },
      { actorId: 'hot-1', nextWakeAt: base + MINUTE },
      { actorId: 'hot-2', nextWakeAt: base + MINUTE },
      { actorId: 'hot-3', nextWakeAt: base + MINUTE },
    ];
    // For 20 consecutive steps (> default 16), hot residents stay pinned without forced cold eviction.
    for (let step = 0; step < 20; step++) {
      const picked = scheduler.rank(ready, base + MINUTE, 1);
      expect(picked[0]).toMatch(/^hot-/u);
      expect(scheduler.hotActors()).toHaveLength(3);
      expect(scheduler.hotActors()).not.toContain('cold-1');
    }
    // Step 21 reaches maxDeferrals=20 -> cold-1 enters as a single replacement, not clearing the cohort.
    const before = scheduler.hotActors();
    expect(scheduler.rank(ready, base + MINUTE, 1)).toEqual(['cold-1']);
    const after = scheduler.hotActors();
    expect(after).toHaveLength(3);
    expect(after[0]).toBe('cold-1');
    expect(after.slice(1)).toEqual(before.slice(0, 2));

    // Also verify fairnessLagMs triggers single-resident replacement while keeping the rest of hot intact.
    const lagScheduler = new WakeLocalityScheduler(
      resolveWakeLocalityConfig({
        runMode: 'free',
        concurrency: 4,
        hotCohortSizeEnv: '3',
        hotWindowMsEnv: String(60 * MINUTE),
        maxDeferralsEnv: '100',
        fairnessLagMsEnv: String(10 * MINUTE),
        maxConsecutiveHotStepsEnv: '256',
      }),
    );
    lagScheduler.finished('hot-a');
    lagScheduler.finished('hot-b');
    lagScheduler.finished('hot-c');
    const lagReady: WakeLocalityReady[] = [
      { actorId: 'cold-due', nextWakeAt: base },
      { actorId: 'hot-a', nextWakeAt: base + 12 * MINUTE },
      { actorId: 'hot-b', nextWakeAt: base + 12 * MINUTE },
      { actorId: 'hot-c', nextWakeAt: base + 12 * MINUTE },
    ];
    expect(lagScheduler.rank(lagReady, base + 12 * MINUTE, 1)).toEqual(['cold-due']);
    expect(lagScheduler.hotActors()).toEqual(['cold-due', 'hot-c', 'hot-b']);
  });

  test('150-resident multi-wake stream: mru raises hot-cohort hits over rotating FIFO and serves everyone in bounded turns', () => {
    const RESIDENTS = 150;
    const SLOTS_PER_DISPATCH = 4;
    const TICKS = 80;
    const HOT = 40;
    const BATCH = 15;

    const ids = Array.from(
      { length: RESIDENTS },
      (_, index) => `r${String(index).padStart(3, '0')}`,
    );
    const gap = (index: number) => 1 + ((index * 7) % 2);

    type ArmResult = {
      readonly hits: number;
      readonly dispatched: number;
      readonly servedTick: Map<string, number>;
      readonly maxObservedDeferrals: number;
    };

    const runArm = (mode: 'off' | 'mru'): ArmResult => {
      const scheduler = new WakeLocalityScheduler(
        wakeLocalityConfig({
          mode,
          concurrency: SLOTS_PER_DISPATCH,
          hotCohortSize: HOT,
          maxDeferrals: 3,
          fairnessLagMs: 30 * MINUTE,
          maxConsecutiveHotSteps: 16,
        }),
      );
      // Same deterministic wake stream for both arms: 15 people become due per opening tick.
      const due = ids.map((_, index) => Math.floor(index / BATCH));
      const lastTurnOrdinal = new Map<string, number>();
      const hot: string[] = [];
      const servedTick = new Map<string, number>();
      let hits = 0;
      let dispatched = 0;
      let maxObservedDeferrals = 0;
      const touch = (actorId: string) => {
        const at = hot.indexOf(actorId);
        if (at >= 0) hot.splice(at, 1);
        hot.unshift(actorId);
        if (hot.length > HOT) hot.length = HOT;
      };
      for (let tick = 0; tick < TICKS; tick++) {
        const readyIndices = ids.map((_, index) => index).filter((index) => due[index]! <= tick);
        let ready = readyIndices;
        let guard = 0;
        while (ready.length > 0 && guard++ < RESIDENTS) {
          // The town's base same-instant order: longest-waiting first, ties by actor id.
          ready.sort((a, b) => {
            const ord = (lastTurnOrdinal.get(ids[a]!) ?? 0) - (lastTurnOrdinal.get(ids[b]!) ?? 0);
            return ord !== 0 ? ord : ids[a]!.localeCompare(ids[b]!);
          });
          const readyEntries: WakeLocalityReady[] = ready.map((index) => ({
            actorId: ids[index]!,
            nextWakeAt: due[index]! * MINUTE,
          }));
          const readyIds = readyEntries.map((entry) => entry.actorId);
          let selected: string[];
          if (mode === 'mru') {
            selected = scheduler.rank(readyEntries, tick * MINUTE, SLOTS_PER_DISPATCH);
          } else {
            selected = readyIds.slice(0, SLOTS_PER_DISPATCH);
            for (const actorId of selected) {
              if (hot.includes(actorId)) hits++;
            }
          }
          const selectedSet = new Set(selected);
          if (mode === 'mru') {
            // The earliest due instant in the ready queue is always represented in the batch:
            // no hot resident due later may jump ahead of the frontier.
            const frontierDue = Math.min(...readyEntries.map((entry) => entry.nextWakeAt));
            const selectedDue = readyEntries
              .filter((entry) => selectedSet.has(entry.actorId))
              .map((entry) => entry.nextWakeAt);
            expect(Math.min(...selectedDue)).toBe(frontierDue);
          }
          for (const index of ready) {
            if (selectedSet.has(ids[index]!)) continue;
            maxObservedDeferrals = Math.max(maxObservedDeferrals, 1);
          }
          for (const actorId of selected) {
            dispatched++;
            const index = ids.indexOf(actorId);
            if (!servedTick.has(actorId)) servedTick.set(actorId, tick);
            lastTurnOrdinal.set(actorId, tick * 1000 + dispatched);
            due[index] = tick + gap(index);
            if (mode === 'off') touch(actorId);
          }
          ready = ready.filter((index) => !selectedSet.has(ids[index]!));
        }
        if (mode === 'mru') {
          maxObservedDeferrals = Math.max(
            maxObservedDeferrals,
            scheduler.stats().maxObservedDeferrals,
          );
        }
      }
      return {
        hits: mode === 'mru' ? scheduler.stats().hotCohortHits : hits,
        dispatched: mode === 'mru' ? scheduler.stats().dispatched : dispatched,
        servedTick,
        maxObservedDeferrals,
      };
    };

    const fifo = runArm('off');
    const mru = runArm('mru');
    const fifoRate = fifo.hits / fifo.dispatched;
    const mruRate = mru.hits / mru.dispatched;
    expect(mruRate).toBeGreaterThan(Math.max(0.05, fifoRate * 3));
    // Every resident got served, and within a bounded number of ticks.
    expect(mru.servedTick.size).toBe(RESIDENTS);
    expect(Math.max(...mru.servedTick.values())).toBeLessThan(TICKS / 4);
    expect(mru.maxObservedDeferrals).toBeGreaterThanOrEqual(3);
    expect(mru.maxObservedDeferrals).toBeLessThanOrEqual(RESIDENTS);
    const summary = new WakeLocalityScheduler(
      wakeLocalityConfig({ mode: 'mru', concurrency: SLOTS_PER_DISPATCH, hotCohortSize: HOT }),
    );
    summary.rank(
      ids.map((actorId, index) => ({ actorId, nextWakeAt: index })),
      0,
      SLOTS_PER_DISPATCH,
    );
    expect(summary.stats().dispatched).toBe(SLOTS_PER_DISPATCH);
    expect(summary.stats().hotCohortHitRate).toBeGreaterThanOrEqual(0);
  });

  test('runner off is identical to the existing path; mru reports locality stats', async () => {
    const run = async (wakeLocality: WakeLocalityConfig | undefined) => {
      const root = mkdtempSync(join(tmpdir(), 'wake-locality-runner-'));
      roots.push(root);
      const manifest = createTownManifest({
        profile: 'county-g2',
        count: 150,
        initialization: 'settled',
        definition: {
          ...COUNTY_TOWN_2024_G2_DEFINITION,
          id: 'test-wake-locality',
          gen2: {
            ...COUNTY_TOWN_2024_G2_DEFINITION.gen2,
            version: 'gen2-v1',
            scheduling: {
              wakeWindow: { lookaheadMs: 30 * MINUTE, holdAtPlace: true, openingSpreadMs: 0 },
            },
          },
        },
      });
      const runtime = new OpenSocietyRuntime(root, manifest);
      try {
        const opening = runtime.state.world.clock.now;
        const started: { actorId: string; simulationTime: number }[] = [];
        const perActor = new Map<string, number>();
        const outcome = await runResidentOpportunities({
          runtime,
          endpoint: 'http://127.0.0.1:1',
          token: () => 'unused',
          directory: (actorId) => join(root, 'driver', actorId),
          concurrency: 2,
          timeoutMs: 30_000,
          failure: { kind: 'stop' },
          untilMs: opening + 3 * 3_600_000,
          ...(wakeLocality === undefined ? {} : { wakeLocality }),
          createDriver: ({ actorId }) => ({
            id: 'scripted-wake-locality',
            async run({ invoke }) {
              const count = (perActor.get(actorId) ?? 0) + 1;
              perActor.set(actorId, count);
              const now = runtime.state.world.clock.now;
              const result = await invoke({
                name: 'schedule.wait',
                arguments: { until: now + 45 * MINUTE, summary: '' },
                requestId: `wait-${actorId}-${count}`,
              });
              if (!result.ok) throw new Error(result.error);
              return { status: 'completed', summary: '' };
            },
          }),
          onEvent: (event) => {
            if (event.kind === 'started')
              started.push({ actorId: event.actorId, simulationTime: event.simulationTime });
          },
        });
        return { outcome, started };
      } finally {
        runtime.close();
      }
    };
    const baseline = await run(undefined);
    const off = await run(wakeLocalityConfig({ mode: 'off', concurrency: 2 }));
    expect(off.started).toEqual(baseline.started);
    expect(off.outcome.status).toBe('until-reached');
    expect(off.outcome.wakeLocality).toBeUndefined();
    const mru = await run(wakeLocalityConfig({ mode: 'mru', concurrency: 2 }));
    expect(mru.outcome.status).toBe('until-reached');
    expect(mru.outcome.wakeLocality?.mode).toBe('mru');
    expect(mru.outcome.wakeLocality?.dispatched).toBeGreaterThan(0);
  }, 60_000);
});
