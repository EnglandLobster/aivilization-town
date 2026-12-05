/**
 * public-electorate-live-v1: a proposal's electorate is a snapshot of who lived in town when it
 * opened, and its threshold is a share of those still in town at the close. This module decides
 * only the rule's shape and the arithmetic; who counts as a resident is the world's fact, passed
 * in as `PublicResidency`. It does not read the world, run a ballot or change any setting.
 */
export const LIVE_ELECTORATE_VERSION = 'public-electorate-live-v1' as const;
export type LiveElectorateRule = {
  readonly version: typeof LIVE_ELECTORATE_VERSION;
  /** Turnout must exceed this share of the electorate still in town, in [0, 1). */
  readonly turnoutShare: number;
  /** Yes votes must exceed this share of the electorate still in town, in [0, 1). */
  readonly yesShare: number;
};
/** The world's read-only fact: who is a resident now, and who all residents are (ascending). */
export type PublicResidency = {
  readonly isResident: (id: string) => boolean;
  /** Every resident in town this instant, ascending and deduplicated. */
  readonly residents: () => readonly string[];
};
/**
 * floor(share · n) + 1, clamped to [1, max(n, 1)]. With n = 0 it is 1, which no ballot can meet,
 * so a town whose whole electorate left cannot pass anything.
 */
export function liveThreshold(share: number, n: number): number {
  return Math.max(1, Math.min(Math.floor(share * n) + 1, Math.max(n, 1)));
}
/** Throws `invalid-live-electorate`: exact keys, version and share range [0, 1). */
export function assertLiveElectorateRule(rule: LiveElectorateRule): void {
  const share = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1;
  if (
    !rule ||
    typeof rule !== 'object' ||
    Array.isArray(rule) ||
    Object.keys(rule).length !== 3 ||
    !Object.hasOwn(rule, 'version') ||
    !Object.hasOwn(rule, 'turnoutShare') ||
    !Object.hasOwn(rule, 'yesShare') ||
    rule.version !== LIVE_ELECTORATE_VERSION ||
    !share(rule.turnoutShare) ||
    !share(rule.yesShare)
  )
    throw Error('invalid-live-electorate');
}
