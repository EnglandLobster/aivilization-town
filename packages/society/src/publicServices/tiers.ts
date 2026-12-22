/**
 * `tiered-public-services-v1`: the decisions of tiered care and schooling (W4 block Ⅱ, RFC D11).
 *
 * Pure functions. A care service needs three things at once: a free seat at a facility of the tier
 * (its beds), a qualified staff member on shift there (present at the place, in one of the tier's
 * occupations) and the tier's consumables in real stock. An admission above the entry tier needs a
 * referral fact from the tier below, or an objective emergency (health under the threshold). A
 * school level needs a seat and, above the entry level, the completion fact of the level below; it
 * completes once its programme days have passed. Fees are public parameters; nothing is created:
 * the consumables come out of a named holder's stock and the fee out of the payer's cash.
 */
import { roundCents, refusal } from '@aivilization/sim-core';
import type {
  PublicServiceTier,
  SchoolEnrollment,
  ServiceEpisode,
  TieredPublicServicesTerms,
} from './contracts';
import { TIERED_PUBLIC_SERVICES_VERSION } from './contracts';

export type ServiceDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): ServiceDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): ServiceDecision<T> => ({ accepted: false, reason });

/** One referral fact: from the tier that issued it to the tier it admits to. */
export type ServiceReferral = {
  readonly referralId: string;
  readonly residentId: string;
  readonly fromTierId: string;
  readonly toTierId: string;
  readonly issuedBy: string;
  readonly placeId: string;
  readonly issuedAt: number;
  readonly usedBy?: string;
};

/** The staff member as the committed state shows them now. */
export type ServiceStaffReading = {
  readonly staffId: string;
  readonly occupation: string | null;
  readonly placeId: string | null;
};

export function serviceTier(
  terms: TieredPublicServicesTerms,
  tierId: string,
): PublicServiceTier | undefined {
  return terms.tiers.find((tier) => tier.tierId === tierId);
}

/** The tiers whose facilities a place type hosts, lowest level first. */
export function tiersAtPlaceType(
  terms: TieredPublicServicesTerms,
  placeType: string,
): readonly PublicServiceTier[] {
  return terms.tiers
    .filter((tier) => tier.placeTypes.includes(placeType))
    .sort((a, b) => a.level - b.level || a.tierId.localeCompare(b.tierId, 'en'));
}

/** Staff on shift: present at the facility now and in one of the tier's occupations. */
export function staffOnShift(
  tier: PublicServiceTier,
  staff: ServiceStaffReading,
  placeId: string,
): boolean {
  return (
    staff.placeId === placeId &&
    staff.occupation !== null &&
    tier.staffOccupations.includes(staff.occupation)
  );
}

/** The seats a facility of the tier has: the tier's own number, else the place's capacity. */
export function facilitySeats(tier: PublicServiceTier, placeCapacity: number | undefined): number {
  return tier.seats ?? Math.max(0, Math.floor(placeCapacity ?? 0));
}

/** Every consumable line the tier needs is in the holder's stock. */
export function consumablesAvailable(
  tier: PublicServiceTier,
  stock: Readonly<Record<string, number>>,
): boolean {
  return Object.entries(tier.consumables).every(
    ([good, quantity]) => (stock[good] ?? 0) + 1e-9 >= quantity,
  );
}

