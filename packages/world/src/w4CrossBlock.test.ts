/**
 * W4.F cross-block seams in `world` (evidence: mechanism + scripted fixture):
 *
 * - the per-transaction tax observer folds other families' tax facts into the fiscal ledger and
 *   leaves a town without the ledger byte-identical;
 * - tax claims an insolvency distribution paid close their assessments in the fiscal ledger;
 * - pledge enforcement on a multi-branch enterprise reads the real `LocatedStockPort` (the branch
 *   terms of the definition) and takes the goods from that branch's own stock;
 * - a commercial bank's vault is a party W3 can pay (municipal bonds) and its bond position follows
 *   the subscription and the repaid principal (BC2 stays exact).
 */
import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { economicAccount } from '@aivilization/economy';
import { EMPTY_FISCAL_LEDGER, outstandingArrears } from '@aivilization/governance';
import { bankBalanceSheetGap, emptyCommercialBankLedger } from '@aivilization/credit';
import { MULTI_BRANCH_ENTERPRISE_VERSION } from '@aivilization/enterprise';
import type { WorldEvent } from './events';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import {
  fiscalPeriodAt,
  readW4MetroState,
  settleFiscalTaxClaims,
  writeW4MetroState,
} from './w4MetroApplier';
import {
  commercialBankBondDelta,
  commercialBankReservesDelta,
  commercialBankSheet,
  writeW4BankingState,
  EMPTY_W4_BANKING_STATE,
  type W4BankRecord,
} from './handlers/banking';
import { partyAccount } from './handlers/custody';
import { handlePledgeEnforceCommand } from './handlers/pledgeEnforcement';
import { createW4PortBindings } from './w4PortBindings';
import { PER_TRANSACTION_TAX_EVENT_TYPES } from './w4TaxObservation';
import { registeredWorldEventAppliers } from './worldAppliers';
import { W4_EVENT_TYPES } from './w4Events';

const DAY = 86_400_000;

