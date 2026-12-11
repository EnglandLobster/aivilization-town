/**
 * Block Ⅱ's cadence advance: settling 61 days in one call and one day at a time yields the same
 * facts at the same instants (assessment, withholding, arrears, the roll, district appropriations,
 * a transfer received at its own arrival instant); nothing runs for a key that is off; and the
 * founding slice leaves every non-metro town's world object untouched.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import {
  emptyBranchNetwork,
  foldBranchOpened,
  foldTransferDispatched,
} from '@aivilization/enterprise';
import { EMPTY_FISCAL_LEDGER } from '@aivilization/governance';
import {
  applyWorldEvent,
  createWorldProjection,
  writeW4MetroState,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { advanceW4MetroCadences, W4_METRO_CADENCE_ENTRIES } from './cadenceEntries';
import { foundW4MetroWorldSlice } from './founding';

const DAY = 86_400_000;

const definition = {
  w3: {
    constitution: {
      openingComponents: [
        {
          componentId: 'inst',
          kind: 'institution',
          budget: 12_000,
          establishment: 1,
          scope: { districtId: 'd' },
        },
      ],
    },
  },
  w4: {
    metro: {
      tax: {
        version: 'tax-collection-v1',
        assessedBases: ['property-holding'],
        collectedBases: [],
        dueDays: 10,
        openingAnnualRevenue: 8_400,
        propertyHolding: { assessedShareBps: 7_000, annualRateBps: 120, residentialExempt: true },
        openingRegister: [
          { holdingId: 'h', holderId: 'e', residential: false, value: 1_000_000, valueFactId: 'f' },
        ],
      },
      districtAdmin: {
        version: 'district-administration-v1',
        offices: [
          { officeId: 'o', componentId: 'inst', districtId: 'd', acts: ['bus-stop'], seats: 1 },
        ],
      },
      branches: {
        version: 'multi-branch-enterprise-v1',
        locatedStockFromBranches: 2,
        maximumBranches: 4,
      },
    },
  },
} as unknown as TownDefinition;

const manifest = (keys: readonly string[]) =>
  ({
    simulationId: 's',
    enabledW3Features: ['live-cadences-v1'],
    enabledW4Features: keys,
    townDefinition: definition,
  }) as unknown as OpenSocietyManifest;

function opening(): WorldProjection {
  const world = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('owner'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 0,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    enterprises: [
      {
        enterpriseId: 'e',
        name: 'e',
        ownerAgentId: asAgentId('owner'),
        occupationName: 'any',
        balance: 1_000,
        inventory: {},
        maxEmployees: 4,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    ],
    clock: { now: 0, tickDurationMs: 3_600_000 },
    treasury: 100_000,
    moneySupply: 101_000,
  });
  let network = foldBranchOpened(emptyBranchNetwork('e'), {
    branchId: 'a',
    enterpriseId: 'e',
    placeId: 'pa',
    openedAt: 0,
  });
  network = foldBranchOpened(network, {
    branchId: 'b',
    enterpriseId: 'e',
    placeId: 'pb',
    openedAt: 0,
  });
  network = foldTransferDispatched(
    { ...network, located: { b: {} } },
    {
      transferId: 't',
      fromBranchId: 'a',
      toBranchId: 'b',
      lines: [{ commodity: 'x', quantity: 1 }],
      dispatchedAt: 0,
      arrivesAt: 5 * DAY + 7,
    },
  );
  return writeW4MetroState(world, {
    fiscal: { ...EMPTY_FISCAL_LEDGER, firstIndex: 0 },
    branches: { e: network },
    offices: {
      o: {
        version: 'district-administration-v1',
        officeId: 'o',
        districtId: 'd',
        budgetBalance: 0,
        holderIds: [],
        appropriated: {},
        spent: 0,
        register: {},
      },
    },
  });
}

type Step = { readonly type: string; readonly at: number; readonly payload: unknown };

function settle(keys: readonly string[], segments: readonly number[]): readonly Step[] {
  let world = opening();
  let sequence = 0;
  const steps: Step[] = [];
  for (const [index, ms] of segments.entries()) {
    const from = world.clock.now;
    world = { ...world, clock: { ...world.clock, now: from + ms } };
    const events = advanceW4MetroCadences({
      state: { world, worldSequence: sequence } as unknown as OpenSocietyState,
      manifest: manifest(keys),
      requestId: `r-${index}`,
      from,
      now: world.clock.now,
    });
    for (const event of events) {
      world = applyWorldEvent(world, event);
      const payload = JSON.parse(JSON.stringify(event.payload)) as Record<string, unknown>;
      // Transaction ids carry the call's request id; the money lines are what must match.
      if (payload.transaction !== undefined)
        payload.transaction = (payload.transaction as { entries: unknown }).entries;
      steps.push({ type: event.type, at: event.occurredAt, payload });
    }
    sequence += events.length;
  }
  return steps;
}

describe('block Ⅱ cadence advance', () => {
  test('five frozen entries, all implemented', () => {
    expect(W4_METRO_CADENCE_ENTRIES.map((entry) => [entry.id, entry.implemented])).toEqual([
      ['tax-assessment-month-start', true],
      ['tax-due-day-end', true],
      ['fiscal-revenue-month-end', true],
      ['district-budget-month-start', true],
      ['school-term-boundary', true],
    ]);
  });

  test('one call over 61 days equals 61 daily calls, fact for fact and instant for instant', () => {
    const keys = ['tax-collection-v1', 'district-administration-v1', 'multi-branch-enterprise-v1'];
    const once = settle(keys, [61 * DAY]);
    const daily = settle(keys, Array<number>(61).fill(DAY));
    expect(daily).toEqual(once);
    expect(once.map((step) => step.type)).toEqual([
      'BranchTransferReceived',
      'TaxAssessed',
      'FiscalRevenueRolled',
      'DistrictBudgetAppropriated',
      'TaxPaid',
      'TaxAssessed',
      'FiscalRevenueRolled',
      'DistrictBudgetAppropriated',
    ]);
    expect(once[0]!.at).toBe(5 * DAY + 7);
  });

  test('a key that is off runs nothing; no metro terms runs nothing', () => {
    expect(settle(['multi-branch-enterprise-v1'], [61 * DAY]).map((step) => step.type)).toEqual([
      'BranchTransferReceived',
    ]);
    expect(settle([], [61 * DAY])).toEqual([]);
    expect(
      advanceW4MetroCadences({
        state: { world: opening(), worldSequence: 0 } as unknown as OpenSocietyState,
        manifest: {
          simulationId: 's',
          enabledW4Features: ['tax-collection-v1'],
        } as unknown as OpenSocietyManifest,
        requestId: 'r',
        from: 0,
        now: 61 * DAY,
      }),
    ).toEqual([]);
  });

  test('founding leaves a non-metro town untouched', () => {
    const world = opening();
    expect(foundW4MetroWorldSlice(world, TOWN_DEFINITION_V0, ['tax-collection-v1'])).toBe(world);
    expect(foundW4MetroWorldSlice(world, definition, ['heterogeneous-brain-v1'])).toBe(world);
  });
});
