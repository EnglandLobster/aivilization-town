/**
 * The outside public-debt rate law (RFC W3 §4 D7): the port's quote to outside subscribers.
 *
 * The rate reads only public committed debt facts: a base, plus a spread per full unit of the debt
 * ratio (outstanding principal over trailing own revenue), plus a default spread while a default is
 * current, capped at the law's maximum. The quote never values the town and never moves money; the
 * subscription itself is a boundary flow through the financial account.
 */
import {
  EXTERNAL_DEBT_RATE_VERSION,
  assertExternalDebtRateLaw,
  type ExternalDebtQuote,
  type ExternalDebtRateLaw,
} from './custody';

export function quoteExternalDebtRate(
  law: ExternalDebtRateLaw,
  reading: {
    readonly outstandingPrincipal: number;
    readonly trailingRevenue: number;
    readonly defaulted: boolean;
  },
): ExternalDebtQuote {
  assertExternalDebtRateLaw(law);
  const revenue = Math.max(0, reading.trailingRevenue);
  const debtRatio =
    revenue === 0
      ? reading.outstandingPrincipal > 0
        ? Number.POSITIVE_INFINITY
        : 0
      : Math.max(0, reading.outstandingPrincipal) / revenue;
  const spread = Number.isFinite(debtRatio)
    ? Math.floor(debtRatio * law.spreadPerDebtRatioBps)
    : law.maximumRateBps;
  const rateBps = Math.min(
    law.maximumRateBps,
    law.baseRateBps + spread + (reading.defaulted ? law.defaultSpreadBps : 0),
  );
  return {
    version: EXTERNAL_DEBT_RATE_VERSION,
    rateBps,
    debtRatio: Number.isFinite(debtRatio) ? debtRatio : 0,
    defaulted: reading.defaulted,
  };
}
