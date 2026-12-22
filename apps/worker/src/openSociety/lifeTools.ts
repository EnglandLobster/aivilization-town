import {
  premisesAtLocation,
  mayResideWorldPremises,
  resolveResidentialOccupancy,
} from '@aivilization/world';
import { pageItems, ToolRefusal } from './arguments';
import { nearestFirst } from './nearby';
import type { OpenSocietyState } from './types';
import type { ToolExecution } from './informationTools';
/** Where people can live: residential locations, their capacity and current occupancy. */
export function executeLifeTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecution {
  if (name !== 'housing.list') throw new ToolRefusal('unknown-life-command');
  // Nearest homes first; occupancy is counted only for the page that is returned.
  const page = pageItems(
    nearestFirst(
      state.world,
      actorId,
      Object.values(state.world.locations).filter((l) => l.kind === 'residence'),
      (l) => String(l.locationId),
    ),
    args,
  );
  return {
    data: {
      ...page,
      items: page.items.map((l) => {
        const premises = premisesAtLocation(state.world, l.locationId);
        return {
          id: l.locationId,
          name: l.name,
          capacity: l.capacity,
          occupied: resolveResidentialOccupancy(state.world, l.locationId),
          ...(premises
            ? {
                premisesStatus: premises.status,
                condition: premises.condition,
                mayChooseResidence: mayResideWorldPremises(state.world, actorId, l.locationId),
                ...(premises.access.residence ? { residence: premises.access.residence } : {}),
                details: `town premises read --id ${premises.id}`,
              }
            : {}),
        };
      }),
      ...(state.world.residentVitality
        ? {
            population: {
              living: Object.keys(state.world.agents).length,
              died: Object.values(state.world.residentExits?.records ?? {}).filter(
                (r) => r.cause === 'death',
              ).length,
              note: 'A home whose resident died is vacant.',
            },
          }
        : {}),
    },
    effects: {},
  };
}
