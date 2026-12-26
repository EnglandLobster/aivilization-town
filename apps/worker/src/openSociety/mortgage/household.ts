/**
 * Household community ledger and cooperative pooling (`mortgage/household.ts`).
 *
 * Strictly event-sourced and money-conserving:
 * - Reads active partnerships and co-residing kin from `state.households` (and founding opening
 *   households as metadata fallback for `householdId` / labels).
 * - Never mutates balances or residential tiers directly; every mutual-aid transfer is a standard
 *   `payments.transfer` (`purpose: 'family'`) emitting a balanced `AccountingTransaction` and
 *   `PaymentReceiptRecorded` visible in both spouses' ledgers.
 */
import { tenanciesInForce } from '../housing/residencePermit';
import { COUNTY_RESIDENTIAL_TIER_LABELS } from '@aivilization/content/countyTown2024G2';
import { asAgentId, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  residentCommerceEvent,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { kinIdsOf, activePartnersOf } from '../household/householdRegistry';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { centsToYuan, residentNameOf } from '../aiNative/selfHeal';

export const DEFAULT_HOUSEHOLD_DOWN_PAYMENT_RATIO = 0.3;
const DAY_MS_FALLBACK = 86_400_000;
const DAYS_PER_MONTH = 30;

export type HouseholdMemberSummary = {
  readonly id: string;
  readonly name: string;
  readonly role: 'self' | 'spouse' | 'dependent' | 'kin';
  readonly lifeStage: string | null;
  readonly job: string | null;
  readonly dailyWageYuan: number | null;
  readonly cashYuan: number;
  readonly depositYuan: number;
  readonly residentialTier: number;
  readonly coResiding: boolean;
};

export type HouseholdSharedTier = {
  readonly ownTier: number;
  readonly effectiveTier: number;
  readonly sharedFromId: string | null;
  readonly sharedFromName: string | null;
};

export type HouseholdLedgerView = {
  readonly householdId: string | null;
  readonly spouse: HouseholdMemberSummary | null;
  readonly dependents: readonly HouseholdMemberSummary[];
  readonly members: readonly HouseholdMemberSummary[];
  readonly totalCashYuan: number;
  readonly totalDepositYuan: number;
  readonly totalLiquidYuan: number;
  readonly monthlyObligations: {
    readonly rentYuan: number;
    readonly mortgagePaymentYuan: number;
    readonly dependentSupportYuan: number;
    readonly upkeepYuan: number;
    readonly totalYuan: number;
  };
  readonly housing: {
    readonly ownTier: number;
    readonly effectiveTier: number;
    readonly tierLabel: string;
    readonly sharedFromId: string | null;
    readonly sharedFromName: string | null;
    readonly nextTier: number | null;
    readonly nextTierLabel: string | null;
    readonly upgradeCostYuan: number | null;
    readonly selfCashGapYuan: number | null;
    readonly householdCashGapYuan: number | null;
    readonly targetHomePriceYuan: number | null;
    readonly downPaymentTargetYuan: number | null;
    readonly downPaymentGapYuan: number | null;
  };
};

export function residentialTierLabel(tier: number): string {
  return COUNTY_RESIDENTIAL_TIER_LABELS[tier] ?? `${tier} 档住宅`;
}

function isAlive(state: OpenSocietyState, id: string): boolean {
  return state.world.agents[id] !== undefined && state.residents[id]?.gone === undefined;
}

function isMinorStage(stage: string | undefined): boolean {
  return stage === 'child' || stage === 'teen';
}

function dailyWageYuanOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  residentId: string,
): number | null {
  const agent = state.world.agents[residentId];
  if (agent === undefined) return null;
  // Check private enterprise employment first.
  const residentAgentId = asAgentId(residentId);
  for (const firm of Object.values(state.world.enterprises)) {
    if (firm.employeeAgentIds.includes(residentAgentId)) {
      const offer = firm.employeeWageOffers?.[residentId] ?? firm.jobPosting?.wageOffer;
      if (offer !== undefined && offer > 0) return centsToYuan(offer);
    }
  }
  const job = agent.job;
  if (job === null || job === undefined || job === '') return null;
  const occ = manifest.townDefinition?.society.occupations.occupations.find(
    (entry) => entry.name === job,
  );
  if (occ === undefined) return null;
  return centsToYuan(occ.baseWage);
}

