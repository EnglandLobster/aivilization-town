/**
 * `inter-town-trade-v1`: the town-side orchestration of inter-town trade (W5 block Ⅰ, RFC W5 D7,
 * D8). The rules are `commerce`'s (`decideInterTown*`); this file reads the projection, asks them,
 * and builds the facts, each carrying the envelopes it sends (D4). The applier
 * (`interTownTradeApplier.ts`) moves money and goods by exactly what a fact says.
 *
 * Money is M0 only (D8). Acceptance takes the whole price from the buyer's cash into civilization
 * escrow: it leaves the buyer town's money supply and no town can touch it (CA1). Dispatch takes the
 * goods from the seller (who must stand at the freight station) into transit and pays the trunk
 * freight to the outside carrier. Arrival puts the goods in the buyer's hands at the buyer town's
 * freight station and sends the settlement; the escrow reaches the seller when it is delivered. A
 * contract not shipped by its deadline defaults at the next deadline cadence and the escrow returns.
 *
 * A town only ever reads its own projection and the envelopes delivered to it (D11): the board is
 * what has arrived, and freight capacity is counted per line, per direction (this town's
 * dispatches), per day.
 */
import {
  decideInterTownAccept,
  decideInterTownAcceptanceAtSeller,
  decideInterTownOffer,
  decideInterTownShipment,
  interTownContractsPastDeadline,
  interTownEscrowCents,
  interTownFreightCents,
  interTownServiceDay,
  type InterTownBoardStatus,
  type InterTownContract,
  type InterTownContractStatus,
  type InterTownOffer,
} from '@aivilization/commerce';
import type { CivEnvelope, CivReceiptWatermark } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import type { TownDefinition } from '../townDefinition';
import type { CivFederationTerms } from '../interTownTradeTerms';
import { publicInfraAddedCapacityOf } from '../publicInfra';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';
import {
  interTownEnvelope,
  interTownFreightSchedule,
  interTownMessageDeliverAt,
  interTownNeighbours,
  interTownReceived,
  interTownRouteTo,
  interTownUnitWeightKg,
} from './federation';

export const INTER_TOWN_TRADE_STATE_VERSION = 'inter-town-trade-state-v1' as const;
export const INTER_TOWN_TRADE_STATE_VERSION_V2 = 'inter-town-trade-state-v2' as const;

export type InterTownOfferRecord = {
  readonly offer: InterTownOffer;
  readonly status: 'open' | 'withdrawn' | 'taken';
};

