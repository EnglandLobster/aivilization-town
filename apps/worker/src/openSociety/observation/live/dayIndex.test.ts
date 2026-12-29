import { expect, test } from 'vitest';
import { initialOpenSocietyState } from '../../state';
import { DayIndex } from './dayIndex';
import type { StreetEvent } from './atlasFacts';
import { smallCounty } from '../../testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from '../../testFixtures/manifests';

test('completed orders are distinct from offers, personal and enterprise accounts stay separate', () => {
  const manifest = createOpenSocietyManifest({
    definition: smallCounty(2),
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
    definition: smallCounty(2),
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
