/**
 * `tiered-public-services-v1` world handlers (W4 block Ⅱ, RFC W4 §1 D11).
 *
 * The application edge of tiered care and schooling. It reads what the society decisions need from
 * committed state (where the staff member and the patient stand, the staff member's occupation, the
 * seats a facility has and how many are taken, the operator's real stock of consumables, the payer's
 * cash) and the place facts from the town definition (a place's type and district), then returns the
 * facts one commit applies. It owns no rule. The consumables leave the operator's stock (the staff
 * member's employer, else the staff member), the fee goes to that operator (else the treasury).
 *
 * The place helpers here (`metroPlaceType`, `metroPlaceDistrict`, `residesInDistrict`) are shared by
 * the other block Ⅱ handler files.
 */
import { refusal } from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  decideSchoolEnrollment,
  decideServiceAdmission,
  decideServiceDischarge,
  decideServiceReferral,
  dueSchoolCompletions,
  facilitySeats,
  serviceTier,
  tiersAtPlaceType,
  type ServiceStaffReading,
  type TieredPublicServicesTerms,
} from '@aivilization/society';
import type { WorldProjection } from '../projection';
import type { TownDefinition } from '../townDefinition';
import { servicesStateOf } from '../w4MetroApplier';
import type {
  SchoolEnrolledPayload,
  SchoolLevelCompletedPayload,
  ServiceAdmittedPayload,
  ServiceDischargedPayload,
  ServiceReferralIssuedPayload,
} from '../w4MetroEvents';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';

type Builder = ReturnType<typeof eventBuilder>;
type PlaceFacts = Pick<TownDefinition, 'spatial' | 'w3'>;

// --- place facts from the definition ------------------------------------------------------------

/** A place's type in the definition's explicit layout (`undefined`: no such place). */
export function metroPlaceType(definition: PlaceFacts, placeId: string): string | undefined {
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas') return undefined;
  return spatial.places.find((place) => place.locationId === placeId)?.type;
}

/** A place's spatial capacity in the definition (`undefined`: no such place or no cap). */
export function metroPlaceCapacity(definition: PlaceFacts, placeId: string): number | undefined {
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas') return undefined;
  return spatial.places.find((place) => place.locationId === placeId)?.capacity ?? undefined;
}

/** The functional district a place belongs to (W3 districts clause). */
export function metroPlaceDistrict(definition: PlaceFacts, placeId: string): string | undefined {
  return definition.w3?.districts?.districts.find((district) => district.placeIds.includes(placeId))
    ?.districtId;
}

/** A resident lives in the district: their registered residence is one of its places. */
export function residesInDistrict(
  projection: WorldProjection,
  definition: PlaceFacts,
  residentId: string,
  districtId: string,
): boolean {
  const home = projection.agents[residentId]?.residenceLocationId;
  return home !== undefined && home !== null && metroPlaceDistrict(definition, home) === districtId;
}

// --- readings -------------------------------------------------------------------------------------

function staffReading(projection: WorldProjection, staffId: string): ServiceStaffReading {
  const agent = projection.agents[staffId];
  return { staffId, occupation: agent?.job ?? null, placeId: agent?.locationId ?? null };
}

/** The operator whose stock and fee a service uses: the staff member's employer, else themself. */
export function serviceOperatorOf(projection: WorldProjection, staffId: string): string {
  const employers = Object.values(projection.enterprises)
    .filter(
      (enterprise) =>
        enterprise.status !== 'closed' &&
        (enterprise.employeeAgentIds as readonly string[]).includes(staffId),
    )
    .map((enterprise) => enterprise.enterpriseId)
    .sort();
  return employers[0] ?? staffId;
}

function stockOf(projection: WorldProjection, holderId: string): Readonly<Record<string, number>> {
  return (
    projection.enterprises[holderId]?.inventory ?? projection.agents[holderId]?.inventory ?? {}
  );
}