function base(): WorldProjection {
  return createWorldProjection({
    agents: ['owner', 'lender'].map((id) => ({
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
        enterpriseId: 'chain',
        name: 'chain',
        ownerAgentId: asAgentId('owner'),
        occupationName: 'any',
        balance: 500,
        inventory: { rice: 10 },
        maxEmployees: 4,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    ],
    clock: { now: 40 * DAY, tickDurationMs: 3_600_000 },
    treasury: 10_000,
    moneySupply: 12_500,
  });
}

function incomeTax(projection: WorldProjection, amount: number): WorldEvent {
  const agent = projection.agents[asAgentId('owner')]!;
  return createEventEnvelope({
    id: `tax-${amount}`,
    simulationId: 's',
    type: 'IncomeTaxCharged',
    occurredAt: projection.clock.now,
    sequence: 1,
    payload: {
      agentId: asAgentId('owner'),
      occupationName: 'any',
      taxableAmount: amount * 10,
      amount,
      previousBalance: agent.balance,
      nextBalance: agent.balance - amount,
    },
  });
}

describe('W4.F tax observation and fiscal claim settlement', () => {
  test('a per-transaction tax folds into the ledger month; without a ledger nothing changes', () => {
    expect([...PER_TRANSACTION_TAX_EVENT_TYPES].sort()).toEqual([
      'DividendTaxCharged',
      'IncomeTaxCharged',
      'SectorTaxCharged',
      'TradeTaxCharged',
    ]);
    const plain = base();
    const legacy = applyWorldEvent(plain, incomeTax(plain, 7));
    expect(readW4MetroState(legacy)).toBeUndefined();
    expect(legacy.treasury).toBe(10_007);
    const metro = writeW4MetroState(plain, {
      fiscal: { ...EMPTY_FISCAL_LEDGER, firstIndex: 0, calendar: { periodDays: 30 } },
    });
    const folded = applyWorldEvent(metro, incomeTax(metro, 7));
    // The owning applier ran exactly as before (money identical), and the month recorded it.
    expect(folded.treasury).toBe(legacy.treasury);
    expect(folded.agents[asAgentId('owner')]!.balance).toBe(
      legacy.agents[asAgentId('owner')]!.balance,
    );
    const fiscal = readW4MetroState(folded)!.fiscal!;
    expect(fiscalPeriodAt(fiscal, metro.clock.now)).toBe('2024-02');
    expect(fiscal.revenueByMonth['2024-02']).toEqual({ IncomeTaxCharged: 7 });
    // A zero tax folds nothing.
    const zero = applyWorldEvent(metro, incomeTax(metro, 0));
    expect(readW4MetroState(zero)!.fiscal!.revenueByMonth).toEqual({});
  });

  test('a paid tax claim closes its assessment; unknown or non-tax claims are ignored', () => {
    const assessment = {
      version: 'tax-collection-v1' as const,
      assessmentId: 'a-1',
      taxpayerId: 'chain',
      base: 'property-holding' as const,
      period: '2024-01',
      valueFactId: 'opening-registration:h',
      baseValue: 100_000,
      amount: 70,
      dueAt: 10 * DAY,
    };
    const projection = writeW4MetroState(base(), {
      fiscal: {
        ...EMPTY_FISCAL_LEDGER,
        firstIndex: 0,
        assessments: { 'a-1': assessment },
        arrears: { 'a-1': 70 },
      },
    });
    expect(outstandingArrears(readW4MetroState(projection)!.fiscal!, 'chain')).toEqual([
      { assessmentId: 'a-1', cents: 7_000 },
    ]);
    expect(createW4PortBindings(projection, {}).taxClaims.outstandingTaxClaims('chain', 0)).toEqual(
      [{ claimId: 'tax-claim:a-1', cents: 7_000, factId: 'tax-arrears:a-1' }],
    );
    const settled = settleFiscalTaxClaims(
      projection,
      [
        { claimId: 'tax-claim:a-1', amount: 70 },
        { claimId: 'tax-claim:missing', amount: 5 },
        { claimId: 'wages:x', amount: 5 },
      ],
      40 * DAY,
    );
    const ledger = readW4MetroState(settled)!.fiscal!;
    expect(outstandingArrears(ledger, 'chain')).toEqual([]);
    expect(ledger.revenueByMonth['2024-02']).toEqual({ 'property-holding': 70 });
    // Without a ledger the helper is the identity.
    expect(settleFiscalTaxClaims(base(), [{ claimId: 'tax-claim:a-1', amount: 1 }], 0)).toEqual(
      base(),
    );
  });
});

describe('W4.F pledge enforcement on located branch stock', () => {
  test('the real LocatedStockPort names the branch holder and the goods leave that branch', () => {
    const branchTerms = {
      version: MULTI_BRANCH_ENTERPRISE_VERSION,
      locatedStockFromBranches: 2,
      maximumBranches: 64,
    };
    const projection = writeW4MetroState(base(), {
      branches: {
        chain: {
          version: MULTI_BRANCH_ENTERPRISE_VERSION,
          enterpriseId: 'chain',
          branches: {
            head: { branchId: 'head', enterpriseId: 'chain', placeId: 'p-head', openedAt: 0 },
            west: { branchId: 'west', enterpriseId: 'chain', placeId: 'p-west', openedAt: 1 },
          },
          located: { west: { rice: 6 } },
        },
      },
    });
    const definition = { w4: { metro: { branches: branchTerms } } } as never;
    expect(
      createW4PortBindings(projection, definition).locatedStock.stockHolderOf('chain', 'p-west'),
    ).toBe('enterprise:chain@west');
    // Without the definition's branch terms the port falls back to the single pool (Wave 0).
    expect(createW4PortBindings(projection, {}).locatedStock.stockHolderOf('chain', 'p-west')).toBe(
      'enterprise:chain',
    );
    const pledge = {
      pledgeId: 'pl-1',
      lenderId: 'lender',
      debtorId: 'chain',
      assetId: 'asset-1',
      assetKind: 'goods',
      value: 60,
      status: 'active',
    };
    const loan = {
      status: 'defaulted',
      terms: { contract: { contractId: 'c-1', pledgeIds: ['pl-1'], dueAt: 30 * DAY } },
    };
    const run = (quantity: number) =>
      handlePledgeEnforceCommand({
        command: {
          id: 'cmd',
          simulationId: 's',
          issuedAt: projection.clock.now,
          actorId: 'lender',
          nextSequence: 1,
        },
        projection,
        terms: {
          version: 'pledge-enforcement-v1',
          methods: ['automatic-transfer'],
          graceDays: 0,
        },
        pledges: { pledges: { 'pl-1': pledge } } as never,
        loans: { loans: { 'c-1': loan } } as never,
        pledgeId: 'pl-1',
        method: 'automatic-transfer',
        lines: [{ commodity: 'rice', quantity }],
        placeId: 'p-west',
        definition,
      });
    // The branch holds 6: asking for 8 is refused by name even though the pool holds 10.
    expect(run(8)).toEqual({ status: 'rejected', reason: 'pledge:goods-not-held:rice' });
    const accepted = run(4);
    expect(accepted.status).toBe('accepted');
    if (accepted.status !== 'accepted') return;
    const enforced = accepted.events.find((event) => event.type === 'PledgeEnforced')!;
    expect((enforced.payload as { holderId: string }).holderId).toBe('enterprise:chain@west');
    const after = applyWorldEvent(projection, enforced);
    expect(readW4MetroState(after)!.branches!['chain']!.located!['west']).toEqual({ rice: 2 });
    expect(after.enterprises['chain']!.inventory).toEqual({ rice: 10 });
    expect(after.agents[asAgentId('lender')]!.inventory).toEqual({ rice: 4 });
  });
});

describe('W4.F a commercial bank vault as a W3 party (municipal bonds)', () => {
  test('the vault is payable, the bond position follows subscription and principal, BC2 exact', () => {
    const bank: W4BankRecord = {
      bankId: 'bank-a',
      name: 'A',
      headOfficePlaceId: 'p',
      officerIds: ['owner'],
      paidInCapitalCents: 100_000,
      charteredAt: 0,
      reservesCents: 100_000,
      ledger: emptyCommercialBankLedger('bank-a'),
      rates: [],
      offers: {},
      pendingInterest: {},
      status: 'active',
      sheets: {},
    } as unknown as W4BankRecord;
    let projection = writeW4BankingState(base(), {
      ...EMPTY_W4_BANKING_STATE,
      banks: { 'bank-a': bank },
    });
    expect(partyAccount(projection, 'bank:bank-a')).toEqual(economicAccount('bank', 'bank-a'));
    expect(() => partyAccount(projection, 'bank:nobody')).toThrow('w3-unknown-party');
    // Subscribe 400 yuan: reserves become a bond (equity unchanged).
    projection = commercialBankReservesDelta(projection, 'bank-a', -400, 'test');
    projection = commercialBankBondDelta(projection, 'bank-a', 'claim-1', 400, 'test');
    const sheet = () =>
      commercialBankSheet(
        (projection as unknown as { w4Banking: { banks: Record<string, W4BankRecord> } }).w4Banking
          .banks['bank-a']!,
      );
    expect(sheet()).toMatchObject({
      reservesCents: 60_000,
      bondsCents: 40_000,
      equityCents: 100_000,
    });
    expect(bankBalanceSheetGap(sheet())).toBe(0);
    // A coupon is income; repaid principal shrinks the position until it leaves the book.
    projection = commercialBankReservesDelta(projection, 'bank-a', 12, 'test');
    expect(sheet().equityCents).toBe(101_200);
    projection = commercialBankReservesDelta(projection, 'bank-a', 400, 'test');
    projection = commercialBankBondDelta(projection, 'bank-a', 'claim-1', -400, 'test');
    expect(sheet()).toMatchObject({ bondsCents: 0, reservesCents: 101_200 });
    // A payment on a position the bank no longer holds (seized) moves nothing on the book.
    expect(commercialBankBondDelta(projection, 'bank-a', 'claim-9', -5, 'test')).toBe(projection);
    expect(() => commercialBankReservesDelta(projection, 'bank-a', -2_000, 'test')).toThrow(
      'w4-bank-vault-overdrawn',
    );
  });
});

describe('W4.F Z3: every W4 event type has exactly one registered owner', () => {
  test('43 types, each claimed by one applier (an owner applies or rejects a blank payload)', () => {
    const projection = base();
    const appliers = registeredWorldEventAppliers();
    const owners = new Map<string, number>();
    for (const type of W4_EVENT_TYPES) {
      const event = { type, payload: {}, occurredAt: 0, sequence: 1 } as unknown as WorldEvent;
      let count = 0;
      for (const applier of appliers) {
        try {
          if (applier(projection, event) !== undefined) count += 1;
        } catch {
          count += 1;
        }
      }
      owners.set(type, count);
    }
    expect(W4_EVENT_TYPES).toHaveLength(43);
    expect([...owners.entries()].filter(([, count]) => count !== 1)).toEqual([]);
  });
});
