/**
 * `tiered-public-services-v1`: facility tiers as data (W4 Wave 0, RFC W4 §1 D11).
 *
 * Care tiers (a clinic, a general hospital) and schooling tiers (primary, middle, vocational
 * college, research institute) are definition data. Every service needs a `presence-service-v2`
 * seat, a qualified staff member on shift and real consumables at once: nothing heals out of thin
 * air. An admission needs a clinic's referral fact or an objective emergency (health below a
 * definition threshold); an enrolment needs the lower level's completion fact. The vocational tier
 * connects to `skill-tiers-v2`, the research tier to `research-trials-v1`. Fees and budgets are
 * public parameters.
 *
 * Types, version constants and structural validators only.
 */

export const TIERED_PUBLIC_SERVICES_VERSION = 'tiered-public-services-v1' as const;
export type TieredPublicServicesVersion = typeof TIERED_PUBLIC_SERVICES_VERSION;

/** The two service lines the tiers belong to. */
export const PUBLIC_SERVICE_LINES = ['care', 'schooling'] as const;
export type PublicServiceLine = (typeof PUBLIC_SERVICE_LINES)[number];

/** The named refusals of tiered services. */
export const PUBLIC_SERVICE_REFUSALS = [
  'service:no-referral',
  'service:no-prior-completion',
  'service:no-seat',
  'service:no-staff-on-shift',
  'service:no-consumables',
  // Block Ⅱ (append-only).
  'service:unknown-tier',
  'service:wrong-place',
  'service:not-qualified-staff',
  'service:patient-not-present',
  'service:already-admitted',
  'service:not-admitted',
  'service:already-enrolled',
  'service:cannot-pay',
  'service:referral-used',
] as const;
export type PublicServiceRefusal = (typeof PUBLIC_SERVICE_REFUSALS)[number];

/** One facility tier: what a service there needs and where an admission must come from. */
export type PublicServiceTier = {
  readonly tierId: string;
  readonly line: PublicServiceLine;
  /** Lower number is the entry tier; a tier requiring a referral names the tier that issues it. */
  readonly level: number;
  readonly placeTypes: readonly string[];
  readonly staffOccupations: readonly string[];
  readonly consumables: Readonly<Record<string, number>>;
  readonly feePerService: number;
  /** `care`: the tier whose referral fact admits here (absent: no referral needed). */
  readonly referralFromTierId?: string;
  /** `schooling`: the tier whose completion fact enrols here (absent: entry level). */
  readonly completionOfTierId?: string;
  /** Optional wiring to existing mechanisms (D11). */
  readonly skillTier?: string;
  readonly researchTrials?: true;
  /**
   * Block Ⅱ (append-only): seats per facility of this tier (beds, desks). Absent: the place's own
   * spatial capacity is the seat count.
   */
  readonly seats?: number;
  /** Block Ⅱ (append-only), `schooling`: days of study before the level is complete. */
  readonly programDays?: number;
  /** Block Ⅱ (append-only), `care`: health one admission restores, with its consumables used. */
  readonly healthRestore?: number;
};

/** `w4.publicServices`. */
export type TieredPublicServicesTerms = {
  readonly version: typeof TIERED_PUBLIC_SERVICES_VERSION;
  readonly tiers: readonly PublicServiceTier[];
  /** Health below this admits without a referral (an objective emergency). */
  readonly emergencyHealthThreshold: number;
  /** Operating cost of one cross-district departure, charged to the line's budget account. */
  readonly transitDepartureCost?: number;
};

/** A service episode: the referral chain, admission and discharge (RFC W4 §4). */
export type ServiceEpisode = {
  readonly version: typeof TIERED_PUBLIC_SERVICES_VERSION;
  readonly episodeId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly referralFactId?: string;
  readonly emergency?: true;
  readonly admittedAt: number;
  readonly dischargedAt?: number;
};

