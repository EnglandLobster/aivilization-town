/**
 * `insolvency-procedure-v1`: the priority waterfall (RFC W3 §4 D5, invariant 4).
 *
 * Procedure costs come first (the administrator's fee, never above its cap), then the secured tier
 * up to what its own collateral realized (the shortfall joins the ordinary tier), then wages, tax,
 * ordinary and subordinated claims. A lower tier receives nothing until every higher tier is paid in
 * full; inside a tier, creditors share pro rata by the same exact cumulative integer allocation the
 * economy uses for budgets, so the lines always sum to the amount distributed. What remains after
 * every claim goes to the owners (liquidation) or back to the debtor (reorganization).
 *
 * Amounts are whole currency units; a fractional estate keeps its fraction in the residual.
 */
import {
  INSOLVENCY_PRIORITY_TIERS,
  INSOLVENCY_PRIORITY_TIERS_V2,
  INSOLVENCY_PROCEDURE_VERSION,
  assertInsolvencyDistribution,
  type InsolvencyDistribution,
  type InsolvencyDistributionLine,
  type InsolvencyPriorityTier,
  type InsolvencyPriorityTierV2,
} from './contracts';

/** One payable claim: its tier, whole-unit amount and (secured only) what its collateral sold for. */
export type WaterfallClaim = {
  readonly claimId: string;
  readonly creditorId: string;
  readonly tier: InsolvencyPriorityTier;
  readonly amount: number;
  readonly collateralRecovery?: number;
};

export type WaterfallResult = {
  /** Lines paid to claims; absent when nothing reached a claim. */
  readonly distribution?: InsolvencyDistribution;
  readonly fee: number;
  readonly residual: number;
  /** The whole-unit amount the claims received; equals `distribution.realizedAmount`. */
  readonly paidToClaims: number;
};

/** `floor(total × elapsed / duration)` exactly (the economy's cumulative unit allocation). */
function cumulative(total: number, elapsed: number, duration: number): number {
  return Number((BigInt(total) * BigInt(elapsed)) / BigInt(duration));
}

/** Divide `budget` whole units among weights pro rata; the shares sum to min(budget, Σweights). */
export function proRataWholeUnits(budget: number, weights: readonly number[]): readonly number[] {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new Error('invalid-pro-rata-budget');
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!weights.every((weight) => Number.isSafeInteger(weight) && weight >= 0))
    throw new Error('invalid-pro-rata-weight');
  if (total === 0) return weights.map(() => 0);
  if (budget >= total) return [...weights];
  let running = 0;
  let previous = 0;
  return weights.map((weight) => {
    running += weight;
    const reached = cumulative(budget, running, total);
    const share = reached - previous;
    previous = reached;
    return share;
  });
}

/**
 * Run the waterfall over an estate. `estate` is what custody holds for distribution; `fee` is the
 * administrator's requested fee, already checked against its cap by the caller.
 */
