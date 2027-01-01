/**
 * Goods two people agreed on who live in different towns. The deal stands in the town where it was
 * made, and what is due under it goes like any order between towns: the buyer's town orders it from
 * the seller's when its time comes, the price and the freight are paid as it is ordered, the seller's
 * town gives it out of the seller's stock and puts it on a lorry, and what cannot be given is paid
 * back. Either of the two towns may be the one where the deal stands.
 */
import {
  deliveryUnpaid,
  obligationDefaulted,
  obligationPerformed,
  type AgreementEvent,
  type Obligation,
} from '@aivilization/agreements';
import { isUnderWay, type InterTownOrder } from '@aivilization/commerce';
import { isEnterpriseOwnerOrManager } from '@aivilization/enterprise';
import { refusal } from '@aivilization/sim-core';
import {
  affairsElsewhereOf,
  dealFreight,
  enterprisePartyId,
  firmStockOf,
  isAtHomeHere,
  livesInTown,
  orderForDeal,
  parseEnterprisePartyId,
  readInterTownTradeState,
  type DealGiver,
  type WorldEvent,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const HOUR_MS = 3_600_000;
/** Sent back, a delivery is ordered again when the seller has had time to make or fetch more. */
const AGAIN_AFTER_MS = 6 * HOUR_MS;

type Town = { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest };

/** The town of a side of a deal who does not live here. */
export const awayTownOf = ({ world }: OpenSocietyState, partyId: string): string | undefined =>
  livesInTown(world, partyId);

/**
 * Whose stock and purse somebody deals with at home: the firm of theirs that keeps, uses or has the
 * good, the only firm they run, else themselves.
 */
function dealsAs(state: OpenSocietyState, personId: string, commodity: string): string {
  const { world } = state;
  const firms = Object.values(world.enterprises)
    .filter((firm) => firm.status === 'active' && isEnterpriseOwnerOrManager(firm, personId))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  const held = (firm: (typeof firms)[number]) => {
    const { warehouse, counter } = firmStockOf(world, firm, commodity);
    return warehouse + counter;
  };
  const [most] = firms
    .filter((firm) => held(firm) > 0 || firm.operatingPolicy?.skus[commodity] !== undefined)
    .sort((a, b) => held(b) - held(a));
  const firm = most ?? (firms.length === 1 ? firms[0] : undefined);
  return firm === undefined ? personId : enterprisePartyId(firm.enterpriseId);
}

/** How a delivery that a deal has coming stands between the towns. */
function underWay(
  state: OpenSocietyState,
  townId: string,
  ref: string,
): { readonly waits: boolean; readonly last?: InterTownOrder } {
  const orders = Object.values(readInterTownTradeState(state.world)?.orders ?? {}).filter(
    ({ side, deal }) => side === 'buyer' && deal?.ref === ref && deal.townId === townId,
  );
  const last = orders.sort((a, b) => a.orderedAt - b.orderedAt).at(-1);
  if (last === undefined) return { waits: false };
  return {
    waits:
      isUnderWay(last) ||
      last.status === 'arrived' ||
      last.orderedAt + AGAIN_AFTER_MS > state.world.clock.now,
    last,
  };
}

function ordered(
  { state, manifest }: Town,
  requestId: string,
  buyerPartyId: string,
  buyerId: string,
  what: Pick<
    Parameters<typeof orderForDeal>[0],
    'deal' | 'sellerTown' | 'sellerId' | 'commodity' | 'quantity' | 'goodsCents'
  >,
): readonly WorldEvent[] {
  const enterpriseId = parseEnterprisePartyId(buyerPartyId);
  const definition = manifest.townDefinition;
  if (definition === undefined) return [];
  const placed = orderForDeal({
    ...what,
    projection: state.world,
    definition,
    buyer: { id: buyerId, ...(enterpriseId === undefined ? {} : { enterpriseId }) },
    command: {
      id: `${requestId}:deal:${what.deal.ref}`,
      simulationId: manifest.simulationId,
      issuedAt: state.world.clock.now,
      actorId: 'system',
      nextSequence: state.worldSequence + 1,
    },
  });
  return placed.status === 'accepted' ? placed.events : [];
}

/**
 * A delivery of a deal that stands here, one side of which lives in another town, now that it is
 * due: ordered from there, or waited for. `undefined`: nothing to do now.
 */
export function deliveryAcrossTowns(
  town: Town & {
    readonly obligation: Obligation;
    readonly lapsed: boolean;
    readonly requestId: string;
  },
): OpenSocietyEffects | undefined {
  const { state, obligation: o, lapsed, requestId } = town;
  const { world } = state;
  const { content, debtorId, creditorId, priceCents = 0 } = o;
  if (content.kind !== 'goods') return undefined;
  const { now } = world.clock;
  const over = (sellerHadIt: boolean): OpenSocietyEffects => ({
    agreementEvents: sellerHadIt
      ? deliveryUnpaid(o, now, o.graceUntil - o.dueAt)
      : [obligationDefaulted(o, now)],
  });
  const sellerTown = awayTownOf(state, debtorId);
  // The buyer's town orders it and pays; it never came.
  if (sellerTown === undefined) return lapsed ? over(holds(state, debtorId, content)) : undefined;
  const here = readInterTownTradeState(world)?.townId;
  if (here === undefined) return lapsed ? over(false) : undefined;
  const { waits, last } = underWay(state, here, o.id);
  if (last !== undefined && isUnderWay(last)) return undefined;
  if (lapsed) return over(last === undefined);
  if (waits) return undefined;
  const firm = world.enterprises[parseEnterprisePartyId(creditorId) ?? ''];
  const events = ordered(town, requestId, creditorId, String(firm?.ownerAgentId ?? creditorId), {
    deal: { townId: here, ref: o.id },
    sellerTown,
    sellerId: debtorId,
    commodity: content.commodity,
    quantity: content.quantity,
    goodsCents: priceCents,
  });
  return events.length === 0 ? undefined : { worldEvents: events };
}

function holds(
  { world }: OpenSocietyState,
  partyId: string,
  { commodity, quantity }: { readonly commodity: string; readonly quantity: number },
): boolean {
  const firm = world.enterprises[parseEnterprisePartyId(partyId) ?? ''];
  if (firm === undefined)
    return (world.agents[partyId]?.inventory[commodity] ?? 0) + 1e-9 >= quantity;
  const { warehouse, counter } = firmStockOf(world, firm, commodity);
  return warehouse + counter + 1e-9 >= quantity;
}

/** Somebody who lives here has goods due from a deal that stands in another town: ordered now. */
export function dealsOrderedNow(
  town: Town & { readonly requestId: string },
): readonly WorldEvent[] {
  const { state, requestId } = town;
  const { world } = state;
  for (const personId of Object.keys(world.agents).sort()) {
    if (!isAtHomeHere(world, personId)) continue;
    for (const { townId, affair } of affairsElsewhereOf(world, personId)) {
      if (affair.kind !== 'delivery' || affair.gives || affair.withId === undefined) continue;
      if (affair.dueAt > world.clock.now || underWay(state, townId, affair.id).waits) continue;
      const { commodity, quantity, priceCents } = affair;
      const events = ordered(town, requestId, dealsAs(state, personId, commodity), personId, {
        deal: { townId, ref: affair.id },
        sellerTown: townId,
        sellerId: affair.withId,
        commodity,
        quantity,
        goodsCents: priceCents,
      });
      // One at an advance: what the next can pay is read after it.
      if (events.length > 0) return events;
    }
  }
  return [];
}

/** Whose goods an order for a deal takes: as the deal says that stands here, or as it was told. */
export function giverOf(state: OpenSocietyState, order: InterTownOrder): DealGiver {
  const { world, agreements } = state;
  const { deal, commodity, quantity, goodsCents, sellerId, buyerId } = order;
  const over = { refused: refusal('trade:deal-over') };
  if (deal === undefined) return over;
  if (deal.townId === readInterTownTradeState(world)?.townId) {
    const one = agreements?.obligations[deal.ref];
    return one !== undefined &&
      (one.status === 'open' || one.status === 'defaulted') &&
      one.content.kind === 'goods' &&
      one.content.commodity === commodity &&
      one.content.quantity === quantity &&
      (one.priceCents ?? 0) === goodsCents &&
      one.creditorId === buyerId
      ? { partyId: one.debtorId }
      : over;
  }
  const told = affairsElsewhereOf(world, sellerId).some(
    ({ townId, affair }) =>
      townId === deal.townId &&
      affair.kind === 'delivery' &&
      affair.gives &&
      affair.id === deal.ref,
  );
  return told ? { partyId: dealsAs(state, sellerId, commodity) } : over;
}

/** A delivery of a deal that stands here is done with: put on the lorry here, or arrived from there. */
export function deliveredAcrossTowns(
  state: OpenSocietyState,
  order: InterTownOrder | undefined,
): { readonly agreementEvents?: readonly AgreementEvent[] } {
  const { deal } = order ?? {};
  const one =
    deal?.townId === readInterTownTradeState(state.world)?.townId
      ? state.agreements?.obligations[deal?.ref ?? '']
      : undefined;
  return one === undefined || (one.status !== 'open' && one.status !== 'defaulted')
    ? {}
    : { agreementEvents: obligationPerformed(one, state.world.clock.now, 'auto', true, 0) };
}

/** What goes with a delivery between two towns: the lorry's time and its fee, once. */
export function carriageOf(
  {
    state,
    manifest,
  }: Pick<Town, 'state'> & { readonly manifest: Pick<OpenSocietyManifest, 'townDefinition'> },
  leg: {
    readonly from: string;
    readonly to: string;
    readonly commodity: string;
    readonly quantity: number;
  },
): { readonly freightCents: number; readonly hours: number } | undefined {
  const town = awayTownOf(state, leg.from) ?? awayTownOf(state, leg.to);
  const definition = manifest.townDefinition;
  if (town === undefined || definition === undefined) return undefined;
  const freight = dealFreight({ projection: state.world, definition }, { ...leg, town });
  return (
    freight && {
      freightCents: freight.freightCents,
      hours: Math.ceil((freight.arrivesAt - state.world.clock.now) / HOUR_MS),
    }
  );
}
