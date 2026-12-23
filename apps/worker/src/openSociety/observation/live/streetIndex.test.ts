import { expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { initialOpenSocietyState } from '../../state';
import { asLocationId } from '@aivilization/sim-core';
import type { MigrationJourney } from '@aivilization/society';
import { interTownDeparture } from '@aivilization/world';
import type { OpenSocietyState } from '../../types';
import type { StreetEvent } from './atlasFacts';
import { DayIndex } from './dayIndex';
import { pairs, StreetIndex } from './streetIndex';
import { SMALL_COUNTY_TEST_DEFINITION } from '../../testFixtures/smallTownDefinition';

const tx = (reason: string, ...entries: [string, string, number][]) => ({
  transactionId: reason + entries.length,
  reason,
  entries: entries.map(([accountId, sector, amount]) => ({
    account: { accountId, sector },
    amount,
  })),
});
const at = (state: OpenSocietyState, now: number): OpenSocietyState => ({
  ...state,
  world: { ...state.world, clock: { ...state.world.clock, now } },
});
const row = (type: string, payload: unknown) => ({ type, payload }) as unknown as StreetEvent;

test('a payer and receivers pair exactly', () => {
  expect(
    pairs(
      tx(
        'wage',
        ['enterprise:mill', 'enterprise', -100],
        ['agent:a', 'agent', 80],
        ['treasury:public-treasury', 'treasury', 20],
      ).entries,
    ),
  ).toEqual([
    { from: 'e:mill', to: 'a:a', amount: 80 },
    { from: 'e:mill', to: 'p:treasury:public-treasury', amount: 20 },
  ]);
  expect(
    pairs(tx('import', ['agent:a', 'agent', -7], ['external:port', 'external', 7]).entries),
  ).toEqual([{ from: 'a:a', to: 'o', amount: 7 }]);
});

test('money is summed per party pair up to the pinned commit; neighbour and outside stay apart', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'street-money',
  });
  const state = initialOpenSocietyState(manifest);
  const [a, b] = manifest.residents.map((r) => r.id);
  const index = new StreetIndex(manifest, state);
  const journey = {
    journeyId: 'j1',
    actorId: a!,
    toTown: 'hewan',
    cashCents: 900,
    fareCents: 40,
  } as MigrationJourney;
  const pay = (n: number) =>
    row('ResidentCommerceCommitted', {
      events: [],
      transactions: [
        tx('payments.transfer', ['agent:' + a, 'agent', -n], ['agent:' + b, 'agent', n]),
      ],
    });
  index.record({ sequence: 1, worldEvents: [pay(100)] }, state);
  index.record(
    {
      sequence: 2,
      worldEvents: [
        pay(50),
        row('PortTradeSettled', {
          transaction: tx(
            'external-trade-import',
            ['agent:' + a, 'agent', -30],
            ['external:port', 'external', 30],
          ),
        }),
        row('ResidentDepartedForTown', { journey, transactions: interTownDeparture(journey) }),
      ],
    },
    state,
  );
  const first = index.read('money', state, 1);
  expect(first.flows).toEqual([expect.objectContaining({ amount: 100, count: 1, scope: 'town' })]);
  const flows = index.read('money', state, 2).flows!;
  const town = flows.find((f) => f.scope === 'town')!;
  expect(town).toMatchObject({ amount: 150, count: 2 });
  expect(town.refs.map((r) => [r.commit, r.ref, r.resident])).toEqual([
    [2, 'worldEvents/0/payload/transactions/0', a],
    [1, 'worldEvents/0/payload/transactions/0', a],
  ]);
  expect(flows.find((f) => f.scope === 'outside')).toMatchObject({
    to: { kind: 'outside' },
    amount: 30,
  });
  expect(flows.filter((f) => f.scope === 'neighbour').map((f) => [f.to, f.amount])).toEqual([
    [{ kind: 'neighbour', town: 'hewan' }, 900],
    [{ kind: 'neighbour' }, 40],
  ]);
  // A transfer committed tomorrow is not today's money.
  index.record({ sequence: 3, worldEvents: [pay(5)] }, at(state, 86_400_000));
  expect(index.read('money', state, 3).flows!.find((f) => f.scope === 'town')!.amount).toBe(150);
});