export type InterTownBoardEntry = {
  readonly offer: InterTownOffer;
  readonly status: InterTownBoardStatus;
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
  readonly version:
    | typeof INTER_TOWN_TRADE_STATE_VERSION
    | typeof INTER_TOWN_TRADE_STATE_VERSION_V2;
  readonly civilizationId: string;
  readonly townId: string;
  /** The town's own federation clause, copied at founding (receipts and cadences read only this). */
  readonly federation: CivFederationTerms;
  readonly joinedAt?: number;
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
  readonly freightPaidCents: number;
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
export function foundInterTownTradeState(
  federation: CivFederationTerms,
  version:
    | typeof INTER_TOWN_TRADE_STATE_VERSION
    | typeof INTER_TOWN_TRADE_STATE_VERSION_V2 = INTER_TOWN_TRADE_STATE_VERSION,
): InterTownTradeState {
  return {
    version,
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
    freightPaidCents: 0,
  };
}

// --- envelope payloads (what crosses; a receiver replays from these alone, CV5) -------------

export type TradeOfferEnvelopePayload = { readonly offer: InterTownOffer };
export type TradeOfferWithdrawnEnvelopePayload = {
  readonly offerId: string;
  readonly sellerId: string;
};
export type TradeAcceptEnvelopePayload = {
  readonly contract: InterTownContract;
  readonly escrowCents: number;
};
export type TradeRefusedEnvelopePayload = {
  readonly contractId: string;
  readonly offerId: string;
  readonly buyerId: string;
  readonly amountCents: number;
  readonly reason: string;
};
export type TradeShipmentEnvelopePayload = {
  readonly contractId: string;
  readonly shipmentId: string;
  readonly sellerId: string;
  readonly buyerId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly weightKg: number;
  readonly departsAt: number;
  readonly arrivesAt: number;
};
export type TradeSettlementEnvelopePayload = {
  readonly contractId: string;
  readonly sellerId: string;
  readonly amountCents: number;
};
export type TradeDefaultEnvelopePayload = {
  readonly contractId: string;
  readonly buyerId: string;
  readonly amountCents: number;
  readonly shipBy: number;
};

// --- helpers ----------------------------------------------------------------------------------

function agentOf(projection: WorldProjection, actorId: string) {
  return projection.agents[actorId];
}

/** The capacity key of a departure: `<routeId>:<service day>`. */
export function interTownCapacityKey(
  federation: CivFederationTerms,
  routeId: string,
  departsAt: number,
): string {
  return `${routeId}:${interTownServiceDay(departsAt, federation.startsAt, federation.dayLengthMs)}`;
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
  if (state === undefined) return { ok: false, result: rejected('trade:route-unknown') };
  return { ok: true, federation: state.federation, state };
}

// --- resident acts ------------------------------------------------------------------------------

/** `trade.offer`: post a sale to neighbouring towns (one `trade.offer` envelope each). */
export function handleInterTownOfferCommand(
  input: TradeContext & {
    readonly commodity: string;
    readonly quantity: number;
    readonly unitPriceCents: number;
    readonly shipWithinMs: number;
    readonly toTowns?: readonly string[];
  },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation } = trade;
  if (agentOf(input.projection, input.command.actorId) === undefined)
    return rejected('trade:not-the-seller');
  const toTowns = [...new Set(input.toTowns ?? interTownNeighbours(federation))].sort();
  const decision = decideInterTownOffer({
    quantity: input.quantity,
    unitPriceCents: input.unitPriceCents,
    shipWithinMs: input.shipWithinMs,
    unitWeightKg: interTownUnitWeightKg(input.definition, input.commodity),
    toTowns,
    reachable: new Set(interTownNeighbours(federation)),
  });
  if (!decision.accepted) return rejected(decision.reason);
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
    shipWithinMs: input.shipWithinMs,
    postedAt: at,
  };
  const envelopes = toTowns.map((toTown) =>
    interTownEnvelope({
      federation,
      kind: 'trade.offer',
      toTown,
      channelSeq: sequence,
      sentAt: at,
      deliverAt: interTownMessageDeliverAt(interTownRouteTo(federation, toTown)!, at),
      payload: { offer } satisfies TradeOfferEnvelopePayload,
    }),
  );
  builder.push('InterTownOfferPosted', { offer, envelopes, at });
  return { status: 'accepted', events: builder.events, data: { offerId: offer.offerId, toTowns } };
}

/** `trade.withdraw`: withdraw one of the caller's open offers. */
export function handleInterTownWithdrawCommand(
  input: TradeContext & { readonly offerId: string },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation, state } = trade;
  const record = state.offers[input.offerId];
  if (record === undefined) return rejected('trade:offer-unknown');
  if (record.offer.sellerId !== input.command.actorId) return rejected('trade:not-the-seller');
  if (record.status === 'withdrawn') return rejected('trade:offer-withdrawn');
  if (record.status === 'taken') return rejected('trade:offer-taken');
  const at = input.command.issuedAt;
  const builder = eventBuilder(input.command);
  const sequence = input.command.nextSequence + builder.events.length;
  const envelopes = record.offer.toTowns.map((toTown) =>
    interTownEnvelope({
      federation,
      kind: 'trade.offer-withdrawn',
      toTown,
      channelSeq: sequence,
      sentAt: at,
      deliverAt: interTownMessageDeliverAt(interTownRouteTo(federation, toTown)!, at),
      payload: {
        offerId: input.offerId,
        sellerId: record.offer.sellerId,
      } satisfies TradeOfferWithdrawnEnvelopePayload,
    }),
  );
  builder.push('InterTownOfferWithdrawn', {
    offerId: input.offerId,
    sellerId: record.offer.sellerId,
    envelopes,
    at,
  });
  return { status: 'accepted', events: builder.events, data: { offerId: input.offerId } };
}

