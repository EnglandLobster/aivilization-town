import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  elapsedStudyEffects,
  type ElapsedStudyEvent,
  type ElapsedStudyState,
} from '@aivilization/society';

export const STUDY_ESCROW_ACCOUNT = economicAccount('public-service', 'resident-study');
/** Only the owning process determines earned portions. This maps integer allocations to balanced transfers. */
export function studyAccountingTransactions(
  state: ElapsedStudyState,
  event: ElapsedStudyEvent,
  transactionId: string,
): AccountingTransaction[] {
  const fx = elapsedStudyEffects(state, event),
    actor = economicAccount('agent', event.session.actorId),
    treasury = economicAccount('treasury', 'public-treasury'),
    external = economicAccount('external', 'education-services'),
    publicEducation = economicAccount('public-service', 'education'),
    // public-services-v1: the education account pays tuition, so every earned share goes to the
    // course provider; before, the treasury's share was moved into the education account.
    funded = event.session.terms.allocation.budgetMicros !== undefined,
    // public-service-provision-v1: the town's own staffed course earns into its education account.
    staffed = event.session.terms.provider === 'public-staffed';
  const transfers: readonly (readonly [EconomicAccount, EconomicAccount, number, string])[] = [
    [actor, STUDY_ESCROW_ACCOUNT, fx.reserve.residentMicros, 'reserve-personal'],
    [publicEducation, STUDY_ESCROW_ACCOUNT, fx.reserve.budgetMicros ?? 0, 'reserve-budget'],
    [treasury, STUDY_ESCROW_ACCOUNT, fx.reserve.treasuryMicros, 'reserve-public'],
    [
      STUDY_ESCROW_ACCOUNT,
      staffed ? publicEducation : external,
      fx.applied.residentMicros,
      'earned-personal',
    ],
    [STUDY_ESCROW_ACCOUNT, external, fx.applied.budgetMicros ?? 0, 'earned-budget'],
    [
      STUDY_ESCROW_ACCOUNT,
      funded ? external : publicEducation,
      fx.applied.treasuryMicros,
      'earned-public',
    ],
    [STUDY_ESCROW_ACCOUNT, actor, fx.refund.residentMicros, 'refund-personal'],
    [STUDY_ESCROW_ACCOUNT, publicEducation, fx.refund.budgetMicros ?? 0, 'refund-budget'],
    [STUDY_ESCROW_ACCOUNT, treasury, fx.refund.treasuryMicros, 'refund-public'],
  ];
  return transfers.flatMap(([from, to, amount, reason]) => {
    return amount === 0
      ? []
      : [
          createMoneyTransfer({
            transactionId: `${transactionId}:${reason}`,
            reason: `resident-study-${reason}`,
            from,
            to,
            amount: amount / 1_000_000,
          }),
        ];
  });
}
