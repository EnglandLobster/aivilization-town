/**
 * `public-debt-v1`: bounded municipal debt (RFC W3 §4 D7).
 *
 * A town may borrow only through its constitution's procedure, only up to a ceiling that is a
 * multiple of the last twelve months' own revenue and never above an absolute cap, and only with an
 * annual debt service under the definition's share. Subscriptions are real money. A shortfall
 * records a default fact and forces statutory tightening (only debt service and listed essential
 * services may be spent); a default longer than the window moves the town into receivership, where
 * a fixed published adjustment rule runs until the arrears are paid.
 *
 * Wave 0 freezes the states, the ceiling check and structural validators only.
 */

export const PUBLIC_DEBT_VERSION = 'public-debt-v1' as const;
export type PublicDebtVersion = typeof PUBLIC_DEBT_VERSION;

export const PUBLIC_DEBT_STATUSES = ['current', 'defaulted', 'receivership', 'recovered'] as const;
export type PublicDebtStatus = (typeof PUBLIC_DEBT_STATUSES)[number];

/** The public services that stay funded during statutory tightening. */
export const ESSENTIAL_PUBLIC_SERVICES = [
  'debt-service',
  'courts',
  'public-safety',
  'health',
  'water',
  'waste',
] as const;
export type EssentialPublicService = (typeof ESSENTIAL_PUBLIC_SERVICES)[number];

/** A definition's debt ceiling and default policy. */
export type PublicDebtTerms = {
  readonly version: typeof PUBLIC_DEBT_VERSION;
  /** Outstanding principal ≤ this multiple of the last twelve months' own revenue. */
  readonly maxMultipleOfTrailingRevenue: number;
  /** ... and ≤ this absolute cap, whatever the revenue. */
  readonly absoluteCap: number;
  /** Annual debt service ≤ this share of trailing revenue, in basis points. */
  readonly annualDebtServiceBps: number;
  /** After this many days in default the town enters receivership. */
  readonly receivershipAfterDays: number;
  readonly essentialServices: readonly EssentialPublicService[];
  /** The fixed adjustment rule a receiver runs: revenue to debt first, frozen tax rates. */
  readonly receivershipRule: {
    readonly revenueToDebtFirst: true;
    readonly taxRatesFrozen: true;
    readonly discretionaryPlansPaused: true;
  };
  /** Block Ⅰ (additive): coupons fall due every this many days; the principal at maturity. */
  readonly couponPeriodDays?: number;
  /**
   * Block Ⅰ (additive): the opening slice's trailing twelve-month own revenue (county calibration),
   * the revenue the ceiling reads until committed revenue facts replace it.
   */
  readonly openingTrailingRevenue?: number;
  /** Block Ⅰ (additive): the outside subscribers' rate law (economy's `ExternalDebtRateLaw` shape). */
  readonly externalRateLaw?: {
    readonly version: 'public-debt-v1';
    readonly baseRateBps: number;
    readonly spreadPerDebtRatioBps: number;
    readonly defaultSpreadBps: number;
    readonly maximumRateBps: number;
  };
};

/** One issuance authorized by the constitution. */
export type PublicDebtIssuance = {
  readonly version: typeof PUBLIC_DEBT_VERSION;
  readonly issuanceId: string;
  readonly principal: number;
  readonly couponBps: number;
  readonly termDays: number;
  readonly purpose: readonly string[];
  readonly authorizedBy: string;
  readonly dedicatedAccountId?: string;
  readonly issuedAt: number;
};

