/**
 * `built-stock-v1` application handlers (Track B).
 *
 * `world` is the integration boundary: it owns no depreciation steepness, capacity rate or
 * demolition split. These functions read the ledger out of `premises.builtStock`, pass the
 * definition law and parcel limits to the premises decisions, and write the returned ledger back.
 * A completed process is the only caller path that produces a fact; settlement and capacity reads
 * change nothing about which facts exist.
 */
import {
  assertBuiltStockLaw,
  completeBuiltStockProcess,
  emptyBuiltStockLedger,
  type BuiltStockContext,
  type BuiltStockDecision,
  type BuiltStockLaw,
  type BuiltStockLedger,
  type BuiltStockProcess,
  type BuiltStockRefusal,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';

/** The ledger of a town that enabled the feature, or `undefined` when it did not. */
export function builtStockLedgerOf(projection: WorldProjection): BuiltStockLedger | undefined {
  return projection.premises?.builtStock;
}
