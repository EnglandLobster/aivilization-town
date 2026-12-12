import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  applyPublicLaborEvent,
  publicLaborEffects,
  servicePosts,
  type PublicLaborEvent,
  type PublicLaborState,
} from '@aivilization/society';
const PUBLIC_LABOR_ESCROW_ACCOUNT = economicAccount('public-service', 'resident-public-labor');
export function publicLaborTransactions(
  state: PublicLaborState,
  events: readonly PublicLaborEvent[],
  eventId: string,
): AccountingTransaction[] {
  let current = state;
  const result: AccountingTransaction[] = [],
    treasury = economicAccount('treasury', 'public-treasury');
  for (const [i, e] of events.entries()) {
    const fx = publicLaborEffects(current, e),
      actor = economicAccount('agent', e.session.actorId);
    // resident-public-labor-v4: the service account pays the gross it can, the treasury only the
    // backstop part. Income tax comes out of each source; the treasury's own tax never leaves it.
    if (servicePosts(current.policy)) {
      const service = economicAccount('public-service', e.session.terms.service!),
        fromAccount = fx.fromAccountCents ?? 0,
        fromTreasuryGross = fx.paidCents - fromAccount,
        withheld = fx.withheldCents,
        accountTax =
          fromAccount + fromTreasuryGross === 0
            ? 0
            : Math.floor((withheld * fromAccount) / (fromAccount + fromTreasuryGross)),
        treasuryTax = withheld - accountTax;
      const transfers: readonly (readonly [EconomicAccount, EconomicAccount, number, string])[] = [
        [service, actor, fromAccount - accountTax, 'earned-net-account'],
        [service, treasury, accountTax, 'income-tax-account'],
        [treasury, actor, fromTreasuryGross - treasuryTax, 'earned-net'],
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
      continue;
    }
    // resident-public-labor-v3: the net wage moves straight from the treasury; the tax part of
    // the gross never leaves it. Nothing is reserved or refunded.
    const transfers: readonly (readonly [EconomicAccount, EconomicAccount, number, string])[] =
      fx.fromTreasury
        ? [[treasury, actor, fx.paidCents - fx.withheldCents, 'earned-net']]
        : [
            [treasury, PUBLIC_LABOR_ESCROW_ACCOUNT, fx.reservedCents, 'reserve'],
            [PUBLIC_LABOR_ESCROW_ACCOUNT, actor, fx.paidCents - fx.withheldCents, 'earned-net'],
            [PUBLIC_LABOR_ESCROW_ACCOUNT, treasury, fx.withheldCents, 'income-tax'],
            [PUBLIC_LABOR_ESCROW_ACCOUNT, treasury, fx.refundedCents, 'unearned-refund'],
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
