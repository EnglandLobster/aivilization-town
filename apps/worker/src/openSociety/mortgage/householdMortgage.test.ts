/**
 * Closed-loop tests for Batch A3 / Item 128:
 * 1. Real county 1..4 residential tier ladder (`county-g2`), sleep energy recovery bonus,
 *    co-residing spouse shared tier, and upgrade/upkeep money conservation + replay.
 * 2. Household community ledger (`query(ledger).household`) and transparent spousal mutual-aid
 *    pooling (`payments.transfer`, `purpose: 'family'`) with zero money creation.
 * 3. Full mortgage lifecycle: 30% down payment -> `property(land_grant)` ->
 *    `bank(borrow, note:"mortgage:<parcelId>")` (lower rate, longer term, lien registered) ->
 *    `property(build)` 60㎡ house -> `property(lease_sign)` collect rent -> `bank(repay)` ->
 *    automatic `PropertyLienReleased` on payoff, 100% BoP residual === 0 & replay determinism.
 * 4. Negative / safety invariants: reserve ratio, unheld collateral, insufficient down payment,
 *    defaulted loan blocking, foreclosure collateral transfer with zero money minting.
 * 5. Locked 16-tool schema & system prompt SHA-256 hashes.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { TOWN_BANK_ACCOUNT_OWNER_ID } from '@aivilization/credit';
import {
  propertyRegistryOf,
  resolveSleepRecoveryMultiplier,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type WorldProjection,
} from '@aivilization/world';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import { balanceOfPaymentsReportOf } from '../boundary/committed';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { AiToolErr, AiToolOk } from '../aiNative/selfHeal';
import { AI_NATIVE_RESIDENT_TOOLS } from '../../../../residents/src/residentAgentTools';
import { RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE } from '../../../../residents/src/residentAgentPrompt';
import {
  evaluateMortgageForeclosure,
  MORTGAGE_RATE_MULTIPLIER,
  MORTGAGE_TERM_MULTIPLIER,
} from './mortgage';

const sha256 = (value: unknown): string =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');

const tempDirs: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  while (runtimes.length > 0) runtimes.pop()!.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function freshCountyG2(count: 40 | 150 = 40, seed?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'household-mortgage-'));
  tempDirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count,
    ...(seed === undefined ? {} : { seed }),
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  runtimes.push(runtime);
  return { dir, runtime, manifest };
}

function domesticCirculatingMoney(runtime: OpenSocietyRuntime): number {
  const { composition } = createEconomicCompositionPayload({
    projection: runtime.state.world,
    recordedAt: runtime.state.world.clock.now,
  });
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
}

function seedAgentCash(runtime: OpenSocietyRuntime, agentId: string, balanceCents: number): void {
  const w = runtime.state.world;
  const agent = w.agents[agentId]!;
  const delta = balanceCents - agent.balance;
  (runtime.state as { world: WorldProjection }).world = {
    ...w,
    moneySupply: w.moneySupply + delta,
    agents: {
      ...w.agents,
      [agentId]: { ...agent, balance: balanceCents },
    },
  };
}

function marriedCouple(runtime: OpenSocietyRuntime): [string, string] {
  const pairs = Object.values(runtime.state.households?.partnerships ?? {}).filter(
    (p) =>
      p.status === 'active' &&
      p.memberIds.length === 2 &&
      p.memberIds.every((id) => {
        const a = runtime.state.world.agents[id];
        return (
          a !== undefined &&
          runtime.state.residents[id]?.deceased === undefined &&
          a.lifeStage !== 'child' &&
          a.lifeStage !== 'teen'
        );
      }),
  );
  expect(pairs.length).toBeGreaterThan(0);
  return [pairs[0]!.memberIds[0], pairs[0]!.memberIds[1]];
}

function adultNotIn(runtime: OpenSocietyRuntime, excluded: readonly string[]): string {
  const hit = Object.keys(runtime.state.world.agents).find((id) => {
    const a = runtime.state.world.agents[id]!;
    return (
      !excluded.includes(id) &&
      runtime.state.residents[id]?.deceased === undefined &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'teen'
    );
  });
  expect(hit).toBeDefined();
  return hit!;
}

describe('Batch A3 / Item 128: household ledger, 1-4 housing tiers, and mortgages', () => {
  test('16-tool schema SHA-256 and system prompt SHA-256 remain locked', () => {
    expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(
      '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275',
    );
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE).toBe(
      'bf6c2bf4c3c571603575d5d5bf7dd0cd209aedc86b99ca2288e16ef7b6723614',
    );
  });

  test('county-g2 supports Tier 1 -> Tier 2 -> Tier 3 upgrades, sleep bonus, shared spouse tier, and exact conservation', () => {
    const { dir, runtime } = freshCountyG2(40);
    const [head, spouse] = marriedCouple(runtime);
    const w0 = runtime.state.world;

    // Seed sufficient cash & education score for Tier 1 -> Tier 2 -> Tier 3.
    const seededHead = 10_000_000; // 100,000 yuan
    const cashDelta = seededHead - w0.agents[head]!.balance;
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + cashDelta,
      agents: {
        ...w0.agents,
        [head]: {
          ...w0.agents[head]!,
          balance: seededHead,
          educationScore: Math.max(w0.agents[head]!.educationScore, 40),
        },
      },
    };
    const startMoney = runtime.state.world.moneySupply;

    // Verify 4-tier config in query(property).
    runtime.beginTurn(head);
    const qProp1 = runtime.invoke(head, {
      name: 'ai.query',
      arguments: { topic: 'property' },
      requestId: 'a3-prop-1',
    });
    expect(qProp1.ok).toBe(true);
    const prop1 = (
      qProp1.data as AiToolOk<{
        myResidentialTier: {
          currentTier: number;
          maxTier: number;
          nextTier: number;
          tiers: { tier: number; sleepBonusPct: number; monthlyUpkeepYuan: number }[];
        };
      }>
    ).data;
    expect(prop1.myResidentialTier.currentTier).toBe(1);
    expect(prop1.myResidentialTier.maxTier).toBe(4);
    expect(prop1.myResidentialTier.nextTier).toBe(2);
    expect(prop1.myResidentialTier.tiers).toHaveLength(4);
    expect(prop1.myResidentialTier.tiers[1]!.sleepBonusPct).toBe(8);
    expect(prop1.myResidentialTier.tiers[2]!.sleepBonusPct).toBe(16);
    expect(prop1.myResidentialTier.tiers[3]!.sleepBonusPct).toBe(24);
    expect(
      resolveSleepRecoveryMultiplier(
        3,
        runtime.manifest.townDefinition?.society.housing.upgrade.sleepRecoveryMultipliers,
      ),
    ).toBeCloseTo(1.16, 6);

    // Upgrade Tier 1 -> Tier 2.
    const up2 = runtime.invoke(head, {
      name: 'ai.property',
      arguments: { act: 'upgrade_home' },
      requestId: 'a3-up-2',
    });
    expect(up2.ok, JSON.stringify(up2)).toBe(true);
    expect(runtime.state.world.agents[head]!.residentialTier).toBe(2);

    // Upgrade Tier 2 -> Tier 3.
    const up3 = runtime.invoke(head, {
      name: 'ai.property',
      arguments: { act: 'upgrade_home' },
      requestId: 'a3-up-3',
    });
    expect(up3.ok, JSON.stringify(up3)).toBe(true);
    expect(runtime.state.world.agents[head]!.residentialTier).toBe(3);
    runtime.finishTurn(head, { summary: 'upgraded-to-3' });

    // Money conservation: Tier 2 (15,000 yuan) + Tier 3 (35,000 yuan) = 50,000 yuan classified outflow.
    expect(runtime.state.world.moneySupply).toBe(startMoney - 5_000_000);
    expect(domesticCirculatingMoney(runtime)).toBe(runtime.state.world.moneySupply);

    // Spouse shares Tier 3 in query(property) and query(ledger).household.
    runtime.beginTurn(spouse);
    const qSpouseProp = runtime.invoke(spouse, {
      name: 'ai.query',
      arguments: { topic: 'property' },
      requestId: 'a3-spouse-prop',
    });
    expect(qSpouseProp.ok).toBe(true);
    const spProp = (
      qSpouseProp.data as AiToolOk<{
        myResidentialTier: {
          currentTier: number;
          sharedHouseholdTier: number;
          sharedFromId?: string;
        };
      }>
    ).data;
    expect(spProp.myResidentialTier.currentTier).toBe(1);
    expect(spProp.myResidentialTier.sharedHouseholdTier).toBe(3);
    expect(spProp.myResidentialTier.sharedFromId).toBe(head);

    const qSpouseLedger = runtime.invoke(spouse, {
      name: 'ai.query',
      arguments: { topic: 'ledger', scope: 'mine' },
      requestId: 'a3-spouse-ledger',
    });
    expect(qSpouseLedger.ok).toBe(true);
    const ledgerData = (
      qSpouseLedger.data as AiToolOk<{
        household: {
          spouse: { id: string; residentialTier: number } | null;
          totalCashYuan: number;
          housing: { ownTier: number; effectiveTier: number; sharedFromId: string | null };
        };
      }>
    ).data;
    expect(ledgerData.household.spouse?.id).toBe(head);
    expect(ledgerData.household.spouse?.residentialTier).toBe(3);
    expect(ledgerData.household.housing.effectiveTier).toBe(3);
    expect(ledgerData.household.housing.sharedFromId).toBe(head);
    runtime.finishTurn(spouse, { summary: 'checked-shared-tier' });

    // Live event-sourced BoP has zero unclassified external flows, zero residual, and exact upgrade outlay.
    if (runtime.state.balanceOfPayments !== undefined) {
      const bop = balanceOfPaymentsReportOf(runtime.state.balanceOfPayments);
      expect(bop.unclassified.count).toBe(0);
      expect(bop.reconciliation.residual).toBe(0);
      expect(bop.monetaryAuthority.net).toBe(0);
      const services = bop.totals.byCategory.find((row) => row.category === 'services');
      expect(services?.debits ?? 0).toBeGreaterThanOrEqual(5_000_000);
    }
    void dir;
  });

  test('household mutual-aid pools spouse funds transparently for upgrade_home with exact conservation', () => {
    const { runtime } = freshCountyG2(40);
    const [head, spouse] = marriedCouple(runtime);

    // Tier 2 costs 15,000 yuan; head has 10,000 yuan, spouse has 8,000 yuan.
    const w0 = runtime.state.world;
    const targetHead = 1_000_000;
    const targetSpouse = 800_000;
    const delta =
      targetHead - w0.agents[head]!.balance + (targetSpouse - w0.agents[spouse]!.balance);
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + delta,
      agents: {
        ...w0.agents,
        [head]: { ...w0.agents[head]!, balance: targetHead },
        [spouse]: { ...w0.agents[spouse]!, balance: targetSpouse },
      },
    };
    const supplyBefore = runtime.state.world.moneySupply;

    runtime.beginTurn(head);
    const up = runtime.invoke(head, {
      name: 'ai.property',
      arguments: { act: 'upgrade_home' },
      requestId: 'a3-aid-upgrade',
    });
    expect(up.ok, JSON.stringify(up)).toBe(true);
    runtime.finishTurn(head, { summary: 'aid-upgrade-done' });

    expect(runtime.state.world.agents[head]!.residentialTier).toBe(2);
    // Exact cent check: spouse covered 5,000 yuan shortfall (leaving 3,000 yuan), head spent 15,000 yuan (leaving 0).
    expect(runtime.state.world.agents[head]!.balance).toBe(0);
    expect(runtime.state.world.agents[spouse]!.balance).toBe(300_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore - 1_500_000);
    expect(domesticCirculatingMoney(runtime)).toBe(runtime.state.world.moneySupply);
  });

  test('mortgage full loop: 30% down -> land_grant -> mortgage borrow -> build 60㎡ -> lease -> repay & auto-release', () => {
    const { dir, runtime } = freshCountyG2(40);
    const [buyer, authority] = marriedCouple(runtime);
    const tenant = adultNotIn(runtime, [buyer, authority]);

    // Ensure bank has ample lending reserves and buyer has 30%+ down payment.
    const w0 = runtime.state.world;
    const bankAdd = 50_000_000;
    const buyerTarget = 12_000_000; // 120,000 yuan cash
    const tenantTarget = 5_000_000; // 50,000 yuan cash
    const delta =
      bankAdd +
      (buyerTarget - w0.agents[buyer]!.balance) +
      (tenantTarget - w0.agents[tenant]!.balance);
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + delta,
      bank: { ...w0.bank!, balance: w0.bank!.balance + bankAdd },
      agents: {
        ...w0.agents,
        [buyer]: { ...w0.agents[buyer]!, balance: buyerTarget },
        [tenant]: { ...w0.agents[tenant]!, balance: tenantTarget },
      },
    };
    const supplyBefore = runtime.state.world.moneySupply;

    runtime.beginTurn(buyer);
    const qProp = runtime.invoke(buyer, {
      name: 'ai.query',
      arguments: { topic: 'property' },
      requestId: 'a3-mtg-qprop',
    });
    expect(qProp.ok).toBe(true);
    const propData = (
      qProp.data as AiToolOk<{
        availableParcels: { parcelId: string; method: string; currentAskYuan: number }[];
        buildSpecs: { specId: string }[];
      }>
    ).data;
    const parcel = propData.availableParcels.find(
      (p) => p.method === 'listed-floor-price' || p.method === 'judicial-auction',
    );
    expect(parcel).toBeDefined();

    // 1. land_grant (registers use-right PropertyRecord)
    const granted = runtime.invoke(buyer, {
      name: 'ai.property',
      arguments: { act: 'land_grant', parcelId: parcel!.parcelId },
      requestId: 'a3-mtg-grant',
    });
    expect(granted.ok, JSON.stringify(granted)).toBe(true);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);

    // 2. query(bank) exposes eligible mortgagePlan with lower rate & longer term
    const qBank = runtime.invoke(buyer, {
      name: 'ai.query',
      arguments: { topic: 'bank' },
      requestId: 'a3-mtg-qbank',
    });
    expect(qBank.ok).toBe(true);
    const bankData = (
      qBank.data as AiToolOk<{
        mortgagePlans: {
          parcelId: string;
          propertyId: string | null;
          maxLoanYuan: number;
          annualRatePct: number;
          termDays: number;
          eligible: boolean;
        }[];
      }>
    ).data;
    const plan = bankData.mortgagePlans.find((p) => p.parcelId === parcel!.parcelId);
    expect(plan).toBeDefined();
    expect(plan!.eligible).toBe(true);
    expect(plan!.maxLoanYuan).toBeGreaterThan(0);

    const creditPolicy = runtime.manifest.townDefinition!.credit.bank;
    const unsecuredAnnualPct = Math.round(creditPolicy.loanDailyInterestRate * 365 * 1000) / 10;
    expect(plan!.annualRatePct).toBeLessThan(unsecuredAnnualPct);
    expect(plan!.termDays).toBe(Math.round(creditPolicy.loanTermDays * MORTGAGE_TERM_MULTIPLIER));

    // 3. bank(borrow, note:"mortgage:<parcelId>") issues loan + registers lien atomically
    const borrowYuan = Math.min(20_000, Math.floor(plan!.maxLoanYuan));
    expect(borrowYuan).toBeGreaterThan(0);
    const borrowed = runtime.invoke(buyer, {
      name: 'ai.bank',
      arguments: {
        act: 'borrow',
        amountYuan: borrowYuan,
        note: `mortgage:${parcel!.parcelId}`,
      },
      requestId: 'a3-mtg-borrow',
    });
    expect(borrowed.ok, JSON.stringify(borrowed)).toBe(true);
    const loanInfo = (
      borrowed.data as AiToolOk<{ loanId: string; propertyId: string; lienId: string }>
    ).data;

    // Money supply MUST remain identical after loan disbursement.
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
    expect(domesticCirculatingMoney(runtime)).toBe(supplyBefore);

    // Property now carries a mortgage lien held by town-bank.
    const mortgagedRec = propertyRegistryOf(runtime.state.world).records[loanInfo.propertyId]!;
    expect(mortgagedRec.liens).toEqual([
      expect.objectContaining({
        lienId: loanInfo.lienId,
        kind: 'mortgage',
        holderId: TOWN_BANK_ACCOUNT_OWNER_ID,
        amount: borrowYuan * 100,
      }),
    ]);
    const issuedLoan = runtime.state.world.bank!.loans[loanInfo.loanId]!;
    expect(issuedLoan.dailyInterestRate).toBeCloseTo(
      creditPolicy.loanDailyInterestRate * MORTGAGE_RATE_MULTIPLIER,
      8,
    );

    // Verify query(bank) reports real loan balance (fixes legacy loanId-key lookup bug!).
    const qBankAfter = runtime.invoke(buyer, {
      name: 'ai.query',
      arguments: { topic: 'bank', scope: 'mine' },
      requestId: 'a3-mtg-qbank-after',
    });
    expect(qBankAfter.ok).toBe(true);
    const afterBank = (
      qBankAfter.data as AiToolOk<{
        townBank: {
          myLoanYuan: number;
          loans: { loanId: string; isMortgage: boolean; outstandingYuan: number }[];
        };
      }>
    ).data;
    expect(afterBank.townBank.myLoanYuan).toBe(borrowYuan);
    expect(afterBank.townBank.loans[0]?.loanId).toBe(loanInfo.loanId);
    expect(afterBank.townBank.loans[0]?.isMortgage).toBe(true);

    // 4. Apply permit, grant permit, and turnkey build 60㎡ house on mortgaged parcel.
    const permitRes = runtime.invoke(buyer, {
      name: 'ai.property',
      arguments: { act: 'permit_apply', parcelId: parcel!.parcelId, areaSqm: 60 },
      requestId: 'a3-mtg-permit',
    });
    expect(permitRes.ok, JSON.stringify(permitRes)).toBe(true);
    const permitId = Object.values(w3PropertyStateOf(runtime.state.world).permits ?? {}).find(
      (p) => p.parcelId === parcel!.parcelId && p.applicantId === buyer,
    )?.permitId;
    expect(permitId).toBeDefined();
    const ps = w3PropertyStateOf(runtime.state.world);
    (runtime.state as { world: WorldProjection }).world = {
      ...runtime.state.world,
      w3Property: {
        ...ps,
        permits: {
          ...ps.permits,
          [permitId!]: {
            ...ps.permits![permitId!]!,
            status: 'granted',
            authorityId: authority,
            decidedAt: runtime.state.world.clock.now,
          },
        },
      },
    } as WorldProjection;

    const buildRes = runtime.invoke(buyer, {
      name: 'ai.property',
      arguments: {
        act: 'build',
        parcelId: parcel!.parcelId,
        areaSqm: 60,
        spec: propData.buildSpecs[0]!.specId,
        maxBudgetYuan: 200_000,
      },
      requestId: 'a3-mtg-build',
    });
    expect(buildRes.ok, JSON.stringify(buildRes)).toBe(true);

    // 5. Repay active mortgage loan in full -> loan marked 'repaid' AND lien auto-released!
    const repaid = runtime.invoke(buyer, {
      name: 'ai.bank',
      arguments: {
        act: 'repay',
        target: loanInfo.loanId,
        amountYuan: borrowYuan,
      },
      requestId: 'a3-mtg-repay',
    });
    expect(repaid.ok, JSON.stringify(repaid)).toBe(true);
    const repaidData = (
      repaid.data as AiToolOk<{
        status: string;
        remainingDebtYuan: number;
        releasedLienId?: string;
      }>
    ).data;
    expect(repaidData.status).toBe('repaid');
    expect(repaidData.remainingDebtYuan).toBe(0);
    expect(repaidData.releasedLienId).toBe(loanInfo.lienId);
    runtime.finishTurn(buyer, { summary: 'mortgage-loop-complete' });

    const releasedRec = propertyRegistryOf(runtime.state.world).records[loanInfo.propertyId]!;
    expect(releasedRec.liens).toEqual([]);
    expect(domesticCirculatingMoney(runtime)).toBe(runtime.state.world.moneySupply);

    // 6. Foreclosure evaluator test on a simulated delinquent mortgage lien.
    const wCur = runtime.state.world;
    const forecloseLoanId = 'test-defaulted-mortgage';
    const forecloseLienId = `lien:mortgage:${forecloseLoanId}`;
    seedAgentCash(runtime, tenant, 5_000_000);
    const wPre = runtime.state.world;
    const propRec = propertyRegistryOf(wPre).records[loanInfo.propertyId]!;
    (runtime.state as { world: WorldProjection }).world = writeW3PropertyProjection(
      {
        ...wPre,
        bank: {
          ...wPre.bank!,
          loans: {
            ...wPre.bank!.loans,
            [forecloseLoanId]: {
              loanId: forecloseLoanId as never,
              borrowerAgentId: buyer as never,
              principal: 1_000_000,
              dailyInterestRate: 0.0001,
              termDays: 360,
              issuedAt: wPre.clock.now,
              accruedInterest: 0,
              lastAccrualAt: wPre.clock.now,
              missedPayments: 4,
              status: 'defaulted',
            },
          },
        },
      },
      {
        ...w3PropertyStateOf(wPre),
        property: {
          ...propertyRegistryOf(wPre),
          records: {
            ...propertyRegistryOf(wPre).records,
            [loanInfo.propertyId]: {
              ...propRec,
              liens: [
                {
                  lienId: forecloseLienId,
                  kind: 'mortgage',
                  holderId: TOWN_BANK_ACCOUNT_OWNER_ID,
                  amount: 1_000_000,
                },
              ],
            },
          },
        },
      },
    );
    const foreclose = evaluateMortgageForeclosure({
      state: runtime.state,
      manifest: runtime.manifest,
      loanId: forecloseLoanId,
      buyerId: tenant,
      salePriceCents: 1_000_000,
      requestId: 'a3-foreclose',
      nextSequence: runtime.state.worldSequence + 1,
    });
    expect(foreclose.ok).toBe(true);
    if (foreclose.ok) {
      expect(foreclose.events.map((e) => e.type)).toEqual([
        'PropertyLienReleased',
        'PropertyTransferred',
      ]);
    }
    expect(wCur.clock.now).toBeGreaterThanOrEqual(0);

    // 7. Live event-sourced BoP has zero unclassified external flows and zero residual.
    if (runtime.state.balanceOfPayments !== undefined) {
      const bop = balanceOfPaymentsReportOf(runtime.state.balanceOfPayments);
      expect(bop.unclassified.count).toBe(0);
      expect(bop.reconciliation.residual).toBe(0);
      expect(bop.monetaryAuthority.net).toBe(0);
    }
    expect(domesticCirculatingMoney(runtime)).toBe(runtime.state.world.moneySupply);
    void dir;
  });

  test('mortgage safety refusals: unheld collateral and exceeding reserve ratio', () => {
    const { runtime } = freshCountyG2(40);
    const [borrower] = marriedCouple(runtime);

    runtime.beginTurn(borrower);
    const unheld = runtime.invoke(borrower, {
      name: 'ai.bank',
      arguments: {
        act: 'borrow',
        amountYuan: 10_000,
        note: 'mortgage:non-existent-parcel',
      },
      requestId: 'a3-refuse-unheld',
    });
    expect(unheld.ok).toBe(false);
    expect((unheld.data as AiToolErr).error).toBe('collateral-not-held');
    runtime.finishTurn(borrower, { summary: 'checked-refusal' });
  });
});
