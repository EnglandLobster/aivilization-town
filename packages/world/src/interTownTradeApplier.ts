/**
 * W5 block Ⅰ's world-event applier (RFC W5 §5 S4): the one applier of the 11 federation and trade
 * types. `worldAppliers.ts` imports this module once; `projection.ts` never moves.
 *
 * It applies a fact only to a town that carries the `interTownTrade` sidecar (founded with
 * `inter-town-trade-v1`) and returns `undefined` for every other type and every other town (Z2), so
 * no earlier replay changes. Money and goods move by exactly what the fact says:
 *
 * - money by the transactions the fact carries (`interTownAccounting.ts`): the buyer's price and
 *   freight leave, the seller's price and a buyer's refund come;
 * - goods from the seller's stock at dispatch, to whoever takes them in at arrival.
 *
 * Every receipt advances the sender's watermark, so a repeated envelope throws (CA3), and every
 * contract move follows `INTER_TOWN_CONTRACT_TRANSITIONS`; a fact that breaks either is refused.
 */
import { assertInterTownTransition, type InterTownContractStatus } from '@aivilization/commerce';
import {
  createAccountingTransaction,
  normalizeInventoryQuantity,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { cowSet } from './projectionDraft';
import {
  INTER_TOWN_TRADE_EVENT_TYPES,
  type InterTownTradeEventPayloadByType,
  type InterTownTradeEventType,
} from './interTownTradeEvents';
import {
  EMPTY_INTER_TOWN_FLOWS,
  readInterTownTradeState,
  writeInterTownTradeState,
  type InterTownFlows,
  type InterTownTradeState,
} from './handlers/interTownTrade';
import { withInterTownReceipt } from './handlers/federation';
import { applyCityTransaction } from './handlers/districts';
import type { InterTownParty } from './interTownAccounting';

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_TRADE_EVENT_TYPES);

type Payload<T extends InterTownTradeEventType> = InterTownTradeEventPayloadByType[T];

const fail = (detail: string): never => {
  throw new Error(`inter-town-trade-applier:${detail}`);
};

/** Every cent by the transactions the fact carries; a fact that moves money carries them. */
function moveMoney(
  projection: WorldProjection,
  transactions: readonly AccountingTransaction[] | undefined,
  eventType: string,
): WorldProjection {
  if (transactions === undefined) fail(`money-without-books:${eventType}`);
  return transactions!.reduce(
    (next, transaction) =>
      applyCityTransaction(next, createAccountingTransaction(transaction), eventType),
    projection,
  );
}

function moveAccountGoods(
  projection: WorldProjection,
  account: InterTownParty,
  commodity: string,
  delta: number,
): WorldProjection {
  if (account.kind === 'enterprise') {
    const enterprise =
      projection.enterprises[account.id] ?? fail(`unknown-enterprise:${account.id}`);
    const rawQuantity = (enterprise.inventory[commodity] ?? 0) + delta;
    if (rawQuantity < -1e-9) fail(`negative-enterprise-stock:${account.id}:${commodity}`);
    const quantity = normalizeInventoryQuantity(rawQuantity);
    const inventory = { ...enterprise.inventory };
    if (quantity === 0) delete inventory[commodity];
    else inventory[commodity] = quantity;
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, account.id, {
        ...enterprise,
        inventory,
      }),
    };
  }
  const agent = projection.agents[account.id] ?? fail(`unknown-agent:${account.id}`);
  const rawQuantity = (agent.inventory[commodity] ?? 0) + delta;
  if (rawQuantity < -1e-9) fail(`negative-stock:${account.id}:${commodity}`);
  const quantity = normalizeInventoryQuantity(rawQuantity);
  const inventory = { ...agent.inventory };
  if (quantity === 0) delete inventory[commodity];
  else inventory[commodity] = quantity;
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, account.id, { ...agent, inventory }),
  };
}

const addQty = (record: Readonly<Record<string, number>>, key: string, delta: number) => ({
  ...record,
  [key]: (record[key] ?? 0) + delta,
});

function withFlows(
  state: InterTownTradeState,
  town: string,
  change: (flows: InterTownFlows) => InterTownFlows,
): InterTownTradeState {
  return {
    ...state,
    flows: { ...state.flows, [town]: change(state.flows[town] ?? EMPTY_INTER_TOWN_FLOWS) },
  };
}

