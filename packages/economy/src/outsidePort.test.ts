import { describe, expect, test } from 'vitest';
import {
  NEW_PORT_BOOK,
  PORT_DAY_MS,
  decidePortTrade,
  portQuote,
  withPortTrade,
  type OutsidePort,
} from './outsidePort';
import { FULL_SUPPORT, reviewSupport, type GoodSupport, type SupplyDay } from './outsideSupport';

const PORT: OutsidePort = {
  seed: 'seed',
  book: { ...NEW_PORT_BOOK, rescue: false },
  terms: {
    version: 'outside-port',
    currency: 'CNY',
    portDistanceKm: 10,
    freightPerKgKm: 0.1,
    goods: ['小麦', '熟食'].map((commodity) => ({
      commodity,
      unitWeightKg: 1,
      path: { referencePrice: 1000, meanReversion: 1, volatility: 0, min: 500, max: 2000 },
      importMarkup: 0.12,
      exportDiscount: 0.12,
      dailyImportDepth: 1000,
      dailyExportDepth: 1000,
    })),
    drift: { days: 5, most: 0.3 },
    buying: {
      hours: 12,
      kindsAtOnce: 1,
      kindsAtOnceInRescue: 1,
      moreDepth: 0.35,
      dearer: 0.5,
      kinds: [{ id: 'food', label: '收熟食', commodities: ['熟食'] }],
    },
    rescue: {
      drainShare: 0.005,
      buyers: 1,
      atMinute: 900,
      mostOverReference: 0.35,
      maxUnitPrice: 10_000,
      notBought: [],
    },
    weaning: { step: 0.25, rounds: 2, ownShare: 0.8, takenShare: 0.5, needHeld: 0.8 },
  },
};

const traded = (
  port: OutsidePort,
  direction: 'import' | 'export',
  quantity: number,
  day: number,
  commodity = '小麦',
): OutsidePort => ({
  ...port,
  book: withPortTrade(port.book, { commodity, direction, quantity, at: day * PORT_DAY_MS }),
});
const price = (port: OutsidePort, direction: 'import' | 'export', day: number, good = '小麦') =>
  portQuote(port, good, direction, day * PORT_DAY_MS)!.unitPrice;

describe('the outside price follows the town', () => {
  test('buying makes it dearer from the next day, selling pays less, and without trade it is back', () => {
    const usual = price(PORT, 'import', 0);
    let buying = PORT;
    let selling = PORT;
    const asked: number[] = [];
    for (let day = 0; day < 5; day += 1) {
      asked.push(price(buying, 'import', day));
      buying = traded(buying, 'import', 200, day);
      selling = traded(selling, 'export', 200, day);
    }
    expect(asked[0]).toBe(usual);
    expect([...asked].sort((a, b) => a - b)).toEqual(asked);
    // A fifth of what the outside has, every day: a fifth dearer.
    expect(price(buying, 'import', 5)).toBeCloseTo(1200 * 1.12 + 1, 6);
    expect(price(selling, 'export', 5)).toBeCloseTo(800 * 0.88 - 1, 6);
    expect(price(buying, 'import', 10)).toBe(usual);
    expect(price(selling, 'export', 10)).toBe(price(PORT, 'export', 10));
  });

  test('it never goes further than the terms say', () => {
    let port = PORT;
    for (let day = 0; day < 5; day += 1) port = traded(port, 'import', 1000, day);
    expect(price(port, 'import', 5)).toBeCloseTo(1300 * 1.12 + 1, 6);
  });

  test('whatever was traded, no day pays what another day asks', () => {
    for (const commodity of ['小麦', '熟食'])
      for (const direction of ['import', 'export'] as const) {
        let port = PORT;
        const asks: number[] = [];
        const bids: number[] = [];
        for (let day = 0; day < 12; day += 1) {
          asks.push(price(port, 'import', day, commodity));
          bids.push(price(port, 'export', day, commodity));
          if (day < 6) port = traded(port, direction, 1000, day, commodity);
        }
        expect(Math.max(...bids)).toBeLessThan(Math.min(...asks));
      }
  });

  test('the extra buying shrinks with the support, down to common trade', () => {
    const at = (share: number) => {
      const support = { 熟食: { ...FULL_SUPPORT, share } };
      return portQuote({ ...PORT, book: { ...PORT.book, support } }, '熟食', 'export', 0)!;
    };
    expect([1, 0.5, 0].map((share) => at(share).remaining)).toEqual([1350, 1175, 1000]);
    expect(at(0.5).unitPrice).toBeGreaterThan(at(0).unitPrice);
    expect(at(0).unitPrice).toBe(at(0).usualUnitPrice);
    expect(at(0).collected).toBeUndefined();
  });

  test('a trade beyond the quoted depth is refused with what is left', () => {
    const decided = decidePortTrade(traded(PORT, 'import', 900, 0), {
      commodity: '小麦',
      direction: 'import',
      quantity: 200,
      at: 0,
    });
    expect(decided).toEqual({ accepted: false, reason: 'depth-exceeded', remaining: 100 });
  });
});

describe('weaning, good by good', () => {
  const after = (days: readonly SupplyDay[], from: GoodSupport = FULL_SUPPORT) =>
    days.reduce((state, day) => reviewSupport(state, day, PORT.terms.weaning), from);
  const own: SupplyDay = { supplied: 10, taken: 9, imported: 0, failed: false };
  const days = (count: number, day: SupplyDay) => Array.from({ length: count }, () => day);

  test('two good rounds after a first one take one step back, not more', () => {
    expect(after(days(5, own)).share).toBe(1);
    expect(after(days(6, own)).share).toBe(0.75);
    expect(after(days(60, own)).share).toBe(0);
  });

  test('time alone, a dying need, goods from outside or goods nobody here takes earn nothing', () => {
    expect(after(days(60, { ...own, supplied: 0 })).share).toBe(1);
    expect(after(days(60, { ...own, taken: 0 })).share).toBe(1);
    expect(after(days(60, { ...own, imported: 9 })).share).toBe(1);
    expect(after(days(60, { ...own, supplied: 40 })).share).toBe(1);
    const fading = Array.from({ length: 12 }, (_, day) => {
      const taken = 100 * 0.5 ** day;
      return { ...own, supplied: taken, taken };
    });
    expect(after(fading).share).toBe(1);
  });

  test('somebody goes without, or the outside takes the place over: one step is given again', () => {
    const weaned = after(days(12, own));
    expect(weaned.share).toBe(0.5);
    const helped = after([{ ...own, failed: true }], weaned);
    expect(helped).toMatchObject({ share: 0.75, goodRounds: 0 });
    expect(after(days(2, { ...own, taken: 1, imported: 9 }), weaned).share).toBe(0.75);
    // At full support there is nothing to give, but the count starts over.
    expect(after([{ ...own, failed: true }], after(days(4, own)))).toMatchObject({
      share: 1,
      goodRounds: 0,
    });
  });
});
