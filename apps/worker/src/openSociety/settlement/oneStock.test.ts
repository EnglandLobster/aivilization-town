import { BUILDERS_FUND, movePublicServiceBalance, settlementOf } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { adultsOf, advanceTo, bootTown, closeTowns, setState } from '../testFixtures/townForTools';
import type { OpenSocietyRuntime } from '../runtime';

afterEach(closeTowns);

const HOUR = 3_600_000;
const GOOD = '板材';

/** Several stalls of one seller's boards, more laid out between them than there are. */
function withStalls(runtime: OpenSocietyRuntime, held: number): string {
  const seller = adultsOf(runtime)[0]!;
  const { world } = runtime.state;
  const commerce = world.residentCommerce!;
  const offers = Object.fromEntries(
    [6, 2, 7, 4].map((maxQuantity, index) => [
      `stall-${index}`,
      {
        id: `stall-${index}`,
        sellerId: seller,
        kind: 'goods' as const,
        commodity: GOOD,
        placeId: 'county-market',
        unitPrice: 100,
        maxQuantity,
        revision: 1,
        active: true,
      },
    ]),
  );
  const agent = world.agents[seller]!;
  setState(runtime, {
    ...runtime.state,
    world: {
      ...world,
      agents: {
        ...world.agents,
        [seller]: { ...agent, inventory: { ...agent.inventory, [GOOD]: held } },
      },
      residentCommerce: {
        ...commerce,
        offers: { ...commerce.offers, ...offers } as typeof commerce.offers,
      },
    },
  });
  return seller;
}

// What broke the three towns on their fifth day: whoever decided what was bought took it off the
// stall alone, and the town that carried it out off the seller's stock as well.
test('building sites that buy one after another at several stalls buy no more than the seller has', () => {
  const { runtime } = bootTown({ count: 40, withLife: true });
  const seller = withStalls(runtime, 8);
  const { world } = runtime.state;
  const settled = settlementOf(world)!;
  // Every site looks for the boards the seller has too few of.
  const sites = Object.fromEntries(
    Object.keys(settled.town.houses)
      .slice(0, 6)
      .map((id) => [id, { goodsCents: 100_000, wagesCents: 0, hands: 0, needs: { [GOOD]: 5 } }]),
  );
  setState(runtime, {
    ...runtime.state,
    world: movePublicServiceBalance(
      { ...world, settlement: { ...settled, sites } } as typeof world,
      BUILDERS_FUND,
      600_000,
    ),
  });
  advanceTo(runtime, 9 * HOUR, 'materials');
  const bought = runtime.journal.commits
    .flatMap(({ worldEvents }) => worldEvents ?? [])
    .flatMap((event) =>
      event.type === 'PassersByServed' && event.payload.forHouse !== undefined
        ? event.payload.servings
        : [],
    )
    .filter(({ commodity, offerId }) => commodity === GOOD && offerId.startsWith('stall-'));
  const units = bought.reduce((sum, { quantity }) => sum + quantity, 0);
  expect(new Set(bought.map(({ offerId }) => offerId)).size).toBeGreaterThan(1);
  expect(units).toBe(8);
  expect(bought.reduce((sum, { amount }) => sum + amount, 0)).toBe(800);
  expect(runtime.state.world.agents[seller]!.inventory[GOOD] ?? 0).toBe(0);
});
