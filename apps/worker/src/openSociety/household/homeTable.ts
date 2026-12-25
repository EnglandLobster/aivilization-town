/**
 * What there is to eat at home. A family that lives together eats from what any of them has there:
 * and cooks with it: nobody hands it over portion by portion. Whose it was stays written, in the meal and to them.
 *
 * What somebody at home holds is at home. Of what somebody who is out holds, the food they made and
 * did not lay out for sale is what they left in the kitchen; the rest they carry with them.
 */
import {
  commoditySatietyRecovery,
  industryStateOf,
  resolveAgentResidenceLocationId,
  type WorldCommandPolicies,
} from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import { labelOfGood } from '../industry/goodNames';
import { familyOf } from './family';

type Table = {
  readonly state: OpenSocietyState;
  readonly policies: Pick<WorldCommandPolicies, 'satietyRecoveryByCommodity' | 'useSpace'>;
};
export type HomeFood = {
  readonly holderId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly recovery: number;
};

/** Satiety below which what is left in the pot is nothing to call somebody to the table for. */
const A_BITE = 3;

type HomeGood = Pick<HomeFood, 'holderId' | 'commodity' | 'quantity'>;

/** What the family has at the home somebody is in now, not laid out for sale; theirs is not in it. */
export function goodsOfTheHome(state: OpenSocietyState, actorId: string): readonly HomeGood[] {
  const { world } = state;
  const homeOf = (id: string) => {
    const agent = world.agents[id];
    return agent === undefined ? null : resolveAgentResidenceLocationId(world, agent);
  };
  const home = homeOf(actorId);
  if (home === null || world.agents[actorId]?.locationId !== home) return [];
  const isMade = (good: string) => industryStateOf(world).goods[good] !== undefined;
  return familyOf(state, actorId)
    .filter(({ id }) => homeOf(id) === home)
    .flatMap(({ id }) => {
      const isIn =
        world.agents[id]!.locationId === home && world.transitByAgent?.[id] === undefined;
      const forSale = new Set(
        Object.values(world.residentCommerce?.offers ?? {})
          .filter((offer) => offer.active && offer.sellerId === id)
          .map(({ commodity }) => commodity),
      );
      return Object.entries(world.agents[id]!.inventory).flatMap(([commodity, held]) => {
        return held > 0 && !forSale.has(commodity) && (isIn || isMade(commodity))
          ? [{ holderId: id, commodity, quantity: held }]
          : [];
      });
    });
}

/** The food in it, whole portions or what is left of one, the most filling first. */
export function foodOfTheHome({ state, policies }: Table, actorId: string): readonly HomeFood[] {
  return goodsOfTheHome(state, actorId)
    .flatMap(({ holderId, commodity, quantity: held }) => {
      const recovery =
        commoditySatietyRecovery(
          state.world,
          policies.satietyRecoveryByCommodity,
          commodity,
          policies.useSpace,
        ) ?? 0;
      const quantity = held >= 1 ? Math.floor(held) : Math.floor(held * 100) / 100;
      return quantity * recovery >= A_BITE ? [{ holderId, commodity, quantity, recovery }] : [];
    })
    .sort(
      (a, b) =>
        b.recovery - a.recovery ||
        a.commodity.localeCompare(b.commodity, 'zh') ||
        a.holderId.localeCompare(b.holderId, 'en'),
    );
}

/** Whose food a meal at home is, when the one who eats has not enough of it: enough for all of it. */
export const mealFromFamily = (
  table: Table,
  actorId: string,
  commodity: string,
  quantity: number,
): HomeFood | undefined =>
  (table.state.world.agents[actorId]?.inventory[commodity] ?? 0) + 1e-9 >= quantity
    ? undefined
    : foodOfTheHome(table, actorId).find(
        (one) => one.commodity === commodity && one.quantity >= quantity,
      );

/** The same in words, for whoever is at home and can eat of it. */
export function homeTableLines(
  table: Table,
  actorId: string,
  nameOf: (id: string) => string,
): readonly string[] {
  const foods = foodOfTheHome(table, actorId).slice(0, 5);
  if (foods.length === 0) return [];
  const { world } = table.state;
  const said = foods.map(
    ({ holderId, commodity, quantity }) =>
      `${labelOfGood(world, commodity)} ×${quantity}（${nameOf(holderId)}的）`,
  );
  return [
    `家里有能吃的：${said.join('、')}。你在家就能吃：eat_or_use(item="${labelOfGood(world, foods[0]!.commodity)}")；在家做饭也能用`,
  ];
}
