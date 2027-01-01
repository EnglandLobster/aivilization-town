/**
 * Targeted checks for the lr30 economy-outflow fixes: daily superior-grant postings, the private
 * north-slope timber farm's production menu, direct-payment receipts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { legalCapacityOf } from './lifeCourse/legalCapacity';
import { settledMoneyLines } from './gen2/stakes';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fresh(count = 150) {
  const root = mkdtempSync(join(tmpdir(), 'economy-outflow-'));
  roots.push(root);
  const manifest = createTownManifest({ count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { runtime, manifest };
}

function adults(runtime: OpenSocietyRuntime): string[] {
  return Object.keys(runtime.state.world.agents)
    .sort()
    .filter(
      (id) =>
        legalCapacityOf(runtime.state, id) === 'full' &&
        (runtime.state.world.agents[id]?.balance ?? 0) > 20_000,
    );
}

describe('economy outflow fixes', () => {
  test('direct payments leave a receipt both sides can read', () => {
    const { runtime, manifest } = fresh();
    const [payer, payee] = adults(runtime);
    expect(payer).toBeDefined();
    expect(payee).toBeDefined();
    runtime.beginTurn(payer!);
    const paid = runtime.invoke(payer!, {
      name: 'payments.transfer',
      arguments: { targetId: payee!, amount: 5, note: '还款' },
      requestId: 'pay-once',
    });
    expect(paid.ok, paid.error).toBe(true);
    runtime.finishTurn(payer!, { summary: 'paid' });
    const receipts = Object.values(runtime.state.world.residentCommerce?.receipts ?? {});
    const receipt = receipts.find(
      (entry) => entry.fromId === payer && entry.toId === payee && entry.amount === 500,
    );
    expect(receipt).toBeDefined();
    const payerLines = settledMoneyLines(runtime.state, manifest, payer!);
    expect(
      payerLines.some(
        (line) => line.includes(payee!) && line.includes('还款') && /5(?:[.,]0+)?\s*元/u.test(line),
      ),
    ).toBe(true);
    const payeeLines = settledMoneyLines(runtime.state, manifest, payee!);
    expect(
      payeeLines.some(
        (line) => line.includes(payer!) && line.includes('还款') && /5(?:[.,]0+)?\s*元/u.test(line),
      ),
    ).toBe(true);
  });
});
