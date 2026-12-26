import { expect, test } from 'vitest';
import { NEW_PORT_BOOK, withPortTrade, type OutsidePort } from '@aivilization/economy';
import { createWorldProjection, type WorldProjection } from './projection';
import { townSupplyOn } from './townSupply';

const DAY = 86_400_000;

test('goods from another town are no shortage while a shop still has them, and are one when it does not', () => {
  const port = {
    seed: 'seed',
    book: withPortTrade(
      { ...NEW_PORT_BOOK, support: { 面粉: { share: 1, goodRounds: 0, round: ROUND } } },
      { commodity: '面粉', direction: 'fromTowns', quantity: 40, at: 0 },
    ),
  } as unknown as OutsidePort;
  const holding = (flour: number) =>
    ({
      ...createWorldProjection({
        clock: { now: 2 * DAY, tickDurationMs: 1000 },
        agents: [],
        marketPools: [],
      }),
      enterprises: { shop: { enterpriseId: 'shop', inventory: { 面粉: flour } } },
    }) as unknown as WorldProjection;
  expect(townSupplyOn(holding(40), port, 0).get('面粉')).toEqual({
    supplied: 40,
    taken: 40,
    imported: 0,
    failed: false,
  });
  expect(townSupplyOn(holding(20), port, 1).get('面粉')!.failed).toBe(false);
  expect(townSupplyOn(holding(0), port, 1).get('面粉')!.failed).toBe(true);
});

const ROUND = { days: 0, supplied: 0, taken: 0, imported: 0 };

test('flour in the storeroom of a noodle shop does not hide that the mill has none', () => {
  const book = { today: { opened: { 面粉: 0 }, made: {} } };
  const w = {
    ...createWorldProjection({
      clock: { now: 2 * DAY, tickDurationMs: 1000 },
      agents: [],
      marketPools: [],
    }),
    enterprises: {
      mill: { enterpriseId: 'mill', inventory: {} },
      noodles: { enterpriseId: 'noodles', inventory: { 面粉: 30 } },
    },
    firmBooks: {
      mill: {
        ...book,
        makes: ['面粉'],
        closed: [{ opened: { 面粉: 0 }, made: {}, spoiled: {}, left: { 面粉: 0 }, closedAt: DAY }],
      },
    },
  } as unknown as WorldProjection;
  const port = { seed: 'seed', book: NEW_PORT_BOOK } as unknown as OutsidePort;
  expect(townSupplyOn(w, port, 0).get('面粉')!.failed).toBe(true);
});
