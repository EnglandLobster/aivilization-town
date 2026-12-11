/**
 * The central world-event applier registry (W2a.2 seam).
 *
 * Wave 0's `projection.ts` dispatched W1 facts through a single hard-coded `applyW1ProjectionEvent`
 * call. That made every new feature family edit the projection core. This registry generalizes the
 * seam: each family registers one applier once, and `projection.ts` asks the registry in
 * registration order. A family that does not own an event returns `undefined`, so the next one is
 * tried and the legacy path is untouched.
 *
 * The registry stores functions only; it decides no fact and holds no state. Registration happens
 * when a family module is imported, through `worldAppliers.ts` — a track adds a side-effect import
 * there, never an edit to `projection.ts` (RFC §8).
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export type WorldEventApplier = (
  projection: WorldProjection,
  event: WorldEvent,
) => WorldProjection | undefined;

const registered: WorldEventApplier[] = [];

/**
 * W4.F observation seam: an interceptor sees an event before every registered family and may apply
 * it through the full world path itself (re-entrantly, under its own guard) and then fold a read of
 * the committed result into its own sidecar. It returns `undefined` for every event it leaves alone,
 * so a town without the interceptor's state applies exactly as before. `tax-collection-v1` uses this
 * to fold the per-transaction tax facts other families apply into one fiscal ledger (D10 ①).
 */
const interceptors: WorldEventApplier[] = [];

export function registerWorldEventInterceptor(interceptor: WorldEventApplier): void {
  if (!interceptors.includes(interceptor)) interceptors.push(interceptor);
}

/** Register one family's applier. Registration order is dispatch order. */
export function registerWorldEventApplier(applier: WorldEventApplier): void {
  if (!registered.includes(applier)) registered.push(applier);
}

/** Apply the first registered applier that owns the event; `undefined` when no family does. */
export function applyRegisteredWorldEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  for (const interceptor of interceptors) {
    const next = interceptor(projection, event);
    if (next !== undefined) return next;
  }
  for (const applier of registered) {
    const next = applier(projection, event);
    if (next !== undefined) return next;
  }
  return undefined;
}

/** The registered families, in order: a seam test pins W1 as the first. */
export function registeredWorldEventAppliers(): readonly WorldEventApplier[] {
  return registered;
}
