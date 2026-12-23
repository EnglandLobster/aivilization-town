/** How long somebody has worked at a trade, for those who read it; and the opening's own hands. */
import {
  practiceHoursOf,
  proficiencyStep,
  tradesOf,
  withPractice,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

const HOUR_MS = 3_600_000;

/** The opening's owners and hands already know the trade of their firm. */
export function foundOpeningPractice(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const terms = definition.gen2?.proficiency;
  if (terms === undefined) return world;
  return Object.values(world.enterprises).reduce(
    (founded, { ownerAgentId, employeeAgentIds, industryTag }) =>
      [...new Set([ownerAgentId, ...employeeAgentIds])]
        .filter((id) => world.agents[id] !== undefined)
        .reduce(
          (next, id) => withPractice(next, id, industryTag, terms.openingHours * HOUR_MS),
          founded,
        ),
    world,
  );
}

/** `312 小时（熟手）`; hours alone in a town without steps. */
export function practiceText(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  residentId: string,
  trade: string,
): string {
  const hours = practiceHoursOf(world, residentId, trade);
  const terms = definition?.gen2?.proficiency;
  return `${Math.floor(hours)} 小时${terms === undefined ? '' : `（${proficiencyStep(terms, hours).label}）`}`;
}

/** `catering 312 小时（熟手）` for every trade they have worked at, the longest first. */
export const tradesText = (
  world: WorldProjection,
  definition: TownDefinition | undefined,
  residentId: string,
): string =>
  tradesOf(world, residentId)
    .map(({ trade }) => `${trade} ${practiceText(world, definition, residentId, trade)}`)
    .join('、');
