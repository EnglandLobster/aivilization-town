/**
 * `district-administration-v1`: governance of several districts inside one jurisdiction (W4 Wave 0,
 * RFC W4 §1 D13).
 *
 * A district office is a constitution `institution` component with `scope.districtId`. The
 * treasury appropriates its budget by the constitution's procedure; its posts are elected by the
 * residents registered as living in the district (an objective eligibility, HL3). It may act only
 * inside its district: plot permits there, the district's service rosters and fees, and its bus
 * stops. It has no power to tax; a jurisdiction with its own taxes is W5.
 *
 * Types, version constants and structural validators only.
 */

export const DISTRICT_ADMINISTRATION_VERSION = 'district-administration-v1' as const;
export type DistrictAdministrationVersion = typeof DISTRICT_ADMINISTRATION_VERSION;

/** The closed set of public acts a district office may perform, all inside its district (D13). */
export const DISTRICT_OFFICE_ACTS = [
  'plot-permit',
  'service-roster',
  'service-fee',
  'bus-stop',
] as const;
export type DistrictOfficeAct = (typeof DISTRICT_OFFICE_ACTS)[number];

/** The named refusals of a district office. */
export const DISTRICT_ADMINISTRATION_REFUSALS = [
  'district:out-of-scope',
  'district:no-tax-power',
  'district:not-an-office-holder',
  'district:budget-exhausted',
  // Block Ⅱ (append-only).
  'district:unknown-act',
  'district:act-not-granted',
  'district:already-appropriated',
  'district:payee-and-amount',
  'district:unknown-payee',
] as const;
export type DistrictAdministrationRefusal = (typeof DISTRICT_ADMINISTRATION_REFUSALS)[number];

/** One district office at the opening (metro v4: CBD and west residential). */
export type DistrictOfficeTerms = {
  readonly officeId: string;
  /** The constitution `institution` component carrying `scope.districtId`. */
  readonly componentId: string;
  readonly districtId: string;
  readonly acts: readonly DistrictOfficeAct[];
  readonly seats: number;
  /** Block Ⅱ (append-only): the opening holders; each must live in the district (HL3). */
  readonly openingHolderIds?: readonly string[];
};

/** `w4.districtAdmin`. */
export type DistrictAdministrationTerms = {
  readonly version: typeof DISTRICT_ADMINISTRATION_VERSION;
  readonly offices: readonly DistrictOfficeTerms[];
};

/** The district office aggregate root (RFC W4 §4). */
export type DistrictOffice = {
  readonly version: typeof DISTRICT_ADMINISTRATION_VERSION;
  readonly officeId: string;
  readonly districtId: string;
  readonly budgetBalance: number;
  readonly holderIds: readonly string[];
};

const isList = (value: unknown): boolean => Array.isArray(value);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isList(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-district-administration-terms:<detail>`. */
export function assertDistrictAdministrationTerms(terms: DistrictAdministrationTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-district-administration-terms:shape');
  if (terms.version !== DISTRICT_ADMINISTRATION_VERSION)
    throw new Error('invalid-district-administration-terms:version');
  if (!isList(terms.offices)) throw new Error('invalid-district-administration-terms:offices');
  const offices = new Set<string>();
  const districts = new Set<string>();
  for (const office of terms.offices) {
    if (!isRecord(office) || !isName(office.officeId) || offices.has(office.officeId))
      throw new Error('invalid-district-administration-terms:office');
    offices.add(office.officeId);
    if (!isName(office.componentId) || !isName(office.districtId))
      throw new Error(`invalid-district-administration-terms:office-identity:${office.officeId}`);
    // One office per district: two offices with one scope would be one jurisdiction split twice.
    if (districts.has(office.districtId))
      throw new Error(`invalid-district-administration-terms:district-twice:${office.districtId}`);
    districts.add(office.districtId);
    if (
      !isList(office.acts) ||
      office.acts.length === 0 ||
      new Set(office.acts).size !== office.acts.length ||
      !office.acts.every((act: string) => (DISTRICT_OFFICE_ACTS as readonly string[]).includes(act))
    )
      throw new Error(`invalid-district-administration-terms:acts:${office.officeId}`);
    if (!Number.isSafeInteger(office.seats) || office.seats < 1)
      throw new Error(`invalid-district-administration-terms:seats:${office.officeId}`);
    if (
      office.openingHolderIds !== undefined &&
      (!isList(office.openingHolderIds) ||
        !office.openingHolderIds.every(isName) ||
        office.openingHolderIds.length > office.seats)
    )
      throw new Error(`invalid-district-administration-terms:holders:${office.officeId}`);
  }
}
