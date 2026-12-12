/**
 * `utility-network-v1` public parameters (Track U, RFC §3 `governance`, §4 D11/D16).
 *
 * Two settings are public before they bind:
 * - the utility tariff: one metered unit price and one flat monthly price per carrier, plus the
 *   high outside fallback price. The same rows price a household and a firm; there is no customer
 *   kind column to hide a different price in.
 * - the rationing rule: an ordered priority list, or an empty list meaning an equal proportional
 *   brownout across every connected account. `publishedAt` is the instant the rule became public;
 *   a shortage before it cannot be allocated by it.
 *
 * Shape, bounds and published-order checks only. The settlement arithmetic lives in `premises`.
 */
export const PUBLIC_UTILITY_TARIFF_VERSION = 'public-utility-tariff-v1' as const;
export const PUBLIC_UTILITY_RATIONING_VERSION = 'public-utility-rationing-v1' as const;

/** The code bounds every public utility term is checked against. */
export const PUBLIC_UTILITY_BOUNDS = {
  version: 'public-utility-bounds-v1',
  maximumItems: 64,
  maximumPrice: 100_000_000_000,
  maximumPeriodDays: 366,
} as const;

export type PublicUtilityTariffItem = {
  readonly carrier: string;
  /** Money per metered unit; the same for every account kind. */
  readonly meteredUnitPrice: number;
  /** Money per flat-rate connection per period; the same for every account kind. */
  readonly flatMonthlyPrice: number;
  /** The high outside fallback price; strictly above the domestic unit price. */
  readonly outsideUnitPrice: number;
};

export type PublicUtilityTariffTerms = {
  readonly version: typeof PUBLIC_UTILITY_TARIFF_VERSION;
  readonly currency: string;
  readonly items: readonly PublicUtilityTariffItem[];
};

export type PublicUtilityRationingRule = {
  readonly ruleId: string;
  readonly carrier: string;
  /** `priority`: allocate in `priorityOrder`; `proportional`: an equal brownout to everyone. */
  readonly mode: 'priority' | 'proportional';
  /** Account ids in allocation order; empty only for a proportional rule. */
  readonly priorityOrder: readonly string[];
  readonly publishedAt: number;
  readonly periodDays: number;
};

export type PublicUtilityRationingTerms = {
  readonly version: typeof PUBLIC_UTILITY_RATIONING_VERSION;
  readonly rules: readonly PublicUtilityRationingRule[];
};

/** The public parameter rows this feature adds, for the governance table and its checks. */
export const PUBLIC_UTILITY_PARAMETER_KINDS = [
  'set-utility-tariff',
  'set-utility-rationing',
] as const;
export type PublicUtilityParameterKind = (typeof PUBLIC_UTILITY_PARAMETER_KINDS)[number];

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isMoney = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `invalid-public-utility-tariff:<detail>`. */
export function assertPublicUtilityTariffTerms(terms: PublicUtilityTariffTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-utility-tariff:shape');
  if (terms.version !== PUBLIC_UTILITY_TARIFF_VERSION)
    throw new Error(`invalid-public-utility-tariff:version:${String(terms.version)}`);
  if (!isName(terms.currency)) throw new Error('invalid-public-utility-tariff:currency');
  if (terms.items.length === 0) throw new Error('invalid-public-utility-tariff:items');
  if (terms.items.length > PUBLIC_UTILITY_BOUNDS.maximumItems)
    throw new Error('invalid-public-utility-tariff:too-many-items');
  const carriers = new Set<string>();
  for (const item of terms.items) {
    if (!isName(item.carrier)) throw new Error('invalid-public-utility-tariff:carrier');
    if (carriers.has(item.carrier))
      throw new Error(`invalid-public-utility-tariff:duplicate:${item.carrier}`);
    carriers.add(item.carrier);
    for (const key of ['meteredUnitPrice', 'flatMonthlyPrice', 'outsideUnitPrice'] as const)
      if (!isMoney(item[key]) || item[key] > PUBLIC_UTILITY_BOUNDS.maximumPrice)
        throw new Error(`invalid-public-utility-tariff:${key}`);
    if (item.outsideUnitPrice <= item.meteredUnitPrice)
      throw new Error('invalid-public-utility-tariff:outside-not-above-domestic');
  }
}

/** Throws `invalid-public-utility-rationing:<detail>`. */
export function assertPublicUtilityRationingTerms(terms: PublicUtilityRationingTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-utility-rationing:shape');
  if (terms.version !== PUBLIC_UTILITY_RATIONING_VERSION)
    throw new Error(`invalid-public-utility-rationing:version:${String(terms.version)}`);
  if (terms.rules.length === 0) throw new Error('invalid-public-utility-rationing:rules');
  const ruleIds = new Set<string>();
  for (const rule of terms.rules) {
    if (!isName(rule.ruleId)) throw new Error('invalid-public-utility-rationing:rule-id');
    if (ruleIds.has(rule.ruleId))
      throw new Error(`invalid-public-utility-rationing:duplicate:${rule.ruleId}`);
    ruleIds.add(rule.ruleId);
    if (!isName(rule.carrier)) throw new Error('invalid-public-utility-rationing:carrier');
    if (rule.mode !== 'priority' && rule.mode !== 'proportional')
      throw new Error('invalid-public-utility-rationing:mode');
    if (!rule.priorityOrder.every(isName))
      throw new Error('invalid-public-utility-rationing:priority');
    if (rule.mode === 'priority' && rule.priorityOrder.length === 0)
      throw new Error('invalid-public-utility-rationing:empty-priority');
    if (rule.mode === 'proportional' && rule.priorityOrder.length > 0)
      throw new Error('invalid-public-utility-rationing:proportional-with-priority');
    if (new Set(rule.priorityOrder).size !== rule.priorityOrder.length)
      throw new Error('invalid-public-utility-rationing:duplicate-priority');
    if (!isWhole(rule.publishedAt) || rule.publishedAt < 0)
      throw new Error('invalid-public-utility-rationing:published-at');
    if (
      !isWhole(rule.periodDays) ||
      rule.periodDays <= 0 ||
      rule.periodDays > PUBLIC_UTILITY_BOUNDS.maximumPeriodDays
    )
      throw new Error('invalid-public-utility-rationing:period');
  }
}

/**
 * The price a customer kind pays. `customerKind` is accepted only so a caller can prove the tariff
 * ignores it: a household and a firm receive the same row (RFC §4 D16).
 */
export function publicUtilityTariffFor(
  terms: PublicUtilityTariffTerms,
  carrier: string,
  customerKind: 'household' | 'enterprise',
): {
  readonly meteredUnitPrice: number;
  readonly flatMonthlyPrice: number;
  readonly outsideUnitPrice: number;
} {
  assertPublicUtilityTariffTerms(terms);
  if (customerKind !== 'household' && customerKind !== 'enterprise')
    throw new Error('invalid-public-utility-tariff:customer-kind');
  const item = terms.items.find((entry) => entry.carrier === carrier);
  if (item === undefined)
    throw new Error(`invalid-public-utility-tariff:unknown-carrier:${carrier}`);
  return {
    meteredUnitPrice: item.meteredUnitPrice,
    flatMonthlyPrice: item.flatMonthlyPrice,
    outsideUnitPrice: item.outsideUnitPrice,
  };
}
