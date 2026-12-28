/**
 * Firm bankruptcy (`firm-bankruptcy-v1`): a formal path for a firm that cannot pay its debts,
 * replacing ordinary closure when the books show insolvency. Pure decisions and pure waterfall
 * arithmetic; cross-aggregate money and asset execution belong to the orchestration layer.
 *
 * - Who files: whoever runs the firm, a holder, or a creditor of the firm — never on a whim: the
 *   books must show overdue unpaid debt or liabilities above asset value.
 * - Two exits: a restructuring plan (extension and/or haircut on non-wage debt claims) binds only
 *   when creditors holding a strict majority of that debt amount vote yes; otherwise liquidation.
 * - Liquidation order: collateral proceeds pay their secured claims first; then the general pool
 *   goes by `priorityOrder` (`wages`, then `tax-social`, then `unsecured` by default — an open list
 *   so bonds, policies and social-security arrears can take their class later); what cannot be paid
 *   is discharged and reported per claim and per class; only a residual goes to holders by share.
 * - State-owned utilities never enter bankruptcy (`state-owned-enterprise-cannot-close`); they
 *   rely on the existing fiscal loss-coverage backstop.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { isStateOwnedEnterprise, type EnterpriseState } from './model';
import { holdersOf, sharesOf } from './partners';

export const FIRM_BANKRUPTCY_VERSION = 'firm-bankruptcy-v1' as const;
export const BANKRUPTCY_PRIORITY_CLASSES: readonly string[] = ['wages', 'tax-social', 'unsecured'];

/** Mechanism rules of the one procedure (voting window is mechanism custom, like `CUSTOM` for deals). */
export const BANKRUPTCY_RULES = {
  version: FIRM_BANKRUPTCY_VERSION,
  planVoteMs: 3 * 86_400_000,

  priorityOrder: BANKRUPTCY_PRIORITY_CLASSES,
} as const;

export type BankruptcyClaim = {
  readonly id: string;
  /** Party the money is paid to (a resident, `enterprise:<id>`, or `public`). */
  readonly creditorId: string;
  /** Who casts this claim's restructuring vote. */
  readonly voterId: string;
  readonly amountCents: number;
  /** Pool class: in `priorityOrder` for waterfall and non-wage voting rules. */
  readonly class: string;
  readonly source: {
    readonly kind: 'bank-loan' | 'obligation' | 'wage' | 'social' | 'tax';
    readonly id: string;
  };
  /** Collateral pot this claim answers from first; absent: unsecured by collateral. */
  readonly securedGroupId?: string;
};

export type FirmBankruptcy = {
  readonly version: typeof FIRM_BANKRUPTCY_VERSION;
  readonly caseId: string;
  readonly phase: 'reorganizing' | 'liquidating' | 'done';
  readonly openedBy: string;
  readonly openedAt: number;
  readonly basis: readonly string[];
  readonly liabilitiesCents: number;
  readonly assetsCents: number;
  readonly overdueCents: number;
  readonly claims: readonly BankruptcyClaim[];
  readonly plan?: {
    readonly extendDays: number;
    readonly reducePercent: number;
    readonly proposedAt: number;
    readonly expiresAt: number;
  };
  readonly votes?: Readonly<Record<string, { readonly choice: 'yes' | 'no'; readonly at: number }>>;
  readonly resolvedAt?: number;
  readonly outcome?: 'restructured' | 'liquidated';
  readonly liquidation?: BankruptcyLiquidationReport;
};

export type BankruptcyClaimPayout = {
  readonly claimId: string;
  readonly creditorId: string;
  readonly class: string;
  readonly source: BankruptcyClaim['source'];
  readonly owedCents: number;
  readonly securedPaidCents: number;
  readonly poolPaidCents: number;
  readonly paidCents: number;
  readonly shortfallCents: number;
  /** When unpaid shortfall moved to a co-signing guarantor's own loan book. */
  readonly transferredToId?: string;
  readonly securedGroupId?: string;
};

