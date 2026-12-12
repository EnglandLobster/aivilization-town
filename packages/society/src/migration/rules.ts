/**
 * `inter-town-migration-v1` pure rules (W5 block Ⅱ, RFC W5 D6, D9, D10, CV4). No clock, no state:
 * every input is a number or a list the caller read from committed facts.
 *
 * - `decideDeparture`: who may leave, in a fixed order of named refusals. The rule never weighs
 *   why someone leaves or where they go; it only checks the physical and legal facts (at the
 *   passenger station, not held by a court or an insolvency stay, no minor ward, no office or
 *   officer grant held, a line to the destination, enough cash for the fare and what they carry).
 * - `migrationJourneyTimes`: the next passenger departure and the arrival instant on the line.
 * - `portableDigest`: the digest of what a person carries; equal at departure and arrival (CV4).
 * - `decideInterTownArrival`: the destination's publicly voted limit decides; a person coming
 *   home is always admitted.
 * - `civPopulationFailures` / `journeyCashFailures`: the CV4 checks, numbers in, named failures out.
 */
import { roundCents } from '@aivilization/economy';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { CivConservationFailure } from '@aivilization/economy';
import type {
  MigrationJourney,
  MigrationMode,
  MigrationRefusalReason,
  PortableQualifications,
} from './contracts';

export type DepartureFacts = {
  /** Present in this town now (not travelling, not departed). */
  readonly present: boolean;
  /** Here on a sojourn: they leave only by `migrate.return`. */
  readonly sojourning: boolean;
  readonly legalHold: boolean;
  /** Minor wards whose statutory guardian they are. */
  readonly dependentIds: readonly string[];
  /** Public seats and active officer grants they hold. */
  readonly officesHeld: readonly string[];
  readonly atStation: boolean;
  readonly routeKnown: boolean;
  readonly mode: MigrationMode;
  readonly cashCents: number;
  readonly fareCents: number;
  readonly balanceCents: number;
};

export type DepartureDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: MigrationRefusalReason };

/** The order is fixed: the first rule that fails names the refusal. */
export function decideDeparture(facts: DepartureFacts): DepartureDecision {
  const refuse = (reason: MigrationRefusalReason): DepartureDecision => ({ ok: false, reason });
  if (!facts.present) return refuse('migration:in-journey');
  if (facts.sojourning) return refuse('migration:sojourning');
  if (facts.legalHold) return refuse('migration:legal-hold');
  if (facts.dependentIds.length > 0) return refuse('migration:dependents');
  if (facts.officesHeld.length > 0) return refuse('migration:office-held');
  if (!facts.atStation) return refuse('migration:not-at-station');
  if (!facts.routeKnown) return refuse('migration:no-route');
  if (
    !Number.isSafeInteger(facts.cashCents) ||
    facts.cashCents < 0 ||
    !Number.isSafeInteger(facts.fareCents) ||
    facts.fareCents < 0
  )
    return refuse('migration:invalid-request');
  if (facts.cashCents + facts.fareCents > facts.balanceCents) return refuse('migration:fare-short');
  return { ok: true };
}

/** The fare to the outside carrier: cents per km × km, rounded to the cent (half to even). */
export function migrationFareCents(distanceKm: number, farePerKm: number): number {
  return roundCents(distanceKm * farePerKm);
}

/**
 * The first departure at or after `now` (departures are minutes after midnight, ascending) and the
 * arrival after `distanceKm / speedKmPerHour`. A departure is never before `now`, so the latency is
 * at least the travel time and CF1 holds for every journey.
 */
export function migrationJourneyTimes(input: {
  readonly now: number;
  readonly startsAt: number;
  readonly dayLengthMs: number;
  readonly departures: readonly number[];
  readonly distanceKm: number;
  readonly speedKmPerHour: number;
}): { readonly departsAt: number; readonly arrivesAt: number } {
  const { now, startsAt, dayLengthMs, departures } = input;
  if (departures.length === 0) throw new Error('migration-no-departures');
  const minuteMs = dayLengthMs / 1440;
  const dayStart = startsAt + Math.floor((now - startsAt) / dayLengthMs) * dayLengthMs;
  let departsAt: number | undefined;
  for (let day = 0; day < 2 && departsAt === undefined; day += 1)
    for (const minute of departures) {
      const at = dayStart + day * dayLengthMs + Math.round(minute * minuteMs);
      if (at >= now) {
        departsAt = at;
        break;
      }
    }
  const travelMs = Math.ceil((input.distanceKm / input.speedKmPerHour) * 3_600_000);
  return { departsAt: departsAt!, arrivesAt: departsAt! + travelMs };
}

/** The portable bundle's digest: the same bundle gives the same digest in every town. */
export function portableDigest(portable: PortableQualifications): string {
  return canonicalJsonDigest(portable);
}

