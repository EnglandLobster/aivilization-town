import { describe, expect, test } from 'vitest';
import {
  DEFAULT_VISITOR_CALENDAR,
  DEFAULT_VISITOR_SESSION_POLICY,
  labourForceResidents,
  planSeasonVisits,
  statisticalResidents,
  visitorDepartureLeftover,
  visitorSessionPlan,
  decideVisitorSpend,
} from './index';
import type { VisitorIdentity } from '../visitors';

const calendar = DEFAULT_VISITOR_CALENDAR;

const visitor = (overrides: Partial<VisitorIdentity> = {}): VisitorIdentity => ({
  version: 'visitors-v1',
  visitorId: 'v-1',
  reason: 'passerby',
  arrivesAt: 1_000,
  leavesAt: 1_000 + 86_400_000,
  walletId: 'wallet-v-1',
  brainProfile: 'light',
  ...overrides,
});

describe('seasonal visitor schedule', () => {
  test('the same seed produces the same visits byte for byte', () => {
    const first = planSeasonVisits({ calendar, seed: 'county-seed', fromDay: 0, toDay: 10 });
    const second = planSeasonVisits({ calendar, seed: 'county-seed', fromDay: 0, toDay: 10 });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first).toHaveLength(11);
  });

  test('a different seed moves the stable jitter but not the count or the stay', () => {
    const a = planSeasonVisits({ calendar, seed: 'seed-a', fromDay: 0, toDay: 3 });
    const b = planSeasonVisits({ calendar, seed: 'seed-b', fromDay: 0, toDay: 3 });
    expect(a.map((visit) => visit.visitorId)).toEqual(b.map((visit) => visit.visitorId));
    expect(a.map((visit) => visit.leavesAt - visit.arrivesAt)).toEqual(
      b.map((visit) => visit.leavesAt - visit.arrivesAt),
    );
  });

  test('a quiet season produces no visit', () => {
    expect(planSeasonVisits({ calendar, seed: 's', fromDay: 100, toDay: 200 })).toHaveLength(0);
  });
});

describe('boundary wallet', () => {
  test('a purchase is bounded by the wallet and leaves the remainder outside', () => {
    const wallet = { version: 'visitor-boundary-wallet-v1' as const, walletId: 'w', balance: 100 };
    const decision = decideVisitorSpend({ wallet, amount: 30 });
    expect(decision).toMatchObject({ accepted: true, amount: 30, remaining: 70 });
    expect(visitorDepartureLeftover({ ...wallet, balance: 70 })).toBe(70);
  });

  test('a purchase above the balance is refused, not clamped', () => {
    const wallet = { version: 'visitor-boundary-wallet-v1' as const, walletId: 'w', balance: 10 };
    expect(decideVisitorSpend({ wallet, amount: 11 })).toEqual({
      accepted: false,
      reason: 'visitor-wallet-insufficient',
    });
  });
});

describe('population filtering', () => {
  test('visitors are not counted in population or labour statistics', () => {
    const people = [
      { residentId: 'r-adult', ageDays: 20_000 },
      { residentId: 'r-child', ageDays: 1_000 },
      { residentId: 'v-guest', visitor: true, ageDays: 20_000 },
    ];
    expect(statisticalResidents(people)).toEqual(['r-adult', 'r-child']);
    expect(labourForceResidents(people, 6_570)).toEqual(['r-adult']);
  });
});

describe('light visitor session', () => {
  test('a visitor runs one short lightweight session, never a full brain', () => {
    const plan = visitorSessionPlan(visitor());
    expect(plan).toMatchObject({
      modelRoute: 'lightweight',
      singleSegment: true,
      maxTurns: DEFAULT_VISITOR_SESSION_POLICY.maxTurns,
      startsAt: 1_000,
    });
    expect(plan.endsAt).toBeLessThanOrEqual(visitor().leavesAt);
  });
});