/** A referral: qualified staff on shift at a facility of the issuing tier, the patient present. */
export function decideServiceReferral(input: {
  readonly terms: TieredPublicServicesTerms;
  readonly referralId: string;
  readonly residentId: string;
  readonly toTierId: string;
  readonly placeId: string;
  readonly placeType: string | undefined;
  readonly staff: ServiceStaffReading;
  readonly patientPlaceId: string | null;
  readonly at: number;
}): ServiceDecision<ServiceReferral> {
  const to = serviceTier(input.terms, input.toTierId);
  if (to === undefined || to.line !== 'care') return refuse('service:unknown-tier');
  const fromTierId = to.referralFromTierId;
  const from = fromTierId === undefined ? undefined : serviceTier(input.terms, fromTierId);
  if (from === undefined) return refuse('service:unknown-tier');
  if (input.placeType === undefined || !from.placeTypes.includes(input.placeType))
    return refuse('service:wrong-place');
  if (input.staff.placeId !== input.placeId) return refuse('service:no-staff-on-shift');
  if (!staffOnShift(from, input.staff, input.placeId)) return refuse('service:not-qualified-staff');
  if (input.patientPlaceId !== input.placeId) return refuse(refusal('service:patient-not-present'));
  return accept({
    referralId: input.referralId,
    residentId: input.residentId,
    fromTierId: from.tierId,
    toTierId: to.tierId,
    issuedBy: input.staff.staffId,
    placeId: input.placeId,
    issuedAt: input.at,
  });
}

/** An admission: seat, staff on shift, consumables and fee at once; referral or emergency. */
export function decideServiceAdmission(input: {
  readonly terms: TieredPublicServicesTerms;
  readonly episodeId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly placeId: string;
  readonly placeType: string | undefined;
  readonly staff: ServiceStaffReading;
  readonly patientPlaceId: string | null;
  readonly patientHealth: number;
  readonly patientCash: number;
  readonly referral: ServiceReferral | undefined;
  readonly openEpisodesOfResident: number;
  readonly seatsTaken: number;
  readonly seats: number;
  readonly consumableStock: Readonly<Record<string, number>>;
  readonly at: number;
}): ServiceDecision<{ readonly episode: ServiceEpisode; readonly fee: number }> {
  const tier = serviceTier(input.terms, input.tierId);
  if (tier === undefined || tier.line !== 'care') return refuse('service:unknown-tier');
  if (input.placeType === undefined || !tier.placeTypes.includes(input.placeType))
    return refuse('service:wrong-place');
  if (input.openEpisodesOfResident > 0) return refuse('service:already-admitted');
  const emergency = input.patientHealth < input.terms.emergencyHealthThreshold;
  let referralFactId: string | undefined;
  if (tier.referralFromTierId !== undefined && !emergency) {
    const referral = input.referral;
    if (
      referral === undefined ||
      referral.residentId !== input.residentId ||
      referral.toTierId !== tier.tierId
    )
      return refuse('service:no-referral');
    if (referral.usedBy !== undefined) return refuse('service:referral-used');
    referralFactId = referral.referralId;
  }
  if (input.patientPlaceId !== input.placeId) return refuse(refusal('service:patient-not-present'));
  if (input.seatsTaken >= input.seats) return refuse('service:no-seat');
  if (input.staff.placeId !== input.placeId) return refuse('service:no-staff-on-shift');
  if (!staffOnShift(tier, input.staff, input.placeId)) return refuse('service:not-qualified-staff');
  if (!consumablesAvailable(tier, input.consumableStock)) return refuse('service:no-consumables');
  if (input.patientCash < roundCents(tier.feePerService))
    return refuse(refusal('service:cannot-pay'));
  return accept({
    episode: {
      version: TIERED_PUBLIC_SERVICES_VERSION,
      episodeId: input.episodeId,
      residentId: input.residentId,
      tierId: tier.tierId,
      ...(referralFactId === undefined ? {} : { referralFactId }),
      ...(tier.referralFromTierId !== undefined && emergency && input.referral === undefined
        ? { emergency: true as const }
        : {}),
      admittedAt: input.at,
    },
    fee: roundCents(tier.feePerService),
  });
}

