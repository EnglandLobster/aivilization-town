/**
 * `tax-collection-v1` observation seam (W4.F, RFC W4 D10 ①).
 *
 * The per-transaction tax facts (`IncomeTaxCharged`, `TradeTaxCharged`, `SectorTaxCharged`,
 * `DividendTaxCharged`, the closure tax included) keep their own collectors and appliers. Once a
 * town keeps a fiscal ledger, this interceptor applies such a fact through the whole world path
 * (re-entrantly, under its own guard, so the owning applier runs exactly as before) and then folds
 * the committed amount into the ledger's month. A town without a fiscal ledger is never touched.
 */
import { foldPerTransactionTax } from '@aivilization/governance';
import { registerWorldEventInterceptor } from './applierRegistry';
import type { WorldEvent } from './events';
import { applyWorldEvent, type WorldProjection } from './projection';
import { fiscalPeriodAt, readW4MetroState, writeW4MetroState } from './w4MetroApplier';

/** The per-transaction tax facts the fiscal ledger folds by their own type (D10 ①). */
export const PER_TRANSACTION_TAX_EVENT_TYPES: ReadonlySet<string> = new Set([
  'IncomeTaxCharged',
  'TradeTaxCharged',
  'SectorTaxCharged',
  'DividendTaxCharged',
]);

let observing = false;

function taxAmountOf(event: WorldEvent): number {
  const amount = (event.payload as { readonly amount?: unknown }).amount;
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
}

export function observePerTransactionTax(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (observing || !PER_TRANSACTION_TAX_EVENT_TYPES.has(event.type)) return undefined;
  const fiscal = readW4MetroState(projection)?.fiscal;
  if (fiscal === undefined) return undefined;
  observing = true;
  let applied: WorldProjection;
  try {
    applied = applyWorldEvent(projection, event);
  } finally {
    observing = false;
  }
  const amount = taxAmountOf(event);
  if (!(amount > 0)) return applied;
  const period = fiscalPeriodAt(fiscal, event.occurredAt);
  const state = readW4MetroState(applied) ?? {};
  return writeW4MetroState(applied, {
    ...state,
    fiscal: {
      ...(state.fiscal ?? fiscal),
      ...foldPerTransactionTax(state.fiscal ?? fiscal, { eventType: event.type, amount, period }),
    },
  });
}

registerWorldEventInterceptor(observePerTransactionTax);
