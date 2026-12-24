import { refusal } from '@aivilization/sim-core';
import { enterpriseMayOperate, isEnterpriseOperational } from '@aivilization/enterprise';
import { roundCents } from '@aivilization/economy';
import type { InterTownRouteTerms } from '../interTownTradeTerms';
import { publicInfraAddedCapacityOf } from '../publicInfra';
/**
 * `inter-town-trade-v1`: the town-side orchestration of inter-town trade (W5 block Ⅰ, RFC W5 D7,
 * D8). The rules are `commerce`'s (`decideInterTown*`); this file reads the projection, asks them,
 * and builds the facts, each carrying the envelopes it sends (D4). The applier
 * (`interTownTradeApplier.ts`) moves money and goods by exactly what a fact says.
 *
 * Money is M0 only (D8), and every move of it carries its books (`interTownAccounting.ts`).
 * Acceptance takes the price from the buyer into civilization escrow (it leaves the buyer town's
 * money supply and no town can touch it, CA1) and the freight to the carrier. When the order reaches
 * the seller's town the goods leave the seller's stock for the next lorry, which takes the road's own
 * time. Arrival puts them in the buyer's stock and sends the settlement; the escrow reaches the
 * seller when it is delivered. An order the seller's town cannot fill comes back as a refund.
 *
 * A town only ever reads its own projection and the envelopes delivered to it (D11): the board is
 * what has arrived, and freight capacity is counted per line, per direction (this town's
 * dispatches), per day. An offer is sold by the piece; the towns it was sent to hear how many are left.
 */
import type { InterTownContract, InterTownOffer } from '@aivilization/commerce';
import type { CivEnvelope, CivReceiptWatermark, RefusalReason } from '@aivilization/sim-core';
import { madeGoodsAmong, type MadeGood } from '../industryProjection';
import type { WorldProjection } from '../projection';
import {
  interTownPurchase,
  interTownReceiver,
  interTownRefund,
  interTownSettlement,
} from '../interTownAccounting';
import type { TownDefinition } from '../townDefinition';
import type { CivFederationTerms } from '../interTownTradeTerms';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';
import {
  interTownEnvelope,
  interTownFreightTimes,
  interTownNeighbours,
  interTownReceived,
  interTownRouteTo,
  interTownUnitWeightKg,
} from './federation';

export const INTER_TOWN_TRADE_STATE_VERSION = 'inter-town-trade-state-v2' as const;

export type InterTownOfferRecord = {
  readonly offer: InterTownOffer;
  /** Not yet sold; none when it was taken back. */
  readonly left: number;
  readonly withdrawn?: boolean;
};

export type InterTownBoardEntry = {
  readonly offer: InterTownOffer;
  /** What this town has heard is left, less what it has ordered since. */
  readonly left: number;
  readonly withdrawn?: boolean;
  readonly receivedAt: number;
  readonly envelopeId: string;
};

export type InterTownContractRecord = InterTownContract & {
  /** Which side of the contract this town holds. */
  readonly side: 'buyer' | 'seller';
};

/** One town's cumulative trade with one neighbour (its side of CV3). */
export type InterTownFlows = {
  readonly dispatched: Readonly<Record<string, number>>;
  readonly arrived: Readonly<Record<string, number>>;
  readonly escrowPaidCents: number;
  readonly refundsCents: number;
  readonly settlementsCents: number;
};

export const EMPTY_INTER_TOWN_FLOWS: InterTownFlows = {
  dispatched: {},
  arrived: {},
  escrowPaidCents: 0,
  refundsCents: 0,
  settlementsCents: 0,
};

/** The `interTownTrade` sidecar a federated trading town carries from genesis. */
export type InterTownTradeState = {
  readonly version: typeof INTER_TOWN_TRADE_STATE_VERSION;
  readonly civilizationId: string;
  readonly townId: string;
  /** The town's own federation clause, copied at founding (receipts and cadences read only this). */
  readonly federation: CivFederationTerms;
  /** Offers posted here (seller side). */
  readonly offers: Readonly<Record<string, InterTownOfferRecord>>;
  /** Offers that reached this town (buyer side). */
  readonly board: Readonly<Record<string, InterTownBoardEntry>>;
  readonly contracts: Readonly<Record<string, InterTownContractRecord>>;
  /** Acceptances this town refused, with the reason. */
  readonly refused: Readonly<Record<string, string>>;
  /** Exactly-once receipt per sending town. */
  readonly received: Readonly<Record<string, CivReceiptWatermark>>;
  /** Kilograms dispatched by `<routeId>:<service day>` in this town's direction. */
  readonly freightUsedKg: Readonly<Record<string, number>>;
  /** Cumulative trade by neighbour town. */
  readonly flows: Readonly<Record<string, InterTownFlows>>;
};

