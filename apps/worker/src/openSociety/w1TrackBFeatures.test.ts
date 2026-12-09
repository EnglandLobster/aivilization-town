import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { assembleCapabilityCatalog, W1_CATALOG_FRAGMENTS } from './w1CatalogFragments';
import { W1_FEATURE_KEYS, assertW1FeatureRegistry, w1Feature } from './w1FeatureRegistry';
import {
  STANDING_ORDERS_V1_KEY,
  STANDING_ORDERS_V1_REGISTRATION,
  assertStandingOrdersV1Ledger,
  assertStandingOrdersV1Terms,
  standingOrdersV1Active,
  standingOrdersV1CatalogFragment,
  standingOrdersV1Terms,
} from './standingOrdersV1';
import {
  ENTERPRISE_PNL_V1_KEY,
  ENTERPRISE_PNL_V1_REGISTRATION,
  enterprisePnlV1Active,
  enterprisePnlV1CatalogFragment,
  enterprisePnlV1Enabled,
  enterprisePnlV1Statement,
} from './enterprisePnlV1';
import {
  HOUSEHOLD_LEDGER_V1_KEY,
  HOUSEHOLD_LEDGER_V1_REGISTRATION,
  householdLedgerV1Active,
  householdLedgerV1CatalogFragment,
  householdLedgerV1Enabled,
  householdLedgerV1Statement,
} from './householdLedgerV1';
import type { TownDefinition } from '@aivilization/world';

const orders = {
  version: 'standing-orders-v1',
  maxOpenPerResident: 3,
  executionCadenceMs: 1_000,
  defaultDue: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 0, graceMs: 0 },
} as const;
const definition = { w1: { orders } } as unknown as TownDefinition;

describe('standing-orders-v1 feature module', () => {
  test('names its registry row, stays off by default and reads the definition clause', () => {
    expect(STANDING_ORDERS_V1_KEY).toBe('standing-orders-v1');
    expect(STANDING_ORDERS_V1_REGISTRATION).toEqual(w1Feature('standing-orders-v1'));
    expect(standingOrdersV1Active([])).toBe(false);
    expect(standingOrdersV1Active(['standing-orders-v1'])).toBe(true);
    expect(standingOrdersV1Terms(definition)).toBe(orders);
    expect(() => assertStandingOrdersV1Terms(orders)).not.toThrow();
    expect(() => assertStandingOrdersV1Terms({ ...orders, maxOpenPerResident: 0 })).toThrow(
      'max-open',
    );
    expect(() => assertStandingOrdersV1Terms({ ...orders, executionCadenceMs: 0 })).toThrow(
      'cadence',
    );
    expect(() => assertStandingOrdersV1Terms({ ...orders, version: 'v0' as never })).toThrow(
      'version',
    );
    expect(() =>
      assertStandingOrdersV1Ledger({ version: 'standing-orders-v1', orders: {} }),
    ).not.toThrow();
    expect(standingOrdersV1CatalogFragment()).toEqual({
      feature: 'standing-orders-v1',
      tools: [],
      skillPages: [],
    });
  });
});

describe('report feature modules', () => {
  test('both report rows are registered, independent and off by default', () => {
    expect(ENTERPRISE_PNL_V1_KEY).toBe('enterprise-pnl-v1');
    expect(HOUSEHOLD_LEDGER_V1_KEY).toBe('household-ledger-v1');
    expect(ENTERPRISE_PNL_V1_REGISTRATION).toEqual(w1Feature('enterprise-pnl-v1'));
    expect(HOUSEHOLD_LEDGER_V1_REGISTRATION).toEqual(w1Feature('household-ledger-v1'));
    expect(enterprisePnlV1Active([])).toBe(false);
    expect(householdLedgerV1Active([])).toBe(false);
    expect(enterprisePnlV1Active(['enterprise-pnl-v1'])).toBe(true);
    expect(householdLedgerV1Active(['household-ledger-v1'])).toBe(true);
    expect(enterprisePnlV1Enabled({ w1: {} } as never, ['enterprise-pnl-v1'])).toBe(true);
    expect(householdLedgerV1Enabled({ w1: {} } as never, ['household-ledger-v1'])).toBe(true);
    expect(enterprisePnlV1Enabled({}, ['enterprise-pnl-v1'])).toBe(false);
    expect(householdLedgerV1Enabled({}, ['household-ledger-v1'])).toBe(false);
    expect(enterprisePnlV1CatalogFragment()).toEqual({
      feature: 'enterprise-pnl-v1',
      tools: [],
      skillPages: [],
    });
    expect(householdLedgerV1CatalogFragment()).toEqual({
      feature: 'household-ledger-v1',
      tools: [],
      skillPages: [],
    });
  });

  test('the feature wrappers delegate to the owning package folds', () => {
    const pnl = enterprisePnlV1Statement(
      [
        { entryId: 'sale', enterpriseId: 'ent', at: 1, account: 'revenue', amount: 10 },
        { entryId: 'wage', enterpriseId: 'ent', at: 1, account: 'wages', amount: 3 },
      ],
      { enterpriseId: 'ent', from: 0, to: 2, currency: 'CNY' },
    );
    expect(pnl.net).toBe(7);
    const ledger = householdLedgerV1Statement(
      [
        { entryId: 'wage', householdId: 'h', at: 1, category: 'wages', amount: 10 },
        { entryId: 'food', householdId: 'h', at: 1, category: 'consumption', amount: 4 },
      ],
      { householdId: 'h', from: 0, to: 2, currency: 'CNY' },
    );
    expect(ledger.net).toBe(6);
  });
});

describe('default-off zero drift and removal drill', () => {
  test('every W1 switch off leaves the catalog and fragments at the baseline', () => {
    expect(() => assertW1FeatureRegistry()).not.toThrow();
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [])).toBe(OPEN_SOCIETY_TOOLS);
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [...W1_FEATURE_KEYS])).toBe(
      OPEN_SOCIETY_TOOLS,
    );
    for (const fragment of W1_CATALOG_FRAGMENTS) {
      expect(fragment.tools).toEqual([]);
      expect(fragment.skillPages).toEqual([]);
    }
    for (const key of ['standing-orders-v1', 'enterprise-pnl-v1', 'household-ledger-v1'] as const)
      expect(w1Feature(key).enabledByDefault).toBe(false);
  });

  test('removing the feature directories leaves the registry and catalog compiled', () => {
    const registry = readFileSync(join(__dirname, 'w1FeatureRegistry.ts'), 'utf8');
    const fragments = readFileSync(join(__dirname, 'w1CatalogFragments.ts'), 'utf8');
    const catalog = readFileSync(join(__dirname, 'catalog.ts'), 'utf8');
    for (const source of [registry, fragments, catalog]) {
      expect(source).not.toContain('./standingOrdersV1');
      expect(source).not.toContain('./enterprisePnlV1');
      expect(source).not.toContain('./householdLedgerV1');
    }
  });
});
