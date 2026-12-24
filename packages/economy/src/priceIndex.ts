/**
 * price-index-winsorized-v1: each commodity's price ratio is clamped to `[minRatio, maxRatio]`
 * before it enters the geometric means, so one pool pushed to an extreme moves the index by at
 * most `maxRatio^(1/n)` of its category instead of without bound. Off unless a policy is passed
 * (v0 calls are unchanged); `ratios` keeps the raw ratios and `winsorizedRatios` the clamped ones
 * that were actually used.
 */
export const PRICE_INDEX_WINSORIZED_VERSION = 'price-index-winsorized-v1';

export type PriceIndexWinsorPolicy = {
  readonly policyVersion: typeof PRICE_INDEX_WINSORIZED_VERSION;
  /** Lowest ratio a commodity contributes (0 < minRatio ≤ 1). */
  readonly minRatio: number;
  /** Highest ratio a commodity contributes (maxRatio ≥ 1). */
  readonly maxRatio: number;
};

export function validatePriceIndexWinsorPolicy(policy: PriceIndexWinsorPolicy): void {
  if (policy.policyVersion !== PRICE_INDEX_WINSORIZED_VERSION) {
    throw new Error('price index winsor policyVersion must be price-index-winsorized-v1');
  }
  if (!Number.isFinite(policy.minRatio) || policy.minRatio <= 0 || policy.minRatio > 1) {
    throw new Error('price index minRatio must be in (0, 1]');
  }
  if (!Number.isFinite(policy.maxRatio) || policy.maxRatio < 1) {
    throw new Error('price index maxRatio must be finite and at least 1');
  }
}