function accountOf(projection: WorldProjection, partyId: string) {
  return projection.enterprises[partyId] !== undefined
    ? economicAccount('enterprise', partyId)
    : economicAccount('agent', partyId);
}

function openEpisodesAt(projection: WorldProjection, placeId: string, tierId: string): number {
  return Object.values(servicesStateOf(projection).episodes).filter(
    (episode) =>
      episode.placeId === placeId &&
      episode.tierId === tierId &&
      episode.dischargedAt === undefined,
  ).length;
}

// --- handlers ------------------------------------------------------------------------------------

export function handleServiceReferCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly definition: PlaceFacts;
  readonly terms: TieredPublicServicesTerms;
  readonly residentId: string;
  readonly toTierId: string;
}): W3HandlerResult {
  const staff = staffReading(input.projection, input.command.actorId);
  const patient = input.projection.agents[input.residentId];
  if (patient === undefined) return rejected(refusal('service:patient-not-present'));
  const placeId = staff.placeId;
  if (placeId === null) return rejected('service:no-staff-on-shift');
  const referralId = `referral:${input.command.id}`;
  const decided = decideServiceReferral({
    terms: input.terms,
    referralId,
    residentId: input.residentId,
    toTierId: input.toTierId,
    placeId,
    placeType: metroPlaceType(input.definition, placeId),
    staff,
    patientPlaceId: patient.locationId,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const builder = eventBuilder(input.command);
  const payload: ServiceReferralIssuedPayload = {
    referralId,
    residentId: input.residentId,
    fromTierId: decided.value.fromTierId,
    toTierId: decided.value.toTierId,
    issuedBy: staff.staffId,
    placeId,
    at: input.command.issuedAt,
  };
  builder.push('ServiceReferralIssued', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: { referralId, toTierId: input.toTierId },
  };
}

export function handleServiceAdmitCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly definition: PlaceFacts;
  readonly terms: TieredPublicServicesTerms;
  readonly residentId: string;
  readonly tierId: string;
  readonly referralId?: string;
}): W3HandlerResult {
  const projection = input.projection;
  const staff = staffReading(projection, input.command.actorId);
  const patient = projection.agents[input.residentId];
  if (patient === undefined) return rejected(refusal('service:patient-not-present'));
  const placeId = staff.placeId;
  if (placeId === null) return rejected('service:no-staff-on-shift');
  const tier = serviceTier(input.terms, input.tierId);
  if (tier === undefined) return rejected('service:unknown-tier');
  const services = servicesStateOf(projection);
  const referral =
    input.referralId === undefined
      ? Object.values(services.referrals)
          .filter(
            (candidate) =>
              candidate.residentId === input.residentId &&
              candidate.toTierId === input.tierId &&
              candidate.usedBy === undefined,
          )
          .sort((a, b) => a.referralId.localeCompare(b.referralId, 'en'))[0]
      : services.referrals[input.referralId];
  const operatorId = serviceOperatorOf(projection, staff.staffId);
  const episodeId = `episode:${input.command.id}`;
  const decided = decideServiceAdmission({
    terms: input.terms,
    episodeId,
    residentId: input.residentId,
    tierId: input.tierId,
    placeId,
    placeType: metroPlaceType(input.definition, placeId),
    staff,
    patientPlaceId: patient.locationId,
    patientHealth: patient.physiology.health,
    patientCash: patient.balance,
    referral,
    openEpisodesOfResident: Object.values(services.episodes).filter(
      (episode) => episode.residentId === input.residentId && episode.dischargedAt === undefined,
    ).length,
    seatsTaken: openEpisodesAt(projection, placeId, input.tierId),
    seats: facilitySeats(tier, metroPlaceCapacity(input.definition, placeId)),
    consumableStock: stockOf(projection, operatorId),
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const fee = decided.value.fee;
  const payee = operatorId === input.residentId ? undefined : operatorId;
  const transaction =
    fee > 0 && payee !== undefined
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:service-fee`,
          reason: 'public-service-fee',
          from: economicAccount('agent', input.residentId),
          to: accountOf(projection, payee),
          amount: fee,
        })
      : undefined;
  const consumables = Object.entries(tier.consumables)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([commodity, quantity]) => ({ commodity, quantity }));
  const builder = eventBuilder(input.command);
  const payload: ServiceAdmittedPayload = {
    episode: decided.value.episode,
    staffId: staff.staffId,
    placeId,
    consumables,
    ...(transaction === undefined ? {} : { transaction }),
    at: input.command.issuedAt,
    ...(consumables.length === 0 ? {} : { consumablesHolderId: operatorId }),
    ...(tier.healthRestore === undefined ? {} : { healthRestore: tier.healthRestore }),
  };
  builder.push('ServiceAdmitted', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      episodeId,
      tierId: input.tierId,
      fee,
      ...(decided.value.episode.emergency === true ? { emergency: true } : {}),
    },
  };
}

export function handleServiceDischargeCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: TieredPublicServicesTerms;
  readonly episodeId: string;
}): W3HandlerResult {
  const episode = servicesStateOf(input.projection).episodes[input.episodeId];
  const decided = decideServiceDischarge({
    terms: input.terms,
    episode,
    episodePlaceId: episode?.placeId,
    staff: staffReading(input.projection, input.command.actorId),
  });
  if (!decided.accepted) return rejected(decided.reason);
  const builder = eventBuilder(input.command);
  const payload: ServiceDischargedPayload = {
    episodeId: input.episodeId,
    residentId: decided.value.residentId,
    tierId: decided.value.tierId,
    at: input.command.issuedAt,
  };
  builder.push('ServiceDischarged', payload);
  return { status: 'accepted', events: builder.events, data: { episodeId: input.episodeId } };
}

export function handleSchoolEnrollCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly definition: PlaceFacts;
  readonly terms: TieredPublicServicesTerms;
  readonly tierId: string;
  readonly placeId: string;
}): W3HandlerResult {
  const projection = input.projection;
  const residentId = input.command.actorId;
  const resident = projection.agents[residentId];
  if (resident === undefined) return rejected(refusal('service:patient-not-present'));
  const tier = serviceTier(input.terms, input.tierId);
  if (tier === undefined) return rejected('service:unknown-tier');
  const services = servicesStateOf(projection);
  const enrollments = Object.values(services.enrollments);
  const enrollmentId = `enrollment:${input.command.id}`;
  const decided = decideSchoolEnrollment({
    terms: input.terms,
    enrollmentId,
    residentId,
    tierId: input.tierId,
    placeType: metroPlaceType(input.definition, input.placeId),
    completedTierFacts: services.completions[residentId] ?? {},
    openEnrollmentsOfResident: enrollments.filter(
      (enrollment) => enrollment.residentId === residentId && enrollment.completedAt === undefined,
    ),
    seatsTaken: enrollments.filter(
      (enrollment) =>
        enrollment.placeId === input.placeId &&
        enrollment.tierId === input.tierId &&
        enrollment.completedAt === undefined,
    ).length,
    seats: facilitySeats(tier, metroPlaceCapacity(input.definition, input.placeId)),
    cash: resident.balance,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const fee = decided.value.fee;
  const transaction =
    fee > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:school-fee`,
          reason: 'public-school-fee',
          from: economicAccount('agent', residentId),
          to: economicAccount('treasury', 'public-treasury'),
          amount: fee,
        })
      : undefined;
  const builder = eventBuilder(input.command);
  const payload: SchoolEnrolledPayload = {
    enrollment: decided.value.enrollment,
    placeId: input.placeId,
    ...(transaction === undefined ? {} : { transaction }),
    at: input.command.issuedAt,
  };
  builder.push('SchoolEnrolled', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: { enrollmentId, tierId: input.tierId, fee },
  };
}

