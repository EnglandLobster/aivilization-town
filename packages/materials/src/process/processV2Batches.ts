/**
 * Batch rules for `production-process-v2` (W1 Track A):
 *
 * - a durable batch loses durability per session and cannot be used below zero;
 * - a perishable batch is consumed FIFO by `producedAt`, then `batchId`;
 * - spoilage is decided only on a touch of that commodity or at a daily checkpoint, never by a
 *   per-tick scan (RFC §4 D5). Expired quantity moves to the byproduct ledger, so it never simply
 *   disappears (AGENTS.md §5, RFC §8.3).
 */
import type { OwnedPerishableBatch, ProcessV2Event, ProcessV2State } from './processV2Model';

export type PerishableConsumption = {
  readonly events: readonly ProcessV2Event[];
  /** How much the tracked batches supplied; any shortfall is untracked inventory. */
  readonly fromBatches: number;
  /** The first batch a lien refused; the containing command must reject. */
  readonly blockedBatchId?: string;
};

const byProductionOrder = (a: OwnedPerishableBatch, b: OwnedPerishableBatch): number =>
  a.producedAt - b.producedAt || (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0);

export const perishableBatchesOf = (
  state: ProcessV2State,
  ownerId: string,
  commodity: string,
): readonly OwnedPerishableBatch[] =>
  Object.values(state.perishableBatches)
    .filter((batch) => batch.ownerId === ownerId && batch.commodity === commodity)
    .sort(byProductionOrder);

/**
 * The touch path: first settle every expired batch of this commodity, then take the requested
 * quantity FIFO. It never scans an unrelated commodity.
 */
export function consumePerishableBatches(
  state: ProcessV2State,
  ownerId: string,
  commodity: string,
  quantity: number,
  at: number,
  inventoryDelta: boolean,
  mayConsume?: (batchId: string, remainingQuantity?: number) => boolean,
): PerishableConsumption {
  const events: ProcessV2Event[] = [];
  let remaining = quantity;
  let fromBatches = 0;
  for (const batch of perishableBatchesOf(state, ownerId, commodity)) {
    if (batch.expiresAt !== undefined && batch.expiresAt <= at) {
      events.push({
        type: 'BatchSpoiled',
        batchId: batch.batchId,
        commodity: batch.commodity,
        quantity: batch.quantity,
        at,
        ownerId: batch.ownerId,
      });
      continue;
    }
    if (remaining <= 0) continue;
    const taken = Math.min(batch.quantity, remaining);
    if (taken <= 0) continue;
    if (mayConsume !== undefined && !mayConsume(batch.batchId, batch.quantity - taken))
      return { events, fromBatches, blockedBatchId: batch.batchId };
    events.push({
      type: 'PerishableBatchConsumed',
      batchId: batch.batchId,
      commodity: batch.commodity,
      quantity: taken,
      at,
      ownerId: batch.ownerId,
      inventoryDelta,
    });
    remaining -= taken;
    fromBatches += taken;
  }
  return { events, fromBatches };
}

/**
 * The daily checkpoint: settle every expired batch once. `from` is the last settled checkpoint, so
 * a long advance visits each daily boundary instead of scanning the store every tick.
 */
export function perishableSpoilageAt(
  state: ProcessV2State,
  from: number,
  to: number,
): readonly ProcessV2Event[] {
  const events: ProcessV2Event[] = [];
  for (const batch of Object.values(state.perishableBatches).sort(byProductionOrder))
    if (batch.expiresAt !== undefined && batch.expiresAt <= to && batch.expiresAt > from)
      events.push({
        type: 'BatchSpoiled',
        batchId: batch.batchId,
        commodity: batch.commodity,
        quantity: batch.quantity,
        at: batch.expiresAt,
        ownerId: batch.ownerId,
      });
  return events;
}

/** The checkpoint multiples strictly after `from` and at most `to`. */
export function checkpointsBetween(
  from: number,
  to: number,
  checkpointMs: number,
): readonly number[] {
  const first = Math.floor(from / checkpointMs) * checkpointMs + checkpointMs;
  const result: number[] = [];
  for (let checkpoint = first; checkpoint <= to; checkpoint += checkpointMs)
    result.push(checkpoint);
  return result;
}
