/**
 * Going to live in another town of the county, for a while or for good, and paying there what was
 * left open. Each act commits one batch that carries its mail (D4); the rules that refuse a journey
 * are `@aivilization/society`'s, named and in a fixed order.
 */
import { withdrawableDepositBalance } from '@aivilization/credit';
import { asAgentId, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  MIGRATION_MODES,
  migrationFareCents,
  type MigrationJourney,
  type MigrationMode,
} from '@aivilization/society';
import {
  affairsElsewhereOf,
  applyWorldEvent,
  civRouteTo,
  debtKey,
  isResidentPresent,
  readCivMigration,
  residentDepartureEvent,
  residentTownAbsenceEvents,
  settlingElsewhereBlocker,
  settlingElsewhereEvents,
  townMailSentEvent,
  type CivFederationTerms,
  type WorldEvent,
} from '@aivilization/world';
import { bodyStateWithIntent, finishIntent } from '../body/bodyContract';
import {
  MIGRATION_OPERATION_KEYS,
  type MigrationOperationName,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { effectsOfGoing } from '../gone';
import { guardianOfWard, guardianshipEvent } from '../household/wardCare';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { applyOpenSocietyEffects } from '../state';
import { dispatchOpenWorldCommand } from '../worldTools';
import { departureExperience, memorySummaryOf, notebookOf } from './handoff';
import { migrantPersonOf } from './people';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

function federationOf(context: FeatureOperationContext): CivFederationTerms | undefined {
  return readCivMigration(context.state.world)?.federation;
}

/** The children who live here in the actor's care, on record or as their family's next adult. */
function dependentsOf({ state, definition, actorId }: FeatureOperationContext): string[] {
  return Object.keys(state.lifeCourse?.residents ?? {})
    .filter(
      (id) =>
        state.residents[id] !== undefined &&
        state.residents[id].gone === undefined &&
        legalCapacityOf(state, id) !== 'full' &&
        guardianOfWard(state, definition, id)?.guardianId === actorId,
    )
    .sort();
}

type DepartRequest = {
  readonly toTown: string;
  readonly mode: MigrationMode;
  readonly cashCents: number;
  /** Whether the children in their care come along; absent: they have not said. */
  readonly withChildren?: boolean;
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
    ...(typeof payload['withChildren'] === 'boolean'
      ? { withChildren: payload['withChildren'] }
      : {}),
  };
}

