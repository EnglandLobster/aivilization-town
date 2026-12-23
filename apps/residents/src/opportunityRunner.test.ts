/**
 * Stopping the runner: a stop signal that arrives while a batch of due residents is starting
 * must stop the batch before the next turn or model request, finish the in-flight turn safely
 * (handing it back when no call reached town), and let a later run resume from the same state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createOpenSocietyManifest, digest, OpenSocietyRuntime } from '@aivilization/worker';
import { runResidentOpportunities } from './opportunityRunner';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const OUTAGE = { backoffBaseMs: 1_000, maxBackoffMs: 1_000, maxOutageMs: 60_000 };

function town(count: number) {
  const root = mkdtempSync(join(tmpdir(), 'runner-stop-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count,
    seed: 'runner-stop',
    simulationId: 'runner-stop',
    wakeGrid: true,
  });
  return { root, runtime: new OpenSocietyRuntime(root, base) };
}

test('a stop signal starts no further wake or model request and resumes from the requeued turn', async () => {
  const { root, runtime } = town(3);
  const controller = new AbortController();
  // Each driver run stands for the wake's model requests: none may begin after the stop.
  const modelRequests: string[] = [];
  const stopped = await runResidentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 3,
    timeoutMs: 30_000,
    failure: { kind: 'hand-back', outage: OUTAGE },
    signal: controller.signal,
    createDriver: () => ({
      id: 'scripted-stop',
      async run({ signal, actorId }) {
        modelRequests.push(actorId);
        // Arrives while the batch loop is about to start the next due resident.
        setImmediate(() => controller.abort('run-stopped'));
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return { status: 'provider-error', summary: 'run-stopped' };
      },
    }),
  });
  expect(stopped.status).toBe('stopped');
  expect(stopped.started).toBe(1);
  expect(modelRequests).toHaveLength(1);
  const turns = Object.values(runtime.state.turns);
  expect(turns).toHaveLength(1);
  // The in-flight wake made no town call: its opportunity is handed back for the next run.
  expect(turns[0]).toMatchObject({ status: 'provider-error', requeued: true, calls: 0 });

  const resumedRequests: string[] = [];
  const resumed = await runResidentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 3,
    limit: { turns: 3 },
    timeoutMs: 30_000,
    failure: { kind: 'hand-back', outage: OUTAGE },
    createDriver: () => ({
      id: 'scripted-resume',
      run({ actorId }) {
        resumedRequests.push(actorId);
        return Promise.resolve({ status: 'completed' as const, summary: '' });
      },
    }),
  });
  expect(resumed.status).toBe('limit-reached');
  expect(resumedRequests).toHaveLength(3);
  expect([...resumedRequests].sort()).toEqual(Object.keys(runtime.state.residents).sort());
  // The journal replays to the live state after the stop and the resumed run.
  const live = digest(runtime.state);
  runtime.close();
  const replayed = new OpenSocietyRuntime(root);
  try {
    expect(digest(replayed.state)).toBe(live);
  } finally {
    replayed.close();
  }
});

test('a drain starts nobody else and lets the wake that is running finish', async () => {
  const { root, runtime } = town(3);
  const draining = new AbortController();
  const ended = await runResidentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: (actorId) => join(root, 'driver', actorId),
    concurrency: 1,
    timeoutMs: 30_000,
    failure: { kind: 'hand-back', outage: OUTAGE },
    drain: draining.signal,
    createDriver: () => ({
      id: 'scripted-drain',
      async run({ signal }) {
        draining.abort('token-limit-near');
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { status: signal.aborted ? 'provider-error' : 'completed', summary: '' };
      },
    }),
  });
  expect(ended).toMatchObject({ status: 'stopped', started: 1, acted: 1 });
  runtime.close();
});
