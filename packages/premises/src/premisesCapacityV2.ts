/**
 * `premises-capacity-v2` contract (W1.1): a facility kind is definition data mapped to one of the
 * three capacity semantics the code understands. The code recognizes only these semantics; the
 * kinds themselves (a stove, a seat, a field, a bay) are names a town's definition supplies.
 *
 * No scheduler lives here. Later tracks implement time-slot exclusion, area-season accounting and
 * storage bounds against these shapes.
 */

export const PREMISES_CAPACITY_VERSION = 'premises-capacity-v2' as const;
export type PremisesCapacityVersion = typeof PREMISES_CAPACITY_VERSION;

/** The closed set of capacity semantics. A new semantic is a new contract version. */
export const CAPACITY_SEMANTICS = ['time-slot', 'area-season', 'storage'] as const;
export type CapacitySemantics = (typeof CAPACITY_SEMANTICS)[number];

/** Capacity sold in time slots (a stove, a workstation, a dining seat, a consultation desk). */
export type TimeSlotCapacity = {
  readonly semantics: 'time-slot';
  readonly slots: number;
  readonly slotMs: number;
};

/** Capacity measured by area and season (a field). */
export type AreaSeasonCapacity = {
  readonly semantics: 'area-season';
  readonly areaSqm: number;
  readonly seasons: readonly string[];
};

/** Capacity measured by stored quantity (a bay or a silo). */
export type StorageCapacity = {
  readonly semantics: 'storage';
  readonly maxQuantity: number;
  readonly maxKinds: number;
};

export type FacilityCapacity = TimeSlotCapacity | AreaSeasonCapacity | StorageCapacity;

/** One facility kind in a town's definition, with its capacity semantics. */
export type FacilityKindTermsV2 = {
  readonly kind: string;
  /** The mechanism role the kind plays (`WorldLocationKind` as data). */
  readonly role: string;
  readonly capacity: FacilityCapacity;
};

export type PremisesCapacityTermsV2 = {
  readonly version: PremisesCapacityVersion;
  readonly facilities: readonly FacilityKindTermsV2[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-facility-capacity:<detail>`. */
export function assertFacilityCapacity(value: FacilityCapacity): void {
  if (!isRecord(value)) throw new Error('invalid-facility-capacity:shape');
  if (!(CAPACITY_SEMANTICS as readonly unknown[]).includes(value.semantics))
    throw new Error(`invalid-facility-capacity:semantics:${String(value.semantics)}`);
  switch (value.semantics) {
    case 'time-slot':
      if (!positiveInteger(value.slots)) throw new Error('invalid-facility-capacity:slots');
      if (!positiveInteger(value.slotMs)) throw new Error('invalid-facility-capacity:slot-ms');
      break;
    case 'area-season':
      if (!positive(value.areaSqm)) throw new Error('invalid-facility-capacity:area');
      if (!Array.isArray(value.seasons) || value.seasons.length === 0)
        throw new Error('invalid-facility-capacity:seasons');
      if (!value.seasons.every(isName)) throw new Error('invalid-facility-capacity:season');
      break;
    case 'storage':
      if (!positive(value.maxQuantity)) throw new Error('invalid-facility-capacity:max-quantity');
      if (!positiveInteger(value.maxKinds)) throw new Error('invalid-facility-capacity:max-kinds');
      break;
  }
}

/** Throws `invalid-premises-capacity:<detail>`. */
export function assertPremisesCapacityTermsV2(terms: PremisesCapacityTermsV2): void {
  if (!isRecord(terms)) throw new Error('invalid-premises-capacity:shape');
  if (terms.version !== PREMISES_CAPACITY_VERSION)
    throw new Error(`invalid-premises-capacity:version:${String(terms.version)}`);
  if (!isArrayOf<FacilityKindTermsV2>(terms.facilities))
    throw new Error('invalid-premises-capacity:facilities');
  const kinds = new Set<string>();
  for (const facility of terms.facilities) {
    if (!isName(facility.kind)) throw new Error('invalid-premises-capacity:kind');
    if (kinds.has(facility.kind))
      throw new Error(`invalid-premises-capacity:duplicate-kind:${facility.kind}`);
    kinds.add(facility.kind);
    if (!isName(facility.role)) throw new Error(`invalid-premises-capacity:role:${facility.kind}`);
    try {
      assertFacilityCapacity(facility.capacity);
    } catch (error) {
      throw new Error(
        `invalid-premises-capacity:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** The capacity a kind declares, or `undefined` for an unknown kind. */
export function facilityCapacityOf(
  terms: PremisesCapacityTermsV2,
  kind: string,
): FacilityCapacity | undefined {
  return terms.facilities.find((facility) => facility.kind === kind)?.capacity;
}
