/**
 * `sector-tax-v2` execution: a bounded negative rate is a subsidy and may only be paid from the
 * named budget account with a balance (Track V, RFC §4 D13).
 *
 * The assessment is a pure function of the schedule and the tax base. A sufficient budget yields
 * one balanced domestic transfer (budget account -> recipient); an insufficient budget yields a
 * refusal and no transaction. Nothing here mints, overdrafts or borrows: the circulating total is
 * unchanged by a subsidy (AGENTS.md §5, core invariant 2).
 */
import { createMoneyTransfer, economicAccount, type AccountingTransaction } from './accounting';
import { assertSectorTaxScheduleV2, type SectorTaxScheduleV2 } from './sectorTaxV2';

export const SECTOR_SUBSIDY_VERSION = 'sector-subsidy-v1' as const;
export type SectorSubsidyVersion = typeof SECTOR_SUBSIDY_VERSION;

export type SectorSubsidyRecipientKind = 'agent' | 'enterprise';

export type SectorSubsidyAssessment = {
  readonly version: typeof SECTOR_SUBSIDY_VERSION;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  /** Positive subsidy magnitude. */
  readonly amount: number;
  readonly budgetAccountId: string;
};

export type SectorSubsidyDecision =
  | { readonly status: 'none' }
  | { readonly status: 'rejected'; readonly reason: string }
  | { readonly status: 'accepted'; readonly assessment: SectorSubsidyAssessment };

/**
 * Assess the subsidy due on a base. `none` when the tag has no line or nothing is due; a
 * non-negative rate is refused because this is the subsidy channel, not the collection channel.
 */
export function assessSectorSubsidy(input: {
  readonly schedule: SectorTaxScheduleV2;
  readonly industryTag: string;
  readonly base: number;
  readonly budgetAccountId?: string;
}): SectorSubsidyDecision {
  assertSectorTaxScheduleV2(input.schedule);
  if (!Number.isFinite(input.base) || input.base < 0)
    return { status: 'rejected', reason: 'sector-subsidy:negative-base' };
  if (input.industryTag.trim() === '')
    return { status: 'rejected', reason: 'sector-subsidy:missing-tag' };
  const line = input.schedule.items.find((item) => item.industryTag === input.industryTag);
  if (line === undefined) return { status: 'none' };
  if (line.rate >= 0) return { status: 'rejected', reason: 'sector-subsidy:not-a-subsidy' };
  if (line.budgetAccountId === undefined)
    return { status: 'rejected', reason: 'sector-subsidy:missing-budget' };
  if (input.budgetAccountId !== undefined && input.budgetAccountId !== line.budgetAccountId)
    return { status: 'rejected', reason: 'sector-subsidy:budget-mismatch' };
  const amount = input.base <= line.threshold ? 0 : (input.base - line.threshold) * -line.rate;
  if (!(amount > 0)) return { status: 'none' };
  return {
    status: 'accepted',
    assessment: {
      version: SECTOR_SUBSIDY_VERSION,
      industryTag: line.industryTag,
      base: input.base,
      threshold: line.threshold,
      rate: line.rate,
      amount,
      budgetAccountId: line.budgetAccountId,
    },
  };
}

export type SectorSubsidyPayment =
  | { readonly status: 'none' }
  | {
      readonly status: 'refused';
      readonly reason: string;
      readonly assessment?: SectorSubsidyAssessment;
    }
  | {
      readonly status: 'accepted';
      readonly assessment: SectorSubsidyAssessment;
      readonly transaction: AccountingTransaction;
    };

/**
 * Decide one subsidy payment against a named budget account. The budget must already hold the whole
 * amount; a shortfall refuses the payment instead of overdrawing it.
 */
export function planSectorSubsidyPayment(input: {
  readonly schedule: SectorTaxScheduleV2;
  readonly industryTag: string;
  readonly base: number;
  readonly budgetAccountId: string;
  readonly budgetBalance: number;
  readonly recipientId: string;
  readonly recipientKind: SectorSubsidyRecipientKind;
  readonly paymentId: string;
}): SectorSubsidyPayment {
  const decision = assessSectorSubsidy({
    schedule: input.schedule,
    industryTag: input.industryTag,
    base: input.base,
    budgetAccountId: input.budgetAccountId,
  });
  if (decision.status === 'none') return { status: 'none' };
  if (decision.status === 'rejected') return { status: 'refused', reason: decision.reason };
  const assessment = decision.assessment;
  if (!Number.isFinite(input.budgetBalance) || input.budgetBalance < 0)
    return { status: 'refused', reason: 'sector-subsidy:invalid-budget-balance', assessment };
  if (assessment.amount > input.budgetBalance)
    return { status: 'refused', reason: 'sector-subsidy:budget-insufficient', assessment };
  const transaction = createMoneyTransfer({
    transactionId: `${input.paymentId}:sector-subsidy`,
    reason: 'sector-subsidy',
    from: economicAccount('public-service', assessment.budgetAccountId),
    to: economicAccount(input.recipientKind, input.recipientId),
    amount: assessment.amount,
  });
  return { status: 'accepted', assessment, transaction };
}
