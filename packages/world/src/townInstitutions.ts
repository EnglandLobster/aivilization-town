/**
 * The institutions part of a town definition: the founding terms of the public institutions a town
 * may found. Each entry's type and validator belong to the context that owns the institution
 * (offices and the court to governance; transit, the parcel network, public services and public
 * employment to society); this file composes them.
 *
 * Every entry is optional. A definition without an institution's terms cannot found it: founding
 * that institution refuses with `town-definition-lacks-terms:institutions.<entry>`. What an
 * institution's terms cannot say is how it works (its policy version and bounds), which stays code.
 *
 * Founding terms are snapshotted into the world when the institution is enabled; residents change
 * them afterwards through public decisions, so a recorded town never reads these again.
 */
import type { ScaleTerms } from './townScale';
import {
  assertCourtTerms,
  assertLiveElectorateRule,
  assertPublicOffices,
  publicOfficesPolicy,
  townCourtsPolicy,
  type CourtTerms,
  type LiveElectorateRule,
  type PublicOffice,
} from '@aivilization/governance';
import {
  assertLogisticsFoundingTerms,
  assertPublicEmploymentFoundingTerms,
  assertPublicServiceProvisionTerms,
  assertPublicServicesFoundingTerms,
  assertPublicTransitTerms,
  publicTransitPolicy,
  type LogisticsFoundingTerms,
  type PublicEmploymentFoundingTerms,
  type PublicServiceProvisionTerms,
  type PublicServicesFoundingTerms,
  type PublicTransitTerms,
} from '@aivilization/society';

/**
 * public-electorate-live-v1: how a town's direct votes count residents still in town. It lives
 * beside the other governance founding terms; absent keeps the founding roster and its absolute
 * thresholds.
 */
export type PublicGovernanceTerms = {
  readonly liveElectorate?: LiveElectorateRule;
};

const assertPublicGovernanceTerms = (terms: PublicGovernanceTerms): void => {
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms))
    throw Error('invalid-public-governance-terms');
  for (const key of Object.keys(terms)) if (key !== 'liveElectorate') throw Error(`unknown:${key}`);
  if (terms.liveElectorate !== undefined) assertLiveElectorateRule(terms.liveElectorate);
};

export type InstitutionTerms = {
  /**
   * The elected offices (public-offices-v1): each lists every action it may hold; founding keeps
   * those whose mechanism the town has and leaves out an office left with none.
   */
  readonly offices?: readonly PublicOffice[];
  /** The court's founding fee, payment cap, pending limit and docket (town-courts-v1). */
  readonly courts?: CourtTerms;
  /** The transit network's founding fare, headway, seats, speed and cost (town-transit-v1). */
  readonly transit?: PublicTransitTerms;
  /** The parcel network's founding fees, speeds, per-settlement capacity and holding period. */
  readonly logistics?: LogisticsFoundingTerms;
  /** The public share of care and the admissions each settlement adds (public-services-v1). */
  readonly publicServices?: PublicServicesFoundingTerms;
  /** Whether public recruitment opens its places per settlement or once for the town. */
  readonly publicEmployment?: PublicEmploymentFoundingTerms;
  /**
   * public-service-provision-v1: which occupations staff which service at which place kind, and
   * whether the treasury backstops a service account. Absent: services are provided as before.
   */
  readonly publicServiceProvision?: PublicServiceProvisionTerms;
  /** public-electorate-live-v1: votes count residents still in town. Absent: the founding roster. */
  readonly publicGovernance?: PublicGovernanceTerms;
};

export const INSTITUTION_ENTRIES = [
  'offices',
  'courts',
  'transit',
  'logistics',
  'publicServices',
  'publicEmployment',
  'publicServiceProvision',
  'publicGovernance',
] as const satisfies readonly (keyof InstitutionTerms)[];

/**
 * Each present entry by its owner's validator, within the bounds of the policy the town's scale
 * gives (v1's without one); no other keys. Throws `<entry>:<detail>`.
 */
export function assertInstitutionTerms(terms: InstitutionTerms, scale: ScaleTerms = {}): void {
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms)) throw Error('shape');
  for (const key of Object.keys(terms))
    if (!(INSTITUTION_ENTRIES as readonly string[]).includes(key)) throw Error(`unknown:${key}`);
  const entry = <T>(name: string, value: T | undefined, assert: (value: T) => void) => {
    if (value === undefined) return;
    try {
      assert(value);
    } catch (error) {
      throw Error(`${name}:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  entry('offices', terms.offices, (offices) =>
    assertPublicOffices(offices, publicOfficesPolicy(scale.offices)),
  );
  entry('courts', terms.courts, (courts) =>
    assertCourtTerms(courts, townCourtsPolicy(scale.courts)),
  );
  entry('transit', terms.transit, (transit) =>
    assertPublicTransitTerms(transit, publicTransitPolicy(scale.transit)),
  );
  entry('logistics', terms.logistics, assertLogisticsFoundingTerms);
  entry('publicServices', terms.publicServices, assertPublicServicesFoundingTerms);
  entry('publicEmployment', terms.publicEmployment, assertPublicEmploymentFoundingTerms);
  entry('publicServiceProvision', terms.publicServiceProvision, assertPublicServiceProvisionTerms);
  entry('publicGovernance', terms.publicGovernance, assertPublicGovernanceTerms);
}