export type BankruptcyLiquidationReport = {
  readonly at: number;
  readonly priorityOrder: readonly string[];
  readonly totalRealizedCents: number;
  readonly totalClaimedCents: number;
  readonly totalPaidToCreditorsCents: number;
  readonly wagesOwedCents: number;
  readonly wagesPaidCents: number;
  readonly closureTaxCents: number;
  readonly residualToHolders: readonly {
    readonly agentId: string;
    readonly cents: number;
  }[];
  readonly byClass: readonly {
    readonly class: string;
    readonly owedCents: number;
    readonly paidCents: number;
    readonly shortfallCents: number;
  }[];
  readonly payouts: readonly BankruptcyClaimPayout[];
};

export function isBankruptcyOpen(b: FirmBankruptcy | undefined): boolean {
  return b !== undefined && b.phase !== 'done';
}

/** Claims the extension/haircut terms rewrite (unpaid wages are protected, never haircut here). */
export const restructuringTargets = (
  b: Pick<FirmBankruptcy, 'claims'>,
): readonly BankruptcyClaim[] => b.claims.filter((claim) => claim.class === 'unsecured');

/** Every creditor claim (workers' unpaid wages included) weighs by its amount in the vote. */
export function voterWeightCents(claims: readonly BankruptcyClaim[], voterId: string): number {
  return claims.reduce(
    (sum, claim) => (claim.voterId === voterId ? sum + claim.amountCents : sum),
    0,
  );
}

export function bankruptcyPlanTally(b: Pick<FirmBankruptcy, 'claims' | 'votes'>): {
  readonly totalWeightCents: number;
  readonly yesWeightCents: number;
  readonly noWeightCents: number;
  readonly yesVoters: number;
  readonly noVoters: number;
  readonly passed: boolean;
} {
  const totalWeightCents = b.claims
    .filter((c) => c.voterId)
    .reduce((sum, claim) => sum + claim.amountCents, 0);
  let yesWeightCents = 0;
  let noWeightCents = 0;
  let yesVoters = 0;
  let noVoters = 0;
  for (const [voterId, vote] of Object.entries(b.votes ?? {})) {
    const weight = voterWeightCents(b.claims, voterId);
    if (weight <= 0) continue;
    if (vote.choice === 'yes') {
      yesWeightCents += weight;
      yesVoters += 1;
    } else {
      noWeightCents += weight;
      noVoters += 1;
    }
  }
  return {
    totalWeightCents,
    yesWeightCents,
    noWeightCents,
    yesVoters,
    noVoters,
    passed: totalWeightCents > 0 && yesWeightCents * 2 > totalWeightCents,
  };
}

/** Majority rule name in plan terms. */
export const BANKRUPTCY_VOTE_RULE_TEXT =
  '持股人回避，其余债主（含欠薪工人）按欠款金额算票权，严格过半才通过。工钱、欠税和社保不减免、不延期' as const;

export const canPetitionBankruptcy = (
  enterprise: EnterpriseState,
  claims: readonly BankruptcyClaim[],
  actorId: string,
): boolean =>
  String(enterprise.ownerAgentId) === actorId ||
  holdersOf(enterprise).includes(actorId) ||
  claims.some((claim) => claim.creditorId === actorId || claim.voterId === actorId);

export const restructuredAmountCents = (amountCents: number, reducePercent: number): number =>
  Math.max(0, Math.round((amountCents * (100 - reducePercent)) / 100));

type Accepted<T> = { readonly status: 'accepted' } & T;
type Rejected = { readonly status: 'rejected'; readonly reason: RefusalReason };
const reject = (reason: RefusalReason): Rejected => ({ status: 'rejected', reason });

