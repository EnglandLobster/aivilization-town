import {
  premisesAtLocation,
  mayResideWorldPremises,
  resolveResidentialOccupancy,
  type ResidentImmigrationState,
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
      ...(state.world.residentImmigration
        ? {
            newcomers: newcomerRule(
              state.world.residentImmigration,
              !!state.world.premises?.openResidence,
            ),
          }
        : {}),
    },
    effects: {},
  };
}

/** The public arrival rule and the facts of its latest evaluation (no new count is made here). */
function newcomerRule(s: ResidentImmigrationState, openResidence: boolean) {
  return {
    policy: s.policy,
    rule: `Once per interval: arrivals = min(maxArrivalsPerInterval, vacant homes a newcomer can occupy, maxPopulation - population). A vacant home is a free slot in a residential place without a building access list${openResidence ? ', or in a usable residence building whose controller set residence=open,' : ''} that also has room for one more person present. Each newcomer moves into the place with the most free slots and arrives there.`,
    nextEvaluationAt: s.evaluatedAt + s.policy.intervalMs,
    latestEvaluation: s.last ?? null,
  };
}
