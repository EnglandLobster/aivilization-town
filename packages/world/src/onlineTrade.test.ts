import { describe, expect, test } from 'vitest';
import {
  assertOnlineTradeTerms,
  decideOnlineSalesAt,
  emptyOnlineTradeState,
  type OnlineListing,
  type OnlineTradeTerms,
} from './onlineTrade';
import type { OutsidePortV3Terms } from '@aivilization/economy';

const TERMS: OnlineTradeTerms = {
  version: 'online-trade-v1',
  platformName: '网上商城',
  platformFeeBps: 500,
  packagingFeeCents: 150,
  deliveryBaseFeeCents: 400,
  deliveryPerKgFeeCents: 100,
  deliveryDays: 3,
  returnWindowMs: 7 * 86_400_000,
  returnShippingFeeCents: 600,
  saleAt: '15:00',
  countyPickupLocationId: 'county-gate',
  stationIndustryTag: 'express-station',
  stationBusinessName: '快递驿站',
  stationOccupationName: '快递驿站站长',
  courierOccupationName: '快递员',
};

const PORT: OutsidePortV3Terms = {
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: 35,
  freightPerKgKm: 0.12,
  goods: [
    {
      commodity: '稻谷',
      unitWeightKg: 1,
      path: {
        referencePrice: 320,
        meanReversion: 0.15,
        volatility: 0,
        min: 160,
        max: 640,
      },
      importMarkup: 0.12,
      exportDiscount: 0.12,
      dailyImportDepth: 100,
      dailyExportDepth: 10,
    },
  ],
};

const listing = (overrides: Partial<OnlineListing> = {}): OnlineListing => ({
  id: 'online-listing-1',
  sellerId: 'seller',
  asEnterpriseId: 'farm',
  commodity: '稻谷',
  quantity: 20,
  remaining: 20,
  unitPrice: 200,
  createdAt: 0,
  status: 'active',
  ...overrides,
});

describe('online-trade-v1', () => {
  test('terms validate', () => {
    expect(assertOnlineTradeTerms(TERMS)).toBe(TERMS);
    expect(() => assertOnlineTradeTerms({ ...TERMS, platformFeeBps: 12_000 })).toThrow(
      /platform-fee-bps/u,
    );
  });

  test('outside demand caps an online sale by the port daily export depth and price willingness', () => {
    const state = {
      ...emptyOnlineTradeState(),
      listings: { 'online-listing-1': listing() },
    };
    const decided = decideOnlineSalesAt({
      state,
      terms: TERMS,
      portTerms: PORT,
      portSeed: 'seed',
      portUsage: {},
      at: 86_400_000,
    });
    expect(decided.sales).toHaveLength(1);
    const sale = decided.sales[0]!;
    expect(sale.quantity).toBe(10);
    expect(sale.total).toBe(2_000);
    expect(sale.commission).toBe(100);
    expect(sale.packagingFee).toBe(150);
    expect(sale.shippingFee).toBe(1_400);
    expect(sale.netProceeds).toBe(2_000 - 100 - 150 - 1_400);
    expect(sale.transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
    expect(decided.usage['稻谷']?.export).toBe(10);
  });

  test('a listing priced above outside willingness does not sell', () => {
    const state = {
      ...emptyOnlineTradeState(),
      listings: { 'online-listing-1': listing({ unitPrice: 400 }) },
    };
    const decided = decideOnlineSalesAt({
      state,
      terms: TERMS,
      portTerms: PORT,
      portSeed: 'seed',
      portUsage: {},
      at: 86_400_000,
    });
    expect(decided.sales).toHaveLength(0);
    expect(decided.usage['稻谷']).toBeUndefined();
  });
});