/** Resolve active co-residing spouse id (living partner in `state.households`). */
export function activeSpouseIdOf(state: OpenSocietyState, actorId: string): string | undefined {
  const registry = state.households;
  if (registry === undefined) return undefined;
  return activePartnersOf(registry, actorId).find((id) => isAlive(state, id));
}

/**
 * Compute the household's shared residential tier: a spouse or co-residing minor dependent
 * experiences the highest residential tier achieved within their co-residing household.
 */
export function effectiveHouseholdResidentialTier(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): HouseholdSharedTier {
  const me = state.world.agents[actorId];
  const ownTier = me?.residentialTier ?? 1;
  if (me === undefined) {
    return { ownTier, effectiveTier: ownTier, sharedFromId: null, sharedFromName: null };
  }
  const myRes = me.residenceLocationId;
  const registry = state.households;
  if (registry === undefined) {
    return { ownTier, effectiveTier: ownTier, sharedFromId: null, sharedFromName: null };
  }
  const candidates = new Set<string>();
  for (const id of activePartnersOf(registry, actorId)) if (isAlive(state, id)) candidates.add(id);
  for (const id of kinIdsOf(registry, actorId)) {
    if (!isAlive(state, id)) continue;
    const kinAgent = state.world.agents[id];
    if (kinAgent === undefined) continue;
    const sameHome =
      myRes !== null && myRes !== undefined && kinAgent.residenceLocationId === myRes;
    if (sameHome && (isMinorStage(me.lifeStage) || isMinorStage(kinAgent.lifeStage))) {
      candidates.add(id);
    }
  }
  let effectiveTier = ownTier;
  let sharedFromId: string | null = null;
  for (const id of [...candidates].sort((a, b) => a.localeCompare(b, 'en'))) {
    const other = state.world.agents[id];
    if (other === undefined) continue;
    if (other.residentialTier > effectiveTier) {
      effectiveTier = other.residentialTier;
      sharedFromId = id;
    }
  }
  return {
    ownTier,
    effectiveTier,
    sharedFromId,
    sharedFromName: sharedFromId === null ? null : residentNameOf(state, sharedFromId, manifest),
  };
}

function householdMemberIds(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): {
  readonly householdId: string | null;
  readonly spouseId: string | undefined;
  readonly memberIds: readonly string[];
} {
  const me = state.world.agents[actorId];
  const myRes = me?.residenceLocationId;
  const spouseId = activeSpouseIdOf(state, actorId);
  const opening =
    manifest.townDefinition === undefined
      ? undefined
      : countyOpeningOfDefinition(manifest.townDefinition);
  const openingHousehold = opening?.households.find((h) => h.memberIds.includes(actorId));
  const ids = new Set<string>([actorId]);
  if (spouseId !== undefined) ids.add(spouseId);
  if (state.households !== undefined) {
    for (const id of kinIdsOf(state.households, actorId)) {
      if (!isAlive(state, id)) continue;
      const kin = state.world.agents[id];
      if (kin === undefined) continue;
      const sameHome =
        (myRes !== null && myRes !== undefined && kin.residenceLocationId === myRes) ||
        openingHousehold?.memberIds.includes(id) === true;
      if (sameHome) ids.add(id);
    }
  } else if (openingHousehold !== undefined) {
    for (const id of openingHousehold.memberIds) {
      if (isAlive(state, id)) ids.add(id);
    }
  }
  return {
    householdId:
      openingHousehold?.householdId ??
      (spouseId === undefined ? null : `pair:${[actorId, spouseId].sort().join('+')}`),
    spouseId,
    memberIds: [...ids].sort((a, b) => a.localeCompare(b, 'en')),
  };
}

/**
 * Pure read view of the actor's household community ledger for `query_table( topic= "ledger" )`.
 */
