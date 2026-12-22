/**
 * What a resident can take for themselves from a shop they own (`offers.take-own`): the goods in
 * its back and on its shelf, and the shop's own price for them. Used by whoever feeds or supplies
 * an owner: their own call, and the body that buys a meal for them.
 */
import { ownGoodsTerms } from '@aivilization/commerce';
import { enterpriseInsider, enterpriseMayOperate } from '@aivilization/enterprise';
import { resolveEnterpriseTradingPlaceId } from '@aivilization/world';
import type { OpenSocietyState } from '../types';

/** A good of a shop the resident owns and runs: in the back or on its shelf, and what it costs. */
export type OwnShopGoods = {
  readonly firmId: string;
  readonly firmName: string;
  readonly placeId: string;
  readonly held: number;
  readonly unitPrice: number | undefined;
};

/** The shops the resident owns and may trade for; staff without a share are ordinary customers. */
export const ownShopsOf = (state: OpenSocietyState, residentId: string) =>
  Object.values(state.world.enterprises).filter(
    (firm) =>
      firm.status === 'active' &&
      enterpriseInsider({ ...firm, employeeAgentIds: [] }, residentId, []) &&
      enterpriseMayOperate(firm, residentId, 'trade'),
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
      const held = Math.floor(firm.inventory[commodity] ?? 0) + (counter?.shelf ?? 0);
      if (placeId === undefined || held < 1) return [];
      return [{ firmId: firm.enterpriseId, firmName: firm.name, placeId, held, unitPrice }];
    })
    .sort((a, b) => b.held - a.held || a.firmId.localeCompare(b.firmId, 'en'));
}
