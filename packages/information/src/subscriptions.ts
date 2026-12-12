/**
 * `subscriptions-v1`: the fourth visibility, "agreed counterparty" (RFC W3 §4 D14).
 *
 * An organization's post or notice may be readable only by the counterparties of a valid
 * subscription agreement. A subscription is an ordinary agreement with a periodic fee. The read
 * right follows the agreement's validity at the moment of reading; nothing is aggregated, sorted or
 * scored, and paid placement is just a capacity sold by the existing commercial-freedom primitives.
 *
 * Wave 0 freezes the agreement shape and structural validator only.
 */
import { roundCents } from '@aivilization/sim-core';

export const SUBSCRIPTIONS_VERSION = 'subscriptions-v1' as const;
export type SubscriptionsVersion = typeof SUBSCRIPTIONS_VERSION;

export type SubscriptionTerms = {
  readonly version: typeof SUBSCRIPTIONS_VERSION;
  readonly subscriptionId: string;
  readonly publisherId: string;
  readonly subscriberId: string;
  readonly feePerPeriod: number;
  readonly periodMs: number;
  readonly startsAt: number;
  readonly endsAt: number;
  readonly visibility: 'agreed-counterparty';
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-subscription-terms:<detail>`. */
export function assertSubscriptionTerms(terms: SubscriptionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-subscription:shape');
  if (terms.version !== SUBSCRIPTIONS_VERSION) throw new Error('invalid-subscription:version');
  if (!isName(terms.subscriptionId)) throw new Error('invalid-subscription:id');
  if (!isName(terms.publisherId) || !isName(terms.subscriberId))
    throw new Error('invalid-subscription:parties');
  if (terms.publisherId === terms.subscriberId) throw new Error('invalid-subscription:self');
  if (!isAmount(terms.feePerPeriod)) throw new Error('invalid-subscription:fee');
  if (!Number.isSafeInteger(terms.periodMs) || terms.periodMs <= 0)
    throw new Error('invalid-subscription:period');
  if (!isTime(terms.startsAt) || !isTime(terms.endsAt))
    throw new Error('invalid-subscription:time');
  if (terms.endsAt <= terms.startsAt) throw new Error('invalid-subscription:window');
  if (terms.visibility !== 'agreed-counterparty')
    throw new Error('invalid-subscription:visibility');
}

/** The read right at one instant: only inside the agreed window and for the named subscriber. */
export function subscriptionReadableBy(
  terms: SubscriptionTerms,
  readerId: string,
  at: number,
): boolean {
  return terms.subscriberId === readerId && at >= terms.startsAt && at < terms.endsAt;
}

/** The clause bounds a subscription period must respect. */
export type SubscriptionPeriodBounds = {
  readonly minimumPeriodMs: number;
  readonly maximumPeriodMs: number;
};

export type SubscriptionDecision =
  | { readonly accepted: true; readonly terms: SubscriptionTerms; readonly totalFee: number }
  | { readonly accepted: false; readonly reason: string };

/**
 * One subscription: an ordinary two-party agreement with a periodic fee, paid for every period it
 * covers when it opens. The window is whole periods inside the clause's bounds.
 */
export function decideSubscription(input: {
  readonly subscriptionId: string;
  readonly publisherId: string;
  readonly subscriberId: string;
  readonly feePerPeriod: number;
  readonly periodMs: number;
  readonly periods: number;
  readonly at: number;
  readonly bounds: SubscriptionPeriodBounds;
  readonly subscriberBalance: number;
}): SubscriptionDecision {
  if (
    input.periodMs < input.bounds.minimumPeriodMs ||
    input.periodMs > input.bounds.maximumPeriodMs
  )
    return { accepted: false, reason: 'subscription:period-out-of-bounds' };
  if (!Number.isSafeInteger(input.periods) || input.periods < 1)
    return { accepted: false, reason: 'subscription:periods' };
  const terms: SubscriptionTerms = {
    version: SUBSCRIPTIONS_VERSION,
    subscriptionId: input.subscriptionId,
    publisherId: input.publisherId,
    subscriberId: input.subscriberId,
    feePerPeriod: input.feePerPeriod,
    periodMs: input.periodMs,
    startsAt: input.at,
    endsAt: input.at + input.periodMs * input.periods,
    visibility: 'agreed-counterparty',
  };
  try {
    assertSubscriptionTerms(terms);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const totalFee = roundCents(input.feePerPeriod * input.periods);
  if (input.subscriberBalance + 1e-9 < totalFee)
    return { accepted: false, reason: 'subscription:fee-unaffordable' };
  return { accepted: true, terms, totalFee };
}

/** A subscription as the read side folds it: its terms and, when ended early, the end instant. */
export type SubscriptionRecord = {
  readonly terms: SubscriptionTerms;
  readonly endedAt?: number;
};

/**
 * The fourth visibility's read rule: an `agreed-counterparty` item is readable by its author and by
 * a counterparty of a subscription to the author that is valid at the reading instant. Nothing is
 * aggregated or ranked; the answer is the agreement's validity now.
 */
export function canReadAgreedCounterparty(input: {
  readonly authorId: string;
  readonly readerId: string;
  readonly at: number;
  readonly subscriptions: readonly SubscriptionRecord[];
}): boolean {
  if (input.readerId === input.authorId) return true;
  return input.subscriptions.some(
    (record) =>
      record.terms.publisherId === input.authorId &&
      subscriptionReadableBy(record.terms, input.readerId, input.at) &&
      (record.endedAt === undefined || input.at < record.endedAt),
  );
}
