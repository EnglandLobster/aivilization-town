/**
 * `regenerating-stock-v1` (premises side): the stock ledger bound to parcels (RFC W2b §4 D13).
 *
 * The stock changes only through the economy's daily regeneration law and committed harvests. A
 * survey is a short on-site process whose reading belongs to the surveyor; the ledger itself never
 * publishes a number. The ledger key is the parcel and commodity, so two parcels never share a
 * stock by accident.
 */
import {
  assertNaturalStockTerms,
  type NaturalStockBinding,
  type NaturalStockTerms,
} from '../naturalStock';
import {
  assertRegeneratingStockLaw,
  settleRegeneratingStock,
  type NaturalStockSurvey,
  type RegeneratingStockLaw,
} from '@aivilization/economy';

export type NaturalStockEntry = {
  readonly parcelId: string;
  readonly commodity: string;
  readonly lawId: string;
  readonly stock: number;
};

export type NaturalStockLedger = Readonly<Record<string, NaturalStockEntry>>;

export function naturalStockKey(parcelId: string, commodity: string): string {
  return `${parcelId}/${commodity}`;
}

export function openNaturalStockLedger(terms: NaturalStockTerms): NaturalStockLedger {
  assertNaturalStockTerms(terms);
  const ledger: Record<string, NaturalStockEntry> = {};
  for (const binding of terms.bindings) {
    const entry = entryOf(binding);
    ledger[naturalStockKey(binding.parcelId, binding.commodity)] = entry;
  }
  return ledger;
}

function entryOf(binding: NaturalStockBinding): NaturalStockEntry {
  return {
    parcelId: binding.parcelId,
    commodity: binding.commodity,
    lawId: binding.lawId,
    stock: binding.openingStock,
  };
}

export function naturalStockEntry(
  ledger: NaturalStockLedger,
  parcelId: string,
  commodity: string,
): NaturalStockEntry | undefined {
  return ledger[naturalStockKey(parcelId, commodity)];
}

/** Fold a committed settlement (the law already ran; the event carries the resulting stock). */
export function applyNaturalStockSettled(
  ledger: NaturalStockLedger,
  input: { readonly parcelId: string; readonly commodity: string; readonly stock: number },
): NaturalStockLedger {
  const entry = naturalStockEntry(ledger, input.parcelId, input.commodity);
  if (entry === undefined) return ledger;
  const next: NaturalStockEntry = { ...entry, stock: input.stock };
  return { ...ledger, [naturalStockKey(entry.parcelId, entry.commodity)]: next };
}
