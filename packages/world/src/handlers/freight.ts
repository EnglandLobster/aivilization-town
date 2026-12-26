/** Lorries that are there now, and what they bring about (`freight.ts`). */
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import { freightOf, freightReceiver, type FreightArrivedPayload } from '../freight';
import { applyWorldEvent, type WorldProjection } from '../projection';
import { readPublicInfraState } from '../publicInfra';
import { resumedWorkEvents } from '../residentLabor';
import { trafficOf } from '../traffic';
import { worksWaitNextDoor } from './interTownTrade';

type Input = Omit<Parameters<typeof resumedWorkEvents>[0], 'at'>;

/** Everything due by now is unloaded; works that have all they need are done, and work goes on. */
export function freightArrivedEvents(input: Input): readonly WorldEvent[] {
  const { projection: w, simulationId, requestId } = input;
  const at = w.clock.now;
  const streets = trafficOf(w) !== undefined;
  const arrived: FreightArrivedPayload['arrived'] = Object.values(freightOf(w))
    .filter(({ lorry, readyAt }) => (lorry?.arrivesAt ?? (streets ? Infinity : readyAt)) <= at)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map(({ id, goods, quantity, for: whom, asked }) => {
      const receiver = freightReceiver(w, whom);
      return {
        id,
        goods,
        quantity,
        for: whom,
        ...(asked === true ? { asked } : {}),
        ...(receiver === undefined ? {} : { receiver }),
      };
    });
  if (arrived.length === 0) return [];
  const events: WorldEvent[] = [];
  let next = w;
  const emit = (event: WorldEvent) => {
    events.push(event);
    next = applyWorldEvent(next, event);
  };
  const base = { simulationId, commandId: requestId, occurredAt: at };
  emit(
    createEventEnvelope({
      ...base,
      id: `${requestId}:arrived`,
      type: 'FreightArrived' as const,
      sequence: input.nextSequence,
      payload: { at, arrived },
    }),
  );
  const waiting = new Set(
    Object.values(freightOf(next)).flatMap((one) => (one.for.kind === 'works' ? one.for.id : [])),
  );
  for (const works of Object.values(readPublicInfraState(next)?.works ?? {}))
    if (
      !waiting.has(works.targetId) &&
      works.short === undefined &&
      !worksWaitNextDoor(next, works.targetId)
    )
      emit(
        createEventEnvelope({
          ...base,
          id: `${requestId}:works:${works.targetId}`,
          type: 'PublicInfraUpgraded' as const,
          sequence: input.nextSequence + events.length,
          payload: works,
        }),
      );
  resumedWorkEvents({
    ...input,
    projection: next,
    at,
    nextSequence: input.nextSequence + events.length,
  }).forEach(emit);
  return events;
}