/** `school-term-boundary`: each enrolment whose programme ran its days completes at the boundary. */
export function schoolTermFacts(
  projection: WorldProjection,
  builder: Builder,
  input: { readonly terms: TieredPublicServicesTerms; readonly boundary: number },
): number {
  const due = dueSchoolCompletions(
    input.terms,
    Object.values(servicesStateOf(projection).enrollments),
    input.boundary,
  );
  for (const enrollment of due) {
    const payload: SchoolLevelCompletedPayload = {
      enrollmentId: enrollment.enrollmentId,
      residentId: enrollment.residentId,
      tierId: enrollment.tierId,
      at: input.boundary,
    };
    builder.push('SchoolLevelCompleted', payload, input.boundary);
  }
  return due.length;
}

/** The public directory: each tier, its facilities (places of its types), fee and seats taken. */
export function servicesDirectory(
  projection: WorldProjection,
  definition: PlaceFacts,
  terms: TieredPublicServicesTerms,
  line?: 'care' | 'schooling',
): readonly {
  readonly tierId: string;
  readonly line: string;
  readonly level: number;
  readonly fee: number;
  readonly referralFrom?: string;
  readonly completionOf?: string;
  readonly facilities: readonly {
    readonly placeId: string;
    readonly districtId?: string;
    readonly seats: number;
    readonly taken: number;
  }[];
}[] {
  const spatial = definition.spatial;
  const places = spatial.layout === 'explicit-areas' ? spatial.places : [];
  const services = servicesStateOf(projection);
  return terms.tiers
    .filter((tier) => line === undefined || tier.line === line)
    .sort((a, b) => a.line.localeCompare(b.line, 'en') || a.level - b.level)
    .map((tier) => ({
      tierId: tier.tierId,
      line: tier.line,
      level: tier.level,
      fee: tier.feePerService,
      ...(tier.referralFromTierId === undefined ? {} : { referralFrom: tier.referralFromTierId }),
      ...(tier.completionOfTierId === undefined ? {} : { completionOf: tier.completionOfTierId }),
      facilities: places
        .filter((place) => tier.placeTypes.includes(place.type))
        .map((place) => {
          const districtId = metroPlaceDistrict(definition, place.locationId);
          const taken =
            tier.line === 'care'
              ? openEpisodesAt(projection, place.locationId, tier.tierId)
              : Object.values(services.enrollments).filter(
                  (enrollment) =>
                    enrollment.placeId === place.locationId &&
                    enrollment.tierId === tier.tierId &&
                    enrollment.completedAt === undefined,
                ).length;
          return {
            placeId: place.locationId,
            ...(districtId === undefined ? {} : { districtId }),
            seats: facilitySeats(tier, place.capacity ?? undefined),
            taken,
          };
        }),
    }));
}

