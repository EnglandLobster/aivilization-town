/**
 * Public sector-subsidy parameter row (Track V, RFC §4 D13).
 *
 * A subsidy is a negative classified rate, so it travels the same public channel as the sector-tax
 * schedule: a resident proposes the exact terms, the procedure votes, the executed decision is the
 * setting later decisions read, and an invalidated decision is no longer in force. This module owns
 * only the row's shape and the code bounds a term must stay inside; the payment itself lives in
 * `@aivilization/economy` and the world handler.
 *
 * The row is independent of the utility/rationing section (Track U): none of its keys are shared.
 */
export const PUBLIC_SECTOR_SUBSIDY_PARAMETER_VERSION = 'public-sector-subsidy-v2' as const;

/** The code bounds every subsidy term is checked against. */
export const PUBLIC_SECTOR_SUBSIDY_BOUNDS = {
  version: 'public-sector-subsidy-bounds-v2',
  /** Basis points; negative is a subsidy. */
  minimumRateBps: -10_000,
  maximumRateBps: 0,
  maximumThreshold: 1_000_000_000,
  maximumItems: 128,
} as const;

/** One subsidy line: an industry tag, a non-positive basis-point rate and a budget account. */
export type PublicSectorSubsidyItem = {
  readonly industryTag: string;
  /** Basis points: -1000 = a 10% subsidy. Zero is allowed but pays nothing. */
  readonly rateBps: number;
  readonly threshold: number;
  /** Required for a negative rate: the budget account that pays it. */
  readonly budgetAccountId?: string;
};

/** The whole subsidy schedule a public decision sets. */
export type PublicSectorSubsidyTerms = {
  readonly version: typeof PUBLIC_SECTOR_SUBSIDY_PARAMETER_VERSION;
  readonly currency: string;
  readonly items: readonly PublicSectorSubsidyItem[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `invalid-public-sector-subsidy:<detail>`. */
export function assertPublicSectorSubsidyTerms(terms: PublicSectorSubsidyTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-sector-subsidy:shape');
  if (terms.version !== PUBLIC_SECTOR_SUBSIDY_PARAMETER_VERSION)
    throw new Error(`invalid-public-sector-subsidy:version:${String(terms.version)}`);
  if (!isName(terms.currency)) throw new Error('invalid-public-sector-subsidy:currency');
  const items: readonly PublicSectorSubsidyItem[] = terms.items;
  if (!Array.isArray(items) || items.length === 0)
    throw new Error('invalid-public-sector-subsidy:items');
  if (items.length > PUBLIC_SECTOR_SUBSIDY_BOUNDS.maximumItems)
    throw new Error('invalid-public-sector-subsidy:too-many-items');
  const tags = new Set<string>();
  for (const item of terms.items) {
    if (!isRecord(item)) throw new Error('invalid-public-sector-subsidy:item');
    if (!isName(item.industryTag)) throw new Error('invalid-public-sector-subsidy:tag');
    if (
      !isWhole(item.rateBps) ||
      item.rateBps < PUBLIC_SECTOR_SUBSIDY_BOUNDS.minimumRateBps ||
      item.rateBps > PUBLIC_SECTOR_SUBSIDY_BOUNDS.maximumRateBps
    )
      throw new Error('invalid-public-sector-subsidy:rate-range');
    if (
      !isWhole(item.threshold) ||
      item.threshold < 0 ||
      item.threshold > PUBLIC_SECTOR_SUBSIDY_BOUNDS.maximumThreshold
    )
      throw new Error('invalid-public-sector-subsidy:threshold');
    if (item.rateBps < 0 && !isName(item.budgetAccountId))
      throw new Error('invalid-public-sector-subsidy:subsidy-without-budget');
    if (item.budgetAccountId !== undefined && !isName(item.budgetAccountId))
      throw new Error('invalid-public-sector-subsidy:budget');
    if (tags.has(item.industryTag))
      throw new Error(`invalid-public-sector-subsidy:duplicate-tag:${item.industryTag}`);
    tags.add(item.industryTag);
  }
}
