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
  assertNaturalStockSurvey,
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

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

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

/**
 * Run the daily law over a whole number of days, taking any committed daily harvests. Every day is
 * applied in order, so one call and several calls ending at the same day are identical.
 */
export function settleNaturalStock(input: {
  readonly ledger: NaturalStockLedger;
  readonly law: RegeneratingStockLaw;
  readonly parcelId: string;
  readonly commodity: string;
  readonly days: number;
  readonly harvestByDay?: readonly number[];
}): {
  readonly ledger: NaturalStockLedger;
  readonly harvested: number;
  readonly stock: number;
} {
  assertRegeneratingStockLaw(input.law);
  const entry = naturalStockEntry(input.ledger, input.parcelId, input.commodity);
  if (entry === undefined) throw new Error('unknown-natural-stock');
  if (entry.lawId !== input.law.lawId) throw new Error('natural-stock-law-mismatch');
  const settled = settleRegeneratingStock({
    law: input.law,
    openingStock: entry.stock,
    days: input.days,
    ...(input.harvestByDay === undefined ? {} : { harvestByDay: input.harvestByDay }),
  });
  const next: NaturalStockEntry = { ...entry, stock: settled.stock };
  return {
    ledger: { ...input.ledger, [naturalStockKey(entry.parcelId, entry.commodity)]: next },
    harvested: settled.harvested,
    stock: settled.stock,
  };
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

/**
 * A survey reads the ledger's committed stock and produces the surveyor's fact. It changes no
 * stock; the surveyor chooses the visibility (private, member scope or public).
 */
export function surveyNaturalStock(input: {
  readonly ledger: NaturalStockLedger;
  readonly surveyId: string;
  readonly parcelId: string;
  readonly commodity: string;
  readonly surveyedBy: string;
  readonly at: number;
  readonly visibility: NaturalStockSurvey['visibility'];
}): NaturalStockSurvey {
  const entry = naturalStockEntry(input.ledger, input.parcelId, input.commodity);
  if (entry === undefined) throw new Error('unknown-natural-stock');
  const survey: NaturalStockSurvey = {
    version: 'regenerating-stock-v1',
    surveyId: input.surveyId,
    parcelId: entry.parcelId,
    commodity: entry.commodity,
    stock: entry.stock,
    surveyedBy: input.surveyedBy,
    at: input.at,
    visibility: input.visibility,
  };
  assertNaturalStockSurvey(survey);
  return survey;
}

/** The entry a caller may read only after its own survey; this helper is for folds and ports. */
export function committedNaturalStock(
  ledger: NaturalStockLedger,
  parcelId: string,
  commodity: string,
): number {
  const entry = naturalStockEntry(ledger, parcelId, commodity);
  if (entry === undefined) throw new Error('unknown-natural-stock');
  if (!isName(entry.lawId)) throw new Error('natural-stock-without-law');
  return Math.max(0, entry.stock);
}
