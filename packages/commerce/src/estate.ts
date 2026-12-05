import { counterShelfReturn } from './counter';
import { sellerParty, type CommerceEvent, type CommerceState, type Order } from './model';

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
  readonly cash: readonly {
    readonly to: string;
    readonly amount: number;
    /** commerce-enterprise-sellers-v1: the payee is an enterprise. */
    readonly kind?: 'enterprise';
  }[];
  /** Goods out of escrow to a party. */
  readonly goods: readonly {
    readonly to: string;
    readonly commodity: string;
    readonly quantity: number;
    /** commerce-enterprise-sellers-v1: the goods go to an enterprise's inventory. */
    readonly kind?: 'enterprise';
  }[];
};
const byId = <T extends { id: string }>(table: Readonly<Record<string, T>>) =>
  Object.values(table).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * A closing enterprise's open commerce is settled by public rule before its assets pass to the
 * estate: every non-terminal order's escrow goes back to its buyer and held goods back to the
 * enterprise; an enterprise counter shelf returns to its inventory. Nothing is created or lost.
 */
export function closeCommerceOfEnterprise(
  s: CommerceState,
  enterpriseId: string,
  at: number,
): CommerceEstateClosure {
  const events: CommerceEvent[] = [];
  const cash: { to: string; amount: number; kind?: 'enterprise' }[] = [];
  const goods: {
    to: string;
    commodity: string;
    quantity: number;
    kind?: 'enterprise';
  }[] = [];
  const statement = {
    authorId: 'system',
    kind: 'estate-settlement',
    content: `Closed as the enterprise ${enterpriseId} ceased operating.`,
    at,
  };
  for (const o of byId(s.orders)) {
    if (o.sellerAccount?.id !== enterpriseId) continue;
    if (['completed', 'cancelled', 'refunded', 'settled'].includes(o.status)) continue;
    const next: Order = {
      ...o,
      revision: o.revision + 1,
      status: 'refunded',
      escrow: 0,
      stockHeld: 0,
      refunded: o.refunded + o.escrow,
      statements: [...o.statements, statement],
    };
    if (o.escrow > 0) cash.push({ to: o.buyerId, amount: o.escrow });
    if (o.stockHeld > 0)
      goods.push({
        to: enterpriseId,
        commodity: o.commodity,
        quantity: o.stockHeld,
        kind: 'enterprise',
      });
    events.push({ type: 'OrderChanged', order: next });
  }
  for (const offer of byId(s.offers)) {
    if (offer.sellerAccount?.id !== enterpriseId || !offer.counter) continue;
    const returned = counterShelfReturn(offer);
    if (!returned) continue;
    events.push(returned.event);
    goods.push({ ...returned.goods, to: enterpriseId, kind: 'enterprise' });
  }
  return { events, cash, goods };
}

export function closeCommerceOfDeceased(
  s: CommerceState,
  residentId: string,
  at: number,
  alive: (id: string) => boolean,
  /** Whether an enterprise seller may still receive money (absent: as before, it may). */
  sellerOperational?: (enterpriseId: string) => boolean,
): CommerceEstateClosure {
  const events: CommerceEvent[] = [];
  const cash: { to: string; amount: number; kind?: 'enterprise' }[] = [];
  const goods: {
    to: string;
    commodity: string;
    quantity: number;
    kind?: 'enterprise';
  }[] = [];
  const statement = {
    authorId: 'system',
    kind: 'estate-settlement',
    content: `Closed with the settlement of the estate of ${residentId} (resident-vitality-v1).`,
    at,
  };
  for (const o of byId(s.orders)) {
    // commerce-enterprise-sellers-v1: an enterprise order's seller party is the enterprise; a dead
    // publisher who was only its signature is not a party to it.
    const involved =
      o.buyerId === residentId || (o.sellerId === residentId && o.sellerAccount === undefined);
    if (!involved) continue;
    // town-logistics-v1, an order whose goods are in a parcel: a dead seller has performed (the
    // buyer can still collect them), a dead buyer has not (nobody will; the parcel goes back to the
    // seller), so the payment goes to the seller or back to the buyer.
    const shipped = o.status === 'shipped';
    const open =
      ['pending', 'accepted', 'paid'].includes(o.status) || (shipped && o.buyerId === residentId);
    if (!open && !shipped && o.status !== 'delivered' && o.status !== 'disputed') continue;
    const performed =
      o.status === 'delivered' || (o.status === 'disputed' && o.delivered) || (shipped && !open);
    // A seller enterprise that no longer operates cannot receive the money (the same rule as
    // confirmation and auto-confirmation): it belongs to the buyer's estate instead, and the
    // order records a refund rather than a completed sale.
    const sellerCanReceive =
      !o.sellerAccount || sellerOperational === undefined || sellerOperational(o.sellerAccount.id);
    const paidToBuyer = performed && !sellerCanReceive;
    const next: Order = {
      ...o,
      revision: o.revision + 1,
      status: open
        ? 'cancelled'
        : paidToBuyer
          ? 'refunded'
          : performed && o.status === 'delivered'
            ? 'completed'
            : 'settled',
      escrow: 0,
      stockHeld: 0,
      refunded: performed && !paidToBuyer ? o.refunded : o.refunded + o.escrow,
      statements: [...o.statements, statement],
    };
    if (o.escrow > 0) {
      const payee = performed && sellerCanReceive ? sellerParty(o).stock : { id: o.buyerId };
      cash.push({
        to: payee.id,
        amount: o.escrow,
        ...(performed && sellerCanReceive && payee.kind ? { kind: payee.kind } : {}),
      });
    }
    if (o.stockHeld > 0) {
      const stock = sellerParty(o).stock;
      goods.push({
        to: stock.id,
        commodity: o.commodity,
        quantity: o.stockHeld,
        ...(stock.kind ? { kind: stock.kind } : {}),
      });
    }
    events.push({ type: 'OrderChanged', order: next });
  }
  // commerce-counter-v1: a resident's own counter shelf goes with their estate; an enterprise's
  // stays its own whatever happens to the person who published it.
  for (const offer of byId(s.offers)) {
    if (offer.sellerId !== residentId || offer.sellerAccount !== undefined || !offer.counter)
      continue;
    const returned = counterShelfReturn(offer);
    if (!returned) continue;
    events.push(returned.event);
    goods.push(returned.goods);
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