export function allocateInsolvencyEstate(input: {
  readonly caseId: string;
  readonly estate: number;
  readonly fee: number;
  readonly claims: readonly WaterfallClaim[];
  readonly at: number;
}): WaterfallResult {
  if (!(Number.isFinite(input.estate) && input.estate >= 0)) throw new Error('invalid-estate');
  const whole = Math.floor(input.estate + 1e-9);
  const fraction = Math.max(0, input.estate - whole);
  const fee = Math.min(Math.max(0, Math.floor(input.fee)), whole);
  let remaining = whole - fee;
  // Secured claims are secured only up to their own collateral's realization.
  const tiers = new Map<InsolvencyPriorityTier, { claimId: string; amount: number }[]>();
  const add = (tier: InsolvencyPriorityTier, claimId: string, amount: number) => {
    if (amount <= 0) return;
    const list = tiers.get(tier) ?? [];
    list.push({ claimId, amount });
    tiers.set(tier, list);
  };
  for (const claim of [...input.claims].sort((a, b) => a.claimId.localeCompare(b.claimId, 'en'))) {
    if (!Number.isSafeInteger(claim.amount) || claim.amount <= 0)
      throw new Error(`invalid-waterfall-claim:${claim.claimId}`);
    if (claim.tier === 'secured') {
      const covered = Math.min(
        claim.amount,
        Math.floor(Math.max(0, claim.collateralRecovery ?? 0)),
      );
      add('secured', claim.claimId, covered);
      add('ordinary', claim.claimId, claim.amount - covered);
    } else add(claim.tier, claim.claimId, claim.amount);
  }
  const lines: InsolvencyDistributionLine[] = [];
  for (const tier of INSOLVENCY_PRIORITY_TIERS) {
    const list = tiers.get(tier) ?? [];
    if (list.length === 0 || remaining === 0) continue;
    const shares = proRataWholeUnits(
      remaining,
      list.map((entry) => entry.amount),
    );
    list.forEach((entry, index) => {
      const amount = shares[index]!;
      if (amount > 0) lines.push({ claimId: entry.claimId, tier, amount });
    });
    remaining -= shares.reduce((sum, share) => sum + share, 0);
  }
  const paidToClaims = lines.reduce((sum, line) => sum + line.amount, 0);
  const residual = remaining + fraction;
  if (paidToClaims === 0) return { fee, residual, paidToClaims };
  const distribution: InsolvencyDistribution = {
    version: INSOLVENCY_PROCEDURE_VERSION,
    caseId: input.caseId,
    realizedAmount: paidToClaims,
    lines,
    at: input.at,
  };
  assertInsolvencyDistribution(distribution);
  return { distribution, fee, residual, paidToClaims };
}

