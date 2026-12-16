/**
 * `inter-town-migration-v1` world orchestration (W5 block Ⅱ, RFC W5 D6, D9, D10).
 *
 * No domain rule lives here: eligibility, timing, the bundle digest and the quota ruling are
 * `@aivilization/society`'s. This file reads the facts those rules need from the projection, builds
 * the three migration facts, and owns the block's projection sidecar (`civMigration`): the journeys
 * that touched this town, who is here on a sojourn and from where, how many inter-town arrivals the
 * current interval admitted, and the gazettes published here or received from neighbours.
 *
 * Every envelope is carried by the fact that sends it, committed with the act (D4). Its channel
 * sequence is the world sequence of that fact (agreed for W5: monotone town-wide, hence monotone and
 * unique per ordered town pair, with no state shared between the two envelope families).
 */
import { CIV_ENVELOPE_VERSION, civEnvelopeId, createEventEnvelope } from '@aivilization/sim-core';
import type { CivEnvelope } from '@aivilization/sim-core';
import type { TownGazette } from '@aivilization/governance';
import {
  INTER_TOWN_BODY_TRANSFER_VERSION,
  decideDeparture,
  decideInterTownArrival,
  interruptResidentRest,
  migrationFareCents,
  migrationJourneyTimes,
  portableDigest,
  residentImmigrationPolicyWithLimits,
  returnJourneyOf,
  type MigrantNotebookPage,
  type MigrantPerson,
  type MigrationJourney,
  type MigrationMode,
  type PortableQualifications,
} from '@aivilization/society';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import type { CivFederationTerms, InterTownRouteTerms } from '../interTownTradeTerms';
import { isResidentPresent } from '../civPresence';
import { residentDwellingVacancies } from '../residentImmigration';
import { charterProjectionOf } from '../gApplier';
import { insolvencyStayActiveFor } from './insolvency';

export const CIV_MIGRATION_SLICE_VERSION = 'inter-town-migration-slice-v1' as const;

export type CivJourneyRecord = {
  readonly journey: MigrationJourney;
  readonly status: 'departed' | 'arrived' | 'refused';
  readonly at: number;
  readonly reason?: string;
};

export type CivMigrationSlice = {
  readonly version: typeof CIV_MIGRATION_SLICE_VERSION;
  /**
   * Written once at founding: this town's own federation terms (lines, stations, clock) and which
   * block Ⅱ keys it enabled, so a receipt is decided from this town's state alone (D5).
   */
  readonly federation?: CivFederationTerms;
  readonly enabled?: { readonly migration: boolean; readonly gazette: boolean };
  /** Every journey that left from or reached this town, by journey id. */
  readonly journeys: Readonly<Record<string, CivJourneyRecord>>;
  /** People here on a sojourn: their home town (they keep their registration there). */
  readonly sojourners: Readonly<
    Record<
      string,
      { readonly homeTown: string; readonly since: number; readonly journeyId: string }
    >
  >;
  /** Inter-town arrivals admitted per civilization day (the quota interval). */
  readonly arrivalsByDay: Readonly<Record<string, number>>;
  readonly gazettes: {
    /** This town's own gazettes, by day. */
    readonly published: Readonly<Record<string, TownGazette>>;
    /** Gazettes as they arrived here: town id → day → gazette. */
    readonly received: Readonly<Record<string, Readonly<Record<string, TownGazette>>>>;
  };
};

export const EMPTY_CIV_MIGRATION_SLICE: CivMigrationSlice = {
  version: CIV_MIGRATION_SLICE_VERSION,
  journeys: {},
  sojourners: {},
  arrivalsByDay: {},
  gazettes: { published: {}, received: {} },
};

type WithCivMigration = WorldProjection & { readonly civMigration?: CivMigrationSlice };

/** The sidecar, or `undefined` on every town that never committed a block Ⅱ fact. */
export function readCivMigration(projection: WorldProjection): CivMigrationSlice | undefined {
  return (projection as WithCivMigration).civMigration;
}