export function decideOpenBankruptcy(input: {
  readonly enterprise: EnterpriseState;
  readonly actorId: string;
  readonly caseId: string;
  readonly claims: readonly BankruptcyClaim[];
  readonly liabilitiesCents: number;
  readonly assetsCents: number;
  readonly overdueCents: number;
  readonly at: number;
  readonly planVoteMs: number;
  readonly plan?: { readonly extendDays: number; readonly reducePercent: number };
}): Accepted<{ readonly bankruptcy: FirmBankruptcy; readonly liquidateNow: boolean }> | Rejected {
  const { enterprise } = input;
  if (isStateOwnedEnterprise(enterprise))
    return reject(refusal('state-owned-enterprise-cannot-close'));
  if (enterprise.status === 'closed') return reject(refusal('enterprise is closed'));
  const active = enterprise.bankruptcy;
  if (active !== undefined && active.phase !== 'done')
    return reject(refusal('bankruptcy-in-progress', { caseId: active.caseId }));
  if (!canPetitionBankruptcy(enterprise, input.claims, input.actorId))
    return reject(refusal('bankruptcy-not-party', { enterpriseId: enterprise.enterpriseId }));

  const basis: string[] = [];
  if (input.overdueCents > 0) basis.push('overdue-unpaid');
  if (input.liabilitiesCents > input.assetsCents) basis.push('liabilities-exceed-assets');
  if (basis.length === 0)
    return reject(
      refusal('bankruptcy-not-insolvent', {
        liabilitiesCents: input.liabilitiesCents,
        assetsCents: input.assetsCents,
        overdueCents: input.overdueCents,
      }),
    );

  const base: FirmBankruptcy = {
    version: FIRM_BANKRUPTCY_VERSION,
    caseId: input.caseId,
    phase: input.plan === undefined ? 'liquidating' : 'reorganizing',
    openedBy: input.actorId,
    openedAt: input.at,
    basis,
    liabilitiesCents: Math.round(input.liabilitiesCents),
    assetsCents: Math.round(input.assetsCents),
    overdueCents: Math.round(input.overdueCents),
    claims: input.claims.map((claim) => ({
      ...claim,
      voterId: holdersOf(enterprise).includes(claim.voterId) ? '' : claim.voterId,
      source: { ...claim.source },
    })),
  };
  if (input.plan === undefined) {
    return { status: 'accepted', bankruptcy: base, liquidateNow: true };
  }
  const { extendDays, reducePercent } = input.plan;
  if (
    !Number.isSafeInteger(extendDays) ||
    extendDays < 0 ||
    extendDays > 36_500 ||
    !Number.isFinite(reducePercent) ||
    reducePercent < 0 ||
    reducePercent >= 100 ||
    (extendDays === 0 && reducePercent === 0) ||
    restructuringTargets(base).length === 0
  )
    return reject(refusal('bankruptcy-no-plan-terms'));

  const proposerWeight = voterWeightCents(base.claims, input.actorId);
  const bankruptcy: FirmBankruptcy = {
    ...base,
    plan: {
      extendDays,
      reducePercent,
      proposedAt: input.at,
      expiresAt: input.at + input.planVoteMs,
    },
    votes: proposerWeight > 0 ? { [input.actorId]: { choice: 'yes', at: input.at } } : {},
  };
  const passed = bankruptcyPlanTally(bankruptcy).passed;
  return {
    status: 'accepted',
    bankruptcy: passed
      ? { ...bankruptcy, phase: 'done', outcome: 'restructured', resolvedAt: input.at }
      : bankruptcy,
    liquidateNow: false,
  };
}

/** A paid debt no longer votes. A transferred debt has the same ceiling, but
 * its new holder must cast their own vote. New borrowing gets no vote here. */
export function outstandingBallots(
  b: FirmBankruptcy,
  current: readonly BankruptcyClaim[],
  holders: readonly string[],
): FirmBankruptcy {
  const ledger = new Map(current.map((c) => [c.id, c]));
  const votes = { ...b.votes };
  const claims = b.claims.flatMap((old) => {
    const now = ledger.get(old.id);
    if (!now) return [];
    const voterId = holders.includes(now.voterId) || old.voterId === '' ? '' : now.voterId;
    if (voterId !== old.voterId) delete votes[voterId];
    return [{ ...now, voterId, amountCents: Math.min(old.amountCents, now.amountCents) }];
  });
  return { ...b, claims, votes };
}

