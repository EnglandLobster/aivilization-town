import { describe, expect, test } from 'vitest';
import {
  assertPresenceServiceCatalogV2,
  isPresenceSlotKind,
  type PresenceServiceCatalogV2,
} from './presenceServiceV2';

const catalog = (): PresenceServiceCatalogV2 => ({
  version: 'presence-service-v2',
  services: [
    {
      version: 'presence-service-v2',
      serviceId: 'eat-noodles',
      processId: 'cook-noodles',
      slotKind: 'seat-slot',
      slotDurationMs: 1_800_000,
      capacity: 8,
      price: 12,
    },
    {
      version: 'presence-service-v2',
      serviceId: 'stay-night',
      processId: 'make-bed',
      slotKind: 'bed-night',
      slotDurationMs: 28_800_000,
      capacity: 3,
      price: 80,
    },
    {
      version: 'presence-service-v2',
      serviceId: 'haircut',
      processId: 'cut-hair',
      slotKind: 'personal-service',
      slotDurationMs: 1_800_000,
      capacity: 1,
      price: 25,
    },
  ],
});

describe('presence service v2 contract', () => {
  test('accepts the three slot semantics', () => {
    expect(() => assertPresenceServiceCatalogV2(catalog())).not.toThrow();
    for (const kind of ['seat-slot', 'bed-night', 'personal-service'] as const)
      expect(isPresenceSlotKind(kind)).toBe(true);
    expect(isPresenceSlotKind('hotel-night')).toBe(false);
  });

  test('rejects a duplicate id, zero capacity and a bad slot kind', () => {
    expect(() =>
      assertPresenceServiceCatalogV2({
        ...catalog(),
        services: [catalog().services[0]!, catalog().services[0]!],
      }),
    ).toThrow('duplicate');
    expect(() =>
      assertPresenceServiceCatalogV2({
        ...catalog(),
        services: [{ ...catalog().services[0]!, capacity: 0 }],
      }),
    ).toThrow('capacity');
    expect(() =>
      assertPresenceServiceCatalogV2({
        ...catalog(),
        services: [{ ...catalog().services[0]!, slotKind: 'hotel-night' as never }],
      }),
    ).toThrow('slot-kind');
    expect(() => assertPresenceServiceCatalogV2({ ...catalog(), services: [] })).toThrow(
      'services',
    );
    expect(() => assertPresenceServiceCatalogV2({ ...catalog(), version: 'x' as never })).toThrow(
      'version',
    );
  });
});
