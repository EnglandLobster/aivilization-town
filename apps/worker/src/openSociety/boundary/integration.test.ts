import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { afterEach, expect, test } from 'vitest';
import { parseBopReport } from '@aivilization/observability';
import { serializableWorldPolicy } from '../manifest';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { executeCityAppQuery } from '../cityApps/cityAppQuery';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

function ledgerFlags() {
  return {
    publicRegistries: true,
    marketStreet: true,
    attestedReviews: true,
    cityLedgers: true,
  } as const;
}

function town(withBalanceOfPayments: boolean, outsideTrader = false) {
  const root = mkdtempSync(join(tmpdir(), 'bop-town-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count: 2,
    seed: 'bop-town',
    initialization: 'settled',
    ...ledgerFlags(),
    ...(outsideTrader ? { outsideTrader: true } : {}),
    ...(withBalanceOfPayments ? { balanceOfPayments: true } : {}),
  });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          balance: 5_000,
          locationId: asLocationId('market'),
          inventory: { Apple: 400 },
          physiology: { energy: 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const [a] = m.residents.map((resident) => resident.id) as [string, string];
  let ordinal = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `b${++ordinal}` });
    runtime.finishTurn(actor, { summary: 'Engineering test only' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  return { runtime, a, ok };
}

test('feature off: no sub-projection and the government view is not listed', () => {
  const t = town(false);
  const state = t.runtime.state;
  expect('balanceOfPayments' in state).toBe(false);
  expect(() =>
    executeCityAppQuery({
      state,
      actorId: t.a,
      args: { app: 'government', operation: 'balance-of-payments' },
    }),
  ).toThrow('unknown-city-app-operation');
});

test('feature on: a market trade reconciles and the report validates as bop-report-v1', () => {
  const t = town(true);
  const before = t.runtime.state.world.moneySupply;
  t.ok(t.a, 'world.trade', { commodityName: 'Apple', quantity: 3, side: 'sell' });
  const state = t.runtime.state;
  const report = state.balanceOfPayments!.fold;
  expect(report.byCategory.goods.credits).toBeGreaterThan(0);
  const data = executeCityAppQuery({
    state,
    actorId: t.a,
    args: { app: 'government', operation: 'balance-of-payments' },
  }).data as {
    app: string;
    operation: string;
    balanceOfPayments: unknown;
  };
  expect(data.app).toBe('government');
  expect(data.operation).toBe('balance-of-payments');
  const parsed = parseBopReport(data.balanceOfPayments);
  expect(parsed.contract).toBe('bop-report-v1');
  expect(parsed.reconciliation.moneySupplyChange).toBe(state.world.moneySupply - before);
  expect(parsed.reconciliation.reconciled).toBe(true);
  expect(parsed.unclassified.count).toBe(0);
  expect(parsed.flows.some((line) => line.category === 'goods' && line.direction === 'in')).toBe(
    true,
  );
});

test('feature on with the outside trader: the spread is its own line, not goods', () => {
  const t = town(true, true);
  t.ok(t.a, 'world.trade', { commodityName: 'Apple', quantity: 2, side: 'buy' });
  const report = executeCityAppQuery({
    state: t.runtime.state,
    actorId: t.a,
    args: { app: 'government', operation: 'balance-of-payments' },
  }).data as { balanceOfPayments: unknown };
  const parsed = parseBopReport(report.balanceOfPayments);
  expect(parsed.unclassified.count).toBe(0);
  expect(parsed.reconciliation.reconciled).toBe(true);
  expect(
    parsed.totals.byCategory.find((line) => line.category === 'market-spread-and-fees')!.debits,
  ).toBeGreaterThan(0);
});