export function decideVoteBankruptcyPlan(input: {
  readonly bankruptcy: FirmBankruptcy;
  readonly actorId: string;
  readonly choice: 'yes' | 'no';
  readonly at: number;
}): Accepted<{ readonly bankruptcy: FirmBankruptcy; readonly passed: boolean }> | Rejected {
  const { bankruptcy: b } = input;
  if (b.phase !== 'reorganizing' || b.plan === undefined || input.at > b.plan.expiresAt)
    return reject(refusal('bankruptcy-plan-not-open', { caseId: b.caseId }));
  if (voterWeightCents(b.claims, input.actorId) <= 0)
    return reject(refusal('bankruptcy-not-creditor-voter', { caseId: b.caseId }));
  const next: FirmBankruptcy = {
    ...b,
    votes: { ...(b.votes ?? {}), [input.actorId]: { choice: input.choice, at: input.at } },
  };
  const { passed } = bankruptcyPlanTally(next);
  return {
    status: 'accepted',
    bankruptcy: passed
      ? { ...next, phase: 'done', outcome: 'restructured', resolvedAt: input.at }
      : next,
    passed,
  };
}

/** Creditors or holders of an open restructuring move straight to liquidation without new plan terms. */
export function decideMoveBankruptcyToLiquidation(
  enterprise: EnterpriseState,
  actorId: string,
): Accepted<{ readonly bankruptcy: FirmBankruptcy }> | Rejected {
  const b = enterprise.bankruptcy;
  if (b === undefined || b.phase !== 'reorganizing')
    return reject(refusal('bankruptcy-plan-not-open', { caseId: b?.caseId ?? 'none' }));
  if (!canPetitionBankruptcy(enterprise, b.claims, actorId))
    return reject(refusal('bankruptcy-not-party', { enterpriseId: enterprise.enterpriseId }));
  return {
    status: 'accepted',
    bankruptcy: { ...b, phase: 'liquidating' },
  };
}

export function bankruptcyPlanExpired(b: FirmBankruptcy, now: number): boolean {
  return b.phase === 'reorganizing' && b.plan !== undefined && now >= b.plan.expiresAt;
}

