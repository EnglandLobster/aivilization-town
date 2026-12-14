/**
 * Keeps product-definition batches in sync with ordinary inventories when goods change hands,
 * are sold through a counter/order, are consumed, spoiled or shipped. Normal inventory keeps the
 * aggregate quantity under the definition id (`pd:...`); this ledger keeps the per-batch profiles
 * and provenance depth so a buyer/seller/process input always sees the actual batches it holds.
 */
import type { WorldProjection } from './projection';
import {
  industryStateOf,
  writeIndustryProjection,
  type IndustryBatchRecord,
  type IndustryProjectionState,
} from './industryProjection';

export type IndustryBatchOwner = {
  readonly kind: 'agent' | 'enterprise' | 'escrow';
  readonly id: string;
};

const EPSILON = 1e-9;
const round = (value: number): number => Math.round(value * 1e9) / 1e9;

const sameOwner = (left: IndustryBatchOwner, right: IndustryBatchOwner): boolean =>
  left.kind === right.kind && left.id === right.id;

export function stockOwner(kind: 'enterprise' | undefined, id: string): IndustryBatchOwner {
  if (id === 'escrow') return { kind: 'escrow', id: 'escrow' };
  return { kind: kind === 'enterprise' ? 'enterprise' : 'agent', id };
}

function managedCommodity(state: IndustryProjectionState, commodity: string): boolean {
  return (
    commodity.startsWith('pd:') ||
    state.products.definitions[commodity] !== undefined ||
    Object.values(state.batches).some((batch) => batch.definitionId === commodity)
  );
}

function matchingBatches(
  state: IndustryProjectionState,
  owner: IndustryBatchOwner,
  commodity: string,
): readonly IndustryBatchRecord[] {
  return Object.values(state.batches)
    .filter(
      (batch) =>
        batch.definitionId === commodity &&
        batch.ownerKind === owner.kind &&
        batch.ownerId === owner.id &&
        batch.quantity > EPSILON,
    )
    .sort((left, right) =>
      left.producedAt !== right.producedAt
        ? left.producedAt - right.producedAt
        : left.batchId.localeCompare(right.batchId, 'en'),
    );
}

/** Move `quantity` of one commodity's batches from one holder to another (or escrow). */
export function moveIndustryInventoryBatches(
  projection: WorldProjection,
  input: {
    readonly commodity: string;
    readonly quantity: number;
    readonly from: IndustryBatchOwner;
    readonly to: IndustryBatchOwner;
    readonly key: string;
  },
): WorldProjection {
  if (!(input.quantity > EPSILON) || sameOwner(input.from, input.to)) return projection;
  const state = industryStateOf(projection);
  if (!managedCommodity(state, input.commodity)) return projection;
  const candidates = matchingBatches(state, input.from, input.commodity);
  const available = candidates.reduce((sum, batch) => sum + batch.quantity, 0);
  if (available + 1e-6 < input.quantity)
    throw new Error(
      `industry-batch-stock-mismatch:${input.commodity}:${available}<${input.quantity}`,
    );
  const batches: Record<string, IndustryBatchRecord> = { ...state.batches };
  let remaining = input.quantity;
  let index = 0;
  for (const batch of candidates) {
    if (remaining <= EPSILON) break;
    const take = Math.min(remaining, batch.quantity);
    if (take >= batch.quantity - EPSILON) {
      delete batches[batch.batchId];
      batches[batch.batchId] = {
        ...batch,
        ownerKind: input.to.kind,
        ownerId: input.to.id,
        quantity: round(batch.quantity),
      };
    } else {
      batches[batch.batchId] = {
        ...batch,
        quantity: round(batch.quantity - take),
      };
      const movedId = `${batch.batchId}:m:${input.key}:${index}`;
      batches[movedId] = {
        ...batch,
        batchId: movedId,
        ownerKind: input.to.kind,
        ownerId: input.to.id,
        quantity: round(take),
      };
    }
    remaining = round(remaining - take);
    index += 1;
  }
  return writeIndustryProjection(projection, { ...state, batches });
}

/** Remove batches from a holder without a destination (consumption, spoilage, sale to outside). */
export function consumeIndustryInventoryBatches(
  projection: WorldProjection,
  input: {
    readonly commodity: string;
    readonly quantity: number;
    readonly owner: IndustryBatchOwner;
    readonly key: string;
  },
): WorldProjection {
  if (!(input.quantity > EPSILON)) return projection;
  const state = industryStateOf(projection);
  if (!managedCommodity(state, input.commodity)) return projection;
  const candidates = matchingBatches(state, input.owner, input.commodity);
  const available = candidates.reduce((sum, batch) => sum + batch.quantity, 0);
  if (available + 1e-6 < input.quantity)
    throw new Error(
      `industry-batch-stock-mismatch:${input.commodity}:${available}<${input.quantity}`,
    );
  const batches: Record<string, IndustryBatchRecord> = { ...state.batches };
  let remaining = input.quantity;
  for (const batch of candidates) {
    if (remaining <= EPSILON) break;
    const take = Math.min(remaining, batch.quantity);
    if (take >= batch.quantity - EPSILON) delete batches[batch.batchId];
    else batches[batch.batchId] = { ...batch, quantity: round(batch.quantity - take) };
    remaining = round(remaining - take);
  }
  void input.key;
  return writeIndustryProjection(projection, { ...state, batches });
}

/** Move batches for every stock transfer of one commerce commit, in order. */
export function moveIndustryInventoryForStockTransfers(
  projection: WorldProjection,
  transfers: readonly {
    readonly from: string;
    readonly to: string;
    readonly fromKind?: 'enterprise';
    readonly toKind?: 'enterprise';
    readonly commodity: string;
    readonly quantity: number;
  }[],
  key: string,
): WorldProjection {
  let next = projection;
  for (const [index, transfer] of transfers.entries())
    next = moveIndustryInventoryBatches(next, {
      commodity: transfer.commodity,
      quantity: transfer.quantity,
      from: stockOwner(transfer.fromKind, transfer.from),
      to: stockOwner(transfer.toKind, transfer.to),
      key: `${key}:${index}`,
    });
  return next;
}
