/**
 * The scale part of a town definition (scale track S3): the policy bounds that depend on how large
 * the town's money and population are, so a town priced in yuan or a city is not held to the
 * bounds written for v0. Each entry's type and validator belong to the context that owns the
 * mechanism; this file composes them.
 *
 * Every entry is optional and the part itself is optional. An institution whose entry is absent
 * runs its v1 policy with the bounds in code (every existing town, v0 included, records no scale
 * and is unchanged); one whose entry is present runs the scaled version of the same mechanism
 * (town-courts-v2, public-offices-v2, town-transit-v2, public-services-v2), which records the
 * bound in the world and checks every decision against it. The material caps keep the
 * resident-materials-v2 mechanism, whose caps were always recorded in the world: the scale only
 * says what founding records instead of the v0 numbers. Premises caps were already part of the
 * premises calibration (`premises.policy`).
 */
import {
  assertCourtScale,
  assertOfficeChecks,
  assertOfficeNotice,
  assertOfficeScale,
  type CourtScale,
  type OfficeChecks,
  type OfficeNotice,
  type OfficeScale,
} from '@aivilization/governance';
import {
  assertPublicServicesScale,
  assertPublicTransitScale,
  type PublicServicesScale,
  type PublicTransitScale,
} from '@aivilization/society';
import { assertMaterialsScale, type MaterialsScale } from '@aivilization/materials';

/** How many residents a district and the whole town may hold (D15). */
export type PopulationCapacity = {
  readonly districtMaxResidents: number;
  readonly townMaxResidents: number;
};

/** The v1 resident bound every definition without a `capacity` entry keeps. */
export const DEFAULT_TOWN_MAX_RESIDENTS = 2_000;

export type ScaleTerms = {
  /** The largest payment one court ruling may order (town-courts-v2). */
  readonly courts?: CourtScale;
  /** The highest daily salary of an elected office (public-offices-v2). */
  readonly offices?: OfficeScale;
  /** The highest transit fare (town-transit-v2). */
  readonly transit?: PublicTransitScale;
  /** The highest public hourly wage and care fee per hour (public-services-v2). */
  readonly publicServices?: PublicServicesScale;
  /** How many material stocks and open production jobs the town holds at once. */
  readonly materials?: MaterialsScale;
  /**
   * The checks on an elected office (public-offices-v3): the share of the treasury one office may
   * pay out in a day and the largest step one act may move a standing setting. Used only by a town
   * that runs public-offices-v3; absent there, the governance baseline applies.
   */
  readonly officeChecks?: OfficeChecks;
  /**
   * public-offices-v4 (needs officeChecks): how long a setting act, a large payment and a new
   * holder wait before taking effect. Absent there, no act is published.
   */
  readonly officeNotice?: OfficeNotice;
  /**
   * How many residents a district and the whole town may hold. Absent: the v0 bound of 2,000
   * (DEFAULT_TOWN_MAX_RESIDENTS). A town that declares it runs the same mechanism with its own
   * bound; no existing town is upgraded implicitly.
   */
  readonly capacity?: PopulationCapacity;
};

export const SCALE_ENTRIES = [
  'courts',
  'offices',
  'transit',
  'publicServices',
  'materials',
  'officeChecks',
  'officeNotice',
  'capacity',
] as const satisfies readonly (keyof ScaleTerms)[];

/** Each present entry by its owner's validator; no other keys. Throws `<entry>:<detail>`. */
export function assertScaleTerms(terms: ScaleTerms): void {
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms)) throw Error('shape');
  for (const key of Object.keys(terms))
    if (!(SCALE_ENTRIES as readonly string[]).includes(key)) throw Error(`unknown:${key}`);
  const entry = <T>(name: string, value: T | undefined, assert: (value: T) => void) => {
    if (value === undefined) return;
    try {
      assert(value);
    } catch (error) {
      throw Error(`${name}:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  entry('courts', terms.courts, assertCourtScale);
  entry('offices', terms.offices, assertOfficeScale);
  entry('transit', terms.transit, assertPublicTransitScale);
  entry('publicServices', terms.publicServices, assertPublicServicesScale);
  entry('materials', terms.materials, assertMaterialsScale);
  entry('officeChecks', terms.officeChecks, assertOfficeChecks);
  entry('officeNotice', terms.officeNotice, assertOfficeNotice);
  entry('capacity', terms.capacity, (value) => {
    if (
      !Number.isSafeInteger(value.districtMaxResidents) ||
      value.districtMaxResidents < 1 ||
      !Number.isSafeInteger(value.townMaxResidents) ||
      value.townMaxResidents < value.districtMaxResidents
    )
      throw Error('invalid-capacity');
  });
}

/** The town-wide resident bound a definition declares, or the v1 bound when absent. */
export function townMaxResidents(definition: { readonly scale?: ScaleTerms }): number {
  return definition.scale?.capacity?.townMaxResidents ?? DEFAULT_TOWN_MAX_RESIDENTS;
}