/** Exact whole-cent allocation among integer weights; sum of parts equals `total` (capped at weights). */
export function allocateCentsByWeight(
  totalCents: number,
  rows: readonly { readonly id: string; readonly amountCents: number }[],
): Readonly<Record<string, number>> {
  const total = Math.max(0, Math.floor(totalCents));
  const sumAmount = rows.reduce((sum, row) => sum + row.amountCents, 0);
  if (rows.length === 0 || total === 0 || sumAmount <= 0)
    return Object.fromEntries(rows.map((row) => [row.id, 0]));
  if (total >= sumAmount) return Object.fromEntries(rows.map((row) => [row.id, row.amountCents]));
  const parts = rows.map((row) => {
    const exact = (total * row.amountCents) / sumAmount;
    const floor = Math.min(row.amountCents, Math.max(0, Math.floor(exact)));
    return { id: row.id, amount: floor, rest: exact - floor, max: row.amountCents };
  });
  let left = total - parts.reduce((sum, part) => sum + part.amount, 0);
  const byRestDesc = [...parts].sort(
    (a, b) => b.rest - a.rest || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (let i = 0; i < byRestDesc.length && left > 0; i += 1) {
    const part = byRestDesc[i]!;
    if (part.amount < part.max) {
      part.amount += 1;
      left -= 1;
    }
  }
  const byRestAsc = [...parts].sort(
    (a, b) => a.rest - b.rest || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (let i = 0; i < byRestAsc.length && left < 0; i += 1) {
    const part = byRestAsc[i]!;
    if (part.amount > 0) {
      part.amount -= 1;
      left += 1;
    }
  }
  return Object.fromEntries(parts.map((part) => [part.id, part.amount]));
}

/**
 * Pure liquidation waterfall over whole cents: secured pots pay their claims first and spill
 * excess into the general pool; shortfalls join the unsecured pool class; the general pool is
 * split by class in `priorityOrder` (pro-rata inside a class); residual is what remains for
 * holders. Conservation holds to the cent: payouts + residual = secured proceeds + pool in.
 */
export function computeLiquidationDistribution(input: {
  readonly claims: readonly {
    readonly id: string;
    readonly creditorId: string;
    readonly class: string;
    readonly amountCents: number;
    readonly securedGroupId?: string;
  }[];
  readonly securedProceedsCents: Readonly<Record<string, number>>;
  readonly generalPoolCents: number;
  readonly priorityOrder: readonly string[];
  readonly unsecuredClass?: string;
}): {
  readonly poolPaidByClaimId: Readonly<Record<string, number>>;
  readonly securedPaidByClaimId: Readonly<Record<string, number>>;
  readonly poolOwedByClaimId: Readonly<Record<string, number>>;
  readonly residualCents: number;
  readonly byClass: readonly {
    readonly class: string;
    readonly owedCents: number;
    readonly paidCents: number;
    readonly shortfallCents: number;
  }[];
} {
  const unsecuredClass = input.unsecuredClass ?? 'unsecured';
  const securedPaidByClaimId: Record<string, number> = {};
  const poolOwedByClaimId: Record<string, number> = {};
  let spilloverCents = 0;

  const groups = [
    ...new Set(
      input.claims
        .map((claim) => claim.securedGroupId)
        .filter((id): id is string => id !== undefined),
    ),
  ].sort();
  for (const groupId of groups) {
    const members = input.claims
      .filter((claim) => claim.securedGroupId === groupId)
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    const owed = members.reduce((sum, claim) => sum + claim.amountCents, 0);
    const pot = Math.max(0, Math.floor(input.securedProceedsCents[groupId] ?? 0));
    const fromPotTotal = Math.min(pot, owed);
    const fromPot = allocateCentsByWeight(
      fromPotTotal,
      members.map((claim) => ({ id: claim.id, amountCents: claim.amountCents })),
    );
    for (const claim of members) {
      const paid = fromPot[claim.id] ?? 0;
      securedPaidByClaimId[claim.id] = paid;
      poolOwedByClaimId[claim.id] = claim.amountCents - paid;
    }
    spilloverCents += pot - fromPotTotal;
  }
  for (const claim of input.claims) {
    if (claim.securedGroupId === undefined) {
      securedPaidByClaimId[claim.id] = 0;
      poolOwedByClaimId[claim.id] = claim.amountCents;
    }
  }

  let pool = Math.max(0, Math.floor(input.generalPoolCents)) + spilloverCents;
  const poolPaidByClaimId: Record<string, number> = Object.fromEntries(
    input.claims.map((claim) => [claim.id, 0]),
  );
  const classes = [...new Set(input.priorityOrder)];
  const byClass: {
    class: string;
    owedCents: number;
    paidCents: number;
    shortfallCents: number;
  }[] = [];
  for (const cls of classes) {
    const rows = input.claims
      .filter((claim) => {
        const poolClass = claim.securedGroupId === undefined ? claim.class : unsecuredClass;
        return poolClass === cls && (poolOwedByClaimId[claim.id] ?? 0) > 0;
      })
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    const owedCents = rows.reduce((sum, claim) => sum + (poolOwedByClaimId[claim.id] ?? 0), 0);
    const paidTotal = Math.min(pool, owedCents);
    const paid = allocateCentsByWeight(
      paidTotal,
      rows.map((claim) => ({ id: claim.id, amountCents: poolOwedByClaimId[claim.id]! })),
    );
    for (const claim of rows) poolPaidByClaimId[claim.id] = paid[claim.id] ?? 0;
    pool -= paidTotal;
    if (owedCents > 0 || paidTotal > 0)
      byClass.push({
        class: cls,
        owedCents,
        paidCents: paidTotal,
        shortfallCents: owedCents - paidTotal,
      });
  }
  return {
    poolPaidByClaimId,
    securedPaidByClaimId,
    poolOwedByClaimId,
    residualCents: pool,
    byClass,
  };
}

/** Residual money after creditors (and any closure tax paid from it) divided by holders' shares. */
export function equityResidualParts(
  enterprise: EnterpriseState,
  residualCents: number,
): readonly { readonly agentId: string; readonly cents: number }[] {
  const total = Math.max(0, Math.floor(residualCents));
  if (total === 0) return [];
  const rows = sharesOf(enterprise).map(({ id, share }) => ({
    id,
    amountCents: Math.max(1, Math.round(share * 1_000_000_000)),
  }));
  const parts = allocateCentsByWeight(total, rows);
  return Object.entries(parts)
    .filter(([, cents]) => cents > 0)
    .map(([agentId, cents]) => ({ agentId, cents }));
}
