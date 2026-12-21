import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type { OperatorValues } from '../operator/options';
import { civInit } from './civInit';
import { civRun } from './civRun';

const roots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('civ run --mode free --brain uses the offline brain and each member town memory default', async () => {
  vi.stubEnv('AIVILIZATION_WAKE_LOCALITY', 'off');
  vi.stubEnv('AIVILIZATION_RESIDENT_MEMORY', '');
  vi.stubEnv('AIVILIZATION_RESIDENT_PROMPT_POLICY', '');
  vi.stubEnv('AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS', '');
  vi.stubEnv('AIVILIZATION_LLM_MAX_CONCURRENCY', '');
  const root = mkdtempSync(join(tmpdir(), 'civ-run-brain-'));
  roots.push(root);
  await civInit({
    root,
    roots: [root],
    positionals: ['civ', 'init'],
    values: {
      preset: 'civilization-2024-g2-v2',
      seed: 'civ-run-brain-test',
      'wake-lookahead-minutes': '120',
    } as unknown as OperatorValues,
  });
  const chunks: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  await civRun({
    root,
    roots: [root],
    positionals: ['civ', 'run'],
    values: {
      mode: 'free',
      driver: 'agent',
      hours: '1',
      concurrency: '1',
      timeout: '60000',
      'wake-locality': 'off',
      brain: 'heuristic-v1',
      'brain-seed': 'civ-run-brain-test',
      'outage-backoff-ms': '60000',
      'max-outage-minutes': '180',
    } as unknown as OperatorValues,
  });
  const records = chunks.map((chunk) => JSON.parse(chunk) as Record<string, unknown>);
  expect(records[0]?.driver).toMatchObject({
    model: 'brain:heuristic-v1',
    memory: 'resident-memory-v2',
    brain: { kind: 'heuristic-v1', seed: 'civ-run-brain-test' },
  });
  expect(records.some((record) => record.status === 'until-reached')).toBe(true);
}, 60_000);
