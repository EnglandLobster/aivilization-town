/**
 * `visitors-v1` contract (W2a.1): the "non-resident in town" identity (RFC §4 D10).
 *
 * A visitor is outside the population, the labour statistics and the electorate. Their wallet is a
 * non-resident boundary account: each purchase made in town is an export of a service or good, and
 * the leftover balance never entered the town. A passer-by is the first reason for a visit;
 * temporary work in W3 reuses the same identity.
 *
 * Shape only. Arrival scheduling, the boundary wallet and departure arrive with Track V.
 */

export const VISITORS_VERSION = 'visitors-v1' as const;
export type VisitorsVersion = typeof VISITORS_VERSION;

/** Why a visitor is in town. A new reason is an identity extension, not a new identity type. */
export const VISITOR_REASONS = ['passerby', 'temporary-work'] as const;
export type VisitorReason = (typeof VISITOR_REASONS)[number];

/** One visitor's identity and boundary wallet. */
export type VisitorIdentity = {
  readonly version: VisitorsVersion;
  readonly visitorId: string;
  readonly reason: VisitorReason;
  /** The definition's arrival schedule produced this visit; the visitor does not choose to exist. */
  readonly arrivesAt: number;
  readonly leavesAt: number;
  /** A non-resident boundary account, never a domestic circulating account. */
  readonly walletId: string;
  /** The lightweight brain profile a visitor runs; never a full resident brain. */
  readonly brainProfile: 'light';
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** True when `value` is a frozen visitor reason. */
export function isVisitorReason(value: unknown): value is VisitorReason {
  return (VISITOR_REASONS as readonly unknown[]).includes(value);
}

/** Throws `invalid-visitor:<detail>`. */
export function assertVisitorIdentity(visitor: VisitorIdentity): void {
  if (!isRecord(visitor)) throw new Error('invalid-visitor:shape');
  if (visitor.version !== VISITORS_VERSION)
    throw new Error(`invalid-visitor:version:${String(visitor.version)}`);
  if (!isName(visitor.visitorId) || !isName(visitor.walletId))
    throw new Error('invalid-visitor:identity');
  if (!isVisitorReason(visitor.reason)) throw new Error('invalid-visitor:reason');
  if (!isTime(visitor.arrivesAt) || !isTime(visitor.leavesAt))
    throw new Error('invalid-visitor:window');
  if (visitor.leavesAt <= visitor.arrivesAt) throw new Error('invalid-visitor:empty-window');
  if (visitor.brainProfile !== 'light') throw new Error('invalid-visitor:brain');
}