type WorldProjectionWithTrade = WorldProjection & {
  readonly interTownTrade?: InterTownTradeState;
};

export function readInterTownTradeState(
  projection: WorldProjection,
): InterTownTradeState | undefined {
  return (projection as WorldProjectionWithTrade).interTownTrade;
}

export function writeInterTownTradeState(
  projection: WorldProjection,
  state: InterTownTradeState,
): WorldProjection {
  return { ...projection, interTownTrade: state } as WorldProjectionWithTrade;
}

/** The genesis sidecar of a trading member town. */
export function foundInterTownTradeState(federation: CivFederationTerms): InterTownTradeState {
  return {
    version: INTER_TOWN_TRADE_STATE_VERSION,
    civilizationId: federation.civilizationId,
    townId: federation.townId,
    federation,
    offers: {},
    board: {},
    contracts: {},
    refused: {},
    received: {},
    freightUsedKg: {},
    flows: {},
  };
}
// --- landed-price inter-town trade (merged from interTownTradeV2) ----------------------------

const BOARD_LIMIT = 30;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export type InterTownV2Quote = {
  readonly offerId: string;
  readonly sellerId: string;
  readonly sellerTown: string;
  readonly sellerEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly landedUnitPriceCents: number;
  readonly goodsCents: number;
  readonly freightCents: number;
  readonly totalCents: number;
  readonly distanceKm: number;
  readonly freightPerKgKm: number;
  readonly unitWeightKg: number;
  readonly dailyCapacityKg: number;
  readonly expiresAt?: number;
};

/** The one landed-price calculation shared by menus, handlers and receipts. */
export function interTownV2Quote(input: {
  readonly offer: InterTownOffer;
  readonly route: InterTownRouteTerms;
  readonly unitWeightKg: number;
  readonly quantity?: number;
  readonly addedDailyCapacityKg?: number;
}): InterTownV2Quote | undefined {
  const quantity = input.quantity ?? input.offer.quantity;
  if (!isPositive(quantity)) return undefined;
  const goodsCents = Math.round(input.offer.unitPriceCents * quantity);
  const freightCents = roundCents(
    input.unitWeightKg * quantity * input.route.distanceKm * input.route.freight.feePerKgKm,
  );
  if (!Number.isSafeInteger(goodsCents) || goodsCents <= 0) return undefined;
  if (!Number.isSafeInteger(freightCents) || freightCents < 0) return undefined;
  const totalCents = goodsCents + freightCents;
  return {
    offerId: input.offer.offerId,
    sellerId: input.offer.sellerId,
    sellerTown: input.offer.sellerTown,
    ...(input.offer.sellerEnterpriseId === undefined
      ? {}
      : { sellerEnterpriseId: input.offer.sellerEnterpriseId }),
    commodity: input.offer.commodity,
    quantity,
    unitPriceCents: input.offer.unitPriceCents,
    landedUnitPriceCents: Math.round(totalCents / quantity),
    goodsCents,
    freightCents,
    totalCents,
    distanceKm: input.route.distanceKm,
    freightPerKgKm: input.route.freight.feePerKgKm,
    unitWeightKg: input.unitWeightKg,
    dailyCapacityKg: input.route.freight.dailyCapacityKg + (input.addedDailyCapacityKg ?? 0),
    ...(input.offer.expiresAt === undefined ? {} : { expiresAt: input.offer.expiresAt }),
  };
}

export type InterTownV2BoardEntry = {
  readonly offer: InterTownOffer;
  readonly left: number;
  /** What all that is left costs, landed here. */
  readonly quote?: InterTownV2Quote;
  readonly receivedAt: number;
  readonly envelopeId: string;
};