export type ArrivalFacts = {
  /** The traveller is coming back to the town they are registered in. */
  readonly comingHome: boolean;
  /** The traveller already has a record here (a home or an earlier stay). */
  readonly hasRecord: boolean;
  /** People present here now. */
  readonly population: number;
  /** Inter-town arrivals already admitted in the current interval. */
  readonly arrivalsThisInterval: number;
  /** The voted `set-immigration` limits, or the founding ones; absent: no limit was ever set. */
  readonly limits?: { readonly maxArrivalsPerInterval: number; readonly maxPopulation: number };
  /** Dwellings a newcomer could take now. */
  readonly vacantDwellings: number;
};

export type ArrivalDecision =
  | { readonly admitted: true }
  | { readonly admitted: false; readonly reason: MigrationRefusalReason };

/** The destination's public limit decides; coming home is never refused. */
export function decideInterTownArrival(facts: ArrivalFacts): ArrivalDecision {
  if (facts.comingHome) return { admitted: true };
  const limits = facts.limits;
  if (
    limits !== undefined &&
    (facts.arrivalsThisInterval >= limits.maxArrivalsPerInterval ||
      facts.population + 1 > limits.maxPopulation)
  )
    return { admitted: false, reason: 'migration:quota-full' };
  if (!facts.hasRecord && facts.vacantDwellings < 1)
    return { admitted: false, reason: 'migration:no-dwelling' };
  return { admitted: true };
}

/** The return journey a refused arrival sends home: same cash, same bundle, no second fare. */
export function returnJourneyOf(
  journey: MigrationJourney,
  times: { readonly departsAt: number; readonly arrivesAt: number },
): MigrationJourney {
  return {
    ...journey,
    journeyId: `${journey.journeyId}:return`,
    fromTown: journey.toTown,
    toTown: journey.fromTown,
    returning: true,
    fareCents: 0,
    departsAt: times.departsAt,
    arrivesAt: times.arrivesAt,
  };
}

/**
 * CV4, people: each actor is present in at most one town; an actor in journey is present nowhere;
 * and when an expected total is given, present plus in journey equals it.
 */
export function civPopulationFailures(input: {
  readonly towns: readonly { readonly townId: string; readonly present: readonly string[] }[];
  readonly inJourney: readonly string[];
  readonly expectedTotal?: number;
}): CivConservationFailure[] {
  const failures: CivConservationFailure[] = [];
  const where = new Map<string, string>();
  for (const town of input.towns)
    for (const actorId of town.present) {
      const seen = where.get(actorId);
      if (seen !== undefined)
        failures.push({
          invariant: 'CV4',
          detail: `present-twice:${actorId}:${seen}:${town.townId}`,
        });
      else where.set(actorId, town.townId);
    }
  const travelling = new Set<string>();
  for (const actorId of input.inJourney) {
    if (travelling.has(actorId))
      failures.push({ invariant: 'CV4', detail: `journey-twice:${actorId}` });
    travelling.add(actorId);
    const town = where.get(actorId);
    if (town !== undefined)
      failures.push({ invariant: 'CV4', detail: `travelling-and-present:${actorId}:${town}` });
  }
  if (input.expectedTotal !== undefined) {
    const total = where.size + travelling.size;
    if (total !== input.expectedTotal)
      failures.push({ invariant: 'CV4', detail: `population:${total}!=${input.expectedTotal}` });
  }
  return failures;
}

/**
 * CV4, money and bundle: each journey's departure cash is credited exactly once on arrival (or on
 * the return home), and the bundle digest is the same at both ends.
 */
export function journeyCashFailures(input: {
  readonly departures: readonly {
    readonly journeyId: string;
    readonly cashCents: number;
    readonly portableDigest: string;
  }[];
  readonly credits: readonly {
    readonly journeyId: string;
    readonly cashCents: number;
    readonly portableDigest: string;
  }[];
}): CivConservationFailure[] {
  const failures: CivConservationFailure[] = [];
  const open = new Map(input.departures.map((entry) => [entry.journeyId, entry]));
  for (const credit of input.credits) {
    // A return journey settles the outbound journey it reverses.
    const outbound = credit.journeyId.replace(/:return$/u, '');
    const departure = open.get(outbound);
    if (departure === undefined) {
      failures.push({ invariant: 'CV4', detail: `credit-without-departure:${credit.journeyId}` });
      continue;
    }
    open.delete(outbound);
    if (departure.cashCents !== credit.cashCents)
      failures.push({
        invariant: 'CV4',
        detail: `cash:${outbound}:${departure.cashCents}!=${credit.cashCents}`,
      });
    if (departure.portableDigest !== credit.portableDigest)
      failures.push({ invariant: 'CV4', detail: `bundle:${outbound}` });
  }
  return failures;
}
