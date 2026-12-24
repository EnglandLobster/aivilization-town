/** A right to use a place runs out at its end, and a firm that was in on it is out. */
import { createEventEnvelope } from '@aivilization/sim-core';
import { firmsOutOfTheirPlace, serviceStateOf, type WorldEvent } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

export function nextServiceBoundary(state: OpenSocietyState): number | undefined {
  const world = state.world;
  if (world === undefined) return undefined;
  const services = serviceStateOf(world);
  const now = world.clock.now;
  let next: number | undefined;
  const consider = (at: number) => {
    if (at > now && (next === undefined || at < next)) next = at;
  };
  for (const grant of Object.values(services.useRights))
    if (grant.status === 'active') consider(grant.to);
  return next;
}

export function serviceCadenceEffects(input: {
  readonly state: OpenSocietyState;
  readonly simulationId: string;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const world = input.state.world;
  if (world === undefined) return undefined;
  const services = serviceStateOf(world);
  const at = world.clock.now;
  const facts: { readonly type: string; readonly payload: unknown }[] = [];
  for (const grant of Object.values(services.useRights)
    .filter((entry) => entry.status === 'active' && entry.to <= at)
    .sort((left, right) => left.grantId.localeCompare(right.grantId, 'en'))) {
    facts.push({ type: 'ServiceUseRightExpired', payload: { grantId: grant.grantId, at } });
  }
  // Out of time in somebody's building, a firm is out of the building.
  if (facts.length > 0)
    for (const placed of firmsOutOfTheirPlace(world, at))
      facts.push({ type: 'EnterprisePlaced', payload: placed });
  if (facts.length === 0) return undefined;
  const worldEvents = facts.map(
    (fact, index) =>
      createEventEnvelope({
        id: `${input.requestId}:${fact.type}:${index}`,
        simulationId: input.simulationId,
        type: fact.type,
        occurredAt: at,
        sequence: input.state.worldSequence + 1 + index,
        payload: fact.payload,
      }) as unknown as WorldEvent,
  );
  return { worldEvents };
}
