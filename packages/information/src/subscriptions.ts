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

/** A subscription as the read side folds it: its terms and, when ended early, the end instant. */
export type SubscriptionRecord = {
  readonly terms: SubscriptionTerms;
  readonly endedAt?: number;
};
