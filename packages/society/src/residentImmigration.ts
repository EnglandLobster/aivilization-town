/**
 * Arrival of new residents (resident-immigration-v1): physics, not judgement. Once per interval
 * (a simulated day) the town admits
 *
 *   min(maxArrivalsPerInterval, vacant dwellings a newcomer can occupy, maxPopulation - population)
 *
 * newcomers. Nothing about the town is scored or weighed. A dwelling a newcomer can occupy is a
 * registered-residence slot in a residential place that needs nobody's permission (no building, or
 * a building its controller opened to anyone) and also has physical room for one more body; the world computes those
 * facts. Each newcomer takes a slot in the place with the most vacant slots (ties by place ID), so
 * arrivals fill districts evenly. The parameters live in world state, in this one record, so a
 * public enactment could change them later.
 */
export const RESIDENT_IMMIGRATION_VERSION = 'resident-immigration-v1';
export type ResidentImmigrationPolicy = {
  readonly version: typeof RESIDENT_IMMIGRATION_VERSION;
  /** Evaluation boundary: every multiple of this simulated interval after enabling. */
  readonly intervalMs: number;
  readonly maxArrivalsPerInterval: number;
  /** Hard cap on residents, the model-cost guard. */
  readonly maxPopulation: number;
};
/** A residential place and how many newcomers it can take now. */
export type DwellingVacancy = { readonly locationId: string; readonly vacant: number };
export type ResidentArrivalDecision = {
  readonly population: number;
  /** Total vacant slots a newcomer could occupy. */
  readonly vacancy: number;
  readonly arrivals: number;
  /** Which of the three limits set `arrivals` (the first that binds, in this order). */
  readonly limitedBy: 'max-arrivals' | 'vacancy' | 'max-population';
  /** Residence of each arrival, in arrival order. */
  readonly placements: readonly string[];
};

export function assertResidentImmigrationPolicy(p: ResidentImmigrationPolicy): void {
  if (
    p === null ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 4 ||
    p.version !== RESIDENT_IMMIGRATION_VERSION ||
    !Number.isSafeInteger(p.intervalMs) ||
    p.intervalMs < 60_000 ||
    !Number.isSafeInteger(p.maxArrivalsPerInterval) ||
    p.maxArrivalsPerInterval < 0 ||
    !Number.isSafeInteger(p.maxPopulation) ||
    p.maxPopulation < 1 ||
    p.maxPopulation > 9_999
  )
    throw Error('invalid-resident-immigration-policy');
}

/**
 * The two limits a public decision may change (public-offices-v1 `set-immigration`); the interval
 * and the founding hard cap (`maxPopulation` of the founding policy) never change.
 */
export type ResidentImmigrationLimits = Pick<
  ResidentImmigrationPolicy,
  'maxArrivalsPerInterval' | 'maxPopulation'
>;
/** Integers; the ceiling at least 1, and neither above the hard cap fixed at founding. */
export function assertResidentImmigrationLimits(
  limits: ResidentImmigrationLimits,
  founding: ResidentImmigrationPolicy,
): void {
  assertResidentImmigrationPolicy(founding);
  const cap = founding.maxPopulation;
  if (
    limits === null ||
    typeof limits !== 'object' ||
    Object.keys(limits).length !== 2 ||
    !Number.isSafeInteger(limits.maxArrivalsPerInterval) ||
    limits.maxArrivalsPerInterval < 0 ||
    limits.maxArrivalsPerInterval > cap ||
    !Number.isSafeInteger(limits.maxPopulation) ||
    limits.maxPopulation < 1 ||
    limits.maxPopulation > cap
  )
    throw Error('invalid-resident-immigration-limits');
}
/** The policy the next evaluation uses: the founding policy with any publicly set limits. */
export function residentImmigrationPolicyWithLimits(
  founding: ResidentImmigrationPolicy,
  limits: ResidentImmigrationLimits | undefined,
): ResidentImmigrationPolicy {
  if (!limits) return founding;
  assertResidentImmigrationLimits(limits, founding);
  return {
    ...founding,
    maxArrivalsPerInterval: limits.maxArrivalsPerInterval,
    maxPopulation: limits.maxPopulation,
  };
}

export function decideResidentArrivals(
  policy: ResidentImmigrationPolicy,
  facts: { readonly population: number; readonly dwellings: readonly DwellingVacancy[] },
): ResidentArrivalDecision {
  assertResidentImmigrationPolicy(policy);
  if (!Number.isSafeInteger(facts.population) || facts.population < 0)
    throw Error('invalid-resident-arrival-facts');
  const slots = facts.dwellings
    .filter((d) => {
      if (!Number.isSafeInteger(d.vacant) || d.vacant < 0) throw Error('invalid-dwelling-vacancy');
      return d.vacant > 0;
    })
    .map((d) => ({ ...d }));
  const vacancy = slots.reduce((sum, d) => sum + d.vacant, 0);
  const room = Math.max(0, policy.maxPopulation - facts.population);
  const arrivals = Math.min(policy.maxArrivalsPerInterval, vacancy, room);
  const limitedBy =
    arrivals === policy.maxArrivalsPerInterval
      ? 'max-arrivals'
      : arrivals === vacancy
        ? 'vacancy'
        : 'max-population';
  const placements: string[] = [];
  for (let i = 0; i < arrivals; i++) {
    let best = slots[0]!;
    for (const d of slots)
      if (d.vacant > best.vacant || (d.vacant === best.vacant && d.locationId < best.locationId))
        best = d;
    placements.push(best.locationId);
    best.vacant -= 1;
  }
  return { population: facts.population, vacancy, arrivals, limitedBy, placements };
}
