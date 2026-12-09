/**
 * The `attribute-space-v1` world-event appliers (W2a Track K).
 *
 * Two facts own projection state: a combination law produced a quantified batch, and a person
 * revealed a batch's hidden value. Both apply to the materials slice, which owns batches; the
 * applier never moves a commodity total (inventory stays in the existing tables) and never invents
 * a batch. Registration is a side effect of importing this module; `worldAppliers.ts` imports it,
 * so `projection.ts` is never edited for a new family (RFC §8).
 */
import {
  attributeBatchId,
  attributeBatchEntry,
  emptyAttributeBatchLedger,
  mergeAttributeBatch,
  revealAttributeBatch,
  type AttributeBatchLedger,
} from '@aivilization/materials';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function materialsOf(projection: WorldProjection) {
  const materials = projection.materials;
  if (materials === undefined) throw new Error('attribute-event-without-materials-state');
  return materials;
}

function ledgerOf(projection: WorldProjection): AttributeBatchLedger {
  return materialsOf(projection).attributeBatches ?? emptyAttributeBatchLedger();
}

function withLedger(projection: WorldProjection, ledger: AttributeBatchLedger): WorldProjection {
  return {
    ...projection,
    materials: { ...materialsOf(projection), attributeBatches: ledger },
  };
}

function applyAttributeBatchProduced(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'AttributeBatchProduced' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.commodity)) throw new Error('attribute-batch:commodity');
  if (!isName(payload.ownerId)) throw new Error('attribute-batch:owner');
  if (!isFinite(payload.quantity) || payload.quantity <= 0)
    throw new Error('attribute-batch:quantity');
  if (payload.key === undefined) throw new Error('attribute-batch:key');
  if (!Number.isSafeInteger(payload.at) || payload.at < 0) throw new Error('attribute-batch:at');
  const expectedId = attributeBatchId(payload.ownerId, payload.key);
  if (payload.batchId !== expectedId)
    throw new Error(`attribute-batch:id-mismatch:${payload.batchId}`);
  const ledger = mergeAttributeBatch(ledgerOf(projection), {
    ownerId: payload.ownerId,
    commodity: payload.commodity,
    quantity: payload.quantity,
    key: payload.key,
    producedAt: payload.at,
    ...(payload.placeId === undefined ? {} : { placeId: payload.placeId }),
    ...(payload.processId === undefined ? {} : { processId: payload.processId }),
  });
  return withLedger(projection, ledger);
}

function applyAttributeRevealed(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'AttributeRevealed' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.batchId)) throw new Error('attribute-reveal:batch');
  if (payload.revealedTiming !== 'on-use' && payload.revealedTiming !== 'on-inspection')
    throw new Error('attribute-reveal:timing');
  if (!isName(payload.revealedToId)) throw new Error('attribute-reveal:person');
  const ledger = ledgerOf(projection);
  if (attributeBatchEntry(ledger, payload.batchId) === undefined)
    throw new Error(`attribute-reveal-unknown-batch:${payload.batchId}`);
  return withLedger(
    projection,
    revealAttributeBatch(ledger, {
      batchId: payload.batchId,
      timing: payload.revealedTiming,
      revealedToId: payload.revealedToId,
      at: payload.at,
    }),
  );
}

/** One W2a Track K event applied to the projection; `undefined` means "not this family". */
export function applyAttributeProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'AttributeBatchProduced':
      return applyAttributeBatchProduced(projection, event);
    case 'AttributeRevealed':
      return applyAttributeRevealed(projection, event);
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyAttributeProjectionEvent);