export function buildHouseholdLedgerView(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly targetHomePriceCents?: number;
}): HouseholdLedgerView {
  const { state, manifest, policies, actorId } = input;
  const w = state.world;
  const me = w.agents[actorId];
  const dayMs = policies.calendar?.dayLengthMs ?? DAY_MS_FALLBACK;
  const { householdId, spouseId, memberIds } = householdMemberIds(state, manifest, actorId);
  const myRes = me?.residenceLocationId;

  const members: HouseholdMemberSummary[] = memberIds.map((id) => {
    const a = w.agents[id]!;
    const role: HouseholdMemberSummary['role'] =
      id === actorId
        ? 'self'
        : id === spouseId
          ? 'spouse'
          : isMinorStage(a.lifeStage)
            ? 'dependent'
            : 'kin';
    return {
      id,
      name: residentNameOf(state, id, manifest),
      role,
      lifeStage: a.lifeStage ?? null,
      job: a.job ?? null,
      dailyWageYuan: dailyWageYuanOf(state, manifest, id),
      cashYuan: centsToYuan(a.balance),
      depositYuan: centsToYuan(w.bank?.deposits[id] ?? 0),
      residentialTier: a.residentialTier,
      coResiding: myRes !== null && myRes !== undefined && a.residenceLocationId === myRes,
    };
  });

  const spouse = members.find((m) => m.role === 'spouse') ?? null;
  const dependents = members.filter((m) => m.role === 'dependent');
  const totalCashCents = memberIds.reduce((sum, id) => sum + (w.agents[id]?.balance ?? 0), 0);
  const totalDepositCents = memberIds.reduce((sum, id) => sum + (w.bank?.deposits[id] ?? 0), 0);
  const totalLiquidCents = totalCashCents + totalDepositCents;

  // Estimate monthly rigid bills (30 days).
  const memberSet = new Set(memberIds);
  const monthlyRent = (id: string) =>
    tenanciesInForce(state, id).reduce((sum, { agreementId }) => {
      const legs = state.agreements!.agreements[agreementId]!.legs;
      const next = legs.find(
        (leg) => leg.kind === 'pay' && leg.deposit === undefined && leg.due !== undefined,
      );
      if (next?.kind !== 'pay') return sum;
      const everyDays = next.repeat === undefined ? DAYS_PER_MONTH : next.repeat.everyMs / dayMs;
      return sum + Math.round((next.amountCents * DAYS_PER_MONTH) / everyDays);
    }, 0);
  const rentCents = memberIds.reduce((sum, id) => sum + monthlyRent(id), 0);

  let mortgagePaymentCents = 0;
  for (const loan of Object.values(w.bank?.loans ?? {})) {
    if (loan.status !== 'active' || !memberSet.has(loan.borrowerAgentId)) continue;
    const remainingDays = Math.max(1, loan.termDays);
    const estDailyPayment =
      loan.principal / remainingDays + loan.principal * loan.dailyInterestRate;
    mortgagePaymentCents += Math.round(estDailyPayment * DAYS_PER_MONTH);
  }

  // Monthly dependent living support estimate from county household living baseline (zero when no dependents).
  const dependentSupportCents = dependents.length * 60_000;

  let upkeepCents = 0;
  const upkeepCosts = policies.residentialUpkeep?.costs ?? [];
  for (const id of memberIds) {
    const tier = w.agents[id]?.residentialTier ?? 1;
    const row = upkeepCosts.find((c) => c.residentialTier === tier);
    if (row !== undefined && row.currencyCostPerHour > 0) {
      upkeepCents += Math.round(row.currencyCostPerHour * 24 * DAYS_PER_MONTH);
    }
  }

  const shared = effectiveHouseholdResidentialTier(state, manifest, actorId);
  const upgradePolicy = policies.residentialTierUpgrade;
  const maxTier =
    upgradePolicy?.maxResidentialTier ??
    (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
      ? Math.max(...upgradePolicy.costs.map((c) => c.targetResidentialTier))
      : 1);
  const nextTier = shared.ownTier >= maxTier ? null : shared.ownTier + 1;
  const nextCost =
    nextTier === null
      ? undefined
      : upgradePolicy?.costs.find((c) => c.targetResidentialTier === nextTier);
  const upgradeCostCents = nextCost?.currencyCost ?? null;
  const selfCashCents = me?.balance ?? 0;

  const targetHomePriceCents = input.targetHomePriceCents ?? null;
  const downPaymentTargetCents =
    targetHomePriceCents === null
      ? null
      : Math.ceil(targetHomePriceCents * DEFAULT_HOUSEHOLD_DOWN_PAYMENT_RATIO);

  return {
    householdId,
    spouse,
    dependents,
    members,
    totalCashYuan: centsToYuan(totalCashCents),
    totalDepositYuan: centsToYuan(totalDepositCents),
    totalLiquidYuan: centsToYuan(totalLiquidCents),
    monthlyObligations: {
      rentYuan: centsToYuan(rentCents),
      mortgagePaymentYuan: centsToYuan(mortgagePaymentCents),
      dependentSupportYuan: centsToYuan(dependentSupportCents),
      upkeepYuan: centsToYuan(upkeepCents),
      totalYuan: centsToYuan(
        rentCents + mortgagePaymentCents + dependentSupportCents + upkeepCents,
      ),
    },
    housing: {
      ownTier: shared.ownTier,
      effectiveTier: shared.effectiveTier,
      tierLabel: residentialTierLabel(shared.effectiveTier),
      sharedFromId: shared.sharedFromId,
      sharedFromName: shared.sharedFromName,
      nextTier,
      nextTierLabel: nextTier === null ? null : residentialTierLabel(nextTier),
      upgradeCostYuan: upgradeCostCents === null ? null : centsToYuan(upgradeCostCents),
      selfCashGapYuan:
        upgradeCostCents === null
          ? null
          : centsToYuan(Math.max(0, upgradeCostCents - selfCashCents)),
      householdCashGapYuan:
        upgradeCostCents === null
          ? null
          : centsToYuan(Math.max(0, upgradeCostCents - totalCashCents)),
      targetHomePriceYuan: targetHomePriceCents === null ? null : centsToYuan(targetHomePriceCents),
      downPaymentTargetYuan:
        downPaymentTargetCents === null ? null : centsToYuan(downPaymentTargetCents),
      downPaymentGapYuan:
        downPaymentTargetCents === null
          ? null
          : centsToYuan(Math.max(0, downPaymentTargetCents - totalLiquidCents)),
    },
  };
}

