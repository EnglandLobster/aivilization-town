/**
 * Goods on the bench: what somebody makes by a recipe of their own, or a firm's shift makes on its
 * line. What goes in leaves the stock when the work begins and what is made enters it when the work
 * is done. Work that is put down before that leaves the batches already done, and the materials of
 * the others go back where they came from.
 *
 * One rule keeps that whole: work ends before its maker or its firm does. Somebody who dies or
 * leaves puts it down first (`workPutDownEvents`), and a firm does not close over it
 * (`firmHasWorkUnderWay`; a shift's own claim says the same of the firm's lines).
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import {
  RECIPE_MAKING_VERSION,
  type RecipeMakingEndedPayload,
  type RecipeMakingStartedPayload,
} from './industryEvents';
import { factoryEventsForStoppedLabor } from './industryFactory';
import { goodsMadeBy, industryStateOf } from './industryProjection';
import { batchesDone, evaluationOfFirst, goodsLeft, goodsUsed } from './partialWork';
import type { WorldProjection } from './projection';

type EventContext = {
  readonly projection: WorldProjection;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

export const makingsUnderWay = (w: WorldProjection): readonly RecipeMakingStartedPayload[] =>
  Object.values(industryStateOf(w).makings ?? {});

export const makingOf = (
  w: WorldProjection,
  actorId: string,
): RecipeMakingStartedPayload | undefined =>
  makingsUnderWay(w).find((one) => one.actorId === actorId);

export const firmHasWorkUnderWay = (w: WorldProjection, enterpriseId: string): boolean =>
  makingsUnderWay(w).some((one) => one.ownerId === enterpriseId);

export const makingEndsAt = (one: RecipeMakingStartedPayload): number =>
  one.at + Math.max(1, Math.round(one.evaluation.durationMs));

/** What a making comes to when it ends at `at`: whole when it is over, else as far as it got. */
export function makingOutcome(making: RecipeMakingStartedPayload, at: number) {
  const batches =
    at >= makingEndsAt(making)
      ? making.batchesToMake
      : batchesDone(making.batchesToMake, at - making.at, making.evaluation.durationMs);
  const evaluation = evaluationOfFirst({ ...making, batches: making.batchesToMake }, batches);
  const goods =
    evaluation === undefined
      ? []
      : goodsMadeBy({
          definitionId: making.definitionId,
          label: making.displayName,
          method: making.method,
          evaluation,
        });
  return {
    batches: evaluation === undefined ? 0 : batches,
    evaluation,
    goods,
    made: Object.fromEntries(goods.map(({ good, quantity }) => [good.goodId, quantity])),
    returned: goodsLeft(goodsUsed(making.evaluation), goodsUsed(evaluation)),
  };
}

export function makingEndedEvent(
  context: Omit<EventContext, 'projection'>,
  making: RecipeMakingStartedPayload,
  reason: RecipeMakingEndedPayload['reason'],
): WorldEvent {
  const at = Math.min(context.at, makingEndsAt(making));
  const { batches, evaluation, made, returned } = makingOutcome(making, at);
  return createEventEnvelope({
    id: `${context.requestId}:making-ended:${making.trialId}`,
    simulationId: context.simulationId,
    commandId: context.requestId,
    type: 'RecipeMakingEnded',
    occurredAt: at,
    sequence: context.nextSequence,
    payload: {
      version: RECIPE_MAKING_VERSION,
      trialId: making.trialId,
      actorId: making.actorId,
      ownerId: making.ownerId,
      ownerKind: making.ownerKind,
      methodId: making.methodId,
      madeOf: making.lineage.parentDefinitionIds,
      definitionId: making.definitionId,
      displayName: making.displayName,
      ...(making.repeated === true ? { repeated: true as const } : {}),
      reason: at >= makingEndsAt(making) ? 'done' : reason,
      ...(evaluation === undefined ? {} : { outcome: evaluation.outcome ?? 'success' }),
      batches,
      ofBatches: making.batchesToMake,
      made,
      returned,
      at,
    } satisfies RecipeMakingEndedPayload,
  }) as WorldEvent;
}

/** At a moment of the town's time: what is done by now, and what its maker is too worn out for. */
export function settledMakingEvents(context: EventContext): readonly WorldEvent[] {
  const { projection: w } = context;
  const critical = w.residentLabor?.configuration.critical;
  return makingsUnderWay(w)
    .flatMap((making) => {
      const body = w.agents[making.actorId]?.physiology;
      const unfit =
        critical !== undefined &&
        body !== undefined &&
        (body.energy <= critical.energy || body.health <= critical.health);
      return makingEndsAt(making) <= context.at || unfit ? [making] : [];
    })
    .sort((a, b) => makingEndsAt(a) - makingEndsAt(b) || (a.trialId < b.trialId ? -1 : 1))
    .map((making, index) =>
      makingEndedEvent(
        { ...context, nextSequence: context.nextSequence + index },
        making,
        'worn-out',
      ),
    );
}

/** Whoever goes for good puts down what they are making first, for themselves or on a shift. */
export function workPutDownEvents(context: EventContext, actorId: string): readonly WorldEvent[] {
  const making = makingOf(context.projection, actorId);
  if (making !== undefined) return [makingEndedEvent(context, making, 'gone')];
  const laborSessionId = context.projection.residentLabor?.process.activeByActor[actorId];
  return laborSessionId === undefined
    ? []
    : factoryEventsForStoppedLabor({ ...context, laborSessionId, reason: 'maker-gone' });
}
