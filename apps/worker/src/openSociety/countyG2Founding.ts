/**
 * Found a `county-town-2024-g2` (or `civilization-2024-g2`) town with its real private sector.
 */
import type { EnterpriseState } from '@aivilization/enterprise';
import type { TownDefinition } from '@aivilization/world';
import { civG2OpeningOfDefinition } from '@aivilization/content/civilization2024G2';
import {
  applyCountyFounding,
  countyG2OpeningOfDefinition,
  type CountyOpening,
} from '@aivilization/content/countyTown2024G2';

/** The county opening a G2 definition (single-town or civ-g2 member) was founded on. */
export function countyOpeningOfDefinition(definition: TownDefinition): CountyOpening | undefined {
  return countyG2OpeningOfDefinition(definition) ?? civG2OpeningOfDefinition(definition);
}

/** Alias kept for W3 readers on G2 towns. */
export function countyV3FamilyOpeningOfDefinition(
  definition: TownDefinition,
): CountyOpening | undefined {
  return countyOpeningOfDefinition(definition);
}

type CountyG2FoundingSeed = {
  readonly opening: CountyOpening;
  readonly enterprises: readonly EnterpriseState[];
  /** Cash the founding enterprises hold; circulating money must include it. */
  readonly enterpriseCash: number;
  readonly privateEnterpriseCount: number;
  readonly privateEmployeeCount: number;
  readonly inventoryValue: number;
};

/** The opening of a G2 definition and its materialised private sector. */
export function countyG2FoundingSeed(
  definition: TownDefinition | undefined,
): CountyG2FoundingSeed | undefined {
  if (definition === undefined) return undefined;
  const opening = countyOpeningOfDefinition(definition);
  if (opening === undefined) return undefined;
  const result = applyCountyFounding(opening);
  return {
    opening,
    enterprises: [...result.enterprises.values()],
    enterpriseCash: result.totalEnterpriseCash,
    privateEnterpriseCount: result.privateEnterpriseCount,
    privateEmployeeCount: result.privateEmployeeCount,
    inventoryValue: result.totalInventoryValue,
  };
}