/** True when no line of a lower tier is paid while a higher tier is short (an audit predicate). */
export function waterfallRespectsPriority(
  claims: readonly WaterfallClaim[],
  distribution: InsolvencyDistribution | undefined,
): boolean {
  if (distribution === undefined) return true;
  const owed = new Map<InsolvencyPriorityTier, number>();
  for (const claim of claims) {
    if (claim.tier === 'secured') {
      const covered = Math.min(claim.amount, Math.floor(claim.collateralRecovery ?? 0));
      owed.set('secured', (owed.get('secured') ?? 0) + covered);
      owed.set('ordinary', (owed.get('ordinary') ?? 0) + claim.amount - covered);
    } else owed.set(claim.tier, (owed.get(claim.tier) ?? 0) + claim.amount);
  }
  const paid = new Map<InsolvencyPriorityTier, number>();
  for (const line of distribution.lines)
    paid.set(line.tier, (paid.get(line.tier) ?? 0) + line.amount);
  let shortAbove = false;
  for (const tier of INSOLVENCY_PRIORITY_TIERS) {
    const got = paid.get(tier) ?? 0;
    if (shortAbove && got > 0) return false;
    if (got < (owed.get(tier) ?? 0)) shortAbove = true;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// `insolvency-procedure-v2` (W4 block Ⅰ, RFC W4 §1 D8). The v1 waterfall above is untouched; v2
// orders the tiers by `INSOLVENCY_PRIORITY_TIERS_V2` (depositors, the subrogated insurance fund
// with them, between tax and ordinary) and works in integer cents. A secured claim is secured only
// up to its own collateral's realisation (a liened property sold inside the procedure included);
// the shortfall joins the ordinary tier exactly as in v1.
// ---------------------------------------------------------------------------------------------

/** One v2 payable claim in integer cents. */
export type WaterfallClaimV2 = {
  readonly claimId: string;
  readonly creditorId: string;
  readonly tier: InsolvencyPriorityTierV2;
  readonly amountCents: number;
  readonly collateralRecoveryCents?: number;
};

export type WaterfallLineV2 = {
  readonly claimId: string;
  readonly creditorId: string;
  readonly tier: InsolvencyPriorityTierV2;
  readonly amountCents: number;
};

export type WaterfallResultV2 = {
  readonly priorityVersion: 'v2';
  readonly lines: readonly WaterfallLineV2[];
  readonly paidCents: number;
  /** What no claim took (it goes to the owners or back to the debtor, as in v1). */
  readonly residualCents: number;
};

/** Run the v2 waterfall over `budgetCents`. Σ lines + residual = budget exactly (BC5). */
export function allocatePriorityWaterfallV2(input: {
  readonly budgetCents: number;
  readonly claims: readonly WaterfallClaimV2[];
}): WaterfallResultV2 {
  if (!Number.isSafeInteger(input.budgetCents) || input.budgetCents < 0)
    throw new Error('invalid-waterfall-v2-budget');
  const tiers = new Map<InsolvencyPriorityTierV2, { claim: WaterfallClaimV2; amount: number }[]>();
  const add = (tier: InsolvencyPriorityTierV2, claim: WaterfallClaimV2, amount: number) => {
    if (amount <= 0) return;
    const list = tiers.get(tier) ?? [];
    list.push({ claim, amount });
    tiers.set(tier, list);
  };
  for (const claim of [...input.claims].sort((a, b) => a.claimId.localeCompare(b.claimId, 'en'))) {
    if (!Number.isSafeInteger(claim.amountCents) || claim.amountCents <= 0)
      throw new Error(`invalid-waterfall-v2-claim:${claim.claimId}`);
    if (!(INSOLVENCY_PRIORITY_TIERS_V2 as readonly string[]).includes(claim.tier))
      throw new Error(`invalid-waterfall-v2-tier:${claim.claimId}`);
    if (claim.tier === 'secured') {
      const covered = Math.min(
        claim.amountCents,
        Math.max(0, Math.floor(claim.collateralRecoveryCents ?? 0)),
      );
      add('secured', claim, covered);
      add('ordinary', claim, claim.amountCents - covered);
    } else add(claim.tier, claim, claim.amountCents);
  }
  let remaining = input.budgetCents;
  const lines: WaterfallLineV2[] = [];
  for (const tier of INSOLVENCY_PRIORITY_TIERS_V2) {
    const list = tiers.get(tier) ?? [];
    if (list.length === 0 || remaining === 0) continue;
    const shares = proRataWholeUnits(
      remaining,
      list.map((entry) => entry.amount),
    );
    list.forEach((entry, index) => {
      const amountCents = shares[index]!;
      if (amountCents > 0)
        lines.push({
          claimId: entry.claim.claimId,
          creditorId: entry.claim.creditorId,
          tier,
          amountCents,
        });
    });
    remaining -= shares.reduce((sum, share) => sum + share, 0);
  }
  const paidCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  return { priorityVersion: 'v2', lines, paidCents, residualCents: remaining };
}

/** True when no lower v2 tier is paid while a higher tier is short (an audit predicate). */
export function waterfallV2RespectsPriority(
  claims: readonly WaterfallClaimV2[],
  result: WaterfallResultV2,
): boolean {
  const owed = new Map<InsolvencyPriorityTierV2, number>();
  for (const claim of claims) {
    if (claim.tier === 'secured') {
      const covered = Math.min(claim.amountCents, Math.floor(claim.collateralRecoveryCents ?? 0));
      owed.set('secured', (owed.get('secured') ?? 0) + covered);
      owed.set('ordinary', (owed.get('ordinary') ?? 0) + claim.amountCents - covered);
    } else owed.set(claim.tier, (owed.get(claim.tier) ?? 0) + claim.amountCents);
  }
  const paid = new Map<InsolvencyPriorityTierV2, number>();
  for (const line of result.lines)
    paid.set(line.tier, (paid.get(line.tier) ?? 0) + line.amountCents);
  let shortAbove = false;
  for (const tier of INSOLVENCY_PRIORITY_TIERS_V2) {
    const got = paid.get(tier) ?? 0;
    if (shortAbove && got > 0) return false;
    if (got < (owed.get(tier) ?? 0)) shortAbove = true;
  }
  return true;
}
