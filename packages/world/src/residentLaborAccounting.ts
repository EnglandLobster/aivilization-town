import {
  createAccountingTransaction,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { SOCIAL_INSURANCE_ACCOUNT } from './socialInsurance';

export type SocialWagePaymentSplit = {
  readonly employeeCents: number;
  readonly employerPaidCents: number;
};

export function laborPaymentTransaction(input: {
  readonly transactionId: string;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly paidCents: number;
  readonly taxCents: number;
  readonly social?: SocialWagePaymentSplit;
}): readonly AccountingTransaction[] {
  if (
    ![input.paidCents, input.taxCents].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    input.taxCents > input.paidCents
  )
    throw Error('invalid-labor-payment-allocation');
  const transactions: AccountingTransaction[] = [];
  if (input.paidCents > 0) {
    const net = input.paidCents - input.taxCents;
    transactions.push(
      createAccountingTransaction({
        transactionId: input.transactionId,
        reason: 'resident-earned-labor-payment',
        entries: [
          {
            account: economicAccount('enterprise', input.enterpriseId),
            amount: -input.paidCents,
          },
          ...(net ? [{ account: economicAccount('agent', input.actorId), amount: net }] : []),
          ...(input.taxCents
            ? [
                {
                  account: economicAccount('treasury', 'public-treasury'),
                  amount: input.taxCents,
                },
              ]
            : []),
        ],
      }),
    );
  }
  if (input.social !== undefined && input.social.employeeCents > 0)
    transactions.push(
      createMoneyTransfer({
        transactionId: `${input.transactionId}:social-employee`,
        reason: 'social-insurance-contribution',
        from: economicAccount('agent', input.actorId),
        to: SOCIAL_INSURANCE_ACCOUNT,
        amount: input.social.employeeCents,
      }),
    );
  if (input.social !== undefined && input.social.employerPaidCents > 0)
    transactions.push(
      createMoneyTransfer({
        transactionId: `${input.transactionId}:social-employer`,
        reason: 'social-insurance-employer-contribution',
        from: economicAccount('enterprise', input.enterpriseId),
        to: SOCIAL_INSURANCE_ACCOUNT,
        amount: input.social.employerPaidCents,
      }),
    );
  return transactions;
}
