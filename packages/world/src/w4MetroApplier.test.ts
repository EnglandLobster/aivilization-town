/**
 * W4 block Ⅱ's applier and handlers over a hand-built world: Z2 (every type outside the family is
 * `undefined`), money moved only by the balanced transactions facts carry, goods never created, the
 * fiscal handlers reading the holder of record and the latest committed sale from W3's property
 * registry, the public-debt ceiling reading the roll, both ports (and the W3 fallback of the tax
 * claims when no ledger exists), and the transit operating cost.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { economicAccount } from '@aivilization/economy';
import { EMPTY_FISCAL_LEDGER, type TaxCollectionTerms } from '@aivilization/governance';
import type { WorldEvent } from './events';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import {
  applyW4MetroEvent,
  readW4MetroState,
  writeW4MetroState,
  w4MetroHeldMoney,
} from './w4MetroApplier';
import { W4_METRO_EVENT_TYPES } from './w4MetroEvents';
import { W4_BANKING_EVENT_TYPES } from './w4BankingEvents';
import {
  eventBuilder,
  fiscalRevenueRollFacts,
  handleTaxPayCommand,
  planCrossDistrictDepartureCost,
  rolledTrailingRevenue,
  taxAssessmentFacts,
  taxWithholdingFacts,
  trailingOwnRevenue,
  writeW3InstitutionState,
  writeW3PropertyProjection,
} from './index';
import { createW4MetroPortBindings } from './w4MetroPortBindings';
import { movePublicServiceBalance } from './publicServices';

const DAY = 86_400_000;
const terms: TaxCollectionTerms = {
  version: 'tax-collection-v1',
  assessedBases: ['property-holding'],
  collectedBases: [],
  dueDays: 10,
  openingAnnualRevenue: 12_000,
  propertyHolding: { assessedShareBps: 7_000, annualRateBps: 120, residentialExempt: true },
  openingRegister: [
    {
      holdingId: 'h-1',
      holderId: 'e-1',
      placeId: 'p-1',
      propertyId: 'property:own:p-1',
      residential: false,
      value: 1_000_000,
      valueFactId: 'opening-registration:h-1',
    },
    {
      holdingId: 'h-2',
      holderId: 'gone',
      residential: false,
      value: 1_000_000,
      valueFactId: 'opening-registration:h-2',
    },
  ],
};

function world(): WorldProjection {
  const base = createWorldProjection({
    agents: ['owner', 'buyer'].map((id) => ({
      agentId: asAgentId(id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 1_000,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    enterprises: [
      {
        enterpriseId: 'e-1',
        name: 'e-1',
        ownerAgentId: asAgentId('owner'),
        occupationName: 'any',
        balance: 500,
        inventory: { x: 3 },
        maxEmployees: 4,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    ],
    clock: { now: 30 * DAY, tickDurationMs: 3_600_000 },
    treasury: 10_000,
    moneySupply: 12_500,
  });
  return writeW4MetroState(base, { fiscal: { ...EMPTY_FISCAL_LEDGER, firstIndex: 0 } });
}

const command = (projection: WorldProjection, actorId: string, id = 'cmd') => ({
  id,
  simulationId: 's',
  issuedAt: projection.clock.now,
  actorId,
  nextSequence: 1,
});

function applyAll(projection: WorldProjection, events: readonly WorldEvent[]): WorldProjection {
  return events.reduce((next, event) => applyWorldEvent(next, event), projection);
}

const held = (projection: WorldProjection) =>
  Object.values(projection.agents).reduce((sum, agent) => sum + agent.balance, 0) +
  Object.values(projection.enterprises).reduce((sum, firm) => sum + firm.balance, 0) +
  (projection.treasury ?? 0) +
  Object.values(projection.publicBudget?.serviceBalances ?? {}).reduce((sum, b) => sum + b, 0) +
  w4MetroHeldMoney(projection);

describe('W4 metro applier and handlers', () => {
  test('Z2: every type outside the family returns undefined', () => {
    const projection = world();
    for (const type of [...W4_BANKING_EVENT_TYPES, 'TradeExecuted', 'IncomeTaxCharged']) {
      const event = { type, payload: {} } as unknown as WorldEvent;
      expect(applyW4MetroEvent(projection, event), type).toBeUndefined();
    }
    expect(W4_METRO_EVENT_TYPES).toHaveLength(16);
  });

  test('assessment reads the holder of record and the latest committed sale; withholding and arrears conserve', () => {
    let projection = writeW3PropertyProjection(world(), {
      property: {
        records: {
          'property:own:p-1': {
            version: 'property-transfer-v1',
            propertyId: 'property:own:p-1',
            parcelId: 'p-1',
            rightKind: 'own',
            holderId: 'e-1',
            liens: [],
            registeredAt: 0,
          },
        },
        byParcel: {},
        lastPrice: { 'property:own:p-1': { price: 2_000_000, at: 10, factId: 'sale-1' } },
      },
    } as never);
    const builder = eventBuilder(command(projection, 'system'));
    expect(
      taxAssessmentFacts(projection, builder, {
        terms,
        constitution: undefined,
        monthStart: 30 * DAY,
      }),
    ).toBe(1);
    projection = applyAll(projection, builder.events);
    const assessment = Object.values(readW4MetroState(projection)!.fiscal!.assessments)[0]!;
    expect(assessment).toMatchObject({ taxpayerId: 'e-1', valueFactId: 'sale-1', amount: 1_400 });
    // A second assessment of the same month is "nothing due".
    expect(
      taxAssessmentFacts(projection, eventBuilder(command(projection, 'system')), {
        terms,
        constitution: undefined,
        monthStart: 30 * DAY,
      }),
    ).toBe(0);
    // A stranger cannot pay; the owner pays part from the enterprise's cash.
    expect(
      handleTaxPayCommand({
        command: command(projection, 'buyer'),
        projection,
        terms,
        assessmentId: assessment.assessmentId,
      }),
    ).toMatchObject({ status: 'rejected', reason: 'tax:not-the-taxpayer' });
    const paid = handleTaxPayCommand({
      command: command(projection, 'owner'),
      projection,
      terms,
      assessmentId: assessment.assessmentId,
      amount: 100,
    });
    expect(paid).toMatchObject({ status: 'accepted', data: { paid: 100, outstanding: 1_300 } });
    const before = held(projection);
    projection = applyAll(projection, paid.status === 'accepted' ? paid.events : []);
    expect(held(projection)).toBeCloseTo(before, 9);
    // At the due date: the 400 left in cash is withheld, 900 becomes arrears.
    const due = { ...projection, clock: { ...projection.clock, now: 40 * DAY } };
    const dueBuilder = eventBuilder(command(due, 'system', 'due'));
    expect(taxWithholdingFacts(due, dueBuilder, { terms, at: 40 * DAY, commandId: 'due' })).toBe(2);
    projection = applyAll(due, dueBuilder.events);
    expect(projection.enterprises['e-1']!.balance).toBe(0);
    expect(projection.treasury).toBe(10_500);
    expect(readW4MetroState(projection)!.fiscal!.arrears).toEqual({
      [assessment.assessmentId]: 900,
    });
    expect(held(projection)).toBeCloseTo(before, 9);
    const ports = createW4MetroPortBindings(projection, { w4: { metro: { tax: terms } } });
    expect(ports.taxClaims.outstandingTaxClaims('e-1', 40 * DAY)).toEqual([
      {
        claimId: `tax-claim:${assessment.assessmentId}`,
        cents: 90_000,
        factId: `tax-arrears:${assessment.assessmentId}`,
      },
    ]);
    // The roll at the next month start replaces the static ceiling input.
    const debtTerms = { openingTrailingRevenue: 12_000 } as never;
    expect(trailingOwnRevenue(debtTerms, projection)).toBe(12_000);
    expect(rolledTrailingRevenue(projection, terms)).toBe(12_000);
    const rollBuilder = eventBuilder(command(projection, 'system', 'roll'));
    expect(fiscalRevenueRollFacts(projection, rollBuilder, { terms, monthStart: 60 * DAY })).toBe(
      1,
    );
    projection = applyAll(projection, rollBuilder.events);
    expect(
      fiscalRevenueRollFacts(projection, eventBuilder(command(projection, 's')), {
        terms,
        monthStart: 60 * DAY,
      }),
    ).toBe(0);
    const fiscal = readW4MetroState(projection)!.fiscal!;
    expect(fiscal.lastRolledPeriod).toBe('2024-02');
    expect(fiscal.trailingRevenue).toBe(500 + 10_000);
    expect(trailingOwnRevenue(debtTerms, projection)).toBe(10_500);
    expect(rolledTrailingRevenue(projection, terms)).toBe(10_500);
    expect(rolledTrailingRevenue(projection, undefined)).toBeUndefined();
  });

  test('the tax-claim port falls back to W3 lodged claims when no ledger exists', () => {
    const projection = writeW3InstitutionState(
      createWorldProjection({ agents: [], clock: { now: 5, tickDurationMs: 1 } }),
      {
        insolvency: {
          case1: {
            record: { debtorId: 'd' },
            claims: {
              c1: {
                claimId: 'c1',
                tier: 'tax',
                filedAt: 1,
                status: 'admitted',
                amount: 12.34,
                factRefs: ['f1'],
              },
              c2: {
                claimId: 'c2',
                tier: 'general',
                filedAt: 1,
                status: 'admitted',
                amount: 5,
                factRefs: [],
              },
              c3: {
                claimId: 'c3',
                tier: 'tax',
                filedAt: 9,
                status: 'filed',
                amount: 5,
                factRefs: [],
              },
            },
          },
        },
      } as never,
    );
    const ports = createW4MetroPortBindings(projection, {});
    expect(ports.taxClaims.outstandingTaxClaims('d', 5)).toEqual([
      { claimId: 'c1', cents: 1_234, factId: 'f1' },
    ]);
    expect(ports.locatedStock.stockHolderOf('e', 'p')).toBe('enterprise:e');
  });

  test('applier errors refuse a fact that does not fit the committed state', () => {
    const projection = world();
    const event = (type: string, payload: unknown) =>
      createEventEnvelope({
        id: type,
        simulationId: 's',
        type,
        occurredAt: 0,
        sequence: 1,
        payload,
      }) as unknown as WorldEvent;
    expect(() =>
      applyWorldEvent(projection, event('ServiceDischarged', { episodeId: 'x' })),
    ).toThrow('w4-metro-not-admitted');
    expect(() =>
      applyWorldEvent(
        projection,
        event('SchoolLevelCompleted', { enrollmentId: 'x', residentId: 'r', tierId: 't', at: 0 }),
      ),
    ).toThrow('w4-metro-unknown-enrollment');
    expect(() =>
      applyWorldEvent(
        projection,
        event('BranchClosed', { enterpriseId: 'e-9', branchId: 'b', at: 0 }),
      ),
    ).toThrow('w4-metro-unknown-network');
    expect(() =>
      applyWorldEvent(
        projection,
        event('BranchManagerAssigned', {
          enterpriseId: 'e-9',
          branchId: 'b',
          managerId: 'm',
          grantId: 'g',
          at: 0,
        }),
      ),
    ).toThrow('w4-metro-unknown-network');
    expect(() =>
      applyWorldEvent(
        projection,
        event('DistrictActRecorded', {
          officeId: 'o',
          districtId: 'd',
          act: 'bus-stop',
          actorId: 'a',
          at: 0,
        }),
      ),
    ).toThrow('w4-metro-unknown-office');
    expect(() =>
      applyWorldEvent(
        projection,
        event('BranchTransferReceived', {
          transferId: 't',
          enterpriseId: 'e-1',
          toBranchId: 'b',
          lines: [],
          at: 0,
        }),
      ),
    ).toThrow('branch-unknown-transfer');
    expect(() =>
      applyWorldEvent(
        projection,
        event('ServiceAdmitted', {
          episode: { episodeId: 'ep', residentId: 'owner', tierId: 't', admittedAt: 0 },
          staffId: 's',
          placeId: 'p',
          consumables: [{ commodity: 'x', quantity: 1 }],
          at: 0,
        }),
      ),
    ).toThrow('w4-metro-consumables-without-holder');
    expect(() =>
      applyWorldEvent(
        projection,
        event('ServiceAdmitted', {
          episode: { episodeId: 'ep', residentId: 'owner', tierId: 't', admittedAt: 0 },
          staffId: 's',
          placeId: 'p',
          consumables: [{ commodity: 'x', quantity: 9 }],
          consumablesHolderId: 'e-1',
          at: 0,
        }),
      ),
    ).toThrow('w4-metro-stock-short');
    expect(() =>
      applyWorldEvent(
        projection,
        event('TaxPaid', {
          taxpayerId: 'owner',
          base: 'property-holding',
          period: '2024-02',
          amount: 5_000,
          transaction: {
            transactionId: 't',
            reason: 'tax',
            entries: [
              { account: economicAccount('agent', 'owner'), amount: -5_000 },
              { account: economicAccount('treasury', 'public-treasury'), amount: 5_000 },
            ],
          },
          at: 0,
        }),
      ),
    ).toThrow('w4-metro-agent-overdrawn');
  });

  test('the transit operating cost charges the line budget or stops the departure', () => {
    const projection = movePublicServiceBalance(world(), 'transit', 100);
    const operator = economicAccount('enterprise', 'e-1');
    const base = {
      projection,
      lineId: 'l',
      departureAt: 5,
      budgetService: 'transit',
      operatorAccount: operator,
    };
    const charged = planCrossDistrictDepartureCost({ ...base, operatingCost: 60 });
    expect(charged).toMatchObject({ kind: 'charge', amount: 60 });
    expect(planCrossDistrictDepartureCost({ ...base, operatingCost: 160 })).toEqual({
      kind: 'stop',
      shortfall: 60,
    });
    expect(planCrossDistrictDepartureCost({ ...base, operatingCost: undefined })).toEqual({
      kind: 'free',
    });
  });
});