/** A discharge: qualified staff of the episode's tier on shift where the patient was admitted. */
export function decideServiceDischarge(input: {
  readonly terms: TieredPublicServicesTerms;
  readonly episode: ServiceEpisode | undefined;
  readonly episodePlaceId: string | undefined;
  readonly staff: ServiceStaffReading;
}): ServiceDecision<ServiceEpisode> {
  const episode = input.episode;
  if (episode === undefined || episode.dischargedAt !== undefined || !input.episodePlaceId)
    return refuse('service:not-admitted');
  const tier = serviceTier(input.terms, episode.tierId);
  if (tier === undefined) return refuse('service:unknown-tier');
  if (input.staff.placeId !== input.episodePlaceId) return refuse('service:no-staff-on-shift');
  if (!staffOnShift(tier, input.staff, input.episodePlaceId))
    return refuse('service:not-qualified-staff');
  return accept(episode);
}

/** An enrolment: seat at a facility of the tier and, above the entry level, the prior completion. */
export function decideSchoolEnrollment(input: {
  readonly terms: TieredPublicServicesTerms;
  readonly enrollmentId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly placeType: string | undefined;
  readonly completedTierFacts: Readonly<Record<string, string>>;
  readonly openEnrollmentsOfResident: readonly SchoolEnrollment[];
  readonly seatsTaken: number;
  readonly seats: number;
  readonly cash: number;
  readonly at: number;
}): ServiceDecision<{ readonly enrollment: SchoolEnrollment; readonly fee: number }> {
  const tier = serviceTier(input.terms, input.tierId);
  if (tier === undefined || tier.line !== 'schooling') return refuse('service:unknown-tier');
  if (input.placeType === undefined || !tier.placeTypes.includes(input.placeType))
    return refuse('service:wrong-place');
  if (
    input.openEnrollmentsOfResident.some((enrollment) => enrollment.tierId === tier.tierId) ||
    input.completedTierFacts[tier.tierId] !== undefined
  )
    return refuse('service:already-enrolled');
  let priorCompletionFactId: string | undefined;
  if (tier.completionOfTierId !== undefined) {
    priorCompletionFactId = input.completedTierFacts[tier.completionOfTierId];
    if (priorCompletionFactId === undefined) return refuse('service:no-prior-completion');
  }
  if (input.seatsTaken >= input.seats) return refuse('service:no-seat');
  if (input.cash < roundCents(tier.feePerService)) return refuse(refusal('service:cannot-pay'));
  return accept({
    enrollment: {
      version: TIERED_PUBLIC_SERVICES_VERSION,
      enrollmentId: input.enrollmentId,
      residentId: input.residentId,
      tierId: tier.tierId,
      ...(priorCompletionFactId === undefined ? {} : { priorCompletionFactId }),
      enrolledAt: input.at,
    },
    fee: roundCents(tier.feePerService),
  });
}

/** Open enrolments whose programme has run its days by `at`, in id order (the term boundary). */
export function dueSchoolCompletions(
  terms: TieredPublicServicesTerms,
  enrollments: readonly SchoolEnrollment[],
  at: number,
): readonly SchoolEnrollment[] {
  return enrollments
    .filter((enrollment) => {
      if (enrollment.completedAt !== undefined) return false;
      const days = serviceTier(terms, enrollment.tierId)?.programDays;
      return days !== undefined && enrollment.enrolledAt + days * 86_400_000 <= at;
    })
    .sort((a, b) => a.enrollmentId.localeCompare(b.enrollmentId, 'en'));
}

/**
 * A cross-district departure's operating cost (RFC W4 §7: 跨区线路没有运营成本). The cost comes out
 * of the line's budget account; when the account cannot cover it the departure stops and the stop is
 * a fact, never an overdraft.
 */
export function decideDepartureOperatingCost(input: {
  readonly cost: number | undefined;
  readonly budgetBalance: number;
}):
  | { readonly kind: 'free' }
  | { readonly kind: 'charge'; readonly amount: number }
  | { readonly kind: 'stop'; readonly shortfall: number } {
  const cost = roundCents(input.cost ?? 0);
  if (cost <= 0) return { kind: 'free' };
  const balance = input.budgetBalance;
  return balance >= cost
    ? { kind: 'charge', amount: cost }
    : { kind: 'stop', shortfall: cost - balance };
}