/** An enrolment in one schooling tier. */
export type SchoolEnrollment = {
  readonly version: typeof TIERED_PUBLIC_SERVICES_VERSION;
  readonly enrollmentId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly priorCompletionFactId?: string;
  readonly enrolledAt: number;
  readonly completedAt?: number;
};

const isList = (value: unknown): boolean => Array.isArray(value);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isList(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isNameList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(isName) &&
  new Set(value).size === value.length;
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-tiered-services-terms:<detail>`. */
export function assertTieredPublicServicesTerms(terms: TieredPublicServicesTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-tiered-services-terms:shape');
  if (terms.version !== TIERED_PUBLIC_SERVICES_VERSION)
    throw new Error('invalid-tiered-services-terms:version');
  if (!isList(terms.tiers) || terms.tiers.length === 0)
    throw new Error('invalid-tiered-services-terms:tiers');
  const tiers = new Map<string, PublicServiceTier>();
  for (const tier of terms.tiers) {
    if (!isRecord(tier) || !isName(tier.tierId) || tiers.has(tier.tierId))
      throw new Error('invalid-tiered-services-terms:tier');
    tiers.set(tier.tierId, tier);
    const at = `:${tier.tierId}`;
    if (!(PUBLIC_SERVICE_LINES as readonly string[]).includes(tier.line))
      throw new Error(`invalid-tiered-services-terms:line${at}`);
    if (!Number.isSafeInteger(tier.level) || tier.level < 1)
      throw new Error(`invalid-tiered-services-terms:level${at}`);
    if (!isNameList(tier.placeTypes)) throw new Error(`invalid-tiered-services-terms:places${at}`);
    if (!isNameList(tier.staffOccupations))
      throw new Error(`invalid-tiered-services-terms:staff${at}`);
    if (!isRecord(tier.consumables))
      throw new Error(`invalid-tiered-services-terms:consumables${at}`);
    for (const [good, quantity] of Object.entries(tier.consumables))
      if (!isName(good) || !isAmount(quantity) || quantity === 0)
        throw new Error(`invalid-tiered-services-terms:consumable${at}`);
    if (!isAmount(tier.feePerService)) throw new Error(`invalid-tiered-services-terms:fee${at}`);
    if (tier.referralFromTierId !== undefined && tier.line !== 'care')
      throw new Error(`invalid-tiered-services-terms:referral-line${at}`);
    if (tier.completionOfTierId !== undefined && tier.line !== 'schooling')
      throw new Error(`invalid-tiered-services-terms:completion-line${at}`);
    if (tier.seats !== undefined && (!Number.isSafeInteger(tier.seats) || tier.seats < 1))
      throw new Error(`invalid-tiered-services-terms:seats${at}`);
    if (
      tier.programDays !== undefined &&
      (tier.line !== 'schooling' || !Number.isSafeInteger(tier.programDays) || tier.programDays < 1)
    )
      throw new Error(`invalid-tiered-services-terms:program${at}`);
    if (tier.healthRestore !== undefined && (tier.line !== 'care' || !isAmount(tier.healthRestore)))
      throw new Error(`invalid-tiered-services-terms:restore${at}`);
  }
  for (const tier of terms.tiers) {
    const from = tier.referralFromTierId ?? tier.completionOfTierId;
    if (from === undefined) continue;
    const lower = tiers.get(from);
    if (lower === undefined || lower.line !== tier.line || lower.level >= tier.level)
      throw new Error(`invalid-tiered-services-terms:chain:${tier.tierId}`);
  }
  if (!isAmount(terms.emergencyHealthThreshold))
    throw new Error('invalid-tiered-services-terms:emergency');
  if (terms.transitDepartureCost !== undefined && !isAmount(terms.transitDepartureCost))
    throw new Error('invalid-tiered-services-terms:transit-cost');
}

/** The goods a tier set names (consumables), for the definition's cross-part check. */
export function tieredPublicServicesGoods(terms: TieredPublicServicesTerms): readonly string[] {
  return [...new Set(terms.tiers.flatMap((tier) => Object.keys(tier.consumables)))];
}
