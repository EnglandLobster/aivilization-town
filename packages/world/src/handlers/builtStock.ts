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
  builtCapacityForUse,
  builtStockSpecOf,
  completeBuiltStockProcess,
  emptyBuiltStockLedger,
  settleBuiltStockLedger,
  type BuiltStockContext,
  type BuiltStockDecision,
  type BuiltStockLaw,
  type BuiltStockLedger,
  type BuiltStockProcess,
  type BuiltStockRefusal,
} from '@aivilization/premises';
import type { BuiltFloorUse } from '@aivilization/premises';
import type { WorldProjection } from '../projection';

/** The ledger of a town that enabled the feature, or `undefined` when it did not. */
export function builtStockLedgerOf(projection: WorldProjection): BuiltStockLedger | undefined {
  return projection.premises?.builtStock;
}

/**
 * Opens the feature on a town whose premises aggregate exists. Seeding is composition data (the
 * definition's building laws), not a journaled fact, exactly as a town's policies are.
 */
export function enableBuiltStock(
  projection: WorldProjection,
  law: BuiltStockLaw,
  parcelAreaM2: Readonly<Record<string, number>> = {},
): WorldProjection {
  assertBuiltStockLaw(law);
  const premises = projection.premises;
  if (premises === undefined) throw new Error('built-stock-needs-premises');
  if (premises.builtStock !== undefined) throw new Error('built-stock-already-enabled');
  return {
    ...projection,
    premises: { ...premises, builtStock: emptyBuiltStockLedger(law, parcelAreaM2) },
  };
}

/** Writes a ledger back into the projection without inventing any other change. */
export function withBuiltStockLedger(
  projection: WorldProjection,
  ledger: BuiltStockLedger,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('built-stock-needs-premises');
  return { ...projection, premises: { ...premises, builtStock: ledger } };
}

/** Lazy depreciation at a touch or a daily checkpoint; absent ledger means nothing to settle. */
export function settleBuiltStockProjection(
  projection: WorldProjection,
  at: number,
  usageByBuilding: Readonly<Record<string, number>> = {},
): WorldProjection {
  const ledger = builtStockLedgerOf(projection);
  if (ledger === undefined) return projection;
  return withBuiltStockLedger(projection, settleBuiltStockLedger(ledger, at, usageByBuilding));
}

/**
 * Completes a process in the world projection. The returned decision carries the one fact the
 * caller appends to the journal; the projection is only advanced when the decision is accepted.
 */
export type BuiltStockWorldCompletion =
  | {
      readonly accepted: true;
      readonly projection: WorldProjection;
      readonly event: Extract<BuiltStockDecision, { accepted: true }>['event'];
    }
  | BuiltStockRefusal;

export function completeBuiltStockProcessInWorld(
  projection: WorldProjection,
  process: BuiltStockProcess,
  at: number,
): BuiltStockWorldCompletion {
  const ledger = builtStockLedgerOf(projection);
  if (ledger === undefined) return { accepted: false, reason: 'built-stock-not-enabled' };
  const context: BuiltStockContext = { law: ledger.law, parcelAreaM2: ledger.parcelAreaM2 };
  const decision = completeBuiltStockProcess(ledger, process, context, at);
  if (!decision.accepted) return decision;
  return {
    accepted: true,
    projection: withBuiltStockLedger(projection, decision.next),
    event: decision.event,
  };
}

/** Facility capacity derived from the building's floor areas and the definition law. */
export function builtStockCapacity(
  projection: WorldProjection,
  buildingId: string,
  use: BuiltFloorUse,
): number {
  const ledger = builtStockLedgerOf(projection);
  if (ledger === undefined) return 0;
  const building = ledger.buildings[buildingId];
  if (building === undefined) return 0;
  return builtCapacityForUse(building, builtStockSpecOf(building, ledger.law), use);
}

/** The demolition streams a waste handler or an observation reads: exactly the ledger's totals. */
export function builtStockDemolitionStreams(projection: WorldProjection): {
  readonly recoveredGoods: Readonly<Record<string, number>>;
  readonly wasteGoods: Readonly<Record<string, number>>;
} {
  const ledger = builtStockLedgerOf(projection);
  if (ledger === undefined) return { recoveredGoods: {}, wasteGoods: {} };
  return { recoveredGoods: ledger.recoveredGoods, wasteGoods: ledger.wasteGoods };
}
