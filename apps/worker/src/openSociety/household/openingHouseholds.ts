/**
 * The household registry a generation-2 town founds with: the couples and families its opening
 * lists, registered as they are written in the opening (a household's couple as a partnership, its
 * members as one kin link, and each named relative outside the household as a kin link of two),
 * with who is whose parent.
 * Before this a g2 town founded with an empty registry: its sixteen opening households existed only
 * in the residents' backgrounds, so care and succession found no family. A generation-1 definition keeps the empty registry.
 */
import type { TownDefinition } from '@aivilization/world';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import {
  emptyHouseholdRegistry,
  type HouseholdKin,
  type HouseholdPartnership,
  type HouseholdRegistryState,
} from './householdTypes';
import { lineageOfKnown } from './family';

export function openingHouseholdRegistry(
  definition: TownDefinition | undefined,
  at: number,
): HouseholdRegistryState {
  const empty = emptyHouseholdRegistry();
  if (definition?.gen2 === undefined) return empty;
  const opening = countyOpeningOfDefinition(definition);
  if (opening === undefined) return empty;
  const partnerships: Record<string, HouseholdPartnership> = {};
  const kin: Record<string, HouseholdKin> = {};
  const inHousehold = new Map<string, string>();
  for (const household of opening.households) {
    for (const id of household.memberIds) inHousehold.set(id, household.householdId);
    if (household.partnerIds !== undefined) {
      const [first, second] = [...household.partnerIds].sort();
      const id = `opening-${household.householdId}`;
      partnerships[id] = {
        id,
        memberIds: [first!, second!],
        since: at,
        status: 'active',
      };
    }
    if (household.memberIds.length >= 2) {
      const id = `opening-kin-${household.householdId}`;
      kin[id] = {
        id,
        memberIds: [...household.memberIds].sort(),
        registeredAt: at,
      };
    }
  }
  // Relatives in other households (an elderly couple's children who moved out).
  for (const relation of opening.relationships) {
    if (relation.kind !== 'family' && relation.kind !== 'parent') continue;
    if (inHousehold.get(relation.fromId) === inHousehold.get(relation.toId)) continue;
    const pair = [relation.fromId, relation.toId].sort();
    const id = `opening-kin-${pair.join('+')}`;
    if (kin[id] !== undefined) continue;
    kin[id] = { id, memberIds: pair, registeredAt: at };
  }
  const { people = [], parentsOf = {} } = definition.civ?.migration?.relatives ?? {};
  const lineage = Object.fromEntries([
    ...Object.entries(lineageOfKnown(people)),
    ...opening.residents.map(({ id, gender }) => [
      id,
      {
        gender,
        parentIds: [
          ...opening.relationships
            .filter((relation) => relation.kind === 'parent' && relation.toId === id)
            .map((relation) => relation.fromId),
          ...(parentsOf[id] ?? []),
        ],
      },
    ]),
  ]);
  return { ...empty, partnerships, kin, lineage };
}
