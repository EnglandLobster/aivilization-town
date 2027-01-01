/**
 * What of a deal's money has changed hands before it. Money given outside any deal is on the town's
 * receipts (`Payment`); what it was for is for the people to say, never read off its amount. A deal
 * names the payments that are part of it (`paid` on the leg they pay), both read it there and sign
 * it, and only the rest is paid under it. A payment counts once: what a deal in force has of it, no
 * other can have.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import type {
  Agreement,
  AgreementLeg,
  AgreementsState,
  CountedPayment,
  Obligation,
  Payment,
} from './model';

/** The money a leg has one party pay another in all; undefined: none, or none of this deal's own. */
export function moneyOf(
  leg: AgreementLeg,
): { readonly from: string; readonly to: string; readonly cents: number } | undefined {
  const times = 'repeat' in leg ? (leg.repeat?.count ?? 1) : 1;
  if (leg.kind === 'pay')
    // A deposit to be given back some day is not owed by anybody yet.
    return leg.deposit === 'returned' && leg.due !== undefined
      ? undefined
      : { from: leg.from, to: leg.to, cents: leg.amountCents * times };
  if (leg.kind === 'act') return leg.price;
  if ((leg.kind !== 'deliver' && leg.kind !== 'deed') || leg.priceCents === undefined)
    return undefined;
  return { from: leg.to, to: leg.from, cents: leg.priceCents * times };
}

/** How much of a leg's money was paid before the deal. */
export const paidBefore = (leg: AgreementLeg): number =>
  'paid' in leg ? (leg.paid ?? []).reduce((sum, { cents }) => sum + cents, 0) : 0;

/** What the deals in force, and those that were, have of each payment. */
function countedIn(state: AgreementsState): ReadonlyMap<string, number> {
  const counted = new Map<string, number>();
  for (const { status, legs } of Object.values(state.agreements)) {
    if (status !== 'accepted' && status !== 'ended') continue;
    for (const leg of legs)
      for (const { paymentId, cents } of ('paid' in leg ? leg.paid : undefined) ?? [])
        counted.set(paymentId, (counted.get(paymentId) ?? 0) + cents);
  }
  return counted;
}

/** The payments with what of them is part of no deal yet; those with nothing left are not in it. */
export function paymentsLeft(
  state: AgreementsState,
  payments: readonly Payment[],
): readonly Payment[] {
  if (payments.length === 0) return payments;
  const counted = countedIn(state);
  return payments.flatMap((one) => {
    const cents = one.cents - (counted.get(one.id) ?? 0);
    return cents > 0 ? [{ ...one, cents }] : [];
  });
}

/**
 * The legs with these payments counted into them: what is paid at the signing first, then what falls
 * due first. Of a payment larger than all there is to pay, the rest stays out.
 */
export function withPaymentsCounted(
  legs: readonly AgreementLeg[],
  payments: readonly Payment[],
): { readonly legs: readonly AgreementLeg[]; readonly notForThis?: Payment } {
  const counted = [...legs];
  const order = legs
    .map((leg, index) => ({ index, due: ('due' in leg ? leg.due : undefined) ?? -Infinity }))
    .sort((a, b) => (a.due === b.due ? a.index - b.index : a.due - b.due));
  for (const payment of payments) {
    let left = payment.cents;
    for (const { index } of order) {
      const leg = counted[index]!;
      const money = moneyOf(leg);
      if (money === undefined || money.from !== payment.from || money.to !== payment.to) continue;
      const cents = Math.min(left, money.cents - paidBefore(leg));
      if (cents <= 0) continue;
      const paid: readonly CountedPayment[] = [
        ...('paid' in leg ? (leg.paid ?? []) : []),
        { paymentId: payment.id, cents },
      ];
      counted[index] = { ...leg, paid } as AgreementLeg;
      left -= cents;
    }
    if (left === payment.cents) return { legs, notForThis: payment };
  }
  return { legs: counted };
}

/** Between which accounts a deal in force last had money go this way, and when it was signed. */
const lastDealAt = (state: AgreementsState, from: string, to: string): number =>
  Object.values(state.agreements).reduce(
    (latest, { status, decidedAt = -Infinity, legs }) =>
      (status === 'accepted' || status === 'ended') &&
      decidedAt > latest &&
      legs.some((leg) => {
        const money = moneyOf(leg);
        return money?.from === from && money.to === to;
      })
        ? decidedAt
        : latest,
    -Infinity,
  );

/**
 * The payments a new deal says nothing of, though its money goes the same way: made since the last
 * deal these two signed (what came before was asked about then), and not for another offer.
 */