function departure(
  context: FeatureOperationContext,
  request: DepartRequest,
  returning: boolean,
): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId } = context;
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  if (state.world.agents[actorId] === undefined) return refuse('unknown-resident');
  // Whoever moves for good takes what they have in hand and what they saved, and the children they
  // say; what they owe and are owed stands. Whoever goes for a while leaves all of it as it is.
  const settles = !returning && request.mode === 'settle';
  const wards = dependentsOf(context);
  if (settles) {
    const blocked = settlingElsewhereBlocker({ projection: state.world, residentId: actorId });
    if (blocked !== undefined) return refuse(blocked);
    if (wards.length > 0 && request.withChildren === undefined)
      return refuse(refusal('migration:children', { wardIds: wards }));
  }
  const children = settles && request.withChildren === true ? wards : [];
  const left =
    settles && request.withChildren === false ? wards : returning || settles ? [] : wards;
  const { policies } = context;
  const { credit } = policies;
  let world = state.world;
  const worldEvents: WorldEvent[] = [];
  const add = (events: readonly WorldEvent[]) => {
    for (const event of events) {
      world = applyWorldEvent(world, event);
      worldEvents.push(event);
    }
  };
  const nextSequence = () => state.worldSequence + worldEvents.length + 1;
  if (settles)
    for (const id of [actorId, ...children]) {
      add(
        settlingElsewhereEvents({
          projection: world,
          simulationId: manifest.simulationId,
          requestId: `${requestId}:settling:${id}`,
          nextSequence: nextSequence(),
          residentId: id,
        }),
      );
      const saved = withdrawableDepositBalance(world.bank, asAgentId(id));
      if (saved > 0) {
        const events = dispatchOpenWorldCommand({
          state: applyOpenSocietyEffects(state, { worldEvents }),
          manifest,
          policies,
          actorId: id,
          requestId: `${requestId}:savings:${id}`,
          commandType: 'AgentWithdraw',
          payload: { amount: saved },
        });
        if (!events.some((event) => event.type === 'ActionRejected')) add(events);
      }
    }
  for (const wardId of settles ? left : []) {
    const { guardianId, succeeds } = guardianOfWard(
      state,
      context.definition,
      wardId,
      new Set([actorId]),
    )!;
    add([
      guardianshipEvent({
        state,
        manifest,
        id: `${requestId}:guardianship:${wardId}`,
        sequence: nextSequence(),
        wardId,
        guardianId,
        ...(succeeds === undefined ? {} : { succeeds }),
      }),
    ]);
  }
  const route = civRouteTo(federation, request.toTown);
  // One fare a head, all out of the purse of whoever decides.
  const fareCents =
    route === undefined
      ? 0
      : migrationFareCents(route.distanceKm, route.passenger.farePerKm) * (1 + children.length);
  const journeys: MigrationJourney[] = [];
  for (const id of [actorId, ...children]) {
    const own = world.agents[id]!;
    const mine = id === actorId;
    const fare = mine ? fareCents : 0;
    const decision = residentDepartureEvent({
      projection: world,
      federation,
      simulationId: manifest.simulationId,
      requestId: mine ? requestId : `${requestId}:${id}`,
      nextSequence: nextSequence(),
      actorId: id,
      toTown: request.toTown,
      mode: request.mode,
      cashCents: settles ? Math.max(0, Math.floor(own.balance) - fare) : request.cashCents,
      fareCents: fare,
      ...(settles ? { goods: own.inventory } : {}),
      returning,
      escorted: !mine,
      dependentIds: mine && !settles ? left : [],
      memorySummary: memorySummaryOf(state, id),
      person: {
        ...migrantPersonOf({ state, manifest, credit, toTown: request.toTown }, id),
        ...(mine ? {} : { guardianId: actorId }),
      },
      notebook: notebookOf(state, id),
    });
    if (decision.kind === 'refused') return refuse(decision.reason);
    add([decision.event]);
    journeys.push(decision.journey);
    add(
      residentTownAbsenceEvents({
        projection: world,
        simulationId: manifest.simulationId,
        requestId: `${requestId}:${id}`,
        nextSequence: nextSequence(),
        actorId: id,
      }),
    );
  }
  const [journey] = journeys;
  const at = state.world.clock.now;
  const resident = state.residents[actorId];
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
  const experiences = [departureExperience(state.world, journey!, requestId, at)];
  return {
    kind: 'commit',
    capability: returning ? 'migrate.return' : 'migrate.depart',
    effects: settles
      ? {
          ...effectsOfGoing({
            state,
            manifest,
            requestId,
            going: journeys.map((one) => ({
              residentId: one.actorId,
              cause: 'lives-elsewhere' as const,
            })),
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
      journeyId: journey!.journeyId,
      toTown: journey!.toTown,
      mode: journey!.mode,
      returning: journey!.returning,
      cashCents: journey!.cashCents,
      fareCents: journey!.fareCents,
      departsAt: journey!.departsAt,
      arrivesAt: journey!.arrivesAt,
      ...(children.length === 0 ? {} : { children }),
      ...(journey!.goods === undefined ? {} : { goods: journey!.goods }),
    },
  };
}

/** Money now for something not settled in another town: what they owe there, before it falls due. */
function affairPay(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId, payload } = context;
  const federation = federationOf(context);
  const found = affairsElsewhereOf(state.world, actorId).find(
    (one) => one.affair.id === payload['affairId'] && one.affair.kind === 'debt',
  );
  if (federation === undefined || found?.affair.kind !== 'debt')
    return refuse(refusal('obligation:unknown'));
  if (found.moneySent) return refuse(refusal('obligation:already-closed'));
  const { affair, townId } = found;
  const availableCents = state.world.agents[actorId]?.balance ?? 0;
  if (availableCents < affair.amountCents)
    return refuse(refusal('balance-short', { requiredCents: affair.amountCents, availableCents }));
  return {
    kind: 'commit',
    capability: 'affair.pay',
    effects: {
      worldEvents: [
        townMailSentEvent({
          projection: state.world,
          federation,
          simulationId: manifest.simulationId,
          requestId,
          nextSequence: state.worldSequence + 1,
          kind: 'people.money',
          toTown: townId,
          payload: { personId: actorId, amountCents: affair.amountCents, affairId: affair.id },
          settles: debtKey(townId, affair),
        }),
      ],
    },
    data: { townId, amountCents: affair.amountCents },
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
  'affair.pay': affairPay,
};

export const MIGRATION_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    (Object.keys(RUNNERS) as MigrationOperationName[]).map((name) => [
      name,
      { key: MIGRATION_OPERATION_KEYS[name], run: RUNNERS[name] },
    ]),
  );
