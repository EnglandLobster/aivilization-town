/**
 * Continuous mode (`run --until-ms` / `--hours`, harness-v2 soak P2): the soak scheduled three
 * reply wakes after the bank president spoke and consumed none, because the protocol advanced the
 * clock between short `run --turns` sessions. A continuous run moves the clock only between due
 * wakes, so the listener's reply wake runs, and it stops exactly at its instant.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  serializableWorldPolicy,
  TOWN_BODY_TERMS,
  TOWN_REPLY_WAKE,
} from '@aivilization/worker';
import { runResidentOpportunities } from './opportunityRunner';
import { continuousUntil } from './operator/residentRun';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function town() {
  const root = mkdtempSync(join(tmpdir(), 'continuous-run-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'continuous-run',
    simulationId: 'continuous-run',
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    interrupts: { ...TOWN_BODY_TERMS.interrupts, replyWake: TOWN_REPLY_WAKE },
    publicRegistries: true,
    marketStreet: true,
    nearby: true,
    residentMemory: true,
  });
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        { ...agent, locationId: asLocationId('workshop'), job: null },
      ]),
    ),
  };
  return new OpenSocietyRuntime(root, {
    ...base,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
  });
}

test('a continuous run consumes the reply wake that speech scheduled and stops at its instant', async () => {
  const runtime = town();
  try {
    // The listener wakes first at each instant, so the speech falls between its wakes.
    const [listener, speaker] = Object.keys(runtime.state.residents).sort() as [string, string];
    const start = runtime.state.world.clock.now;
    const untilMs = start + 3 * 3_600_000;
    const wakes: { actorId: string; at: number; reply?: unknown }[] = [];
    let spoke = false;
    const outcome = await runResidentOpportunities({
      runtime,
      endpoint: 'http://127.0.0.1:1',
      token: () => 'unused',
      directory: () => join(roots[0]!, 'driver'),
      concurrency: 1,
      timeoutMs: 10_000,
      failure: { kind: 'stop' },
      untilMs,
      createDriver: ({ actorId }) => ({
        id: 'scripted',
        async run({ context, invoke }) {
          const reply = (context as { replyWake?: unknown }).replyWake;
          wakes.push({ actorId, at: runtime.state.world.clock.now, reply });
          // The speaker talks on a later wake, while the listener is between wakes of their own.
          if (actorId === speaker && !spoke && runtime.state.world.clock.now > start) {
            spoke = true;
            const said = await invoke({
              name: 'nearby.speak',
              arguments: { recipientIds: [listener], content: '早上好，银行今天开张，利率公开。' },
              requestId: `speak-${actorId}`,
            });
            expect(said.ok, said.error).toBe(true);
          }
          return { status: 'completed', summary: '' };
        },
      }),
    });
    expect(outcome.status).toBe('until-reached');
    expect(runtime.state.world.clock.now).toBe(untilMs);
    const replies = wakes.filter((wake) => wake.actorId === listener && wake.reply !== undefined);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.reply).toEqual({ speakerId: speaker, maxSteps: TOWN_REPLY_WAKE.maxSteps });
    expect(replies[0]!.at).toBeLessThan(untilMs);
    // Nothing ran at or after the end instant.
    expect(wakes.every((wake) => wake.at < untilMs)).toBe(true);
  } finally {
    runtime.close();
  }
});

test('--hours and --until-ms are free-mode only, exclusive, and after now', () => {
  expect(continuousUntil({ mode: 'free', hours: '2' }, 1_000)).toBe(1_000 + 7_200_000);
  expect(continuousUntil({ mode: 'free', 'until-ms': '5000' }, 1_000)).toBe(5_000);
  expect(continuousUntil({ mode: 'free' }, 1_000)).toBeUndefined();
  expect(() => continuousUntil({ mode: 'verification', hours: '1' }, 0)).toThrow(
    'until-is-only-for-free-mode',
  );
  expect(() => continuousUntil({ mode: 'free', hours: '1', 'until-ms': '9' }, 0)).toThrow(
    'until-ms-and-hours-conflict',
  );
  expect(() => continuousUntil({ mode: 'free', 'until-ms': '500' }, 1_000)).toThrow(
    'until-is-not-after-now',
  );
});
