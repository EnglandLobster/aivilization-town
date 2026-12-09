/**
 * `waste-stock-v1` place ledger and replay appliers (Track U).
 *
 * Waste enters a place as a committed fact (consumption or a process) and leaves only through a
 * collection or processing fact. The ledger stores the stock and the period totals, so the exact
 * identity `opening + generated === closing + collected + processed` can be checked from committed
 * facts without a second book. The same stock list is the waste-pile field source: uncollected
 * waste stays where it is (RFC §4 D12).
 */
import { settleWastePeriod, type WastePeriodFlow } from '@aivilization/materials';

export const WASTE_LEDGER_VERSION = 'waste-stock-v1' as const;

export type WasteStockEntry = {
  readonly locationId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly since: number;
};

export type WasteTotals = {
  readonly generated: number;
  readonly collected: number;
  readonly processed: number;
};

export type WasteStockLedger = {
  readonly version: typeof WASTE_LEDGER_VERSION;
  readonly stocks: Readonly<Record<string, Readonly<Record<string, WasteStockEntry>>>>;
  readonly totals: Readonly<Record<string, Readonly<Record<string, WasteTotals>>>>;
};

export type WasteFact =
  | {
      readonly type: 'WasteGenerated';
      readonly locationId: string;
      readonly at: number;
      readonly commodity: string;
      readonly quantity: number;
      readonly source: 'consumption' | 'process';
      readonly processId?: string;
    }
  | {
      readonly type: 'WasteCollected' | 'WasteProcessed';
      readonly locationId: string;
      readonly at: number;
      readonly commodity?: string;
      readonly quantity?: number;
    };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isQuantity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const time = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

export function emptyWasteStockLedger(): WasteStockLedger {
  return { version: WASTE_LEDGER_VERSION, stocks: {}, totals: {} };
}

function totalsOf(ledger: WasteStockLedger, locationId: string, commodity: string): WasteTotals {
  return ledger.totals[locationId]?.[commodity] ?? { generated: 0, collected: 0, processed: 0 };
}

function withTotals(
  ledger: WasteStockLedger,
  locationId: string,
  commodity: string,
  totals: WasteTotals,
): WasteStockLedger {
  return {
    ...ledger,
    totals: {
      ...ledger.totals,
      [locationId]: { ...ledger.totals[locationId], [commodity]: totals },
    },
  };
}

/** Apply one committed waste fact. Throws `invalid-waste-ledger:<detail>` on an impossible one. */
export function applyWasteFact(ledger: WasteStockLedger, fact: WasteFact): WasteStockLedger {
  if (!isName(fact.locationId)) throw new Error('invalid-waste-ledger:location');
  if (!time(fact.at)) throw new Error('invalid-waste-ledger:at');
  if (fact.type === 'WasteGenerated') {
    if (!isName(fact.commodity)) throw new Error('invalid-waste-ledger:commodity');
    if (!isQuantity(fact.quantity)) throw new Error('invalid-waste-ledger:quantity');
    if (fact.source !== 'consumption' && fact.source !== 'process')
      throw new Error('invalid-waste-ledger:source');
    if (fact.source === 'process' && !isName(fact.processId))
      throw new Error('invalid-waste-ledger:process');
    const existing = ledger.stocks[fact.locationId]?.[fact.commodity];
    const quantity = (existing?.quantity ?? 0) + fact.quantity;
    const totals = totalsOf(ledger, fact.locationId, fact.commodity);
    const next: WasteStockLedger = {
      ...ledger,
      stocks: {
        ...ledger.stocks,
        [fact.locationId]: {
          ...ledger.stocks[fact.locationId],
          [fact.commodity]: {
            locationId: fact.locationId,
            commodity: fact.commodity,
            quantity,
            since: existing?.since ?? fact.at,
          },
        },
      },
    };
    return withTotals(next, fact.locationId, fact.commodity, {
      ...totals,
      generated: totals.generated + fact.quantity,
    });
  }

  if (!isName(fact.commodity)) throw new Error('invalid-waste-ledger:commodity');
  if (!isQuantity(fact.quantity)) throw new Error('invalid-waste-ledger:quantity');
  const existing = ledger.stocks[fact.locationId]?.[fact.commodity];
  if (existing === undefined || existing.quantity + 1e-9 < fact.quantity)
    throw new Error('invalid-waste-ledger:removal-above-stock');
  const quantity = existing.quantity - fact.quantity;
  const next: WasteStockLedger = {
    ...ledger,
    stocks: {
      ...ledger.stocks,
      [fact.locationId]: {
        ...ledger.stocks[fact.locationId],
        [fact.commodity]: { ...existing, quantity },
      },
    },
  };
  const totals = totalsOf(ledger, fact.locationId, fact.commodity);
  return withTotals(next, fact.locationId, fact.commodity, {
    generated: totals.generated,
    collected: totals.collected + (fact.type === 'WasteCollected' ? fact.quantity : 0),
    processed: totals.processed + (fact.type === 'WasteProcessed' ? fact.quantity : 0),
  });
}

/** Every stock entry as a flat list; the field source and observation read this. */
export function wasteStockEntries(ledger: WasteStockLedger): readonly WasteStockEntry[] {
  return Object.values(ledger.stocks).flatMap((byCommodity) =>
    Object.values(byCommodity).filter((entry) => entry.quantity > 0),
  );
}

/** The exact period flow for one place and commodity, or `undefined` when no stock ever existed. */
export function wastePeriodFlow(
  ledger: WasteStockLedger,
  locationId: string,
  commodity: string,
): WastePeriodFlow | undefined {
  const entry = ledger.stocks[locationId]?.[commodity];
  const totals = ledger.totals[locationId]?.[commodity];
  if (entry === undefined && totals === undefined) return undefined;
  return settleWastePeriod({
    locationId,
    commodity,
    opening: 0,
    generated: totals?.generated ?? 0,
    collected: totals?.collected ?? 0,
    processed: totals?.processed ?? 0,
  });
}
