/**
 * `wake-window-v1` under the real runner and runtime, with scripted residents whose wakes take
 * wall-clock time: the clock moves while wakes run but never past the window's horizon, a resident
 * due where an earlier wake still runs waits for it, the opening is spread, and the journal
 * replays to the same town byte for byte.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import {
  createTownManifest,
  digest,
  OpenSocietyRuntime,
  COUNTY_TOWN_2024_G2_DEFINITION,
} from '@aivilization/worker';
import { residentOpportunities, runResidentOpportunities } from './opportunityRunner';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const MINUTE = 60_000;
const LOOKAHEAD = 30 * MINUTE;
const SPREAD = 60 * MINUTE;

function town(count: number) {
  const root = mkdtempSync(join(tmpdir(), 'wake-window-'));
  roots.push(root);
  const manifest = createTownManifest({
    count,
    definition: {
      ...COUNTY_TOWN_2024_G2_DEFINITION,
      id: 'test-gen2-scheduling',
      gen2: {
        ...COUNTY_TOWN_2024_G2_DEFINITION.gen2,
        version: 'gen2-v1',
        scheduling: {
          wakeWindow: { lookaheadMs: LOOKAHEAD, holdAtPlace: true, openingSpreadMs: SPREAD },
        },
      },
    },
  });
  // Half the town at one place, half at another: the place rule has someone to hold.
  const ids = manifest.residents.map((resident) => resident.id);
  const places = Object.keys(manifest.initialWorld.locations).sort();
  const placeA = places[0]!;
  const placeB = places[1] ?? placeA;
  const agents = Object.fromEntries(
    Object.entries(manifest.initialWorld.agents).map(([id, agent]) => [
      id,
      {
        ...agent,
        locationId: asLocationId(ids.indexOf(id) % 2 === 0 ? placeA : placeB),
      },
    ]),
  );
  const runtime = new OpenSocietyRuntime(root, {
    ...manifest,
    initialWorld: { ...manifest.initialWorld, agents },
  });
  return { root, runtime };
}

test('the clock moves under running wakes within the window; a place keeps time order; replay is exact', async () => {
  const { root, runtime } = town(150);
  const opening = runtime.state.world.clock.now;
  const policy = runtime.manifest.policy;
  expect(policy.wakeWindow).toEqual({
    version: 'wake-window-v1',
    lookaheadMs: LOOKAHEAD,
    holdAtPlace: true,
    openingSpreadMs: SPREAD,
  });
  // The opening is spread over grid instants within the window, not one instant for all.
  const firsts = Object.values(runtime.state.residents).map((resident) => resident.nextWakeAt);
  expect(new Set(firsts).size).toBeGreaterThan(1);
  for (const at of firsts) {
    expect(at - opening).toBeGreaterThanOrEqual(0);
    expect(at - opening).toBeLessThan(SPREAD);
    expect(at % policy.wakeGrid!.quantumMs).toBe(0);
  }
  const running = new Map<string, { readonly startedAt: number; readonly place: string }>();
  let lead = 0;
  let wakes = 0;
  let draw = 7;
  const untilMs = opening + 8 * 3_600_000;
  const outcome = await runResidentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 4,
    timeoutMs: 60_000,
    failure: { kind: 'stop' },
    untilMs,
    createDriver: ({ actorId }) => ({
      id: 'scripted-latency',
      async run({ invoke }) {
        const now = runtime.state.world.clock.now;
        const place = runtime.state.world.agents[actorId]!.locationId!;
        // Nobody at this place started before now and is still running.
        for (const other of running.values())
          if (other.place === place) expect(other.startedAt).toBe(now);
        running.set(actorId, { startedAt: now, place });
        wakes++;
        draw = (draw * 1_103_515_245 + 12_345) % 2 ** 31;
        await new Promise((resolve) => setTimeout(resolve, 2 + (draw % 25)));
        // The clock may have moved meanwhile, never beyond the oldest running wake's window.
        const oldest = Math.min(...[...running.values()].map((wake) => wake.startedAt));
        lead = Math.max(lead, runtime.state.world.clock.now - oldest);
        expect(runtime.state.world.clock.now - oldest).toBeLessThanOrEqual(LOOKAHEAD);
        const result = await invoke({
          name: 'schedule.wait',
          arguments: {
            until: runtime.state.world.clock.now + (20 + (draw % 70)) * MINUTE,
            summary: 'later',
          },
          requestId: `wait-${actorId}-${wakes}`,
        });
        running.delete(actorId);
        if (!result.ok) throw new Error(result.error);
        return { status: 'completed', summary: '' };
      },
    }),
  });
  expect(outcome.status).toBe('until-reached');
  expect(wakes).toBeGreaterThan(30);
  // The window was used: some wake committed after the clock had moved past its start.
  expect(lead).toBeGreaterThan(0);
  // The digest is over canonical JSON: equal digests are byte-identical canonical states.
  const live = digest(runtime.state);
  runtime.close();
  const replayed = new OpenSocietyRuntime(root);
  try {
    expect(digest(replayed.state)).toBe(live);
  } finally {
    replayed.close();
  }
});

test('a stretch may end on its instant while wakes run on into the next; replay is exact', async () => {
  const { root, runtime } = town(150);
  const opening = runtime.state.world.clock.now;
  let running = 0;
  let draw = 3;
  const wakes = residentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 60,
    timeoutMs: 60_000,
    failure: { kind: 'stop' },
    createDriver: ({ actorId }) => ({
      id: 'scripted-latency',
      async run({ invoke, turnId }) {
        running++;
        const startedAt = runtime.state.world.clock.now;
        draw = (draw * 1_103_515_245 + 12_345) % 2 ** 31;
        await new Promise((resolve) => setTimeout(resolve, 2 + (draw % 25)));
        const { now } = runtime.state.world.clock;
        expect(now - startedAt).toBeLessThanOrEqual(LOOKAHEAD);
        const until = now + (20 + (draw % 70)) * MINUTE;
        const result = await invoke({
          name: 'schedule.wait',
          arguments: { until, summary: 'later' },
          requestId: `wait-${actorId}-${turnId}`,
        });
        running--;
        if (!result.ok) throw new Error(result.error);
        return { status: 'completed', summary: '' };
      },
    }),
  });
  let outlasted = 0;
  const hours = 6;
  for (let hour = 1; hour <= hours; hour++) {
    const untilMs = opening + hour * 60 * MINUTE;
    const { status } = await wakes.run({ untilMs, keepRunning: hour < hours });
    expect(status).toBe('until-reached');
    expect(runtime.state.world.clock.now).toBe(untilMs);
    if (running > 0) outlasted++;
  }
  expect(outlasted).toBeGreaterThan(0);
  expect(running).toBe(0);
  const live = digest(runtime.state);
  runtime.close();
  const replayed = new OpenSocietyRuntime(root);
  try {
    expect(digest(replayed.state)).toBe(live);
  } finally {
    replayed.close();
  }
}, 60_000);