export function writeCivMigration(
  projection: WorldProjection,
  slice: CivMigrationSlice,
): WorldProjection {
  return { ...projection, civMigration: slice } as WithCivMigration;
}

/** The civilization day an instant falls in. */
export function civDayOf(federation: CivFederationTerms, at: number): number {
  return Math.floor((at - federation.startsAt) / federation.dayLengthMs);
}

/** The line between this town and `toTown`, if any. */
export function civRouteTo(
  federation: CivFederationTerms,
  toTown: string,
): InterTownRouteTerms | undefined {
  return federation.routes.find(
    (route) => route.towns.includes(federation.townId) && route.towns.includes(toTown),
  );
}

/** The neighbours this town has a line to, ascending. */
export function civNeighbours(federation: CivFederationTerms): string[] {
  return [
    ...new Set(
      federation.routes.flatMap((route) => route.towns.filter((t) => t !== federation.townId)),
    ),
  ].sort();
}

/** Residents present here now, and those here on a sojourn (counted apart). */
export function civPopulationOf(projection: WorldProjection): {
  readonly present: readonly string[];
  readonly sojourning: readonly string[];
} {
  const sojourners = readCivMigration(projection)?.sojourners ?? {};
  const present = Object.keys(projection.agents)
    .filter((agentId) => isResidentPresent(projection, agentId))
    .sort();
  return { present, sojourning: present.filter((agentId) => Object.hasOwn(sojourners, agentId)) };
}

/** Public seats and active officer grants the person holds (they resign before leaving). */
export function officesHeldBy(projection: WorldProjection, actorId: string): string[] {
  const held: string[] = [];
  const seats = projection.publicGovernance?.authority.offices?.seats ?? {};
  for (const [officeId, seat] of Object.entries(seats))
    if (seat.holder?.residentId === actorId) held.push(`office:${officeId}`);
  for (const [grantId, grant] of Object.entries(charterProjectionOf(projection)?.grants ?? {}))
    if (grant.actorId === actorId && grant.status === 'active') held.push(`grant:${grantId}`);
  return held.sort();
}

/** The bundle a person carries: objective qualifications only (D9). */
export function portableQualificationsOf(
  projection: WorldProjection,
  actorId: string,
): PortableQualifications {
  const agent = projection.agents[actorId];
  return {
    ...(agent?.educationLevel === undefined
      ? {}
      : {
          education: {
            level: String(agent.educationLevel),
            source: agent.qualificationOrigin?.source ?? 'derived-from-score',
          },
        }),
    licenses: [],
    skillTiers: {},
  };
}

