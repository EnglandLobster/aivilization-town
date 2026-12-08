import { createEventEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { w1Feature, W1_FEATURE_REGISTRY } from '../../w1FeatureRegistry';
import {
  applyPortTradeToMonthlyImports,
  assertOutsidePortV3Policy,
  importMonthKey,
  initialMonthlyImports,
  monthlyImportPeriod,
  OUTSIDE_PORT_V3_POLICY,
  OUTSIDE_PORT_V3_POLICY_VERSION,
  queryMonthlyImports,
} from './index';

const DAY = 86_400_000;

function trade(input: {
  readonly id: string;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly total: number;
  readonly at: number;
}) {
  return createEventEnvelope({
    id: input.id,
    simulationId: 'sim-imports',
    type: 'PortTradeSettledV3' as const,
    occurredAt: input.at,
    sequence: 1,
    payload: {
      commodity: input.commodity,
      direction: input.direction,
      quantity: input.quantity,
      referencePrice: 1,
      unitPrice: input.total / input.quantity,
      freight: 0,
      total: input.total,
      at: input.at,
      counterparty: 'outside' as const,
    },
  });
}

describe('monthly import table', () => {
  test('the feature policy is versioned and validated', () => {
    expect(OUTSIDE_PORT_V3_POLICY.version).toBe(OUTSIDE_PORT_V3_POLICY_VERSION);
    expect(() => assertOutsidePortV3Policy(OUTSIDE_PORT_V3_POLICY)).not.toThrow();
    expect(() => assertOutsidePortV3Policy({ version: 'other' } as never)).toThrow(
      'invalid-outside-port-v3-policy',
    );
  });

  test('imports are folded by month and commodity, exports are not', () => {
    let table = initialMonthlyImports();
    table = applyPortTradeToMonthlyImports(
      table,
      trade({ id: 'a', commodity: 'Apple', direction: 'import', quantity: 2, total: 20, at: 0 }),
    );
    table = applyPortTradeToMonthlyImports(
      table,
      trade({ id: 'b', commodity: 'Apple', direction: 'import', quantity: 3, total: 33, at: DAY }),
    );
    table = applyPortTradeToMonthlyImports(
      table,
      trade({ id: 'c', commodity: 'Pear', direction: 'import', quantity: 1, total: 7, at: DAY }),
    );
    table = applyPortTradeToMonthlyImports(
      table,
      trade({ id: 'd', commodity: 'Apple', direction: 'export', quantity: 9, total: 90, at: DAY }),
    );
    const period = monthlyImportPeriod(table, 0);
    expect(period.period).toBe(importMonthKey(0));
    expect(period.lines).toEqual([
      { commodity: 'Apple', quantity: 5, amount: 53, trades: 2 },
      { commodity: 'Pear', quantity: 1, amount: 7, trades: 1 },
    ]);
    expect(period.totals).toEqual({ quantity: 6, amount: 60, trades: 3 });
    expect(monthlyImportPeriod(table, 1).lines).toEqual([]);
  });

  test('the read query is gated: a town without the policy gets no table', () => {
    expect(() =>
      queryMonthlyImports({
        policy: undefined,
        events: [],
        periodIndex: 0,
      }),
    ).toThrow('outside-port-v3-disabled');
    const period = queryMonthlyImports({
      policy: OUTSIDE_PORT_V3_POLICY,
      events: [
        trade({ id: 'a', commodity: 'Apple', direction: 'import', quantity: 2, total: 20, at: 0 }),
      ],
      periodIndex: 0,
    });
    expect(period.lines[0]).toMatchObject({ commodity: 'Apple', quantity: 2, amount: 20 });
  });

  test('the registry row points at the port terms and this feature directory', () => {
    const row = w1Feature('outside-port-v3');
    expect(row.manifestParameter).toBe('w1.port');
    expect(row.policyVersion).toBe('outside-port-v3');
    expect(row.projectionReducers).toContain('portTrade');
    expect(row.enabledByDefault).toBe(false);
    expect(W1_FEATURE_REGISTRY.filter((feature) => feature.key === 'outside-port-v3')).toHaveLength(
      1,
    );
  });
});