/** `trade.accept`: the price leaves the buyer's cash for escrow; one `trade.accept` to the seller. */
export function handleInterTownAcceptCommand(
  input: TradeContext & { readonly offerId: string },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation, state } = trade;
  const entry = state.board[input.offerId];
  const buyer = agentOf(input.projection, input.command.actorId);
  if (buyer === undefined) return rejected('trade:not-the-buyer');
  const escrowCents =
    entry === undefined
      ? 0
      : (interTownEscrowCents(entry.offer.quantity, entry.offer.unitPriceCents) ?? 0);
  const at = input.command.issuedAt;
  const decision = decideInterTownAccept({
    status: entry?.status,
    sellerId: entry?.offer.sellerId,
    buyerId: input.command.actorId,
    ...(entry?.offer.expiresAt === undefined ? {} : { expiresAt: entry.offer.expiresAt }),
    at,
    escrowCents,
    buyerCashCents: buyer.balance,
  });
  if (!decision.accepted) return rejected(decision.reason);
  const offer = entry!.offer;
  const route = interTownRouteTo(federation, offer.sellerTown);
  if (route === undefined) return rejected('trade:route-unknown');
  const builder = eventBuilder(input.command);
  const sequence = input.command.nextSequence + builder.events.length;
  const deliverAt = interTownMessageDeliverAt(route, at);
  const contract: InterTownContract = {
    contractId: `${federation.townId}:contract:${sequence}`,
    offerId: offer.offerId,
    sellerId: offer.sellerId,
    sellerTown: offer.sellerTown,
    buyerId: input.command.actorId,
    buyerTown: federation.townId,
    commodity: offer.commodity,
    quantity: offer.quantity,
    unitPriceCents: offer.unitPriceCents,
    escrowCents,
    acceptedAt: at,
    // The seller's clock starts when the acceptance reaches them.
    shipBy: deliverAt + offer.shipWithinMs,
    status: 'accepted',
  };
  const envelope = interTownEnvelope({
    federation,
    kind: 'trade.accept',
    toTown: offer.sellerTown,
    channelSeq: sequence,
    sentAt: at,
    deliverAt,
    payload: { contract, escrowCents } satisfies TradeAcceptEnvelopePayload,
  });
  builder.push('InterTownContractAccepted', { side: 'buyer', contract, envelope, at });
  return {
    status: 'accepted',
    events: builder.events,
    data: { contractId: contract.contractId, escrowCents, shipBy: contract.shipBy },
  };
}

/** `trade.ship`: the seller dispatches from the freight station; freight goes to the carrier. */
export function handleInterTownShipCommand(
  input: TradeContext & { readonly contractId: string },
): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return trade.result;
  const { federation, state } = trade;
  const contract = state.contracts[input.contractId];
  if (contract === undefined || contract.side !== 'seller') return rejected('trade:offer-unknown');
  const route = interTownRouteTo(federation, contract.buyerTown);
  if (route === undefined) return rejected('trade:route-unknown');
  const seller = agentOf(input.projection, input.command.actorId);
  const unitWeightKg = interTownUnitWeightKg(input.definition, contract.commodity);
  if (unitWeightKg === undefined) return rejected('trade:commodity-unweighable');
  const weightKg = Math.round(unitWeightKg * contract.quantity * 1000) / 1000;
  const at = input.command.issuedAt;
  const schedule = interTownFreightSchedule(federation, route, at);
  const capacityKey = interTownCapacityKey(federation, route.routeId, schedule.departsAt);
  const freightCents = interTownFreightCents(weightKg, route.distanceKm, route.freight.feePerKgKm);
  const decision = decideInterTownShipment({
    contract,
    actorId: input.command.actorId,
    at,
    atFreightStation: seller?.locationId === federation.freightStationId,
    stockQuantity: seller?.inventory[contract.commodity] ?? 0,
    weightKg,
    capacityUsedKg: state.freightUsedKg[capacityKey] ?? 0,
    dailyCapacityKg:
      route.freight.dailyCapacityKg + publicInfraAddedCapacityOf(input.projection, 'road'),
    freightCents,
    sellerCashCents: seller === undefined ? 0 : seller.balance,
  });
  if (!decision.accepted) return rejected(decision.reason);
  const builder = eventBuilder(input.command);
  const sequence = input.command.nextSequence + builder.events.length;
  const shipmentId = `${federation.townId}:shipment:${sequence}`;
  const envelope = interTownEnvelope({
    federation,
    kind: 'trade.shipment',
    toTown: contract.buyerTown,
    channelSeq: sequence,
    sentAt: at,
    deliverAt: schedule.arrivesAt,
    payload: {
      contractId: contract.contractId,
      shipmentId,
      sellerId: contract.sellerId,
      buyerId: contract.buyerId,
      commodity: contract.commodity,
      quantity: contract.quantity,
      weightKg,
      departsAt: schedule.departsAt,
      arrivesAt: schedule.arrivesAt,
    } satisfies TradeShipmentEnvelopePayload,
  });
  builder.push('InterTownShipmentDispatched', {
    contractId: contract.contractId,
    shipmentId,
    sellerId: contract.sellerId,
    commodity: contract.commodity,
    quantity: contract.quantity,
    weightKg,
    routeId: route.routeId,
    freightCents,
    departsAt: schedule.departsAt,
    arrivesAt: schedule.arrivesAt,
    envelope,
    capacityKey,
    at,
  });
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      shipmentId,
      freightCents,
      weightKg,
      departsAt: schedule.departsAt,
      arrivesAt: schedule.arrivesAt,
    },
  };
}

