import { describe, expect, test } from 'vitest';
import {
  cargoWeightKg,
  carriageShare,
  decideCarriageAgreement,
  type CarrierQuote,
} from './privateCarriage';

const quote: CarrierQuote = {
  version: 'private-carriage-v1',
  quoteId: 'q',
  carrierId: 'carrier',
  fromAreaId: 'east',
  toAreaId: 'centre',
  pricePerTrip: 300,
  capacityKg: 3_000,
  validUntil: 1_000,
  standingOffer: false,
};

describe('private-carriage-v1', () => {
  test('the trip price is shared by weight: a fuller vehicle is cheaper per shipper', () => {
    expect(carriageShare(quote, 3_000)).toBe(300);
    expect(carriageShare(quote, 1_000)).toBe(100);
    expect(cargoWeightKg([{ commodity: 'rice', quantity: 50 }], () => 1)).toBe(50);
    expect(cargoWeightKg([{ commodity: 'x', quantity: 1 }], () => undefined)).toBeUndefined();
  });

  test('goods must be held, the trip open and the capacity left; else refused by name', () => {
    const base = {
      quote,
      at: 10,
      departed: false,
      cargo: [{ commodity: 'rice', quantity: 50 }],
      weightKg: 50,
      bookedKg: 0,
      shipperStock: { rice: 50 },
      shipperBalance: 100,
    };
    expect(decideCarriageAgreement(base)).toEqual({ accepted: true, weightKg: 50, price: 5 });
    expect(decideCarriageAgreement({ ...base, shipperStock: { rice: 10 } })).toMatchObject({
      reason: 'carriage:cargo-not-held:rice',
    });
    expect(decideCarriageAgreement({ ...base, bookedKg: 2_990 })).toMatchObject({
      reason: 'carriage:trip-capacity-exceeded',
    });
    expect(decideCarriageAgreement({ ...base, departed: true })).toMatchObject({
      reason: 'carriage:trip-departed',
    });
    expect(decideCarriageAgreement({ ...base, at: 2_000 })).toMatchObject({
      reason: 'carriage:quote-expired',
    });
  });
});
