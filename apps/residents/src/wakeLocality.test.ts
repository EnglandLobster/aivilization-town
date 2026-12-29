import { rmSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import { WakeLocalityScheduler, wakeLocalityConfig, type WakeLocalityReady } from './wakeLocality';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const MINUTE = 60_000;

describe('wakeLocality ready-queue ordering', () => {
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
});
