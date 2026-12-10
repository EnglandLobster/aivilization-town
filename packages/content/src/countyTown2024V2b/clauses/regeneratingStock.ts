/**
 * `regenerating-stock-v1` and its premises binding for `county-town-2024-v2b`.
 *
 * One law with a real collapse threshold: below `criticalStock` daily recovery is zero. The pond
 * starts at `openingStock` and is controlled by the parcel's control subject (public and open at
 * the opening). `naturalStock` is carried here beside the law so a later track can lift it into
 * `W2bTerms.naturalStock` without a second content file.
 */
export const REGENERATING_STOCK_CLAUSE = {
  version: 'regenerating-stock-v1',
  laws: [
    {
      version: 'regenerating-stock-v1',
      lawId: 'pond-standard',
      carryingCapacity: 100,
      criticalStock: 20,
      segments: [
        { fromStock: 20, dailyRecovery: 8 },
        { fromStock: 60, dailyRecovery: 4 },
        { fromStock: 85, dailyRecovery: 2 },
      ],
      maxDailyEffortYield: 3,
    },
  ],
} as const;

export const NATURAL_STOCK_CLAUSE = {
  version: 'regenerating-stock-v1',
  bindings: [
    {
      version: 'regenerating-stock-v1',
      parcelId: 'parcel-pond-1',
      commodity: 'fish',
      lawId: 'pond-standard',
      openingStock: 90,
    },
  ],
} as const;