type EventContext = {
  readonly projection: WorldProjection;
  readonly federation: CivFederationTerms;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

function journeyEnvelope(
  context: EventContext,
  journey: MigrationJourney,
): CivEnvelope<{ readonly journey: MigrationJourney }> {
  const { federation } = context;
  return {
    version: CIV_ENVELOPE_VERSION,
    envelopeId: civEnvelopeId(
      federation.civilizationId,
      journey.fromTown,
      journey.toTown,
      context.nextSequence,
    ),
    civilizationId: federation.civilizationId,
    kind: 'migration.journey',
    fromTown: journey.fromTown,
    toTown: journey.toTown,
    channelSeq: context.nextSequence,
    sentAt: context.projection.clock.now,
    deliverAt: journey.arrivesAt,
    payload: { journey },
  };
}

export type MigrationDecision =
  | { readonly kind: 'event'; readonly event: WorldEvent; readonly journey: MigrationJourney }
  | { readonly kind: 'refused'; readonly reason: string };

/**
 * `migrate.depart` / `migrate.return`: the departure fact, or the first refusal. A return is a
 * departure of a sojourner towards their home town (`returning: true`); everyone else departs by
 * `migrate.depart` and a sojourner may not.
 */
export function residentDepartureEvent(
  input: EventContext & {
    readonly actorId: string;
    readonly toTown: string;
    readonly mode: MigrationMode;
    readonly cashCents: number;
    readonly returning: boolean;
    readonly dependentIds: readonly string[];
    readonly memorySummary: string;
    readonly person: MigrantPerson;
    /** The traveller's notebook at departure (W5.F); empty or absent carries none. */
    readonly notebook?: readonly MigrantNotebookPage[];
  },
): MigrationDecision {
  const { projection: w, federation } = input;
  const agent = w.agents[input.actorId];
  if (agent === undefined) return { kind: 'refused', reason: 'migration:invalid-request' };
  const route = civRouteTo(federation, input.toTown);
  const sojourn = readCivMigration(w)?.sojourners[input.actorId];
  if (input.returning && (sojourn === undefined || !isResidentPresent(w, input.actorId)))
    return { kind: 'refused', reason: 'migration:not-away' };
  const fareCents = route ? migrationFareCents(route.distanceKm, route.passenger.farePerKm) : 0;
  const decision = decideDeparture({
    present: isResidentPresent(w, input.actorId),
    sojourning: !input.returning && sojourn !== undefined,
    legalHold: insolvencyStayActiveFor(w, input.actorId),
    dependentIds: input.dependentIds,
    officesHeld: officesHeldBy(w, input.actorId),
    atStation: agent.locationId === federation.passengerStationId,
    routeKnown: route !== undefined && input.toTown !== federation.townId,
    mode: input.mode,
    cashCents: input.cashCents,
    fareCents,
    balanceCents: agent.balance,
  });
  if (!decision.ok) return { kind: 'refused', reason: decision.reason };
  const times = migrationJourneyTimes({
    now: w.clock.now,
    startsAt: federation.startsAt,
    dayLengthMs: federation.dayLengthMs,
    departures: route!.passenger.departures,
    distanceKm: route!.distanceKm,
    speedKmPerHour: route!.passenger.speedKmPerHour,
  });
  const portable = portableQualificationsOf(w, input.actorId);
  const journey: MigrationJourney = {
    journeyId: `${federation.townId}:${input.requestId}`,
    actorId: input.actorId,
    fromTown: federation.townId,
    toTown: input.toTown,
    mode: input.returning ? 'sojourn' : input.mode,
    returning: input.returning,
    cashCents: input.cashCents,
    fareCents,
    departsAt: times.departsAt,
    arrivesAt: times.arrivesAt,
    portable,
    portableDigest: portableDigest(portable),
    memorySummary: input.memorySummary,
    person: input.person,
    bodyTransfer: INTER_TOWN_BODY_TRANSFER_VERSION,
    ...(input.notebook === undefined || input.notebook.length === 0
      ? {}
      : { notebook: input.notebook }),
  };
  const envelope = journeyEnvelope(input, journey);
  const event = createEventEnvelope({
    id: `${input.requestId}:ResidentDepartedForTown`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'ResidentDepartedForTown' as const,
    occurredAt: w.clock.now,
    sequence: input.nextSequence,
    payload: { journey, envelope, at: w.clock.now },
  });
  return { kind: 'event', event, journey };
}

/**
 * A `migration.journey` envelope reaching this town: the arrival fact (a new record, or the person's
 * own record restored), or a refusal fact that sends them home with every cent (`ResidentArrivalRefused`).
 */
export function journeyReceiptEvent(input: EventContext & { readonly envelope: CivEnvelope }): {
  readonly event: WorldEvent;
  readonly admitted: boolean;
  readonly journey: MigrationJourney;
} {
  const { projection: w, federation, envelope } = input;
  const journey = (envelope.payload as { readonly journey: MigrationJourney }).journey;
  if (journey === undefined || journey.toTown !== federation.townId)
    throw new Error('migration-journey-misaddressed');
  if (journey.portableDigest !== portableDigest(journey.portable))
    throw new Error('migration-bundle-digest-mismatch');
  const at = w.clock.now;
  const existing = w.agents[journey.actorId];
  // Coming home: a return journey (a sojourner's or a refused arrival's way back) always goes to
  // the town that still keeps their record and registration.
  const comingHome = journey.returning && existing !== undefined;
  const state = w.residentImmigration;
  const limits = state
    ? residentImmigrationPolicyWithLimits(state.policy, state.limits?.terms)
    : undefined;
  const vacancies = residentDwellingVacancies(w);
  const day = civDayOf(federation, at);
  const decision = decideInterTownArrival({
    comingHome,
    hasRecord: existing !== undefined,
    population: civPopulationOf(w).present.length,
    arrivalsThisInterval: readCivMigration(w)?.arrivalsByDay[String(day)] ?? 0,
    ...(limits === undefined
      ? {}
      : {
          limits: {
            maxArrivalsPerInterval: limits.maxArrivalsPerInterval,
            maxPopulation: limits.maxPopulation,
          },
        }),
    vacantDwellings: vacancies.reduce((sum, entry) => sum + entry.vacant, 0),
  });
  const common = {
    simulationId: input.simulationId,
    commandId: input.requestId,
    occurredAt: at,
    sequence: input.nextSequence,
  };
  if (decision.admitted) {
    const residence =
      existing === undefined
        ? [...vacancies].sort(
            (a, b) => b.vacant - a.vacant || (a.locationId < b.locationId ? -1 : 1),
          )[0]?.locationId
        : undefined;
    const event = createEventEnvelope({
      ...common,
      id: `${input.requestId}:ResidentArrivedFromTown`,
      type: 'ResidentArrivedFromTown' as const,
      payload: {
        envelopeId: envelope.envelopeId,
        journey,
        at,
        locationId: federation.passengerStationId,
        ...(residence === undefined ? {} : { residenceLocationId: residence }),
        ...(comingHome ? {} : { day }),
      },
    });
    return { event, admitted: true, journey };
  }
  const route = civRouteTo(federation, journey.fromTown);
  if (route === undefined) throw new Error('migration-no-route-home');
  const times = migrationJourneyTimes({
    now: at,
    startsAt: federation.startsAt,
    dayLengthMs: federation.dayLengthMs,
    departures: route.passenger.departures,
    distanceKm: route.distanceKm,
    speedKmPerHour: route.passenger.speedKmPerHour,
  });
  const back = journeyEnvelope(input, returnJourneyOf(journey, times));
  const event = createEventEnvelope({
    ...common,
    id: `${input.requestId}:ResidentArrivalRefused`,
    type: 'ResidentArrivalRefused' as const,
    payload: {
      envelopeId: envelope.envelopeId,
      journeyId: journey.journeyId,
      actorId: journey.actorId,
      reason: decision.reason,
      envelope: back,
      at,
    },
  });
  return { event, admitted: false, journey };
}

/**
 * A traveller leaving this town stops any rest still in progress at the departure boundary; a
 * session cannot stay active while home settlement is paused, or its first resumed interval would
 * start after its recorded progress. Other in-town activities need the place they happen at, so
 * the station departure already excludes an active study, work or construction session.
 */
export function residentTownAbsenceEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly actorId: string;
}): WorldEvent[] {
  const state = input.projection.residentRest;
  const id = state?.activeByActor[input.actorId];
  const session = id ? state?.sessions[id] : undefined;
  if (!state || !id || !session) return [];
  const stopped = interruptResidentRest({
    state,
    actorId: input.actorId,
    id,
    expectedRevision: session.revision,
    at: input.projection.clock.now,
  });
  if (!stopped.accepted) throw Error(stopped.reason);
  return stopped.events.map((rest, index) =>
    createEventEnvelope({
      id: `${input.requestId}:town-absence-rest:${index}`,
      simulationId: input.simulationId,
      sequence: input.nextSequence + index,
      occurredAt: input.projection.clock.now,
      type: 'ResidentRestSessionChanged',
      payload: { previousRevision: rest.previousRevision, session: rest.session },
    }),
  );
}
