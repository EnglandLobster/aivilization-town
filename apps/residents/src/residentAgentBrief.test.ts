/**
 * Regression (money-cents-v1 × human-units-v1): a gen2 town's context already shows money as 元
 * text ("2530 元"); the status header and identity brief print it instead of formatting a number
 * (`value.toFixed is not a function` failed every gen2 wake before the first model request).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, OpenSocietyRuntime, townV2LifeFeatures } from '@aivilization/worker';
import { identityBrief, statusHeader } from './residentAgentBrief';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('a county-g2 resident reads cash as the town wrote it in 元', { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'brief-g2-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  try {
    const actor = Object.keys(runtime.state.residents).sort()[0]!;
    const context = runtime.context(actor) as unknown as Record<string, unknown>;
    const balance = (context.standing as { balance: unknown }).balance;
    expect(typeof balance).toBe('string');
    expect(statusHeader(context)).toContain(`现金 ${String(balance)}`);
    expect(identityBrief(context)).toContain(`现金 ${String(balance)}。`);
    expect(statusHeader(context)).not.toMatch(/元 元/u);
  } finally {
    runtime.close();
  }
});
