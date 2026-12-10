/**
 * `migrant-labor-v1` and `naturalization-v1` (RFC W3 §4 D13).
 *
 * Migrant labour reuses the `visitors-v1` in-town non-resident identity (a boundary wallet, no
 * electorate, no population count) and adds labour-market access: public vacancies, employment
 * contracts, renting and remitting abroad. The potential cohort is definition data (skills, savings,
 * ages, seeded); whether someone comes and stays is decided by a light session reading public facts.
 * Naturalization is a public rule made of observable facts only (continuous days in town, lawful
 * housing, employed days, no arrears); a claimant who meets it is registered by code, and the
 * boundary wallet then becomes a domestic account.
 *
 * Wave 0 freezes the cohort, the access and the conditions with structural validators only.
 */

import { createSeededRandom } from '@aivilization/sim-core';

export const MIGRANT_LABOR_VERSION = 'migrant-labor-v1' as const;
export type MigrantLaborVersion = typeof MIGRANT_LABOR_VERSION;

export type MigrantPotentialCohort = {
  readonly version: typeof MIGRANT_LABOR_VERSION;
  readonly cohortId: string;
  readonly seed: string;
  readonly occupations: readonly string[];
  readonly savingsRange: { readonly minimum: number; readonly maximum: number };
  readonly ageRange: { readonly minimumDays: number; readonly maximumDays: number };
  /** The definition's daily cap on light-session considerations (brain-cost fuse). */
  readonly dailyConsiderationCap: number;
  /** Where an arriving migrant first stands (absent: the town gateway the caller names). */
  readonly arrivalPlaceId?: string;
};

/** The in-town non-resident identity; the boundary wallet is the only money it holds. */
export type MigrantAccess = {
  readonly version: typeof MIGRANT_LABOR_VERSION;
  readonly visitorId: string;
  readonly walletId: string;
  readonly canTakePublicVacancies: true;
  readonly canSignEmployment: true;
  readonly canRent: true;
  readonly canRemitAbroad: true;
  readonly countsInPopulation: false;
  readonly holdsElectorate: false;
};

export const NATURALIZATION_VERSION = 'naturalization-v1' as const;
export type NaturalizationVersion = typeof NATURALIZATION_VERSION;

/** The public rule; every condition must be measurable from committed facts. */
export type NaturalizationConditions = {
  readonly version: typeof NATURALIZATION_VERSION;
  readonly minimumResidentDays: number;
  readonly requiresLawfulHousing: true;
  readonly minimumEmployedDays: number;
  readonly maximumArrearsDays: number;
};