/** Open offers on this town's board with their landed prices, newest first. */
export function interTownV2BoardView(input: {
  readonly projection: WorldProjection;
  readonly definition: TownDefinition;
  readonly townId: string;
  readonly limit?: number;
}): readonly InterTownV2BoardEntry[] {
  const state = readInterTownTradeState(input.projection);
  if (state === undefined) return [];
  const now = input.projection.clock.now;
  const entries: InterTownV2BoardEntry[] = [];
  for (const entry of Object.values(state.board)) {
    if (!(entry.left > 0)) continue;
    if (entry.offer.expiresAt !== undefined && entry.offer.expiresAt < now) continue;
    const route = interTownRouteTo(state.federation, entry.offer.sellerTown);
    const weight = interTownUnitWeightKg(input.projection, input.definition, entry.offer.commodity);
    const quote =
      route === undefined || weight === undefined
        ? undefined
        : interTownV2Quote({
            offer: entry.offer,
            route,
            unitWeightKg: weight,
            quantity: entry.left,
            addedDailyCapacityKg: publicInfraAddedCapacityOf(input.projection, 'road'),
          });
    entries.push({
      offer: entry.offer,
      left: entry.left,
      ...(quote === undefined ? {} : { quote }),
      receivedAt: entry.receivedAt,
      envelopeId: entry.envelopeId,
    });
  }
  return entries
    .sort(
      (left, right) =>
        right.receivedAt - left.receivedAt ||
        left.offer.offerId.localeCompare(right.offer.offerId, 'en'),
    )
    .slice(0, input.limit ?? BOARD_LIMIT);
}

type AccountRef =
  | {
      readonly ok: true;
      readonly kind: 'agent' | 'enterprise';
      readonly id: string;
      readonly balance: number;
      readonly inventory: Readonly<Record<string, number>>;
    }
  | { readonly ok: false; readonly reason: string };

function accountOf(
  projection: WorldProjection,
  actorId: string,
  enterpriseId: string | undefined,
  operation: 'trade' | 'export' | 'import',
): AccountRef {
  const agent = projection.agents[actorId];
  if (agent === undefined) return { ok: false, reason: refusal('trade:not-authorized') };
  if (enterpriseId === undefined)
    return {
      ok: true,
      kind: 'agent',
      id: actorId,
      balance: agent.balance,
      inventory: agent.inventory,
    };
  const enterprise = projection.enterprises[enterpriseId];
  if (
    enterprise === undefined ||
    !isEnterpriseOperational(enterprise) ||
    !enterpriseMayOperate(enterprise, actorId, operation)
  )
    return { ok: false, reason: refusal('trade:not-authorized') };
  return {
    ok: true,
    kind: 'enterprise',
    id: enterpriseId,
    balance: enterprise.balance,
    inventory: enterprise.inventory,
  };
}

type TradeContext = {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly definition: TownDefinition;
};

function tradeOf(input: { readonly projection: WorldProjection }):
  | {
      readonly ok: true;
      readonly federation: CivFederationTerms;
      readonly state: InterTownTradeState;
    }
  | { readonly ok: false; readonly result: W3HandlerResult } {
  const state = readInterTownTradeState(input.projection);
  if (state === undefined) return { ok: false, result: rejected(refusal('trade:route-unknown')) };
  return { ok: true, federation: state.federation, state };
}

