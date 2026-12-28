/**
 * Between two towns of the county: riding the bus there and back, moving there for good, and paying
 * there what was left open. Each act commits one batch that carries its mail (D4); the rules that
 * refuse a journey are `@aivilization/society`'s, named and in a fixed order.
 */
import { firmReservesOnExit } from '../enterprise/firmDues';
import { withdrawableDepositBalance } from '@aivilization/credit';
import { asAgentId, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  migrationFareCents,
  type MigrationJourney,
  type MigrationMode,
  ANSWERS_ELSEWHERE,
  type AnswerElsewhere,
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
  TOWN_PARTY,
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
import { leftAtHome } from '../standing/residentStanding';
import { applyOpenSocietyEffects } from '../state';
import { dispatchOpenWorldCommand } from '../worldTools';
import { departureExperience, memorySummaryOf, notebookOf } from './handoff';
import { expectingOf, migrantPersonOf } from './people';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

function federationOf(context: FeatureOperationContext): CivFederationTerms | undefined {
  return readCivMigration(context.state.world)?.federation;
}

/** The children who live here in the actor's care, on record or as their family's next adult. */
function wardsOf({ state, definition, actorId }: FeatureOperationContext): string[] {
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

/** Of those, the ones nobody in town would look after while the actor is out for a while. */
export function wardsLeftAlone(
  context: Pick<FeatureOperationContext, 'state' | 'definition' | 'actorId'>,
): string[] {
  const { state, definition, actorId } = context;
  const away = new Set([
    actorId,
    ...Object.keys(state.world.agents).filter((id) => !isResidentPresent(state.world, id)),
  ]);
  return wardsOf(context as FeatureOperationContext).filter(
    (id) => guardianOfWard(state, definition, id, away)?.guardianId === TOWN_PARTY,
  );
}

type Trip = {
  readonly toTown: string;
  readonly mode: MigrationMode;
  /** Going home from a town they are visiting. */
  readonly returning: boolean;
  /** What a visitor takes along; absent: all they have in hand. */
  readonly cashCents?: number;
  /** A mover's children: whether they come along; absent: they have not said. */
  readonly withChildren?: boolean;
};

function depart(
  context: FeatureOperationContext,
  capability: MigrationOperationName,
  trip: Trip,
): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId } = context;
  const { toTown, mode, returning } = trip;
  const federation = federationOf(context);
  if (federation === undefined) return refuse(refusal('feature-not-enabled'));
  if (state.world.agents[actorId] === undefined) return refuse('unknown-resident');
  // Whoever moves for good takes what they have in hand and what they saved, and the children they
  // say; what they owe and are owed stands. Whoever goes for a while leaves all but their purse.
  const settles = mode === 'settle';
  const wards = settles ? wardsOf(context) : [];
  if (settles) {
    const blocked = settlingElsewhereBlocker({ projection: state.world, residentId: actorId });
    if (blocked !== undefined) return refuse(blocked);
    if (wards.length > 0 && trip.withChildren === undefined)
      return refuse(refusal('migration:children', { wardIds: wards }));
  }
  const children = trip.withChildren === true ? wards : [];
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
          firmReserves: firmReservesOnExit({ ...state, world }, id),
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
  for (const wardId of trip.withChildren === false ? wards : []) {
    const { guardianId, recorded, succeeds } = guardianOfWard(
      state,
      context.definition,
      wardId,
      new Set([actorId]),
    )!;
    // Whose child it is on the register stays here: they only looked after it.
    if (recorded) continue;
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
  const route = civRouteTo(federation, toTown);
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
      toTown,
      mode,
      cashCents: trip.cashCents ?? Math.max(0, Math.floor(own.balance) - fare),
      fareCents: fare,
      // A visitor's things stay at home; what they got while out comes home with them.
      ...(settles || returning ? { goods: own.inventory } : {}),
      returning,
      escorted: !mine,
      dependentIds: settles || returning ? [] : wardsLeftAlone(context),
      memorySummary: memorySummaryOf(state, id),
      person: {
        ...migrantPersonOf({ state, manifest, policies, toTown }, id),
        ...(mine ? {} : { guardianId: actorId }),
        ...(settles ? expectingOf(state, id) : {}),
        ...(settles || returning ? {} : { atHome: leftAtHome(state, manifest, actorId, policies) }),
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
  const journey = journeys[0]!;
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
  const experiences = [departureExperience(state.world, journey, requestId, at)];
  return {
    kind: 'commit',
    capability,
    effects: settles
      ? {
          ...effectsOfGoing({
            state,
            manifest,
            requestId,
            going: journeys.map((one) => ({
              residentId: one.actorId,
              cause: 'lives-elsewhere' as const,
              heirIds: [],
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
      journeyId: journey.journeyId,
      toTown: journey.toTown,
      mode: journey.mode,
      returning: journey.returning,
      cashCents: journey.cashCents,
      fareCents: journey.fareCents,
      departsAt: journey.departsAt,
      arrivesAt: journey.arrivesAt,
      ...(children.length === 0 ? {} : { children }),
      ...(journey.goods === undefined ? {} : { goods: journey.goods }),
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

/**
 * A yes, a no or a word on something agreed in another town: it goes there by letter, with the
 * money that is to be paid at once, and holds when it gets there and still can be done.
 */
function affairAnswer(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId, payload } = context;
  const { affairId, townId, answer, dueAt } = payload;
  const federation = federationOf(context);
  const found = affairsElsewhereOf(state.world, actorId).find(
    (one) => one.affair.id === affairId && one.townId === townId,
  );
  if (federation === undefined || found === undefined || !isAnswer(answer))
    return refuse(refusal('agreement:unknown'));
  const { affair } = found;
  if (found.answered !== undefined) return refuse(refusal('affair:answered', { ref: affair.id }));
  if (affair.kind === 'offer' && answer === 'accept' && affair.signedThere === true)
    return refuse(refusal('affair:signed-there', { townId: found.townId }));
  const payCents =
    affair.kind === 'offer' && answer === 'accept'
      ? (affair.paysCents ?? 0)
      : affair.kind === 'deed' && answer === 'confirm'
        ? (affair.priceCents ?? 0)
        : 0;
  const availableCents = state.world.agents[actorId]?.balance ?? 0;
  if (availableCents < payCents)
    return refuse(refusal('balance-short', { requiredCents: payCents, availableCents }));
  const mail = {
    projection: state.world,
    federation,
    simulationId: manifest.simulationId,
    requestId,
    toTown: found.townId,
  };
  const sent = [
    ...(payCents === 0
      ? []
      : [{ kind: 'people.money' as const, payload: { personId: actorId, amountCents: payCents } }]),
    {
      kind: 'people.answer' as const,
      payload: {
        personId: actorId,
        ref: affair.id,
        answer,
        ...(typeof dueAt === 'number' ? { dueAt } : {}),
      },
    },
  ];
  return {
    kind: 'commit',
    capability: 'affair.answer',
    effects: {
      worldEvents: sent.map((one, index) =>
        townMailSentEvent({ ...mail, ...one, nextSequence: state.worldSequence + 1 + index }),
      ),
    },
    data: { townId: found.townId, ...(payCents === 0 ? {} : { payCents }) },
  };
}
const isAnswer = (value: unknown): value is AnswerElsewhere =>
  ANSWERS_ELSEWHERE.some((one) => one === value);

/** The bus to another town, or home from the one they are visiting. */
function busRide(context: FeatureOperationContext): FeatureOperationOutcome {
  const { toTown, cashCents } = context.payload;
  if (!isName(toTown)) return refuse('invalid-migration-request:toTown');
  if (cashCents !== undefined && !(Number.isSafeInteger(cashCents) && (cashCents as number) >= 0))
    return refuse('invalid-migration-request:cashCents');
  const visit = readCivMigration(context.state.world)?.sojourners[context.actorId];
  return depart(context, 'bus.ride', {
    toTown,
    mode: 'sojourn',
    returning: visit?.homeTown === toTown,
    ...(cashCents === undefined ? {} : { cashCents: cashCents as number }),
  });
}

function migrateDepart(context: FeatureOperationContext): FeatureOperationOutcome {
  const { toTown, withChildren } = context.payload;
  if (!isName(toTown)) return refuse('invalid-migration-request:toTown');
  return depart(context, 'migrate.depart', {
    toTown,
    mode: 'settle',
    returning: false,
    ...(typeof withChildren === 'boolean' ? { withChildren } : {}),
  });
}

const RUNNERS: Readonly<
  Record<MigrationOperationName, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'bus.ride': busRide,
  'migrate.depart': migrateDepart,
  'affair.pay': affairPay,
  'affair.answer': affairAnswer,
};

export const MIGRATION_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    (Object.keys(RUNNERS) as MigrationOperationName[]).map((name) => [
      name,
      { key: MIGRATION_OPERATION_KEYS[name], run: RUNNERS[name] },
    ]),
  );
