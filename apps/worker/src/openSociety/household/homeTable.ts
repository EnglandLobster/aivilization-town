/**
 * What somebody can put their hand on where they are: what they have with them, and at home what the
 * family has there. A family that lives together eats and cooks with what any of them has at home:
 * nobody hands it over portion by portion. Whose it was stays written, and they are told.
 *
 * This is the one place that says so. The brief, eating, cooking and the body that eats by itself
 * all ask it, so that what somebody reads they can eat is there to be eaten.
 */
import {
  commoditySatietyRecovery,
  goodsKeptAt,
  isFoodstuff,
  lateGoods,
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
export type HomeGood = {
  readonly holderId: string;
  readonly commodity: string;
  readonly quantity: number;
};
export type Food = {
  readonly commodity: string;
  readonly quantity: number;
  readonly recovery: number;
  /** Whose it is besides one's own, the one with the most of it first. */
  readonly holderIds: readonly string[];
};

/** Satiety below which what is left in the pot is nothing to call somebody to the table for. */
const A_BITE = 3;

/** The home somebody is in now. */
function homeNow({ world }: OpenSocietyState, actorId: string): string | undefined {
  const agent = world.agents[actorId];
  const home = agent === undefined ? null : resolveAgentResidenceLocationId(world, agent);
  return home !== null &&
    agent?.locationId === home &&
    world.transitByAgent?.[actorId] === undefined
    ? home
    : undefined;
}

/** What of theirs somebody means for others: laid out for sale, or owed by an agreement within a day. */
function spokenFor(state: OpenSocietyState, id: string): ReadonlyMap<string, number> {
  const goods = new Map<string, number>();
  for (const offer of Object.values(state.world.residentCommerce?.offers ?? {}))
    if (offer.active && offer.sellerId === id && offer.sellerAccount?.kind !== 'enterprise')
      goods.set(offer.commodity, Infinity);
  const tomorrow = state.world.clock.now + 86_400_000;
  for (const one of Object.values(state.agreements?.obligations ?? {})) {
    const { debtorId, status, content, dueAt } = one;
    if (debtorId === id && content.kind === 'goods' && status === 'open' && dueAt <= tomorrow)
      goods.set(content.commodity, (goods.get(content.commodity) ?? 0) + content.quantity);
  }
  return goods;
}

/** What the family has at the home somebody is in now, that is for the family; theirs is not in it. */
export function goodsOfTheHome({ state, policies }: Table, actorId: string): readonly HomeGood[] {
  const home = homeNow(state, actorId);
  if (home === undefined) return [];
  const { world } = state;
  return familyOf(state, actorId)
    .flatMap(({ id }) => {
      const isIn = world.agents[id]?.locationId === home;
      const taken = spokenFor(state, id);
      return Object.entries(goodsKeptAt(world, id, home)).flatMap(([commodity, held]) => {
        const quantity = held - (taken.get(commodity) ?? 0);
        // Whoever went out left the kitchen as it was; their tools and wares are with them.
        return quantity > 0 && (isIn || isFoodstuff(world, policies, commodity))
          ? [{ holderId: id, commodity, quantity }]
          : [];
      });
    })
    .sort((a, b) => b.quantity - a.quantity || a.holderId.localeCompare(b.holderId, 'en'));
}

/** The food somebody can eat where they are, their own and the home's together, most filling first. */
export function foodWithinReach(table: Table, actorId: string): readonly Food[] {
  const { state, policies } = table;
  const all = new Map<string, { quantity: number; holderIds: string[] }>();
  const add = (commodity: string, quantity: number, holderIds: readonly string[]) => {
    const one = all.get(commodity) ?? { quantity: 0, holderIds: [] };
    all.set(commodity, {
      quantity: one.quantity + quantity,
      holderIds: [...one.holderIds, ...holderIds],
    });
  };
  for (const [commodity, held] of Object.entries(state.world.agents[actorId]?.inventory ?? {}))
    if (held > 0) add(commodity, held, []);
  for (const { holderId, commodity, quantity } of goodsOfTheHome(table, actorId))
    add(commodity, quantity, [holderId]);
  return [...all]
    .flatMap(([commodity, { quantity, holderIds }]) => {
      const recovery =
        commoditySatietyRecovery(
          state.world,
          policies.satietyRecoveryByCommodity,
          commodity,
          policies.useSpace,
        ) ?? 0;
      return recovery > 0 ? [{ commodity, quantity, recovery, holderIds }] : [];
    })
    .sort((a, b) => b.recovery - a.recovery || a.commodity.localeCompare(b.commodity, 'zh'));
}
export const isABite = ({ quantity, recovery }: Pick<Food, 'quantity' | 'recovery'>): boolean =>
  quantity * recovery >= A_BITE;

export type TakenAtHome = {
  readonly type: 'ResourceTransferred';
  readonly payload: {
    readonly sourceAgentId: string;
    readonly targetAgentId: string;
    readonly commodityName: string;
    readonly quantity: number;
    readonly atHome: 'eat' | 'cook';
  };
};
/** What somebody has too little of, out of the family's goods at home: as far as there is of it. */
export function takenAtHome(
  table: Table,
  actorId: string,
  commodity: string,
  quantity: number,
  atHome: 'eat' | 'cook',
): readonly TakenAtHome[] {
  let short = quantity - (table.state.world.agents[actorId]?.inventory[commodity] ?? 0);
  const taken: TakenAtHome[] = [];
  for (const one of goodsOfTheHome(table, actorId)) {
    if (short <= 1e-9) break;
    if (one.commodity !== commodity) continue;
    const part = Math.min(one.quantity, Math.round(short * 1e6) / 1e6);
    if (part <= 0) continue;
    short -= part;
    taken.push({
      type: 'ResourceTransferred',
      payload: {
        sourceAgentId: one.holderId,
        targetAgentId: actorId,
        commodityName: commodity,
        quantity: part,
        atHome,
      },
    });
  }
  return taken;
}

/** The same in words, for whoever is at home and can eat of it. */
export function homeTableLines(
  table: Table,
  actorId: string,
  nameOf: (id: string) => string,
): readonly string[] {
  const foods = foodWithinReach(table, actorId)
    .filter((food) => food.holderIds.length > 0 && isABite(food))
    .slice(0, 5);
  if (foods.length === 0) return [];
  const { world } = table.state;
  const said = foods.map(
    ({ holderIds, commodity, quantity }) =>
      `${labelOfGood(world, commodity)} ×${Math.floor(quantity * 100) / 100}（${nameOf(holderIds[0]!)}的）`,
  );
  return [
    `家里有能吃的：${said.join('、')}。你在家就能吃：eat_or_use(item="${labelOfGood(world, foods[0]!.commodity)}")；在家做饭也能用`,
  ];
}

const HOW = { eaten: '吃了', cooked: '做饭用了', spoiled: '放坏了' } as const;
/** What became of something of this name that somebody, or their family at home, had until lately. */
export function whereItWent(
  state: OpenSocietyState,
  actorId: string,
  named: string,
  nameOf: (id: string) => string,
  clock: (at: number) => string,
): string | undefined {
  const { world } = state;
  const home = homeNow(state, actorId);
  const family = home === undefined ? [] : familyOf(state, actorId).map(({ id }) => id);
  const [last] = [actorId, ...family]
    .flatMap((id) =>
      Object.entries(lateGoods(world, id))
        .filter(([good]) => good === named || labelOfGood(world, good) === named)
        .map(([, one]) => ({ id, ...one })),
    )
    .sort((a, b) => b.at - a.at);
  if (last === undefined) return undefined;
  const whose = last.id === actorId ? '你的' : `${nameOf(last.id)}的`;
  const by =
    last.byId === undefined ? '' : last.byId === actorId ? '你自己' : `${nameOf(last.byId)}`;
  return `${whose}那份 ${clock(last.at)} ${by}${HOW[last.how]}（${Math.round(last.quantity * 100) / 100} 份）`;
}