/** A claim with the committed facts it cites; the code checks them, it does not judge them. */
export type NaturalizationClaim = {
  readonly version: typeof NATURALIZATION_VERSION;
  readonly claimId: string;
  readonly applicantId: string;
  readonly residentDays: number;
  readonly lawfulHousing: boolean;
  readonly employedDays: number;
  readonly arrearsDays: number;
  readonly factRefs: readonly string[];
  readonly claimedAt: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-migrant-cohort:<detail>`. */
export function assertMigrantPotentialCohort(cohort: MigrantPotentialCohort): void {
  if (!isRecord(cohort)) throw new Error('invalid-migrant-cohort:shape');
  if (cohort.version !== MIGRANT_LABOR_VERSION) throw new Error('invalid-migrant-cohort:version');
  if (!isName(cohort.cohortId) || !isName(cohort.seed))
    throw new Error('invalid-migrant-cohort:identity');
  if (!isArrayOf<string>(cohort.occupations) || cohort.occupations.length === 0)
    throw new Error('invalid-migrant-cohort:occupations');
  if (!isAmount(cohort.savingsRange.minimum) || !isAmount(cohort.savingsRange.maximum))
    throw new Error('invalid-migrant-cohort:savings');
  if (cohort.savingsRange.maximum < cohort.savingsRange.minimum)
    throw new Error('invalid-migrant-cohort:savings-range');
  if (!isCount(cohort.ageRange.minimumDays) || !isCount(cohort.ageRange.maximumDays))
    throw new Error('invalid-migrant-cohort:ages');
  if (cohort.ageRange.maximumDays < cohort.ageRange.minimumDays)
    throw new Error('invalid-migrant-cohort:age-range');
  if (!isCount(cohort.dailyConsiderationCap) || cohort.dailyConsiderationCap === 0)
    throw new Error('invalid-migrant-cohort:cap');
  if (cohort.arrivalPlaceId !== undefined && !isName(cohort.arrivalPlaceId))
    throw new Error('invalid-migrant-cohort:arrival-place');
}

/** Throws `invalid-migrant-access:<detail>`; a non-resident never counts or votes. */
export function assertMigrantAccess(access: MigrantAccess): void {
  if (!isRecord(access)) throw new Error('invalid-migrant-access:shape');
  if (access.version !== MIGRANT_LABOR_VERSION) throw new Error('invalid-migrant-access:version');
  if (!isName(access.visitorId) || !isName(access.walletId))
    throw new Error('invalid-migrant-access:identity');
  if (
    access.canTakePublicVacancies !== true ||
    access.canSignEmployment !== true ||
    access.canRent !== true ||
    access.canRemitAbroad !== true
  )
    throw new Error('invalid-migrant-access:capability');
  if (access.countsInPopulation !== false || access.holdsElectorate !== false)
    throw new Error('invalid-migrant-access:boundary');
}

/** Throws `invalid-naturalization-conditions:<detail>`. */
export function assertNaturalizationConditions(conditions: NaturalizationConditions): void {
  if (!isRecord(conditions)) throw new Error('invalid-naturalization:shape');
  if (conditions.version !== NATURALIZATION_VERSION)
    throw new Error('invalid-naturalization:version');
  if (!isCount(conditions.minimumResidentDays) || conditions.minimumResidentDays === 0)
    throw new Error('invalid-naturalization:resident-days');
  if (conditions.requiresLawfulHousing !== true) throw new Error('invalid-naturalization:housing');
  if (!isCount(conditions.minimumEmployedDays)) throw new Error('invalid-naturalization:employed');
  if (!isCount(conditions.maximumArrearsDays)) throw new Error('invalid-naturalization:arrears');
}

/** Throws `invalid-naturalization-claim:<detail>`; conditions are public, observable facts. */
export function assertNaturalizationClaim(claim: NaturalizationClaim): void {
  if (!isRecord(claim)) throw new Error('invalid-naturalization-claim:shape');
  if (claim.version !== NATURALIZATION_VERSION)
    throw new Error('invalid-naturalization-claim:version');
  if (!isName(claim.claimId) || !isName(claim.applicantId))
    throw new Error('invalid-naturalization-claim:identity');
  if (!isCount(claim.residentDays) || !isCount(claim.employedDays) || !isCount(claim.arrearsDays))
    throw new Error('invalid-naturalization-claim:days');
  if (typeof claim.lawfulHousing !== 'boolean')
    throw new Error('invalid-naturalization-claim:housing');
  if (
    !isArrayOf<string>(claim.factRefs) ||
    claim.factRefs.length === 0 ||
    !claim.factRefs.every(isName)
  )
    throw new Error('invalid-naturalization-claim:facts');
  if (!isCount(claim.claimedAt)) throw new Error('invalid-naturalization-claim:claimed-at');
}

/** The conditions predicate over a committed claim; materialized as a registration by code. */
export function meetsNaturalizationConditions(
  claim: NaturalizationClaim,
  conditions: NaturalizationConditions,
): boolean {
  return (
    claim.residentDays >= conditions.minimumResidentDays &&
    claim.lawfulHousing === true &&
    claim.employedDays >= conditions.minimumEmployedDays &&
    claim.arrearsDays <= conditions.maximumArrearsDays
  );
}

/** One potential migrant drawn from the cohort: definition data plus a seeded draw, never a pick. */
export type MigrantCandidate = {
  readonly visitorId: string;
  readonly cohortId: string;
  readonly index: number;
  readonly occupation: string;
  readonly savings: number;
  readonly ageDays: number;
  readonly walletId: string;
};

/**
 * The cohort's candidate at one index. The draw depends only on the cohort seed and the index, so a
 * replay and every reader see the same person; the code never decides whether they come.
 */
export function migrantCandidate(cohort: MigrantPotentialCohort, index: number): MigrantCandidate {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error('migrant-candidate:index');
  const rng = createSeededRandom(`${cohort.seed}:${cohort.cohortId}:${index}`);
  const occupation = cohort.occupations[Math.floor(rng.nextFloat() * cohort.occupations.length)]!;
  const savings =
    Math.round(
      (cohort.savingsRange.minimum +
        rng.nextFloat() * (cohort.savingsRange.maximum - cohort.savingsRange.minimum)) *
        100,
    ) / 100;
  const ageDays = Math.floor(
    cohort.ageRange.minimumDays +
      rng.nextFloat() * (cohort.ageRange.maximumDays - cohort.ageRange.minimumDays),
  );
  const visitorId = `${cohort.cohortId}-${String(index + 1).padStart(4, '0')}`;
  return {
    visitorId,
    cohortId: cohort.cohortId,
    index,
    occupation,
    savings,
    ageDays,
    walletId: `wallet:${visitorId}`,
  };
}

/** The candidate a visitor id names, when it is one of the cohort's ids. */
export function migrantCandidateOf(
  cohort: MigrantPotentialCohort,
  visitorId: string,
): MigrantCandidate | undefined {
  const prefix = `${cohort.cohortId}-`;
  if (!visitorId.startsWith(prefix)) return undefined;
  const digits = visitorId.slice(prefix.length);
  if (!/^\d{4,}$/u.test(digits)) return undefined;
  const index = Number(digits) - 1;
  if (index < 0) return undefined;
  const candidate = migrantCandidate(cohort, index);
  return candidate.visitorId === visitorId ? candidate : undefined;
}

export type MigrantConsiderationDecision =
  | { readonly accepted: true; readonly candidate: MigrantCandidate }
  | { readonly accepted: false; readonly reason: string };

/**
 * One light-session consideration. The day's considerations are capped by the definition (the
 * brain-cost fuse); a candidate already in town or already considered today is refused. Whether the
 * candidate comes is the session's answer, carried by the caller, never computed here.
 */
export function decideMigrantConsideration(input: {
  readonly cohort: MigrantPotentialCohort;
  readonly visitorId: string;
  readonly consideredToday: readonly string[];
  readonly inTown: boolean;
}): MigrantConsiderationDecision {
  const candidate = migrantCandidateOf(input.cohort, input.visitorId);
  if (candidate === undefined) return { accepted: false, reason: 'migrant:unknown-candidate' };
  if (input.inTown) return { accepted: false, reason: 'migrant:already-in-town' };
  if (input.consideredToday.includes(input.visitorId))
    return { accepted: false, reason: 'migrant:already-considered-today' };
  if (input.consideredToday.length >= input.cohort.dailyConsiderationCap)
    return { accepted: false, reason: 'migrant:daily-consideration-cap' };
  return { accepted: true, candidate };
}

/** The access a migrant who came holds: labour market, renting and remitting; no vote, no count. */
export function migrantAccessFor(candidate: MigrantCandidate): MigrantAccess {
  const access: MigrantAccess = {
    version: MIGRANT_LABOR_VERSION,
    visitorId: candidate.visitorId,
    walletId: candidate.walletId,
    canTakePublicVacancies: true,
    canSignEmployment: true,
    canRent: true,
    canRemitAbroad: true,
    countsInPopulation: false,
    holdsElectorate: false,
  };
  assertMigrantAccess(access);
  return access;
}