/** The committed debt reading the ceiling and tightening decisions read. */
export type PublicDebtReading = {
  readonly status: PublicDebtStatus;
  readonly outstandingPrincipal: number;
  readonly trailingRevenue: number;
  readonly annualDebtService: number;
  readonly defaultedAt?: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-public-debt-terms:<detail>`. */
export function assertPublicDebtTerms(terms: PublicDebtTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-debt-terms:shape');
  if (terms.version !== PUBLIC_DEBT_VERSION) throw new Error('invalid-public-debt-terms:version');
  if (
    !Number.isFinite(terms.maxMultipleOfTrailingRevenue) ||
    terms.maxMultipleOfTrailingRevenue <= 0
  )
    throw new Error('invalid-public-debt-terms:multiple');
  if (!isAmount(terms.absoluteCap) || terms.absoluteCap <= 0)
    throw new Error('invalid-public-debt-terms:cap');
  if (!isBps(terms.annualDebtServiceBps) || terms.annualDebtServiceBps >= 10_000)
    throw new Error('invalid-public-debt-terms:debt-service');
  if (!Number.isSafeInteger(terms.receivershipAfterDays) || terms.receivershipAfterDays <= 0)
    throw new Error('invalid-public-debt-terms:receivership-window');
  if (
    !isArrayOf<EssentialPublicService>(terms.essentialServices) ||
    terms.essentialServices.length === 0
  )
    throw new Error('invalid-public-debt-terms:essential');
  for (const service of terms.essentialServices)
    if (!(ESSENTIAL_PUBLIC_SERVICES as readonly string[]).includes(service))
      throw new Error('invalid-public-debt-terms:essential-service');
  const rule = terms.receivershipRule;
  if (!isRecord(rule)) throw new Error('invalid-public-debt-terms:rule');
  if (
    rule.revenueToDebtFirst !== true ||
    rule.taxRatesFrozen !== true ||
    rule.discretionaryPlansPaused !== true
  )
    throw new Error('invalid-public-debt-terms:rule-shape');
  if (
    terms.couponPeriodDays !== undefined &&
    (!Number.isSafeInteger(terms.couponPeriodDays) || terms.couponPeriodDays <= 0)
  )
    throw new Error('invalid-public-debt-terms:coupon-period');
  if (terms.openingTrailingRevenue !== undefined && !isAmount(terms.openingTrailingRevenue))
    throw new Error('invalid-public-debt-terms:opening-revenue');
  if (terms.externalRateLaw !== undefined) {
    const law = terms.externalRateLaw;
    if (!isRecord(law) || law.version !== PUBLIC_DEBT_VERSION)
      throw new Error('invalid-public-debt-terms:rate-law');
    for (const field of [
      'baseRateBps',
      'spreadPerDebtRatioBps',
      'defaultSpreadBps',
      'maximumRateBps',
    ] as const)
      if (!Number.isSafeInteger(law[field]) || law[field] < 0)
        throw new Error(`invalid-public-debt-terms:rate-law:${field}`);
    if (law.maximumRateBps <= law.baseRateBps)
      throw new Error('invalid-public-debt-terms:rate-law:maximum');
  }
}

/** Throws `invalid-public-debt-issuance:<detail>`. */
export function assertPublicDebtIssuance(issuance: PublicDebtIssuance): void {
  if (!isRecord(issuance)) throw new Error('invalid-public-debt-issuance:shape');
  if (issuance.version !== PUBLIC_DEBT_VERSION)
    throw new Error('invalid-public-debt-issuance:version');
  if (!isName(issuance.issuanceId) || !isName(issuance.authorizedBy))
    throw new Error('invalid-public-debt-issuance:identity');
  if (!isAmount(issuance.principal) || issuance.principal <= 0)
    throw new Error('invalid-public-debt-issuance:principal');
  if (!isBps(issuance.couponBps)) throw new Error('invalid-public-debt-issuance:coupon');
  if (!Number.isSafeInteger(issuance.termDays) || issuance.termDays <= 0)
    throw new Error('invalid-public-debt-issuance:term');
  if (
    !isArrayOf<string>(issuance.purpose) ||
    issuance.purpose.length === 0 ||
    !issuance.purpose.every(isName)
  )
    throw new Error('invalid-public-debt-issuance:purpose');
  if (issuance.dedicatedAccountId !== undefined && !isName(issuance.dedicatedAccountId))
    throw new Error('invalid-public-debt-issuance:dedicated-account');
  if (!isTime(issuance.issuedAt)) throw new Error('invalid-public-debt-issuance:issued-at');
}

/**
 * The ceiling predicate over committed readings: a prospective issuance is within both the
 * revenue multiple and the absolute cap, and annual debt service stays under its share.
 */
export function issuanceWithinLimits(
  reading: PublicDebtReading,
  issuance: PublicDebtIssuance,
  terms: PublicDebtTerms,
): boolean {
  const outstanding = reading.outstandingPrincipal + issuance.principal;
  const revenue = Math.max(0, reading.trailingRevenue);
  if (outstanding > terms.absoluteCap) return false;
  if (outstanding > terms.maxMultipleOfTrailingRevenue * revenue) return false;
  const service = reading.annualDebtService + issuance.principal / (issuance.termDays / 365);
  return service * 10_000 <= revenue * terms.annualDebtServiceBps;
}
