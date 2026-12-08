import { describe, expect, test } from 'vitest';
import {
  assertFacilityCapacity,
  assertLandParcel,
  assertLeaseTerms,
  assertPremisesCapacityTermsV2,
  assertSubleaseWithinParent,
  facilityCapacityOf,
  type LandParcel,
  type LeaseTerms,
} from './index';

const parcel: LandParcel = {
  version: 'land-tenure-v1',
  parcelId: 'parcel-1',
  owner: 'public',
  areaSqm: 200,
  use: 'workshop',
  zoneId: 'zone-a',
};

const parent: LeaseTerms = {
  version: 'land-tenure-v1',
  leaseId: 'lease-parent',
  parcelId: 'parcel-1',
  lessorId: 'town',
  lesseeId: 'a',
  use: 'workshop',
  from: 0,
  to: 100,
  rentPerPeriod: 10,
  due: { version: 'due-schedule-v1', cadence: 'monthly', firstDueAt: 30, graceMs: 1 },
  transferable: true,
  subleaseAllowed: true,
};

const child: LeaseTerms = {
  ...parent,
  leaseId: 'lease-child',
  lessorId: 'a',
  lesseeId: 'b',
  from: 10,
  to: 90,
};

describe('premises-capacity-v2 contract', () => {
  const terms = {
    version: 'premises-capacity-v2',
    facilities: [
      {
        kind: 'stove',
        role: 'production',
        capacity: { semantics: 'time-slot', slots: 2, slotMs: 60_000 },
      },
      {
        kind: 'field',
        role: 'production',
        capacity: { semantics: 'area-season', areaSqm: 100, seasons: ['spring'] },
      },
      {
        kind: 'bay',
        role: 'market',
        capacity: { semantics: 'storage', maxQuantity: 100, maxKinds: 4 },
      },
    ],
  } as const;

  test('accepts all three semantics and finds a kind', () => {
    expect(() => assertPremisesCapacityTermsV2(terms)).not.toThrow();
    expect(facilityCapacityOf(terms, 'stove')).toEqual({
      semantics: 'time-slot',
      slots: 2,
      slotMs: 60_000,
    });
    expect(facilityCapacityOf(terms, 'missing')).toBeUndefined();
  });

  test('refuses unknown semantics, duplicate kinds and bad numbers', () => {
    expect(() => assertFacilityCapacity({ semantics: 'weight' } as never)).toThrow(
      'invalid-facility-capacity:semantics',
    );
    expect(() => assertFacilityCapacity({ semantics: 'time-slot', slots: 0, slotMs: 1 })).toThrow(
      'invalid-facility-capacity:slots',
    );
    expect(() =>
      assertFacilityCapacity({ semantics: 'area-season', areaSqm: 1, seasons: [] }),
    ).toThrow('invalid-facility-capacity:seasons');
    expect(() =>
      assertFacilityCapacity({ semantics: 'storage', maxQuantity: 1, maxKinds: 0 }),
    ).toThrow('invalid-facility-capacity:max-kinds');
    expect(() =>
      assertPremisesCapacityTermsV2({
        version: 'premises-capacity-v2',
        facilities: [terms.facilities[0], terms.facilities[0]],
      }),
    ).toThrow('invalid-premises-capacity:duplicate-kind:stove');
    expect(() =>
      assertPremisesCapacityTermsV2({
        version: 'premises-capacity-v2',
        facilities: [{ kind: 'x', role: 'y', capacity: { semantics: 'time-slot' } as never }],
      }),
    ).toThrow('invalid-premises-capacity:invalid-facility-capacity:slots');
    expect(() => assertPremisesCapacityTermsV2({ version: 'v0' as never, facilities: [] })).toThrow(
      'invalid-premises-capacity:version',
    );
    expect(() => assertPremisesCapacityTermsV2(null as never)).toThrow(
      'invalid-premises-capacity:shape',
    );
  });
});

describe('land-tenure-v1 contract', () => {
  test('accepts a parcel, a lease and a contained sublease', () => {
    expect(() => assertLandParcel(parcel)).not.toThrow();
    expect(() => assertLeaseTerms(parent)).not.toThrow();
    expect(() => assertSubleaseWithinParent({ parent, child })).not.toThrow();
  });

  test('refuses a bad parcel', () => {
    expect(() => assertLandParcel({ ...parcel, owner: 'private' as never })).toThrow(
      'invalid-land-parcel:owner',
    );
    expect(() => assertLandParcel({ ...parcel, areaSqm: 0 })).toThrow('invalid-land-parcel:area');
    expect(() => assertLandParcel({ ...parcel, use: '' })).toThrow('invalid-land-parcel:use');
    expect(() => assertLandParcel({ ...parcel, zoneId: '' })).toThrow('invalid-land-parcel:zone');
    expect(() => assertLandParcel({ ...parcel, version: 'x' as never })).toThrow(
      'invalid-land-parcel:version',
    );
    expect(() => assertLandParcel(null as never)).toThrow('invalid-land-parcel:shape');
  });

  test('refuses a lease that cannot hold, or a sublease outside its parent', () => {
    expect(() => assertLeaseTerms({ ...parent, lesseeId: 'town' })).toThrow(
      'invalid-lease:self-lease',
    );
    expect(() => assertLeaseTerms({ ...parent, to: 0 })).toThrow('invalid-lease:term');
    expect(() => assertLeaseTerms({ ...parent, rentPerPeriod: 0 })).toThrow('invalid-lease:rent');
    expect(() => assertLeaseTerms({ ...parent, due: { ...parent.due, graceMs: -1 } })).toThrow(
      'invalid-lease:invalid-due-schedule:grace',
    );
    expect(() => assertLeaseTerms({ ...parent, due: 'x' as never })).toThrow('invalid-lease:');
    expect(() =>
      assertSubleaseWithinParent({ parent: { ...parent, subleaseAllowed: false }, child }),
    ).toThrow('invalid-sublease:not-allowed');
    expect(() =>
      assertSubleaseWithinParent({ parent, child: { ...child, parcelId: 'other' } }),
    ).toThrow('invalid-sublease:parcel');
    expect(() => assertSubleaseWithinParent({ parent, child: { ...child, from: -1 } })).toThrow(
      'invalid-lease:term',
    );
    expect(() => assertSubleaseWithinParent({ parent, child: { ...child, to: 200 } })).toThrow(
      'invalid-sublease:term',
    );
    expect(() => assertSubleaseWithinParent({ parent, child: { ...child, use: 'home' } })).toThrow(
      'invalid-sublease:use',
    );
    expect(() =>
      assertSubleaseWithinParent({ parent, child: { ...child, lessorId: 'x' } }),
    ).toThrow('invalid-sublease:lessor');
  });
});
