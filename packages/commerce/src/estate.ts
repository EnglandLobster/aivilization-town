import type { CommerceEvent, CommerceState, Order } from './model';

/**
 * resident-vitality-v1: what is still open with a resident whose estate is being settled, closed by
 * a public rule that only returns or releases what is held. Nothing is created or destroyed, and
 * every movement leaves escrow for the party the recorded facts name:
 *
 * - an order delivered (or disputed after delivery): the seller performed, so the payment held in
 *   escrow goes to the seller; the buyer already has the goods or the service;
 * - an order disputed before delivery, or still open (pending, accepted, paid): undone, the payment
 *   back to the buyer and the goods held back to the seller;
 * - an order shipped by parcel (town-logistics-v1): performed when the seller died, undone when the
 *   buyer died; the parcel itself stays in custody and follows its own course;
 * - a deposit still held: back to its payer (the condition can no longer be confirmed by both);
 * - a payment request is not a debt and holds nothing: one that waits only on dead payers closes.
 *
 * A party who died is named by ID; the application pays it into that party's estate.
 */
export type CommerceEstateClosure = {
  readonly events: readonly CommerceEvent[];
  /** Money out of escrow to a party. */
  readonly cash: readonly { readonly to: string; readonly amount: number }[];
  /** Goods out of escrow to a party. */
  readonly goods: readonly {
    readonly to: string;
    readonly commodity: string;
    readonly quantity: number;
  }[];
};
const byId = <T extends { id: string }>(table: Readonly<Record<string, T>>) =>
  Object.values(table).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export function closeCommerceOfDeceased(
  s: CommerceState,
  residentId: string,
  at: number,
  alive: (id: string) => boolean,
): CommerceEstateClosure {
  const events: CommerceEvent[] = [];
  const cash: { to: string; amount: number }[] = [];
  const goods: { to: string; commodity: string; quantity: number }[] = [];
  const statement = {
    authorId: 'system',
    kind: 'estate-settlement',
    content: `Closed with the settlement of the estate of ${residentId} (resident-vitality-v1).`,
    at,
  };
  for (const o of byId(s.orders)) {
    if (o.buyerId !== residentId && o.sellerId !== residentId) continue;
    // town-logistics-v1, an order whose goods are in a parcel: a dead seller has performed (the
    // buyer can still collect them), a dead buyer has not (nobody will; the parcel goes back to the
    // seller), so the payment goes to the seller or back to the buyer.
    const shipped = o.status === 'shipped';
    const open =
      ['pending', 'accepted', 'paid'].includes(o.status) || (shipped && o.buyerId === residentId);
    if (!open && !shipped && o.status !== 'delivered' && o.status !== 'disputed') continue;
    const performed =
      o.status === 'delivered' || (o.status === 'disputed' && o.delivered) || (shipped && !open);
    const next: Order = {
      ...o,
      revision: o.revision + 1,
      status: open ? 'cancelled' : performed && o.status === 'delivered' ? 'completed' : 'settled',
      escrow: 0,
      stockHeld: 0,
      refunded: performed ? o.refunded : o.refunded + o.escrow,
      statements: [...o.statements, statement],
    };
    if (o.escrow > 0) cash.push({ to: performed ? o.sellerId : o.buyerId, amount: o.escrow });
    if (o.stockHeld > 0)
      goods.push({ to: o.sellerId, commodity: o.commodity, quantity: o.stockHeld });
    events.push({ type: 'OrderChanged', order: next });
  }
  for (const d of byId(s.deposits)) {
    if (d.status !== 'held' || (d.payerId !== residentId && d.beneficiaryId !== residentId))
      continue;
    if (d.held > 0) cash.push({ to: d.payerId, amount: d.held });
    events.push({
      type: 'DepositChanged',
      deposit: { ...d, held: 0, status: 'returned', revision: d.revision + 1 },
    });
  }
  for (const r of byId(s.requests)) {
    if (r.closed) continue;
    const pending = r.payers.filter((id) => !r.paidBy.includes(id));
    const involved = r.requesterId === residentId || pending.includes(residentId);
    if (!involved) continue;
    if (r.requesterId !== residentId && pending.some((id) => id !== residentId && alive(id)))
      continue;
    events.push({
      type: 'PaymentRequestChanged',
      request: { ...r, closed: true, revision: r.revision + 1 },
    });
  }
  return { events, cash, goods };
}
