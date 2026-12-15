import { describe, expect, test } from 'vitest';
import { parseObservationFactStreamV4 } from '@aivilization/observability';
import { SERVICE_EVENT_TYPES } from '@aivilization/world';
import { isW2bObservedType, translateW2bEvent } from './w2b';

const payloads: Record<string, Record<string, unknown>> = {
  ServiceOfferPublished: {
    offer: {
      offerId: 'offer-1',
      providerId: 'r-1',
      effect: {
        kind: 'use-right',
        asset: { kind: 'room', id: 'home-1' },
        from: 0,
        to: 100,
      },
      priceCents: 500,
      active: true,
      createdAt: 0,
    },
  },
  ServiceOrderChanged: {
    order: {
      orderId: 'o-1',
      customerId: 'r-2',
      providerId: 'r-1',
      effect: {
        kind: 'use-right',
        asset: { kind: 'room', id: 'home-1' },
        from: 0,
        to: 100,
      },
      priceTerms: { priceCents: 500, settlement: 'on-acceptance' },
      status: 'fulfilled',
    },
    change: 'fulfilled',
  },
  ServiceUseRightGranted: {
    grant: {
      grantId: 'g-1',
      orderId: 'o-1',
      customerId: 'r-2',
      providerId: 'r-1',
      asset: { kind: 'room', id: 'home-1' },
      from: 0,
      to: 100,
      status: 'active',
      locationId: 'home-1',
      grantedAt: 0,
    },
  },
  ServiceUseRightExpired: { grantId: 'g-1', at: 100 },
  ServiceUseRecorded: {
    use: {
      useId: 'u-1',
      grantId: 'g-1',
      orderId: 'o-1',
      actorId: 'r-2',
      asset: { kind: 'room', id: 'home-1' },
      at: 10,
    },
  },
  ServiceOccupancyRecorded: {
    occupancy: {
      occupancyId: 'occ-1',
      orderId: 'o-1',
      providerId: 'r-1',
      venueId: 'home-1',
      from: 0,
      to: 10,
      occupiedAt: 0,
    },
  },
  ServiceShipmentStarted: {
    shipment: {
      shipmentId: 's-1',
      orderId: 'o-1',
      customerId: 'r-2',
      carrierId: 'r-3',
      recipientId: 'r-4',
      fromLocationId: 'a',
      toLocationId: 'b',
      goods: [{ commodity: '大米', quantity: 2 }],
      vehicleId: 'v-1',
      fuel: { commodity: '柴油', quantity: 1 },
      departAt: 0,
      arrivalAt: 100,
      distanceKm: 5,
      status: 'in-transit',
    },
  },
  ServiceShipmentDelivered: { shipmentId: 's-1', at: 100 },
  ServiceEquipmentRestored: { batchId: 'b-1', restored: 0.1, durability: 0.9, at: 100 },
  ServiceEquipmentWorn: {
    batchId: 'b-1',
    wear: 0.02,
    durability: 0.88,
    orderId: 'o-1',
    at: 100,
  },
};

describe('service order observation translations (S6)', () => {
  test('every Service* event translates into a neutral service-order fact', () => {
    expect(SERVICE_EVENT_TYPES).toHaveLength(10);
    for (const type of SERVICE_EVENT_TYPES) {
      expect(isW2bObservedType(type), type).toBe(true);
      const result = translateW2bEvent({
        type,
        payload: payloads[type]!,
        at: 10,
        eventIndex: 0,
      });
      expect(result.recognized, type).toBe(true);
      expect(result.untranslated, type).toBeUndefined();
      expect(result.facts.length, type).toBeGreaterThan(0);
      expect(result.facts[0]!.kind, type).toBe('service-order');
    }
  });

  test('the emitted service facts validate under observation-facts-v4', () => {
    const facts = SERVICE_EVENT_TYPES.flatMap((type, index) =>
      translateW2bEvent({
        type,
        payload: payloads[type]!,
        at: 1_000 + index,
        eventIndex: index,
      }).facts.map((fact, ordinal) => ({
        ...fact,
        factId: `fact-${type}-${ordinal}`,
        simulationTime: 1_000 + index,
        origin: { commit: 1, eventIndex: index, eventType: type },
      })),
    );
    const stream = parseObservationFactStreamV4({
      contract: 'observation-facts-v4',
      source: { simulationId: 's', seed: 'seed', manifestDigest: 'digest' },
      window: { from: 0, to: 2_000 },
      facts,
      untranslated: { total: 0, byEventType: {} },
    });
    expect(stream.facts).toHaveLength(facts.length);
    expect(stream.facts.every((fact) => fact.kind === 'service-order')).toBe(true);
  });
});
