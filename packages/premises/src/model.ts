import type { BuiltStockLedger } from './builtStock/aggregate';
import type { UtilityNetworkLedger } from './network/state';
import type { WasteStockLedger } from './environment/waste';
import type { EnvironmentFieldLedger } from './environment/field';

/** The premises part of a town definition. */
export type PremisesTerms = {
  /** Square metres of floor one person takes: what a building or a site holds. */
  readonly areaPerOccupant: number;
};
/** Throws `invalid-premises-terms:<detail>`. */
export function assertPremisesTerms(terms: PremisesTerms): void {
  if (!Number.isFinite(terms?.areaPerOccupant) || terms.areaPerOccupant <= 0)
    throw new Error('invalid-premises-terms:area-per-occupant');
}

/** What stands on the town's land and runs through it; each ledger is there once its clause is on. */
export type PremisesState = PremisesTerms & {
  /** built-stock-v1: the buildings, their law, and what demolition left. */
  readonly builtStock?: BuiltStockLedger;
  /** utility-network-v1: network assets, connections, meters, bills and period facts. */
  readonly utilityNetwork?: UtilityNetworkLedger;
  /** waste-stock-v1: the waste lying at each place. */
  readonly wasteStock?: WasteStockLedger;
  /** environment-field-v1: field readings by place, their sources and who was exposed. */
  readonly environmentFields?: EnvironmentFieldLedger;
};