function withContractStatus(
  state: InterTownTradeState,
  contractId: string,
  to: InterTownContractStatus,
  extra: { readonly shipmentId?: string } = {},
): InterTownTradeState {
  const contract = state.contracts[contractId] ?? fail(`unknown-contract:${contractId}`);
  assertInterTownTransition(contract.status, to);
  return {
    ...state,
    contracts: { ...state.contracts, [contractId]: { ...contract, ...extra, status: to } },
  };
}

function received(state: InterTownTradeState, envelopeId: string | undefined): InterTownTradeState {
  if (envelopeId === undefined) fail('receipt-without-envelope');
  return { ...state, received: withInterTownReceipt(state.received, envelopeId!) };
}

export function applyInterTownTradeEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!TYPES.has(event.type)) return undefined;
  const state = readInterTownTradeState(projection);
  if (state === undefined) return undefined;
  const type = event.type as InterTownTradeEventType;
  const raw = event.payload as unknown;
  switch (type) {
    case 'FederationJoined': {
      const p = raw as Payload<'FederationJoined'>;
      if (p.townId !== state.townId || p.civilizationId !== state.civilizationId)
        fail('federation-mismatch');
      return writeInterTownTradeState(projection, { ...state, joinedAt: p.at });
    }
    case 'InterTownOfferPosted': {
      const p = raw as Payload<'InterTownOfferPosted'>;
      if (state.offers[p.offer.offerId] !== undefined) fail(`duplicate-offer:${p.offer.offerId}`);
      return writeInterTownTradeState(projection, {
        ...state,
        offers: { ...state.offers, [p.offer.offerId]: { offer: p.offer, status: 'open' } },
      });
    }
    case 'InterTownOfferWithdrawn': {
      const p = raw as Payload<'InterTownOfferWithdrawn'>;
      if (p.envelopeId === undefined) {
        const record = state.offers[p.offerId] ?? fail(`unknown-offer:${p.offerId}`);
        if (record.status !== 'open') fail(`offer-not-open:${p.offerId}`);
        return writeInterTownTradeState(projection, {
          ...state,
          offers: { ...state.offers, [p.offerId]: { ...record, status: 'withdrawn' } },
        });
      }
      const next = received(state, p.envelopeId);
      const entry = next.board[p.offerId];
      // A withdrawal of an offer this town already took leaves the board entry as taken.
      if (entry === undefined || entry.status !== 'open')
        return writeInterTownTradeState(projection, next);
      return writeInterTownTradeState(projection, {
        ...next,
        board: { ...next.board, [p.offerId]: { ...entry, status: 'withdrawn' } },
      });
    }
    case 'InterTownOfferReceived': {
      const p = raw as Payload<'InterTownOfferReceived'>;
      const next = received(state, p.envelopeId);
      if (next.board[p.offer.offerId] !== undefined) fail(`duplicate-board:${p.offer.offerId}`);
      return writeInterTownTradeState(projection, {
        ...next,
        board: {
          ...next.board,
          [p.offer.offerId]: {
            offer: p.offer,
            status: 'open',
            receivedAt: p.at,
            envelopeId: p.envelopeId,
          },
        },
      });
    }
    case 'InterTownContractAccepted': {
      const p = raw as Payload<'InterTownContractAccepted'>;
      const { contract } = p;
      if (state.contracts[contract.contractId] !== undefined)
        fail(`duplicate-contract:${contract.contractId}`);
      if (contract.status !== 'accepted') fail('contract-not-accepted');
      if (p.side === 'buyer') {
        const entry = state.board[contract.offerId] ?? fail(`unknown-board:${contract.offerId}`);
        if (entry.status !== 'open') fail(`board-not-open:${contract.offerId}`);
        const next = withFlows(
          {
            ...state,
            board: { ...state.board, [contract.offerId]: { ...entry, status: 'taken' } },
            contracts: {
              ...state.contracts,
              [contract.contractId]: { ...contract, side: 'buyer' },
            },
          },
          contract.sellerTown,
          (flows) => ({ ...flows, escrowPaidCents: flows.escrowPaidCents + contract.escrowCents }),
        );
        return writeInterTownTradeState(moveMoney(projection, p.transactions, type), next);
      }
      const next = received(state, p.envelopeId);
      const record = next.offers[contract.offerId] ?? fail(`unknown-offer:${contract.offerId}`);
      if (record.status !== 'open') fail(`offer-not-open:${contract.offerId}`);
      return writeInterTownTradeState(projection, {
        ...next,
        offers: { ...next.offers, [contract.offerId]: { ...record, status: 'taken' } },
        contracts: { ...next.contracts, [contract.contractId]: { ...contract, side: 'seller' } },
      });
    }
    case 'InterTownContractRefused': {
      const p = raw as Payload<'InterTownContractRefused'>;
      const next = received(state, p.envelopeId);
      return writeInterTownTradeState(projection, {
        ...next,
        refused: { ...next.refused, [p.contractId]: p.reason },
      });
    }
    case 'InterTownShipmentDispatched': {
      const p = raw as Payload<'InterTownShipmentDispatched'>;
      const contract = state.contracts[p.contractId] ?? fail(`unknown-contract:${p.contractId}`);
      if (contract.side !== 'seller' || contract.sellerId !== p.sellerId) fail('not-seller-side');
      if (contract.quantity !== p.quantity || contract.commodity !== p.commodity)
        fail('shipment-mismatch');
      let next = withContractStatus(state, p.contractId, 'dispatched', {
        shipmentId: p.shipmentId,
      });
      next = withFlows(next, contract.buyerTown, (flows) => ({
        ...flows,
        dispatched: addQty(flows.dispatched, p.commodity, p.quantity),
      }));
      next = {
        ...next,
        freightUsedKg: addQty(
          next.freightUsedKg,
          p.capacityKey ?? fail('shipment-capacity-key'),
          p.weightKg,
        ),
      };
      const moved = moveAccountGoods(
        projection,
        contract.sellerEnterpriseId === undefined
          ? { kind: 'agent', id: contract.sellerId }
          : { kind: 'enterprise', id: contract.sellerEnterpriseId },
        p.commodity,
        -p.quantity,
      );
      return writeInterTownTradeState(moved, next);
    }
    case 'InterTownShipmentArrived': {
      const p = raw as Payload<'InterTownShipmentArrived'>;
      let next = received(state, p.envelopeId);
      const contract = next.contracts[p.contractId] ?? fail(`unknown-contract:${p.contractId}`);
      next = withContractStatus(next, p.contractId, 'arrived', { shipmentId: p.shipmentId });
      next = withFlows(next, contract.sellerTown, (flows) => ({
        ...flows,
        arrived: addQty(flows.arrived, p.commodity, p.quantity),
      }));
      return writeInterTownTradeState(
        p.receiver === undefined
          ? projection
          : moveAccountGoods(projection, p.receiver, p.commodity, p.quantity),
        next,
      );
    }
    case 'InterTownSettlementReceived': {
      const p = raw as Payload<'InterTownSettlementReceived'>;
      let next = received(state, p.envelopeId);
      const contract = next.contracts[p.contractId] ?? fail(`unknown-contract:${p.contractId}`);
      if (contract.escrowCents !== p.amountCents) fail('settlement-amount');
      next = withContractStatus(next, p.contractId, 'settled');
      next = withFlows(next, contract.buyerTown, (flows) => ({
        ...flows,
        settlementsCents: flows.settlementsCents + p.amountCents,
      }));
      return writeInterTownTradeState(moveMoney(projection, p.transactions, type), next);
    }
    case 'InterTownContractDefaulted': {
      const p = raw as Payload<'InterTownContractDefaulted'>;
      return writeInterTownTradeState(
        projection,
        withContractStatus(state, p.contractId, 'defaulted'),
      );
    }
    case 'InterTownEscrowRefunded': {
      const p = raw as Payload<'InterTownEscrowRefunded'>;
      let next = received(state, p.envelopeId);
      const contract = next.contracts[p.contractId] ?? fail(`unknown-contract:${p.contractId}`);
      if (contract.escrowCents !== p.amountCents) fail('refund-amount');
      next = withContractStatus(next, p.contractId, 'refunded');
      next = withFlows(next, contract.sellerTown, (flows) => ({
        ...flows,
        refundsCents: flows.refundsCents + p.amountCents,
      }));
      return writeInterTownTradeState(moveMoney(projection, p.transactions, type), next);
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyInterTownTradeEvent);
