import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  applyPublicLaborEvent,
  publicLaborEffects,
  type PublicLaborEvent,
  type PublicLaborState,
} from '@aivilization/society';
const PUBLIC_LABOR_ESCROW_ACCOUNT = economicAccount('public-service', 'resident-public-labor');
export function publicLaborTransactions(
  state: PublicLaborState,
  events: readonly PublicLaborEvent[],
  eventId: string,
  /** The account of the town that pays an occupation, if not the treasury. */
  funds: Readonly<Record<string, string>> = {},
): AccountingTransaction[] {
  let current = state;
  const result: AccountingTransaction[] = [],
    treasury = economicAccount('treasury', 'public-treasury');
  for (const [i, e] of events.entries()) {
    const fx = publicLaborEffects(current, e),
      actor = economicAccount('agent', e.session.actorId),
      fund = funds[e.session.terms.occupation],
      payer = fund === undefined ? treasury : economicAccount('public-service', fund);
    // resident-public-labor-v3: the net wage moves straight from the treasury; the tax part of
    // the gross never leaves it. Nothing is reserved or refunded.
    const transfers: readonly (readonly [EconomicAccount, EconomicAccount, number, string])[] = [
      [payer, PUBLIC_LABOR_ESCROW_ACCOUNT, fx.reservedCents, 'reserve'],
      [PUBLIC_LABOR_ESCROW_ACCOUNT, actor, fx.paidCents - fx.withheldCents, 'earned-net'],
      [PUBLIC_LABOR_ESCROW_ACCOUNT, treasury, fx.withheldCents, 'income-tax'],
      [PUBLIC_LABOR_ESCROW_ACCOUNT, payer, fx.refundedCents, 'unearned-refund'],
    ];
    for (const [from, to, cents, reason] of transfers)
      if (cents > 0)
        result.push(
          createMoneyTransfer({
            transactionId: `${eventId}:${i}:${reason}`,
            reason: `public-labor-${reason}`,
            from,
            to,
            amount: cents,
          }),
        );
    current = applyPublicLaborEvent(current, e);
  }
  return result;
}