/** `trade.v2.offer`: post a sale from the caller's own stock or an enterprise they control. */
export function handleInterTownV2OfferCommand(
  input: TradeContext & {
    readonly commodity: string;
    readonly quantity: number;
    readonly unitPriceCents: number;
    readonly asEnterpriseId?: string;
    readonly expiresInMs?: number;
    readonly toTowns?: readonly string[];
  },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation } = trade;
  if (!isName(input.commodity)) return rejected('trade:payload');
  if (!isPositive(input.quantity)) return rejected('trade:payload');
  if (!isWhole(input.unitPriceCents)) return rejected('trade:payload');
  if (input.expiresInMs !== undefined && !isPositive(input.expiresInMs))
    return rejected('trade:payload');
  const unitWeight = interTownUnitWeightKg(input.projection, input.definition, input.commodity);
  if (unitWeight === undefined || !(unitWeight > 0))
    return rejected(refusal('trade:commodity-unweighable'));
  const account = accountOf(input.projection, input.command.actorId, input.asEnterpriseId, 'trade');
  if (!account.ok) return rejected(account.reason);
  if ((account.inventory[input.commodity] ?? 0) < input.quantity - 1e-9)
    return rejected(refusal('trade:stock-short'));
  const neighbours = new Set(interTownNeighbours(federation));
  const toTowns = [...new Set(input.toTowns ?? [...neighbours])].sort();
  if (toTowns.length === 0 || toTowns.some((town) => !neighbours.has(town)))
    return rejected(refusal('trade:route-unknown'));
  const at = input.command.issuedAt;
  const builder = eventBuilder(input.command);
  const sequence = input.command.nextSequence + builder.events.length;
  const offer: InterTownOffer = {
    offerId: `${federation.townId}:offer:${sequence}`,
    sellerId: input.command.actorId,
    sellerTown: federation.townId,
    toTowns,
    commodity: input.commodity,
    quantity: input.quantity,
    unitPriceCents: input.unitPriceCents,
    postedAt: at,
    ...(input.asEnterpriseId === undefined ? {} : { sellerEnterpriseId: input.asEnterpriseId }),
    ...(input.expiresInMs === undefined ? {} : { expiresAt: at + input.expiresInMs }),
  };
  // Something made here is new to the others: the offer says what it is.
  const made = madeGoodsAmong(input.projection, [input.commodity]);
  const envelopes = toTowns.map((toTown) =>
    interTownEnvelope({
      federation,
      kind: 'trade.offer',
      toTown,
      channelSeq: sequence,
      sentAt: at,
      deliverAt: at + interTownRouteTo(federation, toTown)!.messageLatencyMs,
      payload: { offer, ...(made.length === 0 ? {} : { made }) },
    }),
  );
  builder.push('InterTownOfferPosted', { offer, envelopes, at });
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      offerId: offer.offerId,
      toTowns,
      unitPriceCents: offer.unitPriceCents,
      quantity: offer.quantity,
      accountKind: account.kind,
      accountId: account.id,
    },
  };
}

/** `trade.v2.buy`: buy from an offer at its landed price (goods escrow + freight to carrier). */
export function handleInterTownV2BuyCommand(
  input: TradeContext & {
    readonly offerId: string;
    readonly asEnterpriseId?: string;
    /** Absent: all that is left. */
    readonly quantity?: number;
  },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation, state } = trade;
  const entry = state.board[input.offerId];
  if (entry === undefined) return rejected(refusal('trade:offer-unknown'));
  if (entry.withdrawn === true) return rejected(refusal('trade:offer-withdrawn'));
  if (!(entry.left > 0)) return rejected(refusal('trade:offer-taken'));
  const at = input.command.issuedAt;
  if (entry.offer.expiresAt !== undefined && at > entry.offer.expiresAt)
    return rejected(refusal('trade:offer-expired'));
  const quantity = input.quantity ?? entry.left;
  if (!isPositive(quantity)) return rejected('trade:payload');
  if (quantity > entry.left + 1e-9)
    return rejected(refusal('trade:offer-short', { left: entry.left }));
  const route = interTownRouteTo(federation, entry.offer.sellerTown);
  if (route === undefined) return rejected(refusal('trade:route-unknown'));
  const unitWeight = interTownUnitWeightKg(
    input.projection,
    input.definition,
    entry.offer.commodity,
  );
  if (unitWeight === undefined) return rejected(refusal('trade:commodity-unweighable'));
  const quote = interTownV2Quote({ offer: entry.offer, route, unitWeightKg: unitWeight, quantity });
  if (quote === undefined) return rejected('trade:payload');
  const buyer = accountOf(input.projection, input.command.actorId, input.asEnterpriseId, 'trade');
  if (!buyer.ok) return rejected(buyer.reason);
  if (buyer.balance < quote.totalCents) return rejected(refusal('trade:escrow-insufficient'));
  const builder = eventBuilder(input.command);
  const sequence = input.command.nextSequence + builder.events.length;
  const deliverAt = at + route.messageLatencyMs;
  const contract: InterTownContract = {
    contractId: `${federation.townId}:contract:${sequence}`,
    offerId: entry.offer.offerId,
    sellerId: entry.offer.sellerId,
    sellerTown: entry.offer.sellerTown,
    buyerId: input.command.actorId,
    buyerTown: federation.townId,
    commodity: entry.offer.commodity,
    quantity,
    unitPriceCents: entry.offer.unitPriceCents,
    escrowCents: quote.goodsCents,
    acceptedAt: at,
    status: 'accepted',
    freightCents: quote.freightCents,
    totalCents: quote.totalCents,
    ...(input.asEnterpriseId === undefined ? {} : { buyerEnterpriseId: input.asEnterpriseId }),
    ...(entry.offer.sellerEnterpriseId === undefined
      ? {}
      : { sellerEnterpriseId: entry.offer.sellerEnterpriseId }),
  };
  const envelope = interTownEnvelope({
    federation,
    kind: 'trade.accept',
    toTown: entry.offer.sellerTown,
    channelSeq: sequence,
    sentAt: at,
    deliverAt,
    payload: { contract, escrowCents: quote.goodsCents },
  });
  builder.push('InterTownContractAccepted', {
    side: 'buyer',
    contract,
    transactions: interTownPurchase(contract),
    envelope,
    at,
  });
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      contractId: contract.contractId,
      offerId: entry.offer.offerId,
      goodsCents: quote.goodsCents,
      freightCents: quote.freightCents,
      totalCents: quote.totalCents,
      goodsArriveAt: interTownFreightTimes(federation, route, deliverAt).arrivesAt,
    },
  };
}

