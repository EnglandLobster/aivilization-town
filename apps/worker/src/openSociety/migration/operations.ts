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
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  MIGRATION_MODES,
  migrationFareCents,
  timetabledTrip,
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
  settlingElsewhereBlocker,
  settlingElsewhereEvents,
  type CivFederationTerms,
  type WorldEvent,
} from '@aivilization/world';
import {
  MIGRATION_OPERATION_KEYS,
  type MigrationOperationName,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { residentIdentity } from '../residentIdentity';
import { bodyStateWithIntent, finishIntent } from '../body/bodyContract';
import { dueDebtOf, effectsOfGoing } from '../gone';
import { ageDaysOf } from '../lifeCourse/legalCapacity';
import { departureExperience, memorySummaryOf, notebookOf } from './handoff';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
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
  const ageDays = ageDaysOf(context.state, context.actorId);
  return {
    displayName: identity?.displayName ?? context.actorId,
    background: identity?.background ?? '',
    physiology: { ...agent.physiology },
    educationScore: agent.educationScore,
    ...(agent.educationLevel === undefined ? {} : { educationLevel: agent.educationLevel }),
    residentialTier: agent.residentialTier,
    ...(ageDays === undefined ? {} : { ageDays }),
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
  // Whoever moves for good settles what is here first and takes the rest: money, and the goods they
  // have in hand. Whoever goes for a while leaves all of it as it is and carries what they say.
  const settles = !returning && request.mode === 'settle';
  let affairs: readonly WorldEvent[] = [];
  if (settles) {
    const blocked = settlingBlocker(context);
    if (blocked !== undefined) return refuse(blocked);
    affairs = settlingElsewhereEvents({
      projection: context.state.world,
      simulationId: context.manifest.simulationId,
      requestId: `${context.requestId}:settling`,
      nextSequence: context.state.worldSequence + 1,
      residentId: context.actorId,
    });
  }
  const world = affairs.reduce(applyWorldEvent, context.state.world);
  const own = world.agents[context.actorId]!;
  const route = civRouteTo(federation, request.toTown);
  const fareCents =
    route === undefined ? 0 : migrationFareCents(route.distanceKm, route.passenger.farePerKm);
  const decision = residentDepartureEvent({
    projection: world,
    federation,
    simulationId: context.manifest.simulationId,
    requestId: context.requestId,
    nextSequence: context.state.worldSequence + affairs.length + 1,
    actorId: context.actorId,
    toTown: request.toTown,
    mode: request.mode,
    cashCents: settles ? Math.max(0, own.balance - fareCents) : request.cashCents,
    ...(settles ? { goods: own.inventory } : {}),
    returning,
    dependentIds: dependentsOf(context),
    memorySummary: memorySummaryOf(context.state, context.actorId),
    person: personOf(context),
    notebook: notebookOf(context.state, context.actorId),
  });
  if (decision.kind === 'refused') return refuse(decision.reason);
  const { journey } = decision;
  const at = context.state.world.clock.now;
  const afterDeparture = applyWorldEvent(world, decision.event);
  const absenceEvents = residentTownAbsenceEvents({
    projection: afterDeparture,
    simulationId: context.manifest.simulationId,
    requestId: context.requestId,
    nextSequence: context.state.worldSequence + affairs.length + 2,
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
  const worldEvents = [...affairs, decision.event, ...absenceEvents];
  const experiences = [departureExperience(journey, context.requestId, at)];
  return {
    kind: 'commit',
    capability: returning ? 'migrate.return' : 'migrate.depart',
    effects: settles
      ? {
          ...effectsOfGoing({
            state: context.state,
            manifest: context.manifest,
            requestId: context.requestId,
            going: [{ residentId: context.actorId, cause: 'left-town' }],
            worldEvents,
          }),
          experiences,
        }
      : {
          worldEvents,
          ...(bodyIntentEnded.length === 0 ? {} : { residents: bodyIntentEnded }),
          experiences,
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
      ...(journey.goods === undefined ? {} : { goods: journey.goods }),
    },
  };
}

/** What keeps somebody from moving to another town for good, in the order they can put it right. */
function settlingBlocker(context: FeatureOperationContext): RefusalReason | undefined {
  const { state, actorId } = context;
  const held = settlingElsewhereBlocker({
    projection: state.world,
    residentId: actorId,
    wardIds: dependentsOf(context),
  });
  if (held !== undefined) return held;
  const debt = dueDebtOf(state, actorId);
  return debt === undefined ? undefined : refusal('leave-town:debt-due', { obligationId: debt.id });
}

function migrateDepart(context: FeatureOperationContext): FeatureOperationOutcome {
  const request = parseDepart(context.payload);
  if (typeof request === 'string') return refuse(request);
  return departure(context, request, false);
}

function migrateReturn(context: FeatureOperationContext): FeatureOperationOutcome {
  const sojourn = readCivMigration(context.state.world)?.sojourners[context.actorId];
  if (sojourn === undefined || !isResidentPresent(context.state.world, context.actorId))
    return refuse(refusal('migration:not-away'));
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
