/**
 * The town's clock under the real runner and runtime, with scripted residents whose steps take
 * wall-clock time: what somebody does is done at the instant they were shown, a slow one holds the
 * town no longer than the pace says and is asked again where it has come to, the opening is spread,
 * and the journal replays to the same town byte for byte.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createTownManifest,
  digest,
  OpenSocietyRuntime,
  COUNTY_TOWN_2024_G2_DEFINITION,
} from '@aivilization/worker';
import { residentOpportunities, type ResidentDriverFactory } from './opportunityRunner';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const MINUTE = 60_000;
const SPREAD = 60 * MINUTE;
/** A step is 2 to 14 ms; one in twelve is an answer the town does not wait for. */
const PACE = { goesOnMs: 20, townWaitsMs: 60 };
const SLOW_MS = 400;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function town() {
  const root = mkdtempSync(join(tmpdir(), 'town-clock-'));
  roots.push(root);
  return {
    root,
    runtime: new OpenSocietyRuntime(
      root,
      createTownManifest({ count: 150, definition: COUNTY_TOWN_2024_G2_DEFINITION }),
    ),
  };
}

test('what is done is done at the instant it was decided for, and a slow model holds nobody', async () => {
  const { root, runtime } = town();
  const opening = runtime.state.world.clock.now;
  const now = () => runtime.state.world.clock.now;
  const { wakeGrid } = runtime.manifest.policy;
  // The opening is spread over grid instants, not one instant for all.
  const firsts = Object.values(runtime.state.residents).map((resident) => resident.nextWakeAt);
  expect(new Set(firsts).size).toBeGreaterThan(1);
  for (const at of firsts) {
    expect(at - opening).toBeGreaterThanOrEqual(0);
    expect(at - opening).toBeLessThan(SPREAD);
    expect(at % wakeGrid!.quantumMs).toBe(0);
  }
  let draw = 7;
  const random = () => (draw = (draw * 1_103_515_245 + 12_345) % 2 ** 31);
  const seen = { late: 0, wentOn: 0, slow: 0, slowMs: 0 };
  /** Who the clock overtook, and where the town was then. */
  const overtaken = new Map<string, number>();
  const createDriver: ResidentDriverFactory = ({ actorId }) => ({
    id: 'scripted-latency',
    async run({ invoke, budget, turnId }) {
      const shown = now();
      const since = overtaken.get(actorId);
      overtaken.delete(actorId);
      // Asked again at once: where the town had come to, or at the next instant.
      if (since !== undefined) expect(shown - since).toBeLessThanOrEqual(wakeGrid!.quantumMs);
      let heard = false;
      for (let steps = 1 + (random() % 5); ; steps--) {
        budget!.asks();
        const slow = random() % 12 === 0;
        if (slow) {
          seen.slow++;
          seen.slowMs += SLOW_MS;
        }
        await sleep(slow ? SLOW_MS : 2 + (random() % 13));
        if (!budget!.isInTime()) {
          expect(now()).toBeGreaterThan(shown);
          seen.late++;
          overtaken.set(actorId, now());
          return { status: 'completed', summary: '', goesOn: heard ? 'heard' : 'unheard' };
        }
        expect(now()).toBe(shown);
        heard = true;
        if (steps > 1 && budget!.isLong()) {
          seen.wentOn++;
          overtaken.set(actorId, now());
          return { status: 'completed', summary: '', goesOn: 'heard' };
        }
        if (steps > 1) continue;
        const result = await invoke({
          name: 'schedule.wait',
          arguments: { until: shown + (20 + (random() % 70)) * MINUTE, summary: 'later' },
          requestId: `wait-${actorId}-${turnId}`,
        });
        expect([result.error, now()]).toEqual([undefined, shown]);
        return { status: 'completed', summary: '' };
      }
    },
  });
  const wakes = residentOpportunities({
    runtime,
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 60,
    timeoutMs: 60_000,
    pace: PACE,
    failure: { kind: 'stop' },
    createDriver,
  });
  const from = Date.now();
  // In stretches of an hour: one may end while requests are still out.
  const hours = 6;
  for (let hour = 1; hour <= hours; hour++) {
    const untilMs = opening + hour * 60 * MINUTE;
    const { status } = await wakes.run({ untilMs, keepRunning: hour < hours });
    expect([status, now()]).toEqual(['until-reached', untilMs]);
  }
  for (const count of [seen.late, seen.wentOn, seen.slow]) expect(count).toBeGreaterThan(0);
  // Waiting out every slow answer, one instant after another, would have taken longer than it all did.
  expect(Date.now() - from).toBeLessThan(seen.slowMs);
  // The digest is over canonical JSON: equal digests are byte-identical canonical states.
  const live = digest(runtime.state);
  runtime.close();
  const replayed = new OpenSocietyRuntime(root);
  try {
    expect(digest(replayed.state)).toBe(live);
  } finally {
    replayed.close();
  }
}, 60_000);
