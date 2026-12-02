import type { ServiceFacilityEndowment } from './facilities';
import { FIXTURE_KINDS } from './model';
import { createPremisesPolicy, type PremisesCalibration } from './policy';

/**
 * The premises part of a town definition: the construction calibration (caps, rates, the
 * materials building takes) and the founding rules for open land and seeded service stations.
 * Place kinds are the world's mechanism roles (`WorldLocationKind`), named as strings here.
 */
export type PremisesTerms = {
  readonly policy: PremisesCalibration;
  /** Open public land founded in each settlement: one site at each place of these kinds. */
  readonly sites: {
    readonly placeKinds: readonly string[];
    readonly usableFloorArea: number;
    readonly accessTravelMs: number;
  };
  /**
   * Stations each place of a kind starts with under town-facilities-v1, in this order (one entry
   * per kind).
   */
  readonly facilities: readonly ({
    readonly placeKind: string;
    readonly workstations: number;
  } & Pick<ServiceFacilityEndowment, 'careStations' | 'teachingStations'>)[];
};

/** Throws `invalid-premises-terms:<detail>`; material goods are checked by the town definition. */
export function assertPremisesTerms(terms: PremisesTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-premises-terms:${detail}`);
  };
  if (typeof terms !== 'object' || terms === null) fail('shape');
  try {
    createPremisesPolicy(terms.policy);
  } catch {
    fail('policy');
  }
  const { placeKinds, usableFloorArea, accessTravelMs } = terms.sites ?? {};
  if (!Array.isArray(placeKinds) || placeKinds.some((k) => typeof k !== 'string' || !k.trim()))
    fail('site-place-kinds');
  if (![usableFloorArea, accessTravelMs].every((n) => Number.isSafeInteger(n) && n > 0))
    fail('sites');
  const kinds = new Set<string>();
  for (const f of terms.facilities ?? fail('facilities')) {
    if (typeof f.placeKind !== 'string' || kinds.has(f.placeKind))
      fail(`facility-place-kind:${String(f.placeKind)}`);
    kinds.add(f.placeKind);
    const counts = [f.careStations, f.teachingStations, f.workstations];
    if (!counts.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100))
      fail(`facility-stations:${f.placeKind}`);
    if (counts.reduce((a, b) => a + b, 0) < 1) fail(`facility-stations:${f.placeKind}`);
  }
}

/** Every good the construction calibration requires. */
export function premisesMaterialGoods(terms: PremisesTerms): string[] {
  return [
    ...new Set([
      ...Object.keys(terms.policy.baseMaterialsPerArea),
      ...FIXTURE_KINDS.flatMap((kind) => Object.keys(terms.policy.fixtureMaterials[kind])),
    ]),
  ];
}
