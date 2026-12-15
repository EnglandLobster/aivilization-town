/**
 * Found a `county-town-2024-v2` town with its real private sector (integration wiring, track F).
 *
 * Track F's `applyCountyV2Founding` materialises the opening transcript through the ordinary
 * enterprise aggregate and returns its states and facts. This adapter turns that result into the
 * founding world's enterprise slice and its money: a founded v2 town starts with the planned
 * private firms, employees, cash and inventory instead of an empty private sector (the W1 soak's
 * gap #2). The enterprise facts stay in the opening artifact (the county definition's
 * `openingBalanceSheet`), not in a second ledger.
 *
 * Every other definition returns `undefined`, so v0 and `county-town-2024-v1` founding is
 * untouched.
 */
import type { EnterpriseState } from '@aivilization/enterprise';
import type { TownDefinition } from '@aivilization/world';
import {
  applyCountyV2Founding,
  countyV2OpeningOfDefinition,
  type CountyV2Opening,
} from '@aivilization/content/countyTown2024V2';
import { countyV3OpeningOfDefinition } from '@aivilization/content/countyTown2024V3';
import { civV5OpeningOfDefinition } from '@aivilization/content/civilization2024V5';
import { civG2OpeningOfDefinition } from '@aivilization/content/civilization2024G2';
import { countyG2OpeningOfDefinition } from '@aivilization/content/countyTown2024G2';

/**
 * The county opening a definition was founded on: the v2 reader (v2, v2b and their arms), the v3
 * reader (`county-town-2024-v3`, the same opening under the W3 id) or the civ-v5 member reader (the
 * county opening under the member's resident namespace). Every other definition has none.
 */
export function countyOpeningOfDefinition(definition: TownDefinition): CountyV2Opening | undefined {
  return (
    countyV2OpeningOfDefinition(definition) ??
    countyV3OpeningOfDefinition(definition) ??
    civV5OpeningOfDefinition(definition) ??
    civG2OpeningOfDefinition(definition) ??
    countyG2OpeningOfDefinition(definition)
  );
}

/**
 * The opening of a definition that carries the W3 county part as the v3 town does: v3 itself and
 * the second generation built on it (`county-town-2024-g2`, every size). The W3 readers (transit
 * officials, district connections, the opening fleet) read it.
 */
export function countyV3FamilyOpeningOfDefinition(
  definition: TownDefinition,
): CountyV2Opening | undefined {
  return (
    countyV3OpeningOfDefinition(definition) ??
    countyG2OpeningOfDefinition(definition) ??
    civG2OpeningOfDefinition(definition)
  );
}

type CountyV2FoundingSeed = {
  readonly opening: CountyV2Opening;
  readonly enterprises: readonly EnterpriseState[];
  /** Cash the founding enterprises hold; circulating money must include it. */
  readonly enterpriseCash: number;
  readonly privateEnterpriseCount: number;
  readonly privateEmployeeCount: number;
  readonly inventoryValue: number;
};

/** The opening of a v2 definition and its materialised private sector. */
export function countyV2FoundingSeed(
  definition: TownDefinition | undefined,
): CountyV2FoundingSeed | undefined {
  if (definition === undefined) return undefined;
  const opening = countyOpeningOfDefinition(definition);
  if (opening === undefined) return undefined;
  const result = applyCountyV2Founding(opening);
  return {
    opening,
    enterprises: [...result.enterprises.values()],
    enterpriseCash: result.totalEnterpriseCash,
    privateEnterpriseCount: result.privateEnterpriseCount,
    privateEmployeeCount: result.privateEmployeeCount,
    inventoryValue: result.totalInventoryValue,
  };
}
