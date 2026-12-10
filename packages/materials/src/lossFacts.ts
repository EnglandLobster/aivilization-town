/**
 * `loss-facts-v1`: loss is a conserved fact with an explicit cause (RFC W2b §4 D6).
 *
 * A loss names one cause from a closed set, values the damage at the port replacement price and
 * books every consequence: built area and condition into `premises`, on-site inventory into the
 * W2a waste ledger as ash and scrap, and injuries into `society`. Life and death stay only in the
 * existing `resident-vitality-v1` path.
 *
 * Types, version constants and structural validators only.
 */

export const LOSS_FACTS_VERSION = 'loss-facts-v1' as const;
export type LossFactsVersion = typeof LOSS_FACTS_VERSION;

/** The closed cause set: a hazard law's outcome or a definition-declared shock. */
export const LOSS_CAUSES = ['fire', 'work-injury', 'declared-shock'] as const;
export type LossCause = (typeof LOSS_CAUSES)[number];

/** Built-stock damage booked into `premises`. */
export type LossPremisesEntry = {
  readonly buildingId: string;
  readonly parcelId: string;
  readonly areaLostM2: number;
  readonly conditionLost: number;
};

/** On-site inventory that becomes ash and scrap in the W2a waste ledger. */
export type LossInventoryEntry = {
  readonly locationId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly wasteCommodity: string;
};

/** A body consequence booked into `society`; it never decides life or death. */
export type LossInjuryEntry = {
  readonly residentId: string;
  readonly severity: 'minor' | 'moderate' | 'severe' | 'catastrophic';
  readonly healthLost: number;
};

export type LossFact = {
  readonly version: typeof LOSS_FACTS_VERSION;
  readonly lossId: string;
  readonly cause: LossCause;
  readonly subjectId: string;
  readonly at: number;
  readonly replacementValue: number;
  readonly premises: readonly LossPremisesEntry[];
  readonly inventory: readonly LossInventoryEntry[];
  readonly injuries: readonly LossInjuryEntry[];
};

export type LossFactsTerms = {
  readonly version: typeof LOSS_FACTS_VERSION;
  readonly replacementPriceByCommodity: Readonly<Record<string, number>>;
  /** Ash and scrap commodities the ledger receives; definition data, never a code name. */
  readonly ashCommodity: string;
  readonly scrapCommodity: string;
  /**
   * Optional override of the share of a subject's replacement value a severity band destroys.
   * Absent keeps `LOSS_SEVERITY_SHARE_PPM` from `lossFactsBook.ts` (additive field, Wave 0 shape).
   */
  readonly severitySharePpm?: Readonly<Record<string, number>>;
  /** Optional ash share of destroyed inventory, in ppm; absent keeps the versioned default. */
  readonly ashSharePpm?: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-loss-fact:<detail>`. */
export function assertLossFact(fact: LossFact): void {
  if (!isRecord(fact)) throw new Error('invalid-loss-fact:shape');
  if (fact.version !== LOSS_FACTS_VERSION) throw new Error('invalid-loss-fact:version');
  if (!isName(fact.lossId) || !isName(fact.subjectId))
    throw new Error('invalid-loss-fact:identity');
  if (!(LOSS_CAUSES as readonly string[]).includes(fact.cause))
    throw new Error(`invalid-loss-fact:cause:${String(fact.cause)}`);
  if (!isTime(fact.at)) throw new Error('invalid-loss-fact:at');
  if (!isAmount(fact.replacementValue)) throw new Error('invalid-loss-fact:value');
  if (!isArrayOf(fact.premises) || !isArrayOf(fact.inventory) || !isArrayOf(fact.injuries))
    throw new Error('invalid-loss-fact:entries');
  for (const [index, entry] of fact.premises.entries()) {
    if (!isName(entry.buildingId) || !isName(entry.parcelId))
      throw new Error(`invalid-loss-fact:building:${index}`);
    if (!isAmount(entry.areaLostM2) || !isAmount(entry.conditionLost))
      throw new Error(`invalid-loss-fact:premises-amount:${index}`);
  }
  for (const [index, entry] of fact.inventory.entries()) {
    if (!isName(entry.locationId) || !isName(entry.commodity) || !isName(entry.wasteCommodity))
      throw new Error(`invalid-loss-fact:inventory:${index}`);
    if (!isAmount(entry.quantity) || entry.quantity <= 0)
      throw new Error(`invalid-loss-fact:inventory-quantity:${index}`);
  }
  for (const [index, entry] of fact.injuries.entries()) {
    if (!isName(entry.residentId)) throw new Error(`invalid-loss-fact:resident:${index}`);
    if (!['minor', 'moderate', 'severe', 'catastrophic'].includes(entry.severity))
      throw new Error(`invalid-loss-fact:severity:${index}`);
    if (!isAmount(entry.healthLost) || entry.healthLost > 1)
      throw new Error(`invalid-loss-fact:health:${index}`);
  }
}

/** Throws `invalid-loss-facts-terms:<detail>`. */
export function assertLossFactsTerms(terms: LossFactsTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-loss-facts-terms:shape');
  if (terms.version !== LOSS_FACTS_VERSION) throw new Error('invalid-loss-facts-terms:version');
  if (!isRecord(terms.replacementPriceByCommodity))
    throw new Error('invalid-loss-facts-terms:prices');
  for (const [commodity, price] of Object.entries(terms.replacementPriceByCommodity)) {
    if (commodity.trim() === '') throw new Error(`invalid-loss-facts-terms:commodity:${commodity}`);
    if (!isAmount(price) || price <= 0)
      throw new Error(`invalid-loss-facts-terms:price:${commodity}`);
  }
  if (!isName(terms.ashCommodity)) throw new Error('invalid-loss-facts-terms:ash');
  if (!isName(terms.scrapCommodity)) throw new Error('invalid-loss-facts-terms:scrap');
  if (terms.severitySharePpm !== undefined) {
    if (!isRecord(terms.severitySharePpm))
      throw new Error('invalid-loss-facts-terms:severity-shares');
    for (const [band, share] of Object.entries(terms.severitySharePpm)) {
      if (!['minor', 'moderate', 'severe', 'catastrophic'].includes(band))
        throw new Error(`invalid-loss-facts-terms:severity-band:${band}`);
      if (!Number.isSafeInteger(share) || share < 0 || share > 1_000_000)
        throw new Error(`invalid-loss-facts-terms:severity-share:${band}`);
    }
  }
  if (terms.ashSharePpm !== undefined) {
    if (
      !Number.isSafeInteger(terms.ashSharePpm) ||
      terms.ashSharePpm < 0 ||
      terms.ashSharePpm > 1_000_000
    )
      throw new Error('invalid-loss-facts-terms:ash-share');
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
