/**
 * Population and labour-statistics filtering for the "non-resident in town" identity (Track V,
 * RFC §4 D10, core invariant 10).
 *
 * A visitor is outside the population, the labour statistics and the electorate. This module owns
 * the pure predicate; the world and the observation side only pass the facts. Minors and wards are
 * excluded from the electorate by the governance eligibility rule, not here: this module is about
 * residents versus non-residents only.
 */

export type PopulationCandidate = {
  readonly residentId: string;
  /** True for a visitor/non-resident; absent means an ordinary resident. */
  readonly visitor?: boolean;
  /** Age in simulation days when known; `undefined` leaves age rules to their owner. */
  readonly ageDays?: number;
};

/** True when the candidate is counted in population and labour statistics. */
export function isStatisticalResident(candidate: PopulationCandidate): boolean {
  return candidate.visitor !== true;
}

/** The resident ids counted in population statistics, ascending. */
export function statisticalResidents(people: readonly PopulationCandidate[]): readonly string[] {
  return people
    .filter(isStatisticalResident)
    .map((person) => person.residentId)
    .sort((left, right) => left.localeCompare(right));
}

/** The resident ids counted in labour statistics at or above the adult age, ascending. */
export function labourForceResidents(
  people: readonly PopulationCandidate[],
  adultAgeDays: number,
): readonly string[] {
  if (!Number.isFinite(adultAgeDays) || adultAgeDays < 0) throw new Error('invalid-adult-age-days');
  return people
    .filter(
      (person) =>
        isStatisticalResident(person) &&
        person.ageDays !== undefined &&
        person.ageDays >= adultAgeDays,
    )
    .map((person) => person.residentId)
    .sort((left, right) => left.localeCompare(right));
}

/** True when the id names a visitor in the candidate list. */
export function isVisitorId(people: readonly PopulationCandidate[], residentId: string): boolean {
  return people.some((person) => person.residentId === residentId && person.visitor === true);
}
