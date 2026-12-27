/**
 * What there is at a home of what its people have, and where it went. Somebody at home has all of
 * it there. Whoever goes out leaves what they had in the kitchen: as much of it as they still have
 * stays there for those at home, whatever they buy on the way is with them until they are back.
 *
 * What of somebody's goods was eaten, cooked with or went bad in the last day is kept beside it, so
 * that whoever looks for it is told, and not that it was never there.
 */
import type { WorldEvent } from './events';
import { resolveAgentResidenceLocationId, type WorldProjection } from './projection';

type Goods = Readonly<Record<string, number>>;
export type GoodsGone = {
  readonly at: number;
  readonly how: 'eaten' | 'cooked' | 'spoiled';
  readonly quantity: number;
  /** Who ate it or cooked with it. */
  readonly byId?: string;
};
type HomeStock = {
  readonly left: Readonly<Record<string, { readonly placeId: string; readonly goods: Goods }>>;
  readonly gone: Readonly<Record<string, Readonly<Record<string, GoodsGone>>>>;
  /** What each had when the day began: what they have beyond it came to them today. */
  readonly atDawn: Readonly<Record<string, Goods>>;
};
type WithHomeStock = WorldProjection & { readonly homeStock?: HomeStock };

const DAY_MS = 86_400_000;
const EMPTY: HomeStock = { left: {}, gone: {}, atDawn: {} };
const stockOf = (w: WorldProjection): HomeStock => (w as WithHomeStock).homeStock ?? EMPTY;

const homeOf = (w: WorldProjection, id: string): string | null => {
  const agent = w.agents[id];
  return agent === undefined ? null : resolveAgentResidenceLocationId(w, agent);
};

/** What somebody has at `placeId`, their home: all of it while they are in. */
export function goodsKeptAt(w: WorldProjection, id: string, placeId: string): Goods {
  const agent = w.agents[id];
  if (agent === undefined || homeOf(w, id) !== placeId) return {};
  if (agent.locationId === placeId && w.transitByAgent?.[id] === undefined) return agent.inventory;
  const left = stockOf(w).left[id];
  if (left?.placeId !== placeId) return {};
  return Object.fromEntries(
    Object.entries(left.goods).flatMap(([good, quantity]) => {
      const still = Math.min(quantity, agent.inventory[good] ?? 0);
      return still > 0 ? [[good, still]] : [];
    }),
  );
}

/** What somebody has had since the day began: food bought this evening is still good tonight. */
export function keptSinceDawn(w: WorldProjection, id: string): Goods {
  const dawn = stockOf(w).atDawn[id] ?? {};
  return Object.fromEntries(
    Object.entries(w.agents[id]?.inventory ?? {}).flatMap(([good, held]) => {
      const kept = Math.min(held, dawn[good] ?? 0);
      return kept > 0 ? [[good, kept]] : [];
    }),
  );
}

/** What became of a good somebody had, in the last day. */
export function lateGoods(w: WorldProjection, id: string): Readonly<Record<string, GoodsGone>> {
  const since = w.clock.now - DAY_MS;
  return Object.fromEntries(
    Object.entries(stockOf(w).gone[id] ?? {}).filter(([, one]) => one.at > since),
  );
}

const withGone = (
  w: WorldProjection,
  lost: readonly (GoodsGone & { readonly id: string; readonly good: string })[],
): WorldProjection => {
  const stock = stockOf(w);
  const gone = { ...stock.gone };
  for (const { id, good, ...one } of lost) gone[id] = { ...gone[id], [good]: one };
  return { ...w, homeStock: { ...stock, gone } } as WithHomeStock;
};

/** Folds one committed event in; `w` has it applied already. */
export function recordHomeStock(w: WorldProjection, event: WorldEvent): WorldProjection {
  const at = event.occurredAt;
  switch (event.type) {
    case 'AgentTravelStarted': {
      const { agentId: id, fromLocationId } = event.payload;
      const agent = w.agents[id];
      if (agent === undefined || homeOf(w, id) !== fromLocationId) return w;
      const stock = stockOf(w);
      const left = { ...stock.left, [id]: { placeId: fromLocationId, goods: agent.inventory } };
      return { ...w, homeStock: { ...stock, left } } as WithHomeStock;
    }
    case 'InventoryChanged': {
      const { agentId, itemName, delta, reason } = event.payload;
      return reason === 'eat' && delta < 0
        ? withGone(w, [
            { id: agentId, good: itemName, at, how: 'eaten', quantity: -delta, byId: agentId },
          ])
        : w;
    }
    case 'ResourceTransferred': {
      const { sourceAgentId, targetAgentId, commodityName, quantity, atHome } = event.payload;
      return atHome === undefined
        ? w
        : withGone(w, [
            {
              id: sourceAgentId,
              good: commodityName,
              at,
              how: atHome === 'cook' ? 'cooked' : 'eaten',
              quantity,
              byId: targetAgentId,
            },
          ]);
    }
    case 'GoodsSpoiled': {
      // Once a day: what is a day old, and whoever is gone for good, is not kept.
      const stock = stockOf(w);
      const known = <V>(all: Readonly<Record<string, V>>) =>
        Object.entries(all).filter(([id]) => w.agents[id] !== undefined);
      const gone = Object.fromEntries(
        known(stock.gone).map(([id, goods]) => [
          id,
          Object.fromEntries(Object.entries(goods).filter(([, one]) => one.at > at - DAY_MS)),
        ]),
      );
      return withGone(
        {
          ...w,
          homeStock: {
            left: Object.fromEntries(known(stock.left)),
            gone,
            atDawn: Object.fromEntries(
              Object.values(w.agents).map(({ agentId, inventory }) => [agentId, inventory]),
            ),
          },
        } as WithHomeStock,
        event.payload.items.flatMap(({ holder, id, commodity: good, quantity }) =>
          holder === 'agent' && quantity >= 0.05
            ? [{ id, good, at, how: 'spoiled' as const, quantity }]
            : [],
        ),
      );
    }
    default:
      return w;
  }
}
