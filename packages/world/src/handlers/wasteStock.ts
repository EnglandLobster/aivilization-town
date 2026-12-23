/**
 * `waste-stock-v1` world handlers (Track U).
 *
 * Waste is generated only by a committed consumption or process fact and leaves only through a
 * collection. This module exposes the enable/write helpers and the place pile magnitudes the field
 * handler reads.
 */
import {
  applyWasteFact,
  emptyWasteStockLedger,
  wasteStockEntries,
  type WasteFact,
  type WasteStockLedger,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';

export function wasteStockLedgerOf(projection: WorldProjection): WasteStockLedger | undefined {
  return projection.premises?.wasteStock;
}

export function enableWasteStock(projection: WorldProjection): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('waste-stock-needs-premises');
  if (premises.wasteStock !== undefined) throw new Error('waste-stock-already-enabled');
  return { ...projection, premises: { ...premises, wasteStock: emptyWasteStockLedger() } };
}

export function withWasteStockLedger(
  projection: WorldProjection,
  ledger: WasteStockLedger,
): WorldProjection {
  const premises = projection.premises;
  if (premises === undefined) throw new Error('waste-stock-needs-premises');
  return { ...projection, premises: { ...premises, wasteStock: ledger } };
}

/** The uncollected pile at every place: the field handler's only waste-pile source. */
export function wastePileSources(
  projection: WorldProjection,
): readonly { readonly locationId: string; readonly magnitude: number }[] {
  const ledger = wasteStockLedgerOf(projection);
  if (ledger === undefined) return [];
  const byPlace = new Map<string, number>();
  for (const entry of wasteStockEntries(ledger))
    byPlace.set(entry.locationId, (byPlace.get(entry.locationId) ?? 0) + entry.quantity);
  return [...byPlace.entries()]
    .map(([locationId, magnitude]) => ({ locationId, magnitude }))
    .sort((left, right) =>
      left.locationId < right.locationId ? -1 : left.locationId > right.locationId ? 1 : 0,
    );
}
