/**
 * `inter-town-migration-v1` world orchestration (W5 block Ⅱ, RFC W5 D6, D9, D10).
 *
 * No domain rule lives here: eligibility, timing, the bundle digest and the quota ruling are
 * `@aivilization/society`'s. This file reads the facts those rules need from the projection, builds
 * the three migration facts, and owns the block's projection sidecar (`civMigration`): the journeys
 * that touched this town, who is here on a sojourn and from where, and the gazettes published here or received from neighbours.
 *
 * Every envelope is carried by the fact that sends it, committed with the act (D4). Its channel
 * sequence is the world sequence of that fact (agreed for W5: monotone town-wide, hence monotone and
 * unique per ordered town pair, with no state shared between the two envelope families).
 */
import {
  CIV_ENVELOPE_VERSION,
  civEnvelopeId,
  createEventEnvelope,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import type { CivEnvelope, CivReceiptWatermark } from '@aivilization/sim-core';
import type { TownGazette } from '@aivilization/governance';
import {
  decideDeparture,
  interruptResidentRest,
  timetabledTrip,
  portableDigest,
  type AffairElsewhere,
  type AnswerElsewhere,
  type AtHome,
  type MigrantNotebookPage,
  type MigrantPerson,
  type MigrationJourney,
  type MigrationMode,
  type PortableQualifications,
} from '@aivilization/society';
import type { WorldEvent } from '../events';
import { madeGoodsAmong, type MadeGood } from '../industryProjection';
import type { WorldProjection } from '../projection';
import type { CivFederationTerms, InterTownRouteTerms } from '../interTownTradeTerms';
import { isResidentPresent } from '../civPresence';
import { interTownArrival, interTownDeparture } from '../interTownAccounting';
import { charterProjectionOf } from '../gApplier';

export const CIV_MIGRATION_SLICE_VERSION = 'inter-town-migration-slice-v1' as const;

export type CivJourneyRecord = {
  readonly journey: MigrationJourney;
  readonly status: 'departed' | 'arrived';
  readonly at: number;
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
      {
        readonly homeTown: string;
        readonly since: number;
        readonly journeyId: string;
        readonly atHome?: AtHome;
      }
    >
  >;
  /** What passes about people between this town and others (`townMail.ts`); absent: nothing yet. */
  readonly people?: TownPeopleElsewhere;
  readonly gazettes: {
    /** This town's own gazettes, by day. */
    readonly published: Readonly<Record<string, TownGazette>>;
    /** Gazettes as they arrived here: town id → day → gazette. */
    readonly received: Readonly<Record<string, Readonly<Record<string, TownGazette>>>>;
  };
};

export type TownPeopleElsewhere = {
  /** Of those who live here: what they have not settled elsewhere, by town, as it last wrote. */
  readonly affairs: Readonly<Record<string, Readonly<Record<string, readonly AffairElsewhere[]>>>>;
  /** Debts elsewhere (`debtKey`) the money for which has been sent. */
  readonly sent: Readonly<Record<string, true>>;
  /** Of those who live elsewhere: the digest of what their town was last told. */
  readonly told: Readonly<Record<string, string>>;
  /** Money that came for a debt here, by person and debt. */
  readonly held: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** When their purse here was last emptied to where they live. */
  readonly sentOnAt: Readonly<Record<string, number>>;
  readonly received: Readonly<Record<string, CivReceiptWatermark>>;
  /** Offers and deals elsewhere (`<town>/<ref>`) that somebody here has answered and not heard of yet. */
  readonly answered: Readonly<Record<string, AnswerElsewhere>>;
};
export const NOBODY_ELSEWHERE: TownPeopleElsewhere = {
  affairs: {},
  sent: {},
  told: {},
  held: {},
  sentOnAt: {},
  received: {},
  answered: {},
};

export const EMPTY_CIV_MIGRATION_SLICE: CivMigrationSlice = {
  version: CIV_MIGRATION_SLICE_VERSION,
  journeys: {},
  sojourners: {},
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

/** A town as it is written for people: what they call it and, for a call, its id. */
export function civTownText(projection: WorldProjection, townId: string): string {
  const name = readCivMigration(projection)?.federation?.townNames[townId];
  return name === undefined ? townId : `${name}（${townId}）`;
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
): CivEnvelope<{ readonly journey: MigrationJourney; readonly made?: readonly MadeGood[] }> {
  const { federation } = context;
  const made = madeGoodsAmong(context.projection, Object.keys(journey.goods ?? {}));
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
    payload: { journey, ...(made.length === 0 ? {} : { made }) },
  };
}

export type MigrationDecision =
  | { readonly kind: 'event'; readonly event: WorldEvent; readonly journey: MigrationJourney }
  | { readonly kind: 'refused'; readonly reason: RefusalReason };

/**
 * The departure fact, or the first refusal. A visitor to this town only goes home (`returning`);
 * from there they may go on. An office holds nobody from a visit, only from moving away.
 */
export function residentDepartureEvent(
  input: EventContext & {
    readonly actorId: string;
    readonly toTown: string;
    readonly mode: MigrationMode;
    readonly cashCents: number;
    /** Goods a settler takes along; absent: what they have stays here. */
    readonly goods?: Readonly<Record<string, number>>;
    readonly fareCents: number;
    readonly returning: boolean;
    /** A child taken along: whoever takes them is at the station. */
    readonly escorted?: boolean;
    readonly dependentIds: readonly string[];
    readonly memorySummary: string;
    readonly person: MigrantPerson;
    /** The traveller's notebook at departure (W5.F); empty or absent carries none. */
    readonly notebook?: readonly MigrantNotebookPage[];
  },
): MigrationDecision {
  const { projection: w, federation } = input;
  const agent = w.agents[input.actorId];
  if (agent === undefined) return { kind: 'refused', reason: refusal('migration:invalid-request') };
  const route = civRouteTo(federation, input.toTown);
  const sojourn = readCivMigration(w)?.sojourners[input.actorId];
  const { fareCents } = input;
  const decision = decideDeparture({
    present: isResidentPresent(w, input.actorId),
    visitingFrom: input.returning ? undefined : sojourn?.homeTown,
    dependentIds: input.dependentIds,
    officesHeld: input.mode === 'settle' ? officesHeldBy(w, input.actorId) : [],
    atStation: input.escorted === true || agent.locationId === federation.passengerStationId,
    routeKnown: route !== undefined && input.toTown !== federation.townId,
    mode: input.mode,
    cashCents: input.cashCents,
    fareCents,
    balanceCents: agent.balance,
  });
  if (!decision.ok)
    return {
      kind: 'refused',
      reason:
        decision.reason === 'migration:not-at-station'
          ? refusal(decision.reason, { placeId: federation.passengerStationId })
          : decision.reason === 'migration:fare-short'
            ? refusal(decision.reason, { fareCents, cashCents: input.cashCents })
            : decision.reason === 'migration:dependents'
              ? refusal(decision.reason, { wardIds: input.dependentIds })
              : decision.reason === 'migration:sojourning'
                ? refusal(decision.reason, { homeTown: civTownText(w, sojourn!.homeTown) })
                : refusal(decision.reason),
    };
  const times = timetabledTrip({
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
    ...(input.goods === undefined || Object.keys(input.goods).length === 0
      ? {}
      : { goods: input.goods }),
    fareCents,
    departsAt: times.departsAt,
    arrivesAt: times.arrivesAt,
    portable,
    portableDigest: portableDigest(portable),
    memorySummary: input.memorySummary,
    person: input.person,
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
    payload: {
      journey,
      transactions: interTownDeparture(journey),
      envelope,
      at: w.clock.now,
    },
  });
  return { kind: 'event', event, journey };
}

/** A `migration.journey` envelope reaching this town: somebody new, or somebody it knows, arrives. */
export function journeyReceiptEvent(input: EventContext & { readonly envelope: CivEnvelope }): {
  readonly event: WorldEvent;
  readonly journey: MigrationJourney;
} {
  const { projection: w, federation, envelope } = input;
  const { journey, made } = envelope.payload as {
    readonly journey: MigrationJourney;
    readonly made?: readonly MadeGood[];
  };
  if (journey === undefined || journey.toTown !== federation.townId)
    throw new Error('migration-journey-misaddressed');
  if (journey.portableDigest !== portableDigest(journey.portable))
    throw new Error('migration-bundle-digest-mismatch');
  const at = w.clock.now;
  const event = createEventEnvelope({
    id: `${input.requestId}:ResidentArrivedFromTown`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'ResidentArrivedFromTown' as const,
    occurredAt: at,
    sequence: input.nextSequence,
    payload: {
      envelopeId: envelope.envelopeId,
      journey,
      ...(made === undefined ? {} : { made }),
      transactions: interTownArrival(journey),
      at,
      locationId: federation.passengerStationId,
    },
  });
  return { event, journey };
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
  if (!id || !session) return [];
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
