/**
 * A town's occupations: the jobs its founding public institutions know by name, with each one's
 * pay and qualification. The catalog is data the town supplies (a village and a city list
 * different jobs); society code receives it as an argument and never names an occupation itself.
 * Resident-founded firms name their positions freely and are independent of it.
 */

/** How an occupation's public wage moves: with prices only, or also with the qualified population. */
import { refusal, RefusedError } from '@aivilization/sim-core';
export type WageRegime = 'static' | 'dynamic';

/** One rung of an optional job ladder: requirements every occupation of that tier shares. */
export type JobTierConfig = {
  readonly tier: number;
  readonly tierName: string;
  readonly minResidentialTier: number;
  readonly minEducationScore: number;
  readonly prerequisiteCommodity: string | null;
  readonly source: string;
};

export type OccupationConfig = {
  readonly name: string;
  /** The occupation's rank; with a ladder, the rung whose requirements it also carries. */
  readonly jobTier: number;
  readonly minResidentialTier: number;
  readonly educationFloor: number;
  /** Share (0, 1] of the population whose score qualifies; sets the dynamic knowledge threshold. */
  readonly eligibilityShare: number;
  readonly baseWage: number;
  readonly wageRegime: WageRegime;
  readonly source: string;
};

export type OccupationCatalog = {
  readonly occupations: readonly OccupationConfig[];
  /**
   * Optional. When present, every occupation's tier is a rung here and carries that rung's
   * housing, education and prerequisite-good requirements; a town without one has none of them.
   */
  readonly jobLadder?: readonly JobTierConfig[];
};

/** The requirements an occupation carries: its own, raised to those of its ladder rung if any. */
export type OccupationRequirements = {
  readonly minimumResidentialTier: number;
  readonly educationFloor: number;
  readonly prerequisiteCommodity: string | null;
};

const MAX_RESIDENTIAL_TIER = 32;
const MAX_EDUCATION_SCORE = 1_000_000;
const isArray = (v: unknown): boolean => Array.isArray(v);
const text = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;
const integer = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): boolean =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const range = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const exact = (v: unknown, required: readonly string[], optional: readonly string[] = []) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  required.every((k) => Object.hasOwn(v, k)) &&
  Object.keys(v).every((k) => required.includes(k) || optional.includes(k));

/** Shape, ranges and references within the catalog. Goods are not known here, so not checked. */
export function assertOccupationCatalog(catalog: OccupationCatalog): void {
  if (
    !exact(catalog, ['occupations'], ['jobLadder']) ||
    !isArray(catalog.occupations) ||
    (catalog.jobLadder !== undefined && !isArray(catalog.jobLadder))
  )
    throw Error('invalid-occupation-catalog');
  const ladder = catalog.jobLadder;
  if (ladder) {
    for (const rung of ladder)
      if (
        !exact(rung, [
          'tier',
          'tierName',
          'minResidentialTier',
          'minEducationScore',
          'prerequisiteCommodity',
          'source',
        ]) ||
        !integer(rung.tier, 1) ||
        !text(rung.tierName) ||
        !integer(rung.minResidentialTier, 1, MAX_RESIDENTIAL_TIER) ||
        !range(rung.minEducationScore, 0, MAX_EDUCATION_SCORE) ||
        (rung.prerequisiteCommodity !== null && !text(rung.prerequisiteCommodity)) ||
        typeof rung.source !== 'string'
      )
        throw Error('invalid-job-tier');
    if (new Set(ladder.map((rung) => rung.tier)).size !== ladder.length)
      throw Error('duplicate-job-tier');
  }
  for (const o of catalog.occupations)
    if (
      !exact(o, [
        'name',
        'jobTier',
        'minResidentialTier',
        'educationFloor',
        'eligibilityShare',
        'baseWage',
        'wageRegime',
        'source',
      ]) ||
      !text(o.name) ||
      !integer(o.jobTier, 1) ||
      !integer(o.minResidentialTier, 1, MAX_RESIDENTIAL_TIER) ||
      !range(o.educationFloor, 0, MAX_EDUCATION_SCORE) ||
      !range(o.eligibilityShare, 0, 1) ||
      o.eligibilityShare === 0 ||
      !range(o.baseWage, 0, Number.MAX_VALUE) ||
      (o.wageRegime !== 'static' && o.wageRegime !== 'dynamic') ||
      typeof o.source !== 'string' ||
      (ladder !== undefined && !ladder.some((rung) => rung.tier === o.jobTier))
    )
      throw Error('invalid-occupation');
  if (new Set(catalog.occupations.map((o) => o.name)).size !== catalog.occupations.length)
    throw Error('duplicate-occupation');
}

/** The occupations the town's founding public institutions (employment, labor, services) know. */
export function initialOccupationNames(catalog: OccupationCatalog): readonly string[] {
  return catalog.occupations.map((occupation) => occupation.name);
}

export function resolveOccupation(input: {
  readonly occupationName: string;
  readonly catalog: OccupationCatalog;
}): OccupationConfig {
  const occupation = input.catalog.occupations.find(
    (candidate) => candidate.name === input.occupationName,
  );
  if (occupation === undefined) {
    throw new RefusedError(refusal('unknown-occupation'));
  }

  return occupation;
}

/** A rung of the town's ladder; a town without a ladder has no tiers to resolve. */
export function resolveJobTier(input: {
  readonly jobTier: number;
  readonly catalog: OccupationCatalog;
}): JobTierConfig {
  if (input.catalog.jobLadder === undefined)
    throw new Error('occupation catalog has no job ladder');
  const jobTier = input.catalog.jobLadder.find((candidate) => candidate.tier === input.jobTier);
  if (jobTier === undefined) {
    throw new Error(`unknown job tier ${input.jobTier}`);
  }

  return jobTier;
}

export function occupationRequirements(
  occupation: OccupationConfig,
  catalog: OccupationCatalog,
): OccupationRequirements {
  if (catalog.jobLadder === undefined)
    return {
      minimumResidentialTier: occupation.minResidentialTier,
      educationFloor: occupation.educationFloor,
      prerequisiteCommodity: null,
    };
  const rung = resolveJobTier({ jobTier: occupation.jobTier, catalog });
  return {
    minimumResidentialTier: Math.max(occupation.minResidentialTier, rung.minResidentialTier),
    educationFloor: Math.max(occupation.educationFloor, rung.minEducationScore),
    prerequisiteCommodity: rung.prerequisiteCommodity,
  };
}