export function interTownV2ContractsView(
  projection: WorldProjection,
  actorId: string,
  status?: string,
): readonly InterTownContract[] {
  const state = readInterTownTradeState(projection);
  if (state === undefined) return [];
  return Object.values(state.contracts)
    .filter(
      (contract) =>
        (contract.buyerId === actorId || contract.sellerId === actorId) &&
        (status === undefined || contract.status === status),
    )
    .map((contract) => contract as InterTownContract)
    .sort((left, right) => left.contractId.localeCompare(right.contractId, 'en'));
}

function v2RefusalEnvelope(input: {
  readonly federation: CivFederationTerms;
  readonly route: InterTownRouteTerms;
  readonly contract: InterTownContract;
  readonly reason: string;
  /** How many are left of the offer all the same. */
  readonly left: number;
  readonly sequence: number;
  readonly at: number;
}): CivEnvelope {
  return interTownEnvelope({
    federation: input.federation,
    kind: 'trade.refused',
    toTown: input.contract.buyerTown,
    channelSeq: input.sequence,
    sentAt: input.at,
    deliverAt: input.at + input.route.messageLatencyMs,
    payload: {
      contractId: input.contract.contractId,
      offerId: input.contract.offerId,
      buyerId: input.contract.buyerId,
      amountCents: input.contract.escrowCents,
      reason: input.reason,
      left: input.left,
    },
  });
}

/** What the seller said is left, less what this town has ordered that they had not heard of then. */
function leftHere(
  state: InterTownTradeState,
  offerId: string,
  left: number,
  route: InterTownRouteTerms,
  saidAt: number,
): number {
  const onItsWay = Object.values(state.contracts)
    .filter(
      (one) =>
        one.offerId === offerId &&
        one.side === 'buyer' &&
        one.status === 'accepted' &&
        one.acceptedAt + route.messageLatencyMs > saidAt,
    )
    .reduce((sum, one) => sum + one.quantity, 0);
  return Math.max(0, left - onItsWay);
}

/** The offer has fewer left; every town it was sent to that does not know hears of it. */
function offerChanged(
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly federation: CivFederationTerms;
    readonly command: W3Command;
    readonly offer: InterTownOffer;
    readonly left: number;
    readonly withdrawn?: true;
    readonly tell: readonly string[];
  },
): void {
  const { federation, command, offer, tell } = input;
  if (tell.length === 0) return;
  const at = command.issuedAt;
  const change = {
    offerId: offer.offerId,
    sellerId: offer.sellerId,
    left: input.left,
    ...(input.withdrawn === undefined ? {} : { withdrawn: true as const }),
  };
  const channelSeq = command.nextSequence + builder.events.length;
  builder.push('InterTownOfferChanged', {
    ...change,
    envelopes: tell.map((toTown) =>
      interTownEnvelope({
        federation,
        kind: 'trade.offer-changed',
        toTown,
        channelSeq,
        sentAt: at,
        deliverAt: at + interTownRouteTo(federation, toTown)!.messageLatencyMs,
        payload: change,
      }),
    ),
    at,
  });
}

