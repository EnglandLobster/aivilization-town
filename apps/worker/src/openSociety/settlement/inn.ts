import { commerceFreedomStateOf, type WorldProjection } from '@aivilization/world';

/**
 * What an inn asks for a bed a night: the price of the service it offers under a name for lodging,
 * else what is usual here.
 */
export function nightCentsAt(world: WorldProjection, placeId: string, usualCents: number): number {
  const asked = Object.values(commerceFreedomStateOf(world)?.venues.venues ?? {})
    .filter(
      ({ active, premisesId, serviceLabel }) =>
        active && premisesId === placeId && /住|宿|床/u.test(serviceLabel),
    )
    .sort((a, b) => b.openedAt - a.openedAt)[0]?.unitPrice;
  return Math.round(asked ?? usualCents);
}
