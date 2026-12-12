import {
  createAccountingTransaction,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
export function laborPaymentTransaction(input: {
  readonly transactionId: string;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly paidCents: number;
  readonly taxCents: number;
}): readonly AccountingTransaction[] {
  if (
    ![input.paidCents, input.taxCents].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    input.taxCents > input.paidCents
  )
    throw Error('invalid-labor-payment-allocation');
  if (input.paidCents === 0) return [];
  const net = input.paidCents - input.taxCents;
  return [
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
  ];
}
