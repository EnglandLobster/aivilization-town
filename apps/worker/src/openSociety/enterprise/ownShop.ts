/**
 * What a resident can take for themselves from a shop they own (`offers.take-own`): the goods in
 * its back and on its shelf, and the shop's own price for them. Used by whoever feeds or supplies
 * an owner: their own call, and the body that buys a meal for them. And how its goods get onto the shelf.
 */
import { ownGoodsTerms } from '@aivilization/commerce';
import type { EnterpriseState } from '@aivilization/enterprise';
import { resolveEnterpriseTradingPlaceId, goodsOnSaleHere } from '@aivilization/world';
import type { OpenSocietyState } from '../types';

/** A good of a shop the resident owns and runs: in the back or on its shelf, and what it costs. */
export type OwnShopGoods = {
  readonly firmId: string;
  readonly firmName: string;
  readonly placeId: string;
  readonly held: number;
  readonly unitPrice: number | undefined;
};

/** The shops the resident runs as their own; staff and partners who do not run it are customers. */
export const ownShopsOf = (state: OpenSocietyState, residentId: string) =>
  Object.values(state.world.enterprises).filter(
    (firm) => firm.status === 'active' && String(firm.ownerAgentId) === residentId,
  );

/** Every shop of the resident's own that has this good, most of it first. */
export function ownShopGoods(
  state: OpenSocietyState,
  residentId: string,
  commodity: string,
): readonly OwnShopGoods[] {
  const { world } = state;
  const commerce = world.residentCommerce;
  if (commerce === undefined) return [];
  return ownShopsOf(state, residentId)
    .flatMap((firm): OwnShopGoods[] => {
      const { counter, unitPrice } = ownGoodsTerms(
        commerce,
        firm.enterpriseId,
        commodity,
        firm.operatingPolicy?.skus[commodity]?.retailPriceCents,
      );
      const placeId = counter?.placeId ?? resolveEnterpriseTradingPlaceId(world, firm);
      const held =
        Math.floor(firm.inventory[commodity] ?? 0) +
        (counter === undefined ? 0 : goodsOnSaleHere(world, counter));
      if (placeId === undefined || held < 1) return [];
      return [{ firmId: firm.enterpriseId, firmName: firm.name, placeId, held, unitPrice }];
    })
    .sort((a, b) => b.held - a.held || a.firmId.localeCompare(b.firmId, 'en'));
}

/** How goods get from a firm's back room onto its counter: the town lays out what it is told to. */
export const shelvingCall = (firm: EnterpriseState, good: string) =>
  `set_shop_policy(firm_id="${firm.enterpriseId}", skus=[{"commodity": "${good}", "target_shelf": ${Math.floor(firm.inventory[good]!)}${
    firm.operatingPolicy?.skus[good]?.retailPriceCents === undefined
      ? ', "retail_price_yuan": <单价>'
      : ''
  }}])`;
