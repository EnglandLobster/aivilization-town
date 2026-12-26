import {
  serviceStateOf,
  vacantShopfronts,
  w3PropertyStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

/** Residents' shops that have something on sale to whoever comes in. */
export const shopsSelling = (world: WorldProjection): number =>
  new Set(
    Object.values(world.residentCommerce?.offers ?? {}).flatMap(
      ({ active, kind, placeId, sellerAccount }) =>
        active && kind === 'goods' && placeId !== undefined && sellerAccount !== undefined
          ? [sellerAccount.id]
          : [],
    ),
  ).size;

/**
 * Shops residents trade in, and those they are about to: a counter, a shop rented and still empty,
 * and one going up. An ordinary shop is only opened for custom they leave.
 */
export function residentShops(world: WorldProjection, definition: TownDefinition): number {
  const occupied = new Set(Object.values(world.enterprises).map(({ placeId }) => placeId));
  const now = world.clock.now;
  const shopfronts = new Set(definition?.w1?.land.shopfronts?.map(({ placeId }) => placeId));
  const vacant = new Set(
    vacantShopfronts(world, definition?.w1?.land.shopfronts ?? []).map(({ placeId }) => placeId),
  );
  const rented = Object.values(serviceStateOf(world).useRights).filter(
    ({ status, to, locationId }) =>
      status === 'active' &&
      to > now &&
      locationId !== undefined &&
      shopfronts.has(locationId) &&
      !vacant.has(locationId) &&
      !occupied.has(locationId),
  );
  const building = Object.values(w3PropertyStateOf(world).construction?.open ?? {}).filter(
    ({ floors }) => floors.some(({ use }) => use === 'commercial'),
  );
  const open = Object.values(world.enterprises).filter(
    ({ status, placeId }) =>
      status === 'active' && placeId !== undefined && shopfronts.has(placeId),
  );
  return open.length + new Set(rented.map(({ locationId }) => locationId)).size + building.length;
}
