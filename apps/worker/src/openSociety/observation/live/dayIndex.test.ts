import { expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { initialOpenSocietyState } from '../../state';
import { DayIndex } from './dayIndex';
import type { StreetEvent } from './atlasFacts';
import { SMALL_COUNTY_TEST_DEFINITION } from '../../testFixtures/smallTownDefinition';

test('only an explicit completion connects a parcel to later address events', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'parcel-index',
  });
  const state = initialOpenSocietyState(manifest);
  const index = new DayIndex(manifest);
  const id = manifest.residents[0]!.id;
  const arrival = {
    type: 'AgentLocationChanged',
    payload: { agentId: id, nextLocationId: 'building-gate' },
  };
  const rows = [
    arrival,
    { type: 'LandGranted', payload: { grant: { granteeId: id, parcelId: 'p', price: 200 } } },
    { type: 'ConstructionStarted', payload: { parcelId: 'p', buildingId: 'b', builderId: id } },
    {
      type: 'ConstructionCompleted',
      payload: {
        ledger: { parcelId: 'p', buildingId: 'b' },
        builderId: id,
        createdLocation: { locationId: 'building-gate' },
      },
    },
    arrival,
    {
      type: 'AgentResidenceChanged',
      payload: { agentId: id, nextResidenceLocationId: 'building-gate' },
    },
    {
      type: 'EnterpriseFounded',
      payload: { ownerAgentId: id, enterpriseId: 'shop', placeId: 'building-gate' },
    },
  ];
  for (const [i, row] of rows.entries())
    index.record({ sequence: i + 1, worldEvents: [row as StreetEvent] }, state);
  const parcel = { parcel: 'p' };
  const at = state.world.clock.now;
  expect(index.read(parcel, 1, 3, at).entries.map((e) => e.kind)).toEqual(['grant', 'build']);
  expect(index.read(parcel, 1, 7, at).entries.map((e) => e.kind)).toEqual([
    'grant',
    'build',
    'complete',
    'arrive',
    'move',
    'open',
  ]);
  expect(index.read({ resident: id }, 1, 7, at).entries[0]?.parcel).toBeUndefined();
  expect(index.read({ resident: id }, 1, 7, at).entries[4]).toMatchObject({
    ref: 'worldEvents/0',
    commit: 5,
    parcel: 'p',
  });
});

test('completed orders are distinct from offers, personal and enterprise accounts stay separate', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'order-index',
  });
  const state = initialOpenSocietyState(manifest);
  const index = new DayIndex(manifest);
  const order = {
    id: '1',
    buyerId: 'a',
    sellerId: 'b',
    commodity: '米',
    quantity: 2,
    total: 100,
    status: 'completed',
    terms: 'private',
  };
  const events = [
    { ...order, status: 'paid' },
    order,
    order,
    { ...order, id: '2', buyerAccount: { kind: 'enterprise', id: 'firm' } },
  ].map((o) => ({ type: 'OrderChanged', order: o }));
  index.record(
    {
      sequence: 1,
      worldEvents: [
        { type: 'ResidentCommerceCommitted', payload: { events } } as unknown as StreetEvent,
      ],
    },
    state,
  );
  const read = (resident: string) => index.read({ resident }, 1, 1, state.world.clock.now).entries;
  expect(read('a')).toMatchObject([
    { kind: 'buy', amount: 100, other: 'b', ref: 'worldEvents/0/payload/events/1' },
  ]);
  expect(read('b')).toHaveLength(2);
  expect(JSON.stringify(read('a'))).not.toContain('private');
});

test('a midnight with no new facts can step back across a blank day, never into the future', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'day-boundary',
  });
  const state = initialOpenSocietyState(manifest);
  const index = new DayIndex(manifest);
  const [a, b] = manifest.residents;
  const subject = { resident: a!.id };
  const statement = {
    id: 'a',
    speakerId: a!.id,
    recipientIds: [b!.id],
    locationId: 'workshop',
    at: 0,
    chars: 2,
    content: '私语',
  };
  index.record({ sequence: 1, inPersonStatements: [statement] }, state);
  const midnight = 2 * 86400000;
  const next = {
    ...state,
    world: { ...state.world, clock: { ...state.world.clock, now: midnight } },
  };
  index.record(
    { sequence: 3, inPersonStatements: [{ ...statement, id: 'b', at: midnight }] },
    next,
  );
  expect(index.read(subject, 3, 2, midnight)).toMatchObject({ previousCommit: 1, entries: [] });
  expect(index.read(subject, 3, 3, midnight)).toMatchObject({
    previousCommit: 1,
    entries: [{ commit: 3 }],
  });
  expect(index.read(subject, 1, 1, 0).previousCommit).toBeUndefined();
});