// --- receipts (one handler per kind; only the facts the envelope carries, CA2) ---------------

/** The facts a delivered trade envelope commits here, or a named refusal (nothing commits). */
export function receiveInterTownTradeEnvelope(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly envelope: CivEnvelope;
}): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return rejected(`envelope-kind-not-wired:${input.envelope.kind}`);
  const { federation, state } = trade;
  const { envelope } = input;
  if (interTownReceived(state.received, envelope.envelopeId))
    return rejected(`civ-envelope-duplicate:${envelope.channelSeq}`);
  if (interTownRouteTo(federation, envelope.fromTown) === undefined)
    return rejected('trade:route-unknown');
  const at = input.command.issuedAt;
  const builder = eventBuilder(input.command);
  const envelopeId = envelope.envelopeId;
  switch (envelope.kind) {
    case 'trade.offer': {
      const { offer } = envelope.payload as TradeOfferEnvelopePayload;
      if (offer?.sellerTown !== envelope.fromTown) return rejected('trade:payload');
      builder.push('InterTownOfferReceived', { envelopeId, offer, at });
      break;
    }
    case 'trade.offer-withdrawn': {
      const p = envelope.payload as TradeOfferWithdrawnEnvelopePayload;
      builder.push('InterTownOfferWithdrawn', {
        offerId: p.offerId,
        sellerId: p.sellerId,
        envelopes: [],
        envelopeId,
        at,
      });
      break;
    }
    case 'trade.accept': {
      const { contract, escrowCents } = envelope.payload as TradeAcceptEnvelopePayload;
      if (
        contract?.buyerTown !== envelope.fromTown ||
        contract.sellerTown !== federation.townId ||
        contract.escrowCents !== escrowCents
      )
        return rejected('trade:payload');
      const record = state.offers[contract.offerId];
      const matches =
        record !== undefined &&
        record.offer.sellerId === contract.sellerId &&
        record.offer.commodity === contract.commodity &&
        record.offer.quantity === contract.quantity &&
        record.offer.unitPriceCents === contract.unitPriceCents &&
        interTownEscrowCents(contract.quantity, contract.unitPriceCents) === escrowCents;
      const decision = decideInterTownAcceptanceAtSeller({
        offerStatus: matches ? record.status : undefined,
        ...(record?.offer.expiresAt === undefined ? {} : { expiresAt: record.offer.expiresAt }),
        acceptedAt: contract.acceptedAt,
      });
      if (decision.accepted) {
        builder.push('InterTownContractAccepted', { side: 'seller', contract, envelopeId, at });
        break;
      }
      const sequence = input.command.nextSequence + builder.events.length;
      const refusal = interTownEnvelope({
        federation,
        kind: 'trade.refused',
        toTown: contract.buyerTown,
        channelSeq: sequence,
        sentAt: at,
        deliverAt: interTownMessageDeliverAt(interTownRouteTo(federation, contract.buyerTown)!, at),
        payload: {
          contractId: contract.contractId,
          offerId: contract.offerId,
          buyerId: contract.buyerId,
          amountCents: escrowCents,
          reason: decision.reason,
        } satisfies TradeRefusedEnvelopePayload,
      });
      builder.push('InterTownContractRefused', {
        contractId: contract.contractId,
        offerId: contract.offerId,
        reason: decision.reason,
        envelopeId,
        envelope: refusal,
        at,
      });
      break;
    }
    case 'trade.refused':
    case 'trade.default': {
      const p = envelope.payload as TradeRefusedEnvelopePayload | TradeDefaultEnvelopePayload;
      const contract = state.contracts[p.contractId];
      if (
        contract === undefined ||
        contract.side !== 'buyer' ||
        contract.status !== 'accepted' ||
        contract.escrowCents !== p.amountCents ||
        contract.buyerId !== p.buyerId
      )
        return rejected('trade:offer-unknown');
      builder.push('InterTownEscrowRefunded', {
        envelopeId,
        contractId: p.contractId,
        buyerId: p.buyerId,
        amountCents: p.amountCents,
        reason: envelope.kind === 'trade.refused' ? 'refused' : 'default',
        counterpartyTown: envelope.fromTown,
        at,
      });
      break;
    }
    case 'trade.shipment': {
      const p = envelope.payload as TradeShipmentEnvelopePayload;
      const contract = state.contracts[p.contractId];
      if (
        contract === undefined ||
        contract.side !== 'buyer' ||
        contract.status !== 'accepted' ||
        contract.commodity !== p.commodity ||
        contract.quantity !== p.quantity ||
        contract.buyerId !== p.buyerId
      )
        return rejected('trade:offer-unknown');
      const sequence = input.command.nextSequence + builder.events.length;
      const settlement = interTownEnvelope({
        federation,
        kind: 'trade.settlement',
        toTown: envelope.fromTown,
        channelSeq: sequence,
        sentAt: at,
        deliverAt: interTownMessageDeliverAt(interTownRouteTo(federation, envelope.fromTown)!, at),
        payload: {
          contractId: contract.contractId,
          sellerId: contract.sellerId,
          amountCents: contract.escrowCents,
        } satisfies TradeSettlementEnvelopePayload,
      });
      builder.push('InterTownShipmentArrived', {
        envelopeId,
        contractId: p.contractId,
        shipmentId: p.shipmentId,
        buyerId: p.buyerId,
        commodity: p.commodity,
        quantity: p.quantity,
        stationId: federation.freightStationId,
        envelope: settlement,
        counterpartyTown: envelope.fromTown,
        at,
      });
      break;
    }
    case 'trade.settlement': {
      const p = envelope.payload as TradeSettlementEnvelopePayload;
      const contract = state.contracts[p.contractId];
      if (
        contract === undefined ||
        contract.side !== 'seller' ||
        contract.status !== 'dispatched' ||
        contract.escrowCents !== p.amountCents
      )
        return rejected('trade:offer-unknown');
      builder.push('InterTownSettlementReceived', {
        envelopeId,
        contractId: p.contractId,
        sellerId: p.sellerId,
        amountCents: p.amountCents,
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

// --- the deadline cadence ---------------------------------------------------------------------

/** `inter-town-ship-deadline`: every seller-side contract past its ship-by defaults; refund sent. */
export function interTownDeadlineFacts(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
}): W3HandlerResult {
  const trade = tradeOf(input);
  if (!trade.ok) return { status: 'accepted', events: [], data: {} };
  const { federation, state } = trade;
  const at = input.command.issuedAt;
  const due = interTownContractsPastDeadline(
    Object.values(state.contracts).filter((contract) => contract.side === 'seller'),
    at,
  );
  const builder = eventBuilder(input.command);
  for (const contract of due) {
    const sequence = input.command.nextSequence + builder.events.length;
    const envelope = interTownEnvelope({
      federation,
      kind: 'trade.default',
      toTown: contract.buyerTown,
      channelSeq: sequence,
      sentAt: at,
      deliverAt: interTownMessageDeliverAt(interTownRouteTo(federation, contract.buyerTown)!, at),
      payload: {
        contractId: contract.contractId,
        buyerId: contract.buyerId,
        amountCents: contract.escrowCents,
        shipBy: contract.shipBy,
      } satisfies TradeDefaultEnvelopePayload,
    });
    builder.push('InterTownContractDefaulted', {
      contractId: contract.contractId,
      sellerId: contract.sellerId,
      shipBy: contract.shipBy,
      envelope,
      at,
    });
  }
  return { status: 'accepted', events: builder.events, data: { defaulted: due.length } };
}

// --- reads ------------------------------------------------------------------------------------

/** `trade.board`: open offers that reached this town, newest first. */
export function interTownBoardView(
  projection: WorldProjection,
  limit: number,
): readonly InterTownBoardEntry[] {
  const state = readInterTownTradeState(projection);
  if (state === undefined) return [];
  return Object.values(state.board)
    .filter((entry) => entry.status === 'open')
    .sort(
      (left, right) =>
        right.receivedAt - left.receivedAt || (left.offer.offerId < right.offer.offerId ? -1 : 1),
    )
    .slice(0, limit);
}

/** `trade.contracts`: the caller's contracts (as buyer or seller), by id. */
export function interTownContractsView(
  projection: WorldProjection,
  actorId: string,
  status?: InterTownContractStatus,
): readonly InterTownContractRecord[] {
  const state = readInterTownTradeState(projection);
  if (state === undefined) return [];
  return Object.values(state.contracts)
    .filter(
      (contract) =>
        (contract.buyerId === actorId || contract.sellerId === actorId) &&
        (status === undefined || contract.status === status),
    )
    .sort((left, right) => (left.contractId < right.contractId ? -1 : 1));
}
