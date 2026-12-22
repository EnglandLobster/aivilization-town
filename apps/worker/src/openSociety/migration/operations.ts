/**
 * W5 block Ⅱ's operations in the domain registry (RFC W5 §6 S9): six names behind
 * `feature.invoke` / `town feature`, listed only in a town that enabled their key.
 *
 * Reads (`civ.towns`, `civ.gazette`, `migrate.plan`, `migrate.status`) return only this town's own
 * facts and the gazettes that have already arrived here (D11): a plan quotes the destination's
 * last gazette as received, never the destination's state. The two acts (`migrate.depart`,
 * `migrate.return`) commit one departure fact that carries the journey envelope (D4); the rules
 * that refuse them are `@aivilization/society`'s, named and in a fixed order.
 */
import { refusal } from '@aivilization/sim-core';
import {
  MIGRATION_MODES,
  migrationFareCents,
  migrationJourneyTimes,
  type MigrantPerson,
  type MigrationMode,
} from '@aivilization/society';
import {
  applyWorldEvent,
  civNeighbours,
  civPopulationOf,
  civRouteTo,
  isResidentPresent,
  officesHeldBy,
  portableQualificationsOf,
  readCivMigration,
  readCivPresence,
  receivedGazette,
  residentDepartureEvent,
  residentTownAbsenceEvents,
  type CivFederationTerms,
} from '@aivilization/world';
import {
  MIGRATION_OPERATION_KEYS,
  type MigrationOperationName,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { residentIdentity } from '../residentIdentity';
import { bodyStateWithIntent, finishIntent } from '../body/bodyContract';
import { departureExperience, memorySummaryOf, notebookOf } from './handoff';

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

function federationOf(context: FeatureOperationContext): CivFederationTerms | undefined {
  return readCivMigration(context.state.world)?.federation;
}

/** Minor wards whose statutory guardian the actor is (life-course register). */
function dependentsOf(context: FeatureOperationContext): string[] {
  const records = context.state.lifeCourse?.guardianships.records ?? {};
  return Object.values(records)
    .filter((record) => record.guardianId === context.actorId)
    .map((record) => record.wardId)
    .sort();
}

function personOf(context: FeatureOperationContext): MigrantPerson {
  const agent = context.state.world.agents[context.actorId]!;
  const identity = residentIdentity(context.state, context.manifest, context.actorId);
  return {
    displayName: identity?.displayName ?? context.actorId,
    background: identity?.background ?? '',
    physiology: { ...agent.physiology },
    educationScore: agent.educationScore,
    ...(agent.educationLevel === undefined ? {} : { educationLevel: agent.educationLevel }),
    residentialTier: agent.residentialTier,
  };
}

function lineFrom(federation: CivFederationTerms, toTown: string, now: number) {
  const route = civRouteTo(federation, toTown);
  if (route === undefined) return undefined;
  const times = migrationJourneyTimes({
    now,
    startsAt: federation.startsAt,
    dayLengthMs: federation.dayLengthMs,
    departures: route.passenger.departures,
    distanceKm: route.distanceKm,
    speedKmPerHour: route.passenger.speedKmPerHour,
  });
  return {
    townId: toTown,
    routeId: route.routeId,
    distanceKm: route.distanceKm,
    fareCents: migrationFareCents(route.distanceKm, route.passenger.farePerKm),
    departuresMinuteOfDay: [...route.passenger.departures],
    nextDepartureAt: times.departsAt,
    arrivesAt: times.arrivesAt,
    gazetteLatencyMs: route.gazetteLatencyMs,
  };
}

function civTowns(context: FeatureOperationContext): FeatureOperationOutcome {
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  const now = context.state.world.clock.now;
  const population = civPopulationOf(context.state.world);
  return read({
    civilizationId: federation.civilizationId,
    here: {
      townId: federation.townId,
      passengerStationId: federation.passengerStationId,
      present: population.present.length,
      sojourning: population.sojourning.length,
    },
    towns: civNeighbours(federation).map((townId) => ({
      ...lineFrom(federation, townId, now),
      lastGazette: receivedGazette(context.state.world, townId) ?? 'no-data',
    })),
    scope:
      'Only what reached this town: each neighbour’s gazette arrives one day after it is published.',
  });
}

function civGazette(context: FeatureOperationContext): FeatureOperationOutcome {
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  const { townId, day } = context.payload;
  if (!isName(townId)) return refuse('invalid-gazette-request:townId');
  if (day !== undefined && (!Number.isSafeInteger(day) || (day as number) < 0))
    return refuse('invalid-gazette-request:day');
  const slice = readCivMigration(context.state.world)!;
  const wanted = day as number | undefined;
  const gazette =
    townId === federation.townId
      ? wanted === undefined
        ? Object.values(slice.gazettes.published).sort((a, b) => b.day - a.day)[0]
        : slice.gazettes.published[String(wanted)]
      : receivedGazette(context.state.world, townId, wanted);
  if (gazette === undefined) return refuse('gazette-not-received');
  return read({ gazette });
}

type DepartRequest = {
  readonly toTown: string;
  readonly mode: MigrationMode;
  readonly cashCents: number;
};

function parseDepart(payload: Readonly<Record<string, unknown>>): DepartRequest | string {
  if (!isName(payload['toTown'])) return 'invalid-migration-request:toTown';
  if (!(MIGRATION_MODES as readonly unknown[]).includes(payload['mode']))
    return 'invalid-migration-request:mode';
  const cash = payload['cashCents'] ?? 0;
  if (!Number.isSafeInteger(cash) || (cash as number) < 0)
    return 'invalid-migration-request:cashCents';
  return {
    toTown: payload['toTown'],
    mode: payload['mode'] as MigrationMode,
    cashCents: cash as number,
  };
}

function departure(
  context: FeatureOperationContext,
  request: DepartRequest,
  returning: boolean,
): FeatureOperationOutcome {
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  if (context.state.world.agents[context.actorId] === undefined) return refuse('unknown-resident');
  const decision = residentDepartureEvent({
    projection: context.state.world,
    federation,
    simulationId: context.manifest.simulationId,
    requestId: context.requestId,
    nextSequence: context.state.worldSequence + 1,
    actorId: context.actorId,
    toTown: request.toTown,
    mode: request.mode,
    cashCents: request.cashCents,
    returning,
    dependentIds: dependentsOf(context),
    memorySummary: memorySummaryOf(context.state, context.actorId),
    person: personOf(context),
    notebook: notebookOf(context.state, context.actorId),
  });
  if (decision.kind === 'refused') return refuse(decision.reason);
  const { journey } = decision;
  const at = context.state.world.clock.now;
  const afterDeparture = applyWorldEvent(context.state.world, decision.event);
  const absenceEvents = residentTownAbsenceEvents({
    projection: afterDeparture,
    simulationId: context.manifest.simulationId,
    requestId: context.requestId,
    nextSequence: context.state.worldSequence + 2,
    actorId: context.actorId,
  });
  const resident = context.state.residents[context.actorId];
  const intent = resident?.body?.intent;
  const bodyIntentEnded =
    resident !== undefined && intent?.status === 'active'
      ? [
          {
            ...resident,
            body: bodyStateWithIntent(resident.body, finishIntent(intent, 'exited', at)),
          },
        ]
      : [];
  return {
    kind: 'commit',
    capability: returning ? 'migrate.return' : 'migrate.depart',
    effects: {
      worldEvents: [decision.event, ...absenceEvents],
      ...(bodyIntentEnded.length === 0 ? {} : { residents: bodyIntentEnded }),
      experiences: [departureExperience(journey, context.requestId, at)],
    },
    data: {
      journeyId: journey.journeyId,
      toTown: journey.toTown,
      mode: journey.mode,
      returning: journey.returning,
      cashCents: journey.cashCents,
      fareCents: journey.fareCents,
      departsAt: journey.departsAt,
      arrivesAt: journey.arrivesAt,
      portableDigest: journey.portableDigest,
      staysHere:
        'Property, bank deposits, debts and enterprise shares stay in this town and stay yours.',
    },
  };
}

function migratePlan(context: FeatureOperationContext): FeatureOperationOutcome {
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  const toTown = context.payload['toTown'];
  if (!isName(toTown)) return refuse('invalid-migration-request:toTown');
  const mode = context.payload['mode'] ?? 'settle';
  if (!(MIGRATION_MODES as readonly unknown[]).includes(mode))
    return refuse('invalid-migration-request:mode');
  const line = lineFrom(federation, toTown, context.state.world.clock.now);
  if (line === undefined || toTown === federation.townId) return refuse('migration:no-route');
  const agent = context.state.world.agents[context.actorId];
  if (agent === undefined) return refuse('unknown-resident');
  // The same rule as a departure, without committing anything: the first refusal, if any.
  const preview = residentDepartureEvent({
    projection: context.state.world,
    federation,
    simulationId: context.manifest.simulationId,
    requestId: context.requestId,
    nextSequence: context.state.worldSequence + 1,
    actorId: context.actorId,
    toTown,
    mode: mode as MigrationMode,
    cashCents: 0,
    returning: false,
    dependentIds: dependentsOf(context),
    memorySummary: '',
    person: personOf(context),
  });
  const portable = portableQualificationsOf(context.state.world, context.actorId);
  return read({
    toTown,
    mode,
    line,
    cashOnHandCents: agent.balance,
    canDepartNow: preview.kind === 'event',
    ...(preview.kind === 'refused' ? { refusal: preview.reason } : {}),
    officesHeld: officesHeldBy(context.state.world, context.actorId),
    destinationGazette: receivedGazette(context.state.world, toTown) ?? 'no-data',
    carries: { portable, memory: 'a summary of your own recent memories' },
    staysHere: ['property', 'bank deposits', 'debts', 'enterprise shares'],
    note: 'The destination decides on arrival by its voted immigration limit; if it is full you are carried home with all your cash.',
  });
}

function migrateDepart(context: FeatureOperationContext): FeatureOperationOutcome {
  const request = parseDepart(context.payload);
  if (typeof request === 'string') return refuse(request);
  return departure(context, request, false);
}

function migrateReturn(context: FeatureOperationContext): FeatureOperationOutcome {
  const sojourn = readCivMigration(context.state.world)?.sojourners[context.actorId];
  if (sojourn === undefined || !isResidentPresent(context.state.world, context.actorId))
    return refuse('migration:not-away');
  const cash = context.payload['cashCents'] ?? 0;
  if (!Number.isSafeInteger(cash) || (cash as number) < 0)
    return refuse('invalid-migration-request:cashCents');
  return departure(
    context,
    { toTown: sojourn.homeTown, mode: 'sojourn', cashCents: cash as number },
    true,
  );
}

function migrateStatus(context: FeatureOperationContext): FeatureOperationOutcome {
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  const slice = readCivMigration(context.state.world)!;
  const sojourn = slice.sojourners[context.actorId];
  const presence = readCivPresence(context.state.world)?.residents[context.actorId];
  const journeys = Object.values(slice.journeys)
    .filter((record) => record.journey.actorId === context.actorId)
    .sort((a, b) => b.at - a.at)
    .slice(0, 10)
    .map((record) => ({
      journeyId: record.journey.journeyId,
      fromTown: record.journey.fromTown,
      toTown: record.journey.toTown,
      mode: record.journey.mode,
      returning: record.journey.returning,
      status: record.status,
      at: record.at,
      cashCents: record.journey.cashCents,
      ...(record.reason === undefined ? {} : { reason: record.reason }),
    }));
  return read({
    townId: federation.townId,
    here: presence === undefined || presence.status === 'present',
    registeredHere: sojourn === undefined,
    ...(sojourn === undefined ? {} : { sojourningFrom: sojourn.homeTown, since: sojourn.since }),
    journeys,
  });
}

const RUNNERS: Readonly<
  Record<MigrationOperationName, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'civ.towns': civTowns,
  'civ.gazette': civGazette,
  'migrate.plan': migratePlan,
  'migrate.depart': migrateDepart,
  'migrate.return': migrateReturn,
  'migrate.status': migrateStatus,
};

export const MIGRATION_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    (Object.keys(RUNNERS) as MigrationOperationName[]).map((name) => [
      name,
      { key: MIGRATION_OPERATION_KEYS[name], run: RUNNERS[name] },
    ]),
  );
