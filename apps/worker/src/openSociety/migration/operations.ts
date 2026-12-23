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

const RUNNERS: Readonly<
  Record<MigrationOperationName, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'migrate.depart': migrateDepart,
  'migrate.return': migrateReturn,
};

export const MIGRATION_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    (Object.keys(RUNNERS) as MigrationOperationName[]).map((name) => [
      name,
      { key: MIGRATION_OPERATION_KEYS[name], run: RUNNERS[name] },
    ]),
  );
