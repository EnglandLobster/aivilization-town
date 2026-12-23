import { describe, expect, test } from 'vitest';
import {
  assertOnlineTradeTerms,
  decideOnlineSalesAt,
  emptyOnlineTradeState,
  type OnlineListing,
  type OnlineTradeTerms,
} from './onlineTrade';
import { NEW_PORT_BOOK, type OutsidePortTerms } from '@aivilization/economy';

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

const PORT: OutsidePortTerms = {
  version: 'outside-port',
  currency: 'CNY',
  portDistanceKm: 35,
  freightPerKgKm: 0.12,
  drift: { days: 5, most: 0.3 },
  buying: { hours: 12, kindsAtOnce: 1, kindsAtOnceInRescue: 1, moreDepth: 0, dearer: 0, kinds: [] },
  rescue: {
    drainShare: 0.005,
    buyers: 1,
    atMinute: 900,
    mostOverReference: 0.35,
    maxUnitPrice: 10_000,
    notBought: [],
  },
  weaning: { step: 0.25, rounds: 2, ownShare: 0.8, takenShare: 0.5, needHeld: 0.8 },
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
    const sales = decideOnlineSalesAt({
      state,
      terms: TERMS,
      port: { terms: PORT, seed: 'seed', book: NEW_PORT_BOOK },
      at: 86_400_000,
    });
    expect(sales).toHaveLength(1);
    const sale = sales[0]!;
    expect(sale.quantity).toBe(10);
    expect(sale.total).toBe(2_000);
    expect(sale.commission).toBe(100);
    expect(sale.packagingFee).toBe(150);
    expect(sale.shippingFee).toBe(1_400);
    expect(sale.netProceeds).toBe(2_000 - 100 - 150 - 1_400);
    expect(sale.transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
  });

  test('a listing priced above outside willingness does not sell', () => {
    const state = {
      ...emptyOnlineTradeState(),
      listings: { 'online-listing-1': listing({ unitPrice: 400 }) },
    };
    const sales = decideOnlineSalesAt({
      state,
      terms: TERMS,
      port: { terms: PORT, seed: 'seed', book: NEW_PORT_BOOK },
      at: 86_400_000,
    });
    expect(sales).toHaveLength(0);
  });
});
