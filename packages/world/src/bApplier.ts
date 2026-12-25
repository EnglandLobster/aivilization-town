/**
 * The `built-stock-v1` world-event applier (Track B).
 *
 * The three frozen W2a facts are the only way built stock changes. The applier hands each fact to
 * the premises aggregate, which validates it against the law kept beside the ledger and recomputes
 * the exact condition remainder. It owns no rule of its own; it only binds the fact to
 * `projection.premises.builtStock` and leaves every other event to the next registered family.
 *
 * With the feature off, a town has no `builtStock` slice and never emits these facts; the applier
 * returns `undefined` for every other event, so a legacy replay is byte-for-byte untouched.
 */
import { applyBuiltStockEvent } from '@aivilization/premises';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';

type BuiltStockWorldEvent = Extract<
  WorldEvent,
  { type: 'BuiltStockCompleted' | 'BuiltStockRenovated' | 'BuiltStockDemolished' }
>;

const BUILT_STOCK_EVENT_TYPES = new Set<string>([
  'BuiltStockCompleted',
  'BuiltStockRenovated',
  'BuiltStockDemolished',
]);

/** `undefined` means "not a built-stock fact"; a built-stock fact without an enabled slice throws. */
export function applyBuiltStockProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!BUILT_STOCK_EVENT_TYPES.has(event.type)) return undefined;
  const premises = projection.premises;
  if (premises === undefined || premises.builtStock === undefined)
    throw new Error(`built-stock-not-enabled:${event.type}`);
  const fact = event as BuiltStockWorldEvent;
  const builtStock = applyBuiltStockEvent(premises.builtStock, builtStockFactOf(fact));
  return { ...projection, premises: { ...premises, builtStock } };
}

function builtStockFactOf(event: BuiltStockWorldEvent) {
  const payload = event.payload;
  return {
    type: event.type,
    buildingId: payload.buildingId,
    parcelId: payload.parcelId,
    at: payload.at,
    change: payload.change,
    ...(payload.floors === undefined ? {} : { floors: payload.floors }),
    ...(payload.condition === undefined ? {} : { condition: payload.condition }),
    ...(payload.use === undefined ? {} : { use: payload.use }),
    ...(payload.recoveredGoods === undefined ? {} : { recoveredGoods: payload.recoveredGoods }),
    ...(payload.wasteGoods === undefined ? {} : { wasteGoods: payload.wasteGoods }),
    ...(payload.specId === undefined ? {} : { specId: payload.specId }),
    ...(payload.houseTypeId === undefined ? {} : { houseTypeId: payload.houseTypeId }),
    ...(payload.processId === undefined ? {} : { processId: payload.processId }),
  };
}

// Registration is a side effect of importing this module; `worldAppliers.ts` imports it after W1.
registerWorldEventApplier(applyBuiltStockProjectionEvent);
