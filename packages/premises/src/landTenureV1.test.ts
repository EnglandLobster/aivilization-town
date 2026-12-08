import { describe, expect, test } from 'vitest';
import {
  applyLandLeaseEvent,
  assertLandGrantPolicy,
  createLandTenureLedger,
  currentLeaseOf,
  decideLeaseRentDue,
  decideLeaseTransfer,
  decidePublicLandGrant,
  decideSublease,
  leaseActiveAt,
  leaseRentDueAt,
  nextLeaseDueAt,
  subleasesOf,
  upgradeSiteToParcel,
  type LandGrantPolicy,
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
const due = { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 100, graceMs: 0 } as const;
const policy: LandGrantPolicy = {
  version: 'land-tenure-v1',
  termMs: 1_000,
  basePremium: 50,
  use: 'workshop',
  zoneId: 'zone-a',
};

function granted() {
  const ledger = createLandTenureLedger([parcel]);
  const decision = decidePublicLandGrant({
    ledger,
    parcelId: parcel.parcelId,
    policy,
    at: 0,
    leaseId: 'lease-root',
    granteeId: 'a',
    premium: 100,
    rentPerPeriod: 10,
    due,
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
}

function child(overrides: Partial<LeaseTerms> = {}): LeaseTerms {
  return {
    version: 'land-tenure-v1',
    leaseId: 'lease-child',
    parcelId: 'parcel-1',
    lessorId: 'a',
    lesseeId: 'b',
    use: 'workshop',
    from: 10,
    to: 90,
    rentPerPeriod: 4,
    due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 20, graceMs: 0 },
    transferable: true,
    subleaseAllowed: true,
    ...overrides,
  };
}

describe('public land grant', () => {
  test('grants one use right, records the premium and keeps one holder per parcel', () => {
    const ledger = granted();
    expect(currentLeaseOf(ledger, 'parcel-1')).toMatchObject({
      leaseId: 'lease-root',
      lesseeId: 'a',
      lessorId: 'public',
      from: 0,
      to: 1_000,
    });
    expect(ledger.currentLeaseByParcel['parcel-1']).toBe('lease-root');
    const again = decidePublicLandGrant({
      ledger,
      parcelId: 'parcel-1',
      policy,
      at: 1,
      leaseId: 'lease-2',
      granteeId: 'b',
      premium: 100,
      rentPerPeriod: 10,
      due,
    });
    expect(again).toEqual({ accepted: false, reason: 'lease:parcel-already-granted' });
  });

  test('refuses a mismatched use, zone, premium, term or unknown parcel', () => {
    const ledger = createLandTenureLedger([parcel]);
    const base = {
      ledger,
      parcelId: 'parcel-1',
      policy,
      at: 0,
      leaseId: 'lease-root',
      granteeId: 'a',
      premium: 50,
      rentPerPeriod: 10,
      due,
    };
    expect(decidePublicLandGrant({ ...base, parcelId: 'missing' })).toEqual({
      accepted: false,
      reason: 'lease:unknown-parcel',
    });
    expect(decidePublicLandGrant({ ...base, policy: { ...policy, use: 'home' } })).toEqual({
      accepted: false,
      reason: 'lease:use-mismatch',
    });
    expect(decidePublicLandGrant({ ...base, policy: { ...policy, zoneId: 'zone-b' } })).toEqual({
      accepted: false,
      reason: 'lease:zone-mismatch',
    });
    expect(decidePublicLandGrant({ ...base, premium: 49 })).toEqual({
      accepted: false,
      reason: 'lease:premium-below-minimum',
    });
    expect(decidePublicLandGrant({ ...base, premium: -1 })).toEqual({
      accepted: false,
      reason: 'lease:invalid-premium',
    });
    expect(decidePublicLandGrant({ ...base, rentPerPeriod: 0 })).toEqual({
      accepted: false,
      reason: 'lease:invalid-rent',
    });
    expect(decidePublicLandGrant({ ...base, policy: { ...policy, termMs: 0 } })).toMatchObject({
      accepted: false,
    });
    expect(
      decidePublicLandGrant({ ...base, policy: { ...policy, version: 'v0' as never } }),
    ).toMatchObject({ accepted: false });
    expect(decidePublicLandGrant({ ...base, leaseId: '' })).toEqual({
      accepted: false,
      reason: 'lease:invalid-id',
    });
    expect(decidePublicLandGrant({ ...base, granteeId: '' })).toEqual({
      accepted: false,
      reason: 'lease:invalid-grantee',
    });
  });

  test('allows a zero premium only when the policy floor is zero', () => {
    const ledger = createLandTenureLedger([parcel]);
    const freePolicy = { ...policy, basePremium: 0 };
    const free = decidePublicLandGrant({
      ledger,
      parcelId: 'parcel-1',
      policy: freePolicy,
      at: 0,
      leaseId: 'lease-root',
      granteeId: 'a',
      premium: 0,
      rentPerPeriod: 1,
      due,
    });
    expect(free.accepted).toBe(true);
    if (free.accepted) expect(free.events[0]).not.toHaveProperty('premium');
    expect(() => assertLandGrantPolicy({ ...policy, basePremium: -1 })).toThrow(
      'invalid-land-grant-policy:premium',
    );
    expect(() => assertLandGrantPolicy({ ...policy, zoneId: '' })).toThrow(
      'invalid-land-grant-policy:zone',
    );
    expect(() => assertLandGrantPolicy({ ...policy, termMs: 0 })).toThrow(
      'invalid-land-grant-policy:term',
    );
    expect(() => assertLandGrantPolicy({ ...policy, use: '' })).toThrow(
      'invalid-land-grant-policy:use',
    );
    expect(() => assertLandGrantPolicy(null as never)).toThrow('invalid-land-grant-policy:shape');
  });
});

describe('lease transfer and sublease', () => {
  test('the current holder transfers an active transferable lease', () => {
    const ledger = granted();
    const decision = decideLeaseTransfer({
      ledger,
      leaseId: 'lease-root',
      fromId: 'a',
      toId: 'b',
      at: 10,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(currentLeaseOf(decision.next, 'parcel-1')?.lesseeId).toBe('b');
    expect(decision.events[0]).toMatchObject({
      type: 'LeaseTransferred',
      previousLesseeId: 'a',
    });
  });

  test('refuses a non-holder, a self-transfer, an inactive or non-transferable lease and a lien', () => {
    const ledger = granted();
    const base = { ledger, leaseId: 'lease-root', fromId: 'a', toId: 'b', at: 10 };
    expect(decideLeaseTransfer({ ...base, leaseId: 'missing' })).toEqual({
      accepted: false,
      reason: 'lease:unknown-lease',
    });
    expect(decideLeaseTransfer({ ...base, toId: 'a' })).toEqual({
      accepted: false,
      reason: 'lease:self-transfer',
    });
    expect(decideLeaseTransfer({ ...base, fromId: 'b', toId: 'c' })).toEqual({
      accepted: false,
      reason: 'lease:not-current-holder',
    });
    expect(decideLeaseTransfer({ ...base, at: 1_000 })).toEqual({
      accepted: false,
      reason: 'lease:not-active',
    });
    expect(decideLeaseTransfer({ ...base, toId: 'public' })).toEqual({
      accepted: false,
      reason: 'lease:self-transfer',
    });
    expect(decideLeaseTransfer({ ...base, lien: { allowed: false, pledgeId: 'p-1' } })).toEqual({
      accepted: false,
      reason: 'lease:pledged',
    });
    const frozen = createLandTenureLedger([parcel]);
    const frozenGrant = decidePublicLandGrant({
      ledger: frozen,
      parcelId: 'parcel-1',
      policy,
      at: 0,
      leaseId: 'lease-root',
      granteeId: 'a',
      premium: 100,
      rentPerPeriod: 10,
      due,
      transferable: false,
    });
    if (!frozenGrant.accepted) throw new Error(frozenGrant.reason);
    expect(
      decideLeaseTransfer({
        ledger: frozenGrant.next,
        leaseId: 'lease-root',
        fromId: 'a',
        toId: 'b',
        at: 10,
      }),
    ).toEqual({ accepted: false, reason: 'lease:not-transferable' });
  });

  test('a holder subleases inside the parent, and an active child blocks transferring the root', () => {
    const ledger = granted();
    const decision = decideSublease({
      ledger,
      parentLeaseId: 'lease-root',
      child: child(),
      at: 10,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(currentLeaseOf(decision.next, 'parcel-1')?.leaseId).toBe('lease-root');
    expect(subleasesOf(decision.next, 'lease-root').map((lease) => lease.leaseId)).toEqual([
      'lease-child',
    ]);
    expect(
      decideLeaseTransfer({
        ledger: decision.next,
        leaseId: 'lease-root',
        fromId: 'a',
        toId: 'b',
        at: 20,
      }),
    ).toEqual({ accepted: false, reason: 'lease:has-active-subleases' });
  });

  test('refuses an out-of-term, wider-use or wrong-lessor sublease and an overlapping one', () => {
    const ledger = granted();
    const base = { ledger, parentLeaseId: 'lease-root', at: 10 } as const;
    expect(decideSublease({ ...base, child: child({ to: 2_000 }) })).toMatchObject({
      accepted: false,
    });
    expect(decideSublease({ ...base, child: child({ use: 'home' }) })).toMatchObject({
      accepted: false,
    });
    expect(decideSublease({ ...base, child: child({ lessorId: 'x' }) })).toEqual({
      accepted: false,
      reason: 'lease:not-current-holder',
    });
    expect(decideSublease({ ...base, parentLeaseId: 'missing', child: child() })).toEqual({
      accepted: false,
      reason: 'lease:unknown-parent',
    });
    expect(
      decideSublease({
        ...base,
        child: child(),
        lien: { allowed: false, pledgeId: 'p-1' },
      }),
    ).toEqual({ accepted: false, reason: 'lease:pledged' });
    const first = decideSublease({ ...base, child: child() });
    if (!first.accepted) throw new Error(first.reason);
    expect(
      decideSublease({
        ledger: first.next,
        parentLeaseId: 'lease-root',
        child: child({ leaseId: 'lease-child-2', from: 20, to: 80 }),
        at: 10,
      }),
    ).toEqual({ accepted: false, reason: 'lease:parcel-already-sublet' });
    expect(
      decideSublease({
        ledger: first.next,
        parentLeaseId: 'lease-root',
        child: child({ leaseId: 'lease-child' }),
        at: 10,
      }),
    ).toEqual({ accepted: false, reason: 'lease:duplicate-lease-id' });
  });

  test('a parent that does not allow subleasing refuses the child', () => {
    const ledger = granted();
    const noSub = decideLandGrantSublease(ledger);
    expect(
      decideSublease({
        ledger: noSub,
        parentLeaseId: 'lease-root',
        child: child(),
        at: 10,
      }),
    ).toMatchObject({ accepted: false });
  });
});

function decideLandGrantSublease(ledger: ReturnType<typeof granted>) {
  const first = ledger.leases['lease-root']!;
  return {
    ...ledger,
    leases: { ...ledger.leases, 'lease-root': { ...first, subleaseAllowed: false } },
  };
}

describe('rent due and breach facts', () => {
  test('pays exactly at a due instant and records the fact', () => {
    const ledger = granted();
    const lease = ledger.leases['lease-root']!;
    expect(leaseRentDueAt(lease, 99)).toBe(false);
    expect(leaseRentDueAt(lease, 100)).toBe(true);
    expect(nextLeaseDueAt(lease, 101)).toBe(86_400_100);
    const paid = decideLeaseRentDue({ ledger, lease, at: 100, payerBalance: 10 });
    expect(paid.accepted).toBe(true);
    if (!paid.accepted) return;
    expect(paid.events[0]).toMatchObject({ type: 'LeaseRentDue', amount: 10, dueAt: 100 });
    expect(paid.next.rentFacts).toEqual([
      {
        leaseId: 'lease-root',
        parcelId: 'parcel-1',
        lessorId: 'public',
        lesseeId: 'a',
        amount: 10,
        dueAt: 100,
        paid: true,
      },
    ]);
  });

  test('an unpaid rent records a breach and moves no money', () => {
    const ledger = granted();
    const lease = ledger.leases['lease-root']!;
    const breach = decideLeaseRentDue({ ledger, lease, at: 100, payerBalance: 9.99 });
    expect(breach.accepted).toBe(true);
    if (!breach.accepted) return;
    expect(breach.events[0]).toMatchObject({
      type: 'LeaseBreached',
      partyId: 'a',
      reason: 'breached',
      amount: 10,
    });
    expect(breach.next.rentFacts[0]).toMatchObject({ paid: false });
    expect(breach.next.breaches[0]).toMatchObject({
      agreementId: 'lease-root',
      partyId: 'a',
      reason: 'breached',
      amount: 10,
    });
  });

  test('refuses a non-due instant and an invalid balance', () => {
    const ledger = granted();
    const lease = ledger.leases['lease-root']!;
    expect(decideLeaseRentDue({ ledger, lease, at: 99, payerBalance: 100 })).toEqual({
      accepted: false,
      reason: 'lease:rent-not-due',
    });
    expect(decideLeaseRentDue({ ledger, lease, at: 100, payerBalance: -1 })).toEqual({
      accepted: false,
      reason: 'lease:invalid-balance',
    });
  });

  test('the cadence only repeats when the schedule says it does', () => {
    const oneOff: LeaseTerms = {
      ...granted().leases['lease-root']!,
      due: { version: 'due-schedule-v1', cadence: 'one-off', firstDueAt: 100, graceMs: 0 },
    };
    expect(nextLeaseDueAt(oneOff, 100)).toBe(100);
    expect(nextLeaseDueAt(oneOff, 101)).toBeUndefined();
    expect(leaseRentDueAt(oneOff, 100)).toBe(true);
    expect(leaseRentDueAt(oneOff, 101)).toBe(false);
    const onEvent: LeaseTerms = {
      ...oneOff,
      due: { version: 'due-schedule-v1', cadence: 'on-event', firstDueAt: 100, graceMs: 0 },
    };
    expect(nextLeaseDueAt(onEvent, 50)).toBeUndefined();
    expect(nextLeaseDueAt(onEvent, 100)).toBeUndefined();
    expect(leaseRentDueAt(onEvent, 100)).toBe(false);
    const monthly: LeaseTerms = {
      ...oneOff,
      due: { version: 'due-schedule-v1', cadence: 'monthly', firstDueAt: 0, graceMs: 0 },
    };
    expect(nextLeaseDueAt(monthly, 2_592_000_000)).toBe(2_592_000_000);
    expect(leaseActiveAt(monthly, 0)).toBe(true);
    expect(leaseActiveAt(monthly, 1_000)).toBe(false);
  });
});

describe('ledger appliers and parcel upgrade', () => {
  test('rejects duplicate parcels and duplicate root leases', () => {
    expect(() => createLandTenureLedger([parcel, parcel])).toThrow('duplicate-land-parcel');
    const ledger = granted();
    expect(() =>
      applyLandLeaseEvent(ledger, {
        type: 'LeaseSigned',
        lease: { ...ledger.leases['lease-root']!, leaseId: 'lease-2' },
        at: 1,
      }),
    ).toThrow('parcel-already-granted');
  });

  test('rejects a child with an unknown parent and a transfer from the wrong holder', () => {
    const ledger = createLandTenureLedger([parcel]);
    expect(() =>
      applyLandLeaseEvent(ledger, {
        type: 'LeaseSigned',
        lease: child({ parentLeaseId: 'missing' }),
        at: 10,
        parentLeaseId: 'missing',
      }),
    ).toThrow('unknown-parent-lease');
    const g = granted();
    expect(() =>
      applyLandLeaseEvent(g, {
        type: 'LeaseTransferred',
        lease: { ...g.leases['lease-root']!, lesseeId: 'b' },
        previousLesseeId: 'b',
        at: 10,
      }),
    ).toThrow('lease-holder-mismatch');
    expect(() =>
      applyLandLeaseEvent(g, {
        type: 'LeaseTransferred',
        lease: { ...g.leases['lease-root']!, lesseeId: 'b' },
        previousLesseeId: 'a',
        at: 10,
      }),
    ).not.toThrow();
  });

  test('upgrades a construction site into a public parcel', () => {
    expect(upgradeSiteToParcel({ siteId: 'site-1', areaSqm: 80, use: 'shop' })).toEqual({
      version: 'land-tenure-v1',
      parcelId: 'site-1',
      owner: 'public',
      areaSqm: 80,
      use: 'shop',
    });
    expect(
      upgradeSiteToParcel({ siteId: 'site-2', areaSqm: 80, use: 'shop', zoneId: 'zone-a' }),
    ).toMatchObject({ zoneId: 'zone-a' });
    expect(() => upgradeSiteToParcel({ siteId: '', areaSqm: 80, use: 'shop' })).toThrow(
      'invalid-land-parcel:id',
    );
  });

  test('a founding ledger with a sublease keeps the parent as the parcel holder', () => {
    const ledger = createLandTenureLedger(
      [parcel],
      [
        child({ parentLeaseId: 'lease-root' }),
        {
          version: 'land-tenure-v1',
          leaseId: 'lease-root',
          parcelId: 'parcel-1',
          lessorId: 'public',
          lesseeId: 'a',
          use: 'workshop',
          from: 0,
          to: 100,
          rentPerPeriod: 10,
          due,
          transferable: true,
          subleaseAllowed: true,
        },
      ],
    );
    expect(currentLeaseOf(ledger, 'parcel-1')?.leaseId).toBe('lease-root');
    expect(subleasesOf(ledger, 'lease-root')).toHaveLength(1);
  });
});
