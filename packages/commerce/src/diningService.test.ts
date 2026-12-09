import { describe, expect, test } from 'vitest';
import {
  assertDiningMealDefinition,
  assertDiningServiceCatalog,
  assertDiningServiceTerms,
  decideDiningService,
  diningMealOf,
  type DiningCapacityPort,
  type DiningCapacityRequest,
  type DiningServiceCatalog,
  type DiningServiceTerms,
} from './diningService';

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }) =>
  a.from < b.to && b.from < a.to;

function fakePort(initial: readonly DiningCapacityRequest[] = []) {
  const sessions = new Map(initial.map((request) => [request.sessionId, request]));
  const port: DiningCapacityPort & { active(): readonly DiningCapacityRequest[] } = {
    request: (request) => {
      for (const active of sessions.values()) {
        if (!overlaps(active, request)) continue;
        if (active.actorId === request.actorId) return { accepted: false, reason: 'actor-busy' };
        if (active.stationId === request.stationId && active.slot === request.slot)
          return { accepted: false, reason: 'station-slot-taken' };
      }
      sessions.set(request.sessionId, request);
      return { accepted: true };
    },
    release: (sessionId) => {
      sessions.delete(sessionId);
    },
    active: () => [...sessions.values()],
  };
  return port;
}

const terms = (patch: Partial<DiningServiceTerms> = {}): DiningServiceTerms => ({
  version: 'dining-service-v1',
  orderId: 'meal-1',
  sellerId: 'shop',
  customerId: 'customer',
  chefId: 'chef',
  processId: 'cook',
  outputCommodity: 'Meal',
  quantity: 1,
  unitPrice: 12,
  seatStationId: 'table',
  seatSlot: 0,
  kitchenStationId: 'kitchen',
  stoveSlot: 0,
  from: 100,
  to: 200,
  experience: { hot: true, freshlyMade: true, seated: true },
  ...patch,
});

describe('dining service definition', () => {
  test('a valid meal and catalog are accepted; duplicates are refused', () => {
    const meal = {
      mealId: 'noodles',
      processId: 'cook',
      outputCommodity: 'Meal',
      experience: { hot: true, freshlyMade: true, seated: true },
    };
    expect(() => assertDiningMealDefinition(meal)).not.toThrow();
    const catalog: DiningServiceCatalog = { version: 'dining-service-v1', meals: [meal] };
    expect(() => assertDiningServiceCatalog(catalog)).not.toThrow();
    expect(diningMealOf(catalog, 'noodles')).toEqual(meal);
    expect(diningMealOf(catalog, 'missing')).toBeUndefined();
    expect(() =>
      assertDiningServiceCatalog({ ...catalog, meals: [meal, { ...meal, mealId: 'noodles' }] }),
    ).toThrow('duplicate:noodles');
    expect(() => assertDiningServiceCatalog({ ...catalog, version: 'v0' as never })).toThrow(
      'version',
    );
    expect(() => assertDiningMealDefinition({ ...meal, experience: {} as never })).toThrow(
      'experience',
    );
  });
});

describe('dining service capacity', () => {
  test('a meal reserves the customer seat and the kitchen lane atomically', () => {
    const port = fakePort();
    const decision = decideDiningService(terms(), port);
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.reservations.map((request) => request.stationId)).toEqual(['table', 'kitchen']);
    expect(decision.reservations.map((request) => request.actorId)).toEqual(['customer', 'chef']);
    expect(port.active()).toHaveLength(2);
    expect(decision.fact).toMatchObject({
      quantity: 1,
      unitPrice: 12,
      total: 12,
      consumedAt: 200,
      experience: { hot: true, freshlyMade: true, seated: true },
    });
  });

  test('an occupied seat refuses the meal before anything is reserved', () => {
    const port = fakePort([
      {
        sessionId: 'other:seat',
        processId: 'cook',
        stationId: 'table',
        actorId: 'someone-else',
        slot: 0,
        from: 120,
        to: 180,
      },
    ]);
    expect(decideDiningService(terms(), port)).toEqual({
      accepted: false,
      reason: 'dining-seat-taken',
    });
    expect(port.active()).toHaveLength(1);
  });

  test('an occupied stove releases the seat and refuses atomically', () => {
    const port = fakePort([
      {
        sessionId: 'other:kitchen',
        processId: 'cook',
        stationId: 'kitchen',
        actorId: 'other-chef',
        slot: 0,
        from: 120,
        to: 180,
      },
    ]);
    expect(decideDiningService(terms(), port)).toEqual({
      accepted: false,
      reason: 'dining-stove-taken',
    });
    expect(port.active().map((request) => request.sessionId)).toEqual(['other:kitchen']);
  });

  test('a busy chef or customer stops the meal with its own reason', () => {
    const chefBusy = fakePort([
      {
        sessionId: 'other:work',
        processId: 'cook',
        stationId: 'other-station',
        actorId: 'chef',
        slot: 3,
        from: 120,
        to: 180,
      },
    ]);
    expect(decideDiningService(terms(), chefBusy)).toEqual({
      accepted: false,
      reason: 'dining-chef-busy',
    });
    expect(chefBusy.active()).toHaveLength(1);
    const customerBusy = fakePort([
      {
        sessionId: 'other:customer',
        processId: 'cook',
        stationId: 'elsewhere',
        actorId: 'customer',
        slot: 3,
        from: 120,
        to: 180,
      },
    ]);
    expect(decideDiningService(terms(), customerBusy)).toEqual({
      accepted: false,
      reason: 'dining-customer-busy',
    });
  });

  test('non-overlapping seats and kitchen lanes are accepted', () => {
    const port = fakePort([
      {
        sessionId: 'earlier',
        processId: 'cook',
        stationId: 'table',
        actorId: 'customer',
        slot: 0,
        from: 0,
        to: 100,
      },
    ]);
    expect(decideDiningService(terms(), port).accepted).toBe(true);
  });

  test('terms validation lists stable reasons', () => {
    expect(() => assertDiningServiceTerms(terms({ quantity: 0 }))).toThrow('quantity');
    expect(() => assertDiningServiceTerms(terms({ to: 100 }))).toThrow('interval');
    expect(() => assertDiningServiceTerms(terms({ customerId: 'shop' }))).toThrow(
      'customer-is-seller',
    );
    expect(decideDiningService(terms({ seatSlot: -1 }), fakePort())).toMatchObject({
      accepted: false,
      reason: 'invalid-dining-service:seat-slot',
    });
  });
});
