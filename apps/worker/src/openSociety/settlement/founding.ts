import {
  foundSettlement,
  landOf,
  writeSettlement,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { residentShops } from './shops';

/** The town opens with its ordinary people in it: their houses stand along the streets there are. */
export function foundTownSettlement(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const terms = definition.gen2?.settlement?.town;
  const { spatial } = definition;
  if (terms === undefined || !('roadNodes' in spatial)) return world;
  const { state: town } = foundSettlement({
    seed: `${spatial.mapId}:${definition.gen2?.opening?.seed ?? ''}`,
    terms,
    map: spatial,
    land: landOf,
    residentShops: residentShops(world, definition),
  });
  return writeSettlement(world, { town, sites: {}, flats: {}, trade: [] });
}
