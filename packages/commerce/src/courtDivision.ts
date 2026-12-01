import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { CommerceDecision, CommerceState, StockTransfer } from './model';

/**
 * town-courts-v1: a ruling divides what an order or a deposit holds in escrow, as an accepted
 * settlement does: `toBuyer` (or `toPayer`) to that party, the rest to the other; goods an order
 * still holds return to the seller. The record closes as settled (a deposit returned whole is
 * returned). Escrow only moves out: nothing is created, nothing owed.
 */
export function decideCourtEscrowDivision(
  s: CommerceState,
  input: {
    readonly record: { readonly kind: 'order' | 'deposit'; readonly id: string };
    /** To the buyer of an order, or the payer of a deposit. */
    readonly toFirst: number;
    readonly caseId: string;
    readonly judgeId: string;
    readonly at: number;
    readonly transactionId: string;
  },
): CommerceDecision {
  const no = (reason: string): CommerceDecision => ({ accepted: false, reason });
  const escrow = economicAccount('public-service', 'resident-commerce');
  const pay = (to: string, amount: number, suffix: string) =>
    createMoneyTransfer({
      transactionId: `${input.transactionId}-${suffix}`,
      reason: 'court-ruling',
      from: escrow,
      to: economicAccount('agent', to),
      amount,
    });
  if (input.record.kind === 'deposit') {
    const d = Object.hasOwn(s.deposits, input.record.id) ? s.deposits[input.record.id] : undefined;
    if (!d || d.status !== 'held' || !(d.held > 0)) return no('court-no-escrow-held');
    if (!(input.toFirst >= 0 && input.toFirst <= d.held))
      return no('court-escrow-split-above-held');
    const rest = d.held - input.toFirst;
    return {
      accepted: true,
      events: [
        {
          type: 'DepositChanged',
          deposit: {
            ...d,
            held: 0,
            status: rest === 0 ? 'returned' : 'settled',
            revision: d.revision + 1,
            ruledBy: input.caseId,
          },
        },
      ],
      transactions: [
        ...(input.toFirst > 0 ? [pay(d.payerId, input.toFirst, 'payer')] : []),
        ...(rest > 0 ? [pay(d.beneficiaryId, rest, 'beneficiary')] : []),
      ],
      stockTransfers: [],
    };
  }
  const o = Object.hasOwn(s.orders, input.record.id) ? s.orders[input.record.id] : undefined;
  if (!o || !(o.escrow > 0)) return no('court-no-escrow-held');
  if (!(input.toFirst >= 0 && input.toFirst <= o.escrow))
    return no('court-escrow-split-above-held');
  const rest = o.escrow - input.toFirst;
  const stockTransfers: StockTransfer[] =
    o.stockHeld > 0
      ? [{ from: 'escrow', to: o.sellerId, commodity: o.commodity, quantity: o.stockHeld }]
      : [];
  return {
    accepted: true,
    events: [
      {
        type: 'OrderChanged',
        order: {
          ...o,
          revision: o.revision + 1,
          escrow: 0,
          stockHeld: 0,
          refunded: o.refunded + input.toFirst,
          status: 'settled',
          ruledBy: input.caseId,
          statements: [
            ...o.statements,
            {
              authorId: input.judgeId,
              kind: 'court-ruling',
              content: `${input.caseId}: ${input.toFirst} of the escrow to the buyer, ${rest} to the seller.`,
              at: input.at,
            },
          ],
        },
      },
    ],
    transactions: [
      ...(input.toFirst > 0 ? [pay(o.buyerId, input.toFirst, 'buyer')] : []),
      ...(rest > 0 ? [pay(o.sellerId, rest, 'seller')] : []),
    ],
    stockTransfers,
  };
}