export function paymentsNotSaid(
  state: AgreementsState,
  legs: readonly AgreementLeg[],
  payments: readonly Payment[],
  /** The offer itself, where it stands already: what was paid for it is counted as it is signed. */
  offerId?: string,
): readonly Payment[] {
  const said = new Set(
    legs.flatMap((leg) => ('paid' in leg ? (leg.paid ?? []) : []).map((one) => one.paymentId)),
  );
  return paymentsLeft(state, payments).filter(
    ({ id, from, to, at, forId }) =>
      !said.has(id) &&
      legs.some((leg) => {
        const money = moneyOf(leg);
        return money?.from === from && money.to === to;
      }) &&
      at >= lastDealAt(state, from, to) &&
      (forId === undefined || (forId !== offerId && state.agreements[forId]?.status !== 'open')),
  );
}

/**
 * The legs of a new offer with the payments its proposer says are part of it. Where there are some
 * and they said nothing, they are asked: the money may have been for this, for something else, or a gift.
 */
export function legsWithPaid(
  state: AgreementsState,
  legs: readonly AgreementLeg[],
  payments: readonly Payment[],
  /** What the proposer named; undefined: they did not say. */
  paidIds: readonly string[] | undefined,
): { readonly legs: readonly AgreementLeg[] } | { readonly refused: RefusalReason } {
  const refuseFor = (one: Payment) => ({
    refused: refusal('agreement:payment-not-for-this', { no: one.no, from: one.from, to: one.to }),
  });
  if (paidIds === undefined) {
    const notSaid = paymentsNotSaid(state, legs, payments);
    return notSaid.length === 0
      ? { legs }
      : { refused: refusal('agreement:paid-before', { payments: notSaid.slice(-MAX_ASKED) }) };
  }
  const left = paymentsLeft(state, payments);
  const named: Payment[] = [];
  for (const id of new Set(paidIds)) {
    const one = left.find((payment) => payment.id === id);
    if (one !== undefined) {
      named.push(one);
      continue;
    }
    const used = payments.find((payment) => payment.id === id);
    return used === undefined
      ? { refused: refusal('agreement:no-such-payment') }
      : { refused: refusal('agreement:payment-counted-already', { no: used.no }) };
  }
  const counted = withPaymentsCounted(legs, named);
  return counted.notForThis === undefined ? { legs: counted.legs } : refuseFor(counted.notForThis);
}
const MAX_ASKED = 5;

/**
 * The legs an offer is signed on: with what its payer gave for it since it was made. Refused where
 * another deal has had one of its payments in the meantime.
 */
export function legsAsSigned(
  state: AgreementsState,
  { id, legs }: Agreement,
  payments: readonly Payment[],
): { readonly legs: readonly AgreementLeg[] } | { readonly refused: RefusalReason } {
  const left = paymentsLeft(state, payments);
  const said = new Map<string, number>();
  for (const leg of legs)
    for (const { paymentId, cents } of ('paid' in leg ? leg.paid : undefined) ?? [])
      said.set(paymentId, (said.get(paymentId) ?? 0) + cents);
  for (const [paymentId, cents] of said)
    if ((left.find((one) => one.id === paymentId)?.cents ?? 0) < cents)
      return {
        refused: refusal('agreement:payment-counted-already', {
          no: payments.find((one) => one.id === paymentId)?.no ?? 0,
        }),
      };
  const since = left.filter(
    (one) =>
      one.forId === id &&
      !said.has(one.id) &&
      withPaymentsCounted(legs, [one]).notForThis === undefined,
  );
  // One that finds everything paid by those before it stays what it is: money given beside the deal.
  return since.reduce<{ readonly legs: readonly AgreementLeg[] }>(
    (so, one) => ({ legs: withPaymentsCounted(so.legs, [one]).legs }),
    { legs },
  );
}

/** One performance of a leg with this much of its money paid already. */
export function withPart(obligation: Obligation, cents: number): Obligation {
  if (cents <= 0) return obligation;
  const paidCents = (obligation.paidCents ?? 0) + cents;
  const { content, priceCents, ...rest } = obligation;
  if (content.kind === 'money')
    return {
      ...rest,
      // A debt paid in full stays what it was: how much was paid.
      content:
        cents >= content.amountCents
          ? content
          : { ...content, amountCents: content.amountCents - cents },
      paidCents,
    };
  const left = (priceCents ?? 0) - cents;
  return { ...rest, content, ...(left > 0 ? { priceCents: left } : {}), paidCents };
}

/** What an obligation still has somebody pay: who, whom and how much; undefined: no sum is set. */
export function moneyOwed(
  one: Obligation,
): { readonly from: string; readonly to: string; readonly cents: number } | undefined {
  const { content, debtorId, creditorId, priceCents } = one;
  if (content.kind === 'money')
    return { from: debtorId, to: creditorId, cents: content.amountCents };
  return priceCents === undefined
    ? undefined
    : { from: creditorId, to: debtorId, cents: priceCents };
}
