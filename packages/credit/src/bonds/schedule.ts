/**
 * The public-bond payment schedule (RFC W3 §4 D7).
 *
 * A bond pays a coupon at the end of every coupon period and its principal with the last coupon at
 * maturity. The schedule is a pure function of the public terms: the due instants, and the coupon
 * on any principal for a period, rounded down to the currency's hundredth. The treasury pays the
 * registered holder of each holding when a payment falls due; who that is belongs to the claim
 * register, not to the bond.
 */
import { assertPublicBondTerms, type PublicBondPayment, type PublicBondTerms } from './bondTerms';

const DAY_MS = 86_400_000;

/** The due instants of every payment, earliest first; the last one carries the principal. */
export function bondDueInstants(
  terms: PublicBondTerms,
  couponPeriodDays: number,
): readonly number[] {
  assertPublicBondTerms(terms);
  if (!Number.isSafeInteger(couponPeriodDays) || couponPeriodDays <= 0)
    throw new Error('invalid-coupon-period');
  const instants: number[] = [];
  for (let day = couponPeriodDays; day < terms.termDays; day += couponPeriodDays)
    instants.push(terms.issuedAt + day * DAY_MS);
  instants.push(terms.issuedAt + terms.termDays * DAY_MS);
  return instants;
}

/** The payment one holding of `principal` receives at the schedule's `index`th instant. */
export function bondPaymentAt(
  terms: PublicBondTerms,
  couponPeriodDays: number,
  principal: number,
  index: number,
): PublicBondPayment {
  const instants = bondDueInstants(terms, couponPeriodDays);
  const dueAt = instants[index];
  if (dueAt === undefined) throw new Error('bond-payment-index-out-of-range');
  const previous = index === 0 ? terms.issuedAt : instants[index - 1]!;
  const days = Math.round((dueAt - previous) / DAY_MS);
  // Whole cents, floored: the issuer never pays a fraction of a cent.
  const coupon = Math.floor((principal * terms.couponBps * days) / (10_000 * 365));
  const last = index === instants.length - 1;
  return { bondId: terms.bondId, dueAt, coupon, principal: last ? principal : 0 };
}

/** The schedule indexes due in (paidThrough, now]: `paidThrough` is the count already paid. */
export function dueBondPaymentIndexes(
  terms: PublicBondTerms,
  couponPeriodDays: number,
  paidCount: number,
  now: number,
): readonly number[] {
  const instants = bondDueInstants(terms, couponPeriodDays);
  const due: number[] = [];
  for (let index = paidCount; index < instants.length; index += 1)
    if (instants[index]! <= now) due.push(index);
  return due;
}