/** `trade.v2.withdraw`: take back what is left of an offer; an order still on its way comes back. */
export function handleInterTownV2WithdrawCommand(
  input: TradeContext & { readonly offerId: string },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const record = trade.state.offers[input.offerId];
  if (record === undefined) return rejected(refusal('trade:offer-unknown'));
  const { offer } = record;
  const { actorId } = input.command;
  const mine =
    offer.sellerEnterpriseId === undefined
      ? offer.sellerId === actorId
      : accountOf(input.projection, actorId, offer.sellerEnterpriseId, 'trade').ok;
  if (!mine) return rejected(refusal('trade:not-authorized'));
  if (record.withdrawn === true) return rejected(refusal('trade:offer-withdrawn'));
  if (!(record.left > 0)) return rejected(refusal('trade:offer-taken'));
  const builder = eventBuilder(input.command);
  offerChanged(builder, {
    federation: trade.federation,
    command: input.command,
    offer,
    left: 0,
    withdrawn: true,
    tell: offer.toTowns,
  });
  return {
    status: 'accepted',
    events: builder.events,
    data: { offerId: offer.offerId, commodity: offer.commodity, takenBack: record.left },
  };
}

/** The facts a delivered v2 trade envelope commits here, or a named refusal (nothing commits). */
export function receiveInterTownV2Envelope(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly envelope: CivEnvelope;
  readonly definition: TownDefinition;
}): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation, state } = trade;
  const { envelope } = input;
  if (interTownReceived(state.received, envelope.envelopeId))
    return rejected(`civ-envelope-duplicate:${envelope.channelSeq}`);
  const route = interTownRouteTo(federation, envelope.fromTown);
  if (route === undefined) return rejected(refusal('trade:route-unknown'));
  const at = input.command.issuedAt;
  const builder = eventBuilder(input.command);
  const envelopeId = envelope.envelopeId;
  const payload = envelope.payload as Record<string, unknown>;
  switch (envelope.kind) {
    case 'trade.offer': {
      const offer = payload['offer'] as InterTownOffer | undefined;
      if (offer === undefined || offer.sellerTown !== envelope.fromTown)
        return rejected('trade:payload');
      const made = payload['made'] as readonly MadeGood[] | undefined;
      builder.push('InterTownOfferReceived', {
        envelopeId,
        offer,
        ...(made === undefined ? {} : { made }),
        at,
      });
      break;
    }
    case 'trade.offer-changed': {
      const { offerId, sellerId, left, withdrawn } = payload;
      if (!isName(offerId) || !isName(sellerId) || typeof left !== 'number')
        return rejected('trade:payload');
      builder.push('InterTownOfferChanged', {
        offerId,
        sellerId,
        left: leftHere(state, offerId, left, route, envelope.sentAt),
        ...(withdrawn === true ? { withdrawn } : {}),
        envelopes: [],
        envelopeId,
        at,
      });
      break;
    }
    case 'trade.accept': {
      const contract = payload['contract'] as InterTownContract | undefined;
      const escrowCents = payload['escrowCents'];
      if (
        contract === undefined ||
        contract.buyerTown !== envelope.fromTown ||
        contract.sellerTown !== federation.townId ||
        contract.escrowCents !== escrowCents
      )
        return rejected('trade:payload');
      const record = state.offers[contract.offerId];
      const matches =
        record !== undefined &&
        record.offer.sellerId === contract.sellerId &&
        record.offer.commodity === contract.commodity &&
        record.offer.unitPriceCents === contract.unitPriceCents &&
        record.offer.sellerEnterpriseId === contract.sellerEnterpriseId &&
        Math.round(record.offer.unitPriceCents * contract.quantity) === contract.escrowCents;
      const decideRefusal = (): string | undefined => {
        if (record === undefined) return refusal('trade:offer-unknown');
        if (record.withdrawn === true) return refusal('trade:offer-withdrawn');
        if (record.left < contract.quantity - 1e-9 || !matches) return refusal('trade:offer-taken');
        if (record.offer.expiresAt !== undefined && contract.acceptedAt > record.offer.expiresAt)
          return refusal('trade:offer-expired');
        const routeSeller = interTownRouteTo(federation, contract.buyerTown);
        if (routeSeller === undefined) return refusal('trade:route-unknown');
        const weight = interTownUnitWeightKg(
          input.projection,
          input.definition,
          contract.commodity,
        );
        if (weight === undefined) return refusal('trade:commodity-unweighable');
        const seller = accountOf(
          input.projection,
          contract.sellerId,
          contract.sellerEnterpriseId,
          'trade',
        );
        if (!seller.ok) return seller.reason;
        if ((seller.inventory[contract.commodity] ?? 0) < contract.quantity - 1e-9)
          return refusal('trade:stock-short');
        const weightKg = Math.round(weight * contract.quantity * 1000) / 1000;
        const { departsAt } = interTownFreightTimes(federation, routeSeller, at);
        const day = Math.floor((departsAt - federation.startsAt) / federation.dayLengthMs);
        const used = state.freightUsedKg[`${routeSeller.routeId}:${day}`] ?? 0;
        const effectiveDailyCapacityKg =
          routeSeller.freight.dailyCapacityKg +
          publicInfraAddedCapacityOf(input.projection, 'road');
        if (used + weightKg > effectiveDailyCapacityKg + 1e-9)
          return refusal('trade:over-capacity');
        return undefined;
      };
      const refusalReason = decideRefusal();
      /** What the buyer's town may still count on: no more than the seller has in stock. */
      const standing = (): number => {
        if (record === undefined || record.withdrawn === true || !matches) return 0;
        if (record.offer.expiresAt !== undefined && record.offer.expiresAt < at) return 0;
        const seller = accountOf(
          input.projection,
          contract.sellerId,
          contract.sellerEnterpriseId,
          'trade',
        );
        return seller.ok
          ? Math.min(record.left, Math.floor(seller.inventory[contract.commodity] ?? 0))
          : 0;
      };
      if (refusalReason !== undefined) {
        const sequence = input.command.nextSequence + builder.events.length;
        const refusalEnvelope = v2RefusalEnvelope({
          federation,
          route,
          contract,
          reason: refusalReason,
          left: standing(),
          sequence,
          at,
        });
        builder.push('InterTownContractRefused', {
          contractId: contract.contractId,
          offerId: contract.offerId,
          reason: refusalReason,
          envelopeId,
          envelope: refusalEnvelope,
          at,
        });
        break;
      }
      builder.push('InterTownContractAccepted', {
        side: 'seller',
        contract,
        envelopeId,
        at,
      });
      const sellerRoute = interTownRouteTo(federation, contract.buyerTown)!;
      const unitWeight =
        interTownUnitWeightKg(input.projection, input.definition, contract.commodity) ?? 1;
      const weightKg = Math.round(unitWeight * contract.quantity * 1000) / 1000;
      const sequence = input.command.nextSequence + builder.events.length;
      const shipmentId = `${federation.townId}:shipment:${sequence}`;
      const { departsAt, arrivesAt } = interTownFreightTimes(federation, sellerRoute, at);
      const shipmentEnvelope = interTownEnvelope({
        federation,
        kind: 'trade.shipment',
        toTown: contract.buyerTown,
        channelSeq: sequence,
        sentAt: at,
        deliverAt: arrivesAt,
        payload: {
          contractId: contract.contractId,
          shipmentId,
          sellerId: contract.sellerId,
          buyerId: contract.buyerId,
          commodity: contract.commodity,
          quantity: contract.quantity,
          weightKg,
          departsAt,
          arrivesAt,
        },
      });
      const day = Math.floor((departsAt - federation.startsAt) / federation.dayLengthMs);
      builder.push('InterTownShipmentDispatched', {
        contractId: contract.contractId,
        shipmentId,
        sellerId: contract.sellerId,
        commodity: contract.commodity,
        quantity: contract.quantity,
        weightKg,
        routeId: sellerRoute.routeId,
        departsAt,
        arrivesAt,
        envelope: shipmentEnvelope,
        capacityKey: `${sellerRoute.routeId}:${day}`,
        at,
      });
      offerChanged(builder, {
        federation,
        command: input.command,
        offer: record!.offer,
        left: record!.left - contract.quantity,
        tell: record!.offer.toTowns.filter((town) => town !== contract.buyerTown),
      });
      break;
    }
    case 'trade.shipment': {
      const contractId = payload['contractId'];
      const shipmentId = payload['shipmentId'];
      const buyerId = payload['buyerId'];
      const commodity = payload['commodity'];
      const quantity = payload['quantity'];
      if (
        !isName(contractId) ||
        !isName(shipmentId) ||
        !isName(buyerId) ||
        !isName(commodity) ||
        !isPositive(quantity)
      )
        return rejected('trade:payload');
      const contract = state.contracts[contractId];
      if (
        contract === undefined ||
        contract.side !== 'buyer' ||
        contract.status !== 'accepted' ||
        contract.commodity !== commodity ||
        contract.quantity !== quantity ||
        contract.buyerId !== buyerId
      )
        return rejected(refusal('trade:offer-unknown'));
      const sequence = input.command.nextSequence + builder.events.length;
      const settlement = interTownEnvelope({
        federation,
        kind: 'trade.settlement',
        toTown: envelope.fromTown,
        channelSeq: sequence,
        sentAt: at,
        deliverAt: at + route.messageLatencyMs,
        payload: {
          contractId: contract.contractId,
          sellerId: contract.sellerId,
          amountCents: contract.escrowCents,
        },
      });
      const receiver = interTownReceiver(input.projection, contract, 'buyer');
      builder.push('InterTownShipmentArrived', {
        envelopeId,
        ...(receiver === undefined ? {} : { receiver }),
        contractId,
        shipmentId,
        buyerId,
        commodity,
        quantity,
        stationId: federation.freightStationId,
        envelope: settlement,
        counterpartyTown: envelope.fromTown,
        at,
      });
      break;
    }
    case 'trade.settlement': {
      const contractId = payload['contractId'];
      const sellerId = payload['sellerId'];
      const amountCents = payload['amountCents'];
      if (!isName(contractId) || !isName(sellerId) || typeof amountCents !== 'number')
        return rejected('trade:payload');
      const contract = state.contracts[contractId];
      if (
        contract === undefined ||
        contract.side !== 'seller' ||
        contract.status !== 'dispatched' ||
        contract.escrowCents !== amountCents
      )
        return rejected(refusal('trade:offer-unknown'));
      builder.push('InterTownSettlementReceived', {
        envelopeId,
        contractId,
        sellerId,
        amountCents,
        transactions: interTownSettlement(input.projection, contract),
        counterpartyTown: envelope.fromTown,
        at,
      });
      break;
    }
    case 'trade.refused': {
      const contractId = payload['contractId'];
      const buyerId = payload['buyerId'];
      const amountCents = payload['amountCents'];
      const left = payload['left'];
      if (
        !isName(contractId) ||
        !isName(buyerId) ||
        typeof amountCents !== 'number' ||
        typeof left !== 'number'
      )
        return rejected('trade:payload');
      const contract = state.contracts[contractId];
      if (
        contract === undefined ||
        contract.side !== 'buyer' ||
        contract.status !== 'accepted' ||
        contract.escrowCents !== amountCents ||
        contract.buyerId !== buyerId
      )
        return rejected(refusal('trade:offer-unknown'));
      builder.push('InterTownEscrowRefunded', {
        envelopeId,
        contractId,
        buyerId,
        amountCents,
        ...(typeof payload['reason'] === 'string' ? { why: payload['reason'] } : {}),
        offerLeft: leftHere(state, contract.offerId, left, route, envelope.sentAt),
        transactions: interTownRefund(input.projection, contract),
        counterpartyTown: envelope.fromTown,
        at,
      });
      break;
    }
    default:
      return rejected(`envelope-kind-not-wired:${envelope.kind}`);
  }
  return { status: 'accepted', events: builder.events, data: { envelopeId } };
}

/** What a firm has bought in other towns and still waits for, by good. */
export function comingFromTowns(
  projection: WorldProjection,
  enterpriseId: string,
): Readonly<Record<string, number>> {
  const coming: Record<string, number> = {};
  for (const one of Object.values(readInterTownTradeState(projection)?.contracts ?? {}))
    if (one.side === 'buyer' && one.status === 'accepted' && one.buyerEnterpriseId === enterpriseId)
      coming[one.commodity] = (coming[one.commodity] ?? 0) + one.quantity;
  return coming;
}