/** PS1: every tier that needs a referral is reachable from a facility of the tier below. */
export function referralTiersReachable(
  definition: PlaceFacts,
  terms: TieredPublicServicesTerms,
  reachable: (fromPlaceId: string, toPlaceId: string) => boolean,
): readonly string[] {
  const spatial = definition.spatial;
  const places = spatial.layout === 'explicit-areas' ? spatial.places : [];
  const failures: string[] = [];
  for (const tier of terms.tiers) {
    const from = tier.referralFromTierId ?? tier.completionOfTierId;
    if (from === undefined) continue;
    const lower = serviceTier(terms, from);
    if (lower === undefined) continue;
    const lowerPlaces = places.filter((place) => lower.placeTypes.includes(place.type));
    const upperPlaces = places.filter((place) => tier.placeTypes.includes(place.type));
    if (upperPlaces.length === 0 || lowerPlaces.length === 0) {
      failures.push(`${tier.tierId}:no-facility`);
      continue;
    }
    for (const lowerPlace of lowerPlaces)
      if (!upperPlaces.some((upper) => reachable(lowerPlace.locationId, upper.locationId)))
        failures.push(`${tier.tierId}:unreachable-from:${lowerPlace.locationId}`);
  }
  return failures;
}

export { tiersAtPlaceType };