test('an occupant is founding, moved in by record, or unseen; never guessed', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
    seed: 'street-homes',
  });
  const state = initialOpenSocietyState(manifest);
  const [a, b, c] = manifest.residents.map((r) => r.id);
  const index = new StreetIndex(manifest, state);
  const home = state.world.agents[a!]!.residenceLocationId!;
  index.record(
    {
      sequence: 4,
      worldEvents: [
        row('AgentResidenceChanged', {
          agentId: b,
          previousResidenceLocationId: 'old-yard',
          nextResidenceLocationId: 'new-house',
        }),
      ],
    },
    state,
  );
  const agents = state.world.agents;
  const later: OpenSocietyState = {
    ...state,
    world: {
      ...state.world,
      agents: {
        ...agents,
        [b!]: { ...agents[b!]!, residenceLocationId: asLocationId('new-house') },
        [c!]: { ...agents[c!]!, residenceLocationId: asLocationId('inn') },
      },
    },
  };
  const homes = index.read('homes', later, 4).homes!;
  const where = (id: string) =>
    homes
      .flatMap((h) => h.occupants.map((o) => ({ ...o, at: h.location })))
      .find((o) => o.id === id);
  expect(where(a!)).toMatchObject({ at: home, origin: { kind: 'founding' } });
  expect(where(b!)).toMatchObject({
    at: 'new-house',
    origin: { kind: 'address', location: 'old-yard' },
    since: { commit: 4, ref: 'worldEvents/0' },
  });
  expect(where(c!)).toMatchObject({ at: 'inn', origin: { kind: 'unseen' } });
  // Reading an earlier commit does not show the later move-in.
  expect(
    index
      .read('homes', later, 3)
      .homes!.flatMap((h) => h.occupants)
      .find((o) => o.id === b),
  ).toMatchObject({ origin: { kind: 'unseen' } });
});

test('a building keeps who moved out in its history, and an address keeps its milestones', () => {
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 2,
    seed: 'lot-history',
  });
  const state = initialOpenSocietyState(manifest);
  const index = new DayIndex(manifest);
  const [a, b] = manifest.residents.map((r) => r.id);
  const rows = [
    row('ConstructionCompleted', {
      ledger: { parcelId: 'p', buildingId: 'b' },
      ownerId: a,
      place: { locationId: 'house' },
    }),
    row('AgentResidenceChanged', { agentId: a, nextResidenceLocationId: 'house' }),
    row('AgentLocationChanged', { agentId: b, nextLocationId: 'house' }),
    row('AgentResidenceChanged', {
      agentId: a,
      previousResidenceLocationId: 'house',
      nextResidenceLocationId: 'inn',
    }),
  ];
  for (const [i, r] of rows.entries()) index.record({ sequence: i + 1, worldEvents: [r] }, state);
  const now = state.world.clock.now;
  const lot = index.history({ parcel: 'p' }, 1, 4, now);
  expect(lot).toMatchObject({ span: 'history', subject: { parcel: 'p' } });
  expect(lot.entries.map((e) => [e.kind, e.location, e.from])).toEqual([
    ['complete', 'house', undefined],
    ['move', 'house', undefined],
    ['arrive', 'house', undefined],
    ['move', 'inn', 'house'],
  ]);
  expect(index.history({ parcel: 'p' }, 1, 2, now).entries).toHaveLength(2);
  expect(index.history({ location: 'inn' }, 1, 4, now).entries.map((e) => e.commit)).toEqual([4]);
  expect(index.history({ location: 'house' }, 1, 4, now).entries.map((e) => e.kind)).toEqual([
    'complete',
    'move',
    'move',
  ]);
});
