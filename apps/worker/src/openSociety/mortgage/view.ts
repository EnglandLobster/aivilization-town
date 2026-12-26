/**
 * Thin read-view composers mounted in `aiNative/queryViews.ts` (3–5 lines each there).
 */
import { isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { RESIDENT_MOOD_TERMS } from '@aivilization/society';
import { asAgentId } from '@aivilization/sim-core';
import type { WorldCommandPolicies } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { centsToYuan } from '../aiNative/selfHeal';
import {
  buildHouseholdLedgerView,
  effectiveHouseholdResidentialTier,
  residentialTierLabel,
} from './household';
import { courtSales } from './courtSale';
import { courtSaleText } from './courtSaleWords';
import {
  buildMortgagePlans,
  findMortgageLienForLoan,
  townBankBorrowerCreditLimitCents,
  townBankMaxReserveLendableCents,
} from './mortgage';

type ViewInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
};

/** Enrich `query(property).myResidentialTier` with 1..4 tier ladder, benefits & shared household tier. */
export function enrichResidentialTierView(
  input: ViewInput,
  base: Readonly<Record<string, unknown>>,
) {
  const shared = effectiveHouseholdResidentialTier(input.state, input.manifest, input.actorId);
  const sleepMultipliers = input.policies.sleep?.sleepRecoveryMultipliers;
  const upkeepCosts = input.policies.residentialUpkeep?.costs ?? [];
  const upgradeCosts = input.policies.residentialTierUpgrade?.costs ?? [];
  const maxTier =
    typeof base.maxTier === 'number' && Number.isFinite(base.maxTier)
      ? base.maxTier
      : (input.policies.residentialTierUpgrade?.maxResidentialTier ?? shared.ownTier);
  const nextTier = typeof base.nextTier === 'number' ? base.nextTier : null;

  const tiers = Array.from({ length: maxTier }, (_, idx) => {
    const tier = idx + 1;
    const up = upgradeCosts.find((c) => c.targetResidentialTier === tier);
    const upkeep = upkeepCosts.find((c) => c.residentialTier === tier)?.currencyCostPerHour ?? 0;
    const sleepMult = sleepMultipliers?.[tier] ?? 1;
    const moodIdx = Math.min(tier, RESIDENT_MOOD_TERMS.housing.mood.length - 1);
    return {
      tier,
      label: residentialTierLabel(tier),
      upgradeCostYuan: tier === 1 ? 0 : centsToYuan(up?.currencyCost ?? 0),
      minEducationScore: tier === 1 ? 0 : (up?.minEducationScore ?? 0),
      monthlyUpkeepYuan: centsToYuan(Math.round(upkeep * 24 * 30)),
      sleepBonusPct: Math.round((sleepMult - 1) * 100),
      moodBonus: RESIDENT_MOOD_TERMS.housing.mood[moodIdx] ?? 0,
      stressRelief: -(RESIDENT_MOOD_TERMS.housing.stress[moodIdx] ?? 0),
    };
  });

  const currentSleepMult = sleepMultipliers?.[shared.effectiveTier] ?? 1;
  const currentMoodIdx = Math.min(
    shared.effectiveTier,
    RESIDENT_MOOD_TERMS.housing.mood.length - 1,
  );
  return {
    ...base,
    tierLabel: residentialTierLabel(shared.ownTier),
    sharedHouseholdTier: shared.effectiveTier,
    sharedHouseholdTierLabel: residentialTierLabel(shared.effectiveTier),
    ...(shared.sharedFromId === null
      ? {}
      : { sharedFromId: shared.sharedFromId, sharedFromName: shared.sharedFromName }),
    ...(nextTier === null ? {} : { nextTierLabel: residentialTierLabel(nextTier) }),
    currentBenefits: {
      sleepBonusPct: Math.round((currentSleepMult - 1) * 100),
      moodBonus: RESIDENT_MOOD_TERMS.housing.mood[currentMoodIdx] ?? 0,
      stressRelief: -(RESIDENT_MOOD_TERMS.housing.stress[currentMoodIdx] ?? 0),
      monthlyUpkeepYuan: centsToYuan(
        Math.round(
          (upkeepCosts.find((c) => c.residentialTier === shared.ownTier)?.currencyCostPerHour ??
            0) *
            24 *
            30,
        ),
      ),
    },
    tiers,
  };
}

/** Build town-bank loans (fixes loanId-keyed lookup bug) and mortgage plans for `query(bank)`. */
export function buildBankMortgageView(input: ViewInput) {
  const w = input.state.world;
  const bank = w.bank;
  const policy = input.policies.credit;
  const borrowerId = asAgentId(input.actorId);
  const sales = courtSales(input.state, input.manifest);
  const myLoans = Object.values(bank?.loans ?? {})
    .filter((loan) => loan.borrowerAgentId === borrowerId && loan.status !== 'repaid')
    .sort((a, b) => a.issuedAt - b.issuedAt || a.loanId.localeCompare(b.loanId, 'en'))
    .map((loan) => {
      const lien = findMortgageLienForLoan(w, loan.loanId);
      const sale = sales.find((one) => one.loan.loanId === loan.loanId);
      return {
        loanId: loan.loanId,
        status: loan.status,
        isMortgage: lien !== undefined,
        ...(lien === undefined
          ? {}
          : { collateralPropertyId: lien.propertyId, lienId: lien.lienId }),
        principalYuan: centsToYuan(loan.principal),
        accruedInterestYuan: centsToYuan(loan.accruedInterest),
        outstandingYuan: centsToYuan(Math.ceil(outstandingLoanDebt(loan))),
        annualRatePct: Math.round(loan.dailyInterestRate * 365 * 1000) / 10,
        termDays: loan.termDays,
        missedPayments: loan.missedPayments,
        unresolvedDefault: isUnresolvedDefault(loan),
        ...(sale === undefined
          ? {}
          : { courtSale: courtSaleText(input.state, input.manifest, sale) }),
      };
    });
  const totalOwedCents = Object.values(bank?.loans ?? {})
    .filter((loan) => loan.borrowerAgentId === borrowerId && loan.status !== 'repaid')
    .reduce((sum, loan) => sum + Math.ceil(outstandingLoanDebt(loan)), 0);
  const maxLoanCents =
    policy === undefined
      ? 0
      : Math.min(
          townBankBorrowerCreditLimitCents(w, input.actorId, policy),
          townBankMaxReserveLendableCents(w, policy),
        );
  const mortgagePlans = buildMortgagePlans(input);
  return {
    myLoanYuan: centsToYuan(totalOwedCents),
    maxLoanYuan: centsToYuan(maxLoanCents),
    reserveAvailableYuan:
      policy === undefined ? 0 : centsToYuan(townBankMaxReserveLendableCents(w, policy)),
    loans: myLoans,
    mortgagePlans,
  };
}

/** Build household community ledger section for `query(ledger)`. */
export function buildHouseholdLedgerSection(input: ViewInput) {
  const plans = buildMortgagePlans(input);
  const firstPlan = plans[0];
  const targetHomePriceCents =
    firstPlan === undefined ? undefined : Math.round(firstPlan.estimatedTotalYuan * 100);
  return buildHouseholdLedgerView({
    ...input,
    ...(targetHomePriceCents === undefined ? {} : { targetHomePriceCents }),
  });
}

export { buildMortgagePlans };