export type HouseholdAidPlan =
  | {
      readonly ok: true;
      readonly spouseId: string;
      readonly amountCents: number;
      readonly events: readonly WorldEvent[];
    }
  | {
      readonly ok: false;
      readonly reason: RefusalReason;
    };

/**
 * Plan a strictly conserved spousal mutual-aid transfer (`payments.transfer`, `purpose: 'family'`)
 * to bridge a shortfall for housing upgrade, mortgage repayment, or rent. Never mints money and
 * only transfers what the co-residing spouse actually holds in cash.
 */
export function buildHouseholdMutualAidEvents(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly shortfallCents: number;
  readonly purposeNote: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): HouseholdAidPlan {
  const { state, manifest, actorId } = input;
  const shortfallCents = Math.round(input.shortfallCents);
  if (!(shortfallCents > 0)) return { ok: false, reason: 'no-shortfall' };
  const spouseId = activeSpouseIdOf(state, actorId);
  if (spouseId === undefined) return { ok: false, reason: 'no-active-spouse' };
  const spouse = state.world.agents[spouseId];
  if (spouse === undefined || spouse.balance < shortfallCents) {
    return { ok: false, reason: refusal('spouse-insufficient-balance') };
  }
  if (state.world.residentCommerce === undefined) {
    return { ok: false, reason: 'commerce-not-enabled' };
  }
  const res = residentCommerceEvent({
    projection: state.world,
    actorId: spouseId,
    command: {
      type: 'payments.transfer',
      targetId: actorId,
      amount: shortfallCents,
      note: input.purposeNote,
      purpose: 'family',
    },
    requestId: `${input.requestId}:household-aid`,
    simulationId: manifest.simulationId,
    nextSequence: input.nextSequence,
  });
  if (!res.accepted) return { ok: false, reason: res.reason };
  return {
    ok: true,
    spouseId,
    amountCents: shortfallCents,
    events: res.events,
  };
}
