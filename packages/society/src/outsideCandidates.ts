/**
 * People outside the town who might move here (`outside-candidates-v1`). The definition says what
 * kind of people live out there (names, trades, savings, ages); each candidate is one seeded draw
 * from it, the same person for every reader and every replay. Whether they come is their own answer:
 * nothing here decides it.
 */
import { createSeededRandom } from '@aivilization/sim-core';

export const OUTSIDE_CANDIDATES_VERSION = 'outside-candidates-v1' as const;

export type OutsideCandidatesTerms = {
  readonly version: typeof OUTSIDE_CANDIDATES_VERSION;
  /** A candidate's resident ID is `<idPrefix>-<serial>`, serials from 1. */
  readonly idPrefix: string;
  readonly seed: string;
  readonly surnames: readonly string[];
  readonly givenNames: readonly string[];
  /** What they have worked as, and the trade that is practice in. */
  readonly occupations: readonly { readonly name: string; readonly trade: string }[];
  /** Cents. */
  readonly savingsRange: { readonly minimum: number; readonly maximum: number };
  readonly ageRange: { readonly minimumDays: number; readonly maximumDays: number };
  readonly educationRange: { readonly minimum: number; readonly maximum: number };
  /** How many people a day hear of the town and think about coming. */
  readonly perDay: number;
  /** From this hour of the day on: whoever comes arrives by day. */
  readonly askedFromHour: number;
  /** Where somebody who comes first stands. */
  readonly arrivalPlaceId: string;
};

export type OutsideCandidate = {
  readonly id: string;
  readonly displayName: string;
  readonly occupation: string;
  readonly trade: string;
  readonly savings: number;
  readonly ageDays: number;
  readonly educationScore: number;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;
const isRange = (minimum: number, maximum: number): boolean =>
  Number.isSafeInteger(minimum) &&
  Number.isSafeInteger(maximum) &&
  minimum >= 0 &&
  maximum >= minimum;

/** Throws `invalid-outside-candidates:<detail>`. */
export function assertOutsideCandidatesTerms(terms: OutsideCandidatesTerms): void {
  const require = (ok: boolean, detail: string) => {
    if (!ok) throw new Error(`invalid-outside-candidates:${detail}`);
  };
  require(terms.version === OUTSIDE_CANDIDATES_VERSION, 'version');
  require(isName(terms.idPrefix) && isName(terms.seed), 'identity');
  for (const key of ['surnames', 'givenNames'] as const)
    require(terms[key].length > 0 && terms[key].every(isName), key);
  require(terms.occupations.length > 0 &&
    terms.occupations.every((one) => isName(one.name) && isName(one.trade)), 'occupations');
  require(isRange(terms.savingsRange.minimum, terms.savingsRange.maximum), 'savings');
  require(isRange(terms.ageRange.minimumDays, terms.ageRange.maximumDays), 'ages');
  require(isRange(terms.educationRange.minimum, terms.educationRange.maximum), 'education');
  require(Number.isSafeInteger(terms.perDay) && terms.perDay > 0, 'per-day');
  require(Number.isSafeInteger(terms.askedFromHour) &&
    terms.askedFromHour >= 0 &&
    terms.askedFromHour < 24, 'hour');
  require(isName(terms.arrivalPlaceId), 'arrival-place');
}

export const outsideCandidateId = (terms: OutsideCandidatesTerms, serial: number): string =>
  `${terms.idPrefix}-${String(serial).padStart(4, '0')}`;

/** The candidate with this serial (from 1); `taken` names already borne in town are not drawn. */
export function outsideCandidate(
  terms: OutsideCandidatesTerms,
  serial: number,
  taken: ReadonlySet<string> = new Set(),
): OutsideCandidate {
  if (!Number.isSafeInteger(serial) || serial < 1) throw new Error('outside-candidate:serial');
  const rng = createSeededRandom(`${terms.seed}:${serial}`);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng.nextFloat() * list.length)]!;
  const within = (minimum: number, maximum: number) =>
    minimum + Math.floor(rng.nextFloat() * (maximum - minimum + 1));
  const occupation = pick(terms.occupations);
  const savings = within(terms.savingsRange.minimum, terms.savingsRange.maximum);
  const ageDays = within(terms.ageRange.minimumDays, terms.ageRange.maximumDays);
  const educationScore = within(terms.educationRange.minimum, terms.educationRange.maximum);
  let displayName = pick(terms.surnames) + pick(terms.givenNames);
  for (let tries = 0; taken.has(displayName) && tries < 100; tries += 1)
    displayName = pick(terms.surnames) + pick(terms.givenNames);
  return {
    id: outsideCandidateId(terms, serial),
    displayName,
    occupation: occupation.name,
    trade: occupation.trade,
    savings,
    ageDays,
    educationScore,
  };
}

/** The serials of the people who think about coming on a day of the town (days from 0). */
export function candidateSerialsOfDay(terms: OutsideCandidatesTerms, day: number): number[] {
  return Array.from({ length: terms.perDay }, (_, index) => day * terms.perDay + index + 1);
}
