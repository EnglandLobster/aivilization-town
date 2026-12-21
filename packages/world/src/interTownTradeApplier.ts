/**
 * W5 block Ⅰ's world-event applier (RFC W5 §5 S4): the one applier of the 11 federation and trade
 * types. `worldAppliers.ts` imports this module once; `projection.ts` never moves.
 *
 * It applies a fact only to a town that carries the `interTownTrade` sidecar (founded with
 * `inter-town-trade-v1`) and returns `undefined` for every other type and every other town (Z2), so
 * no earlier replay changes. Money and goods move by exactly what the fact says:
 *
 * - buyer acceptance: cash − escrow, money supply − escrow (the price leaves the town, CA1);
 * - dispatch: seller goods − quantity, cash and money supply − freight (paid to the outside carrier);
 * - arrival: buyer goods + quantity; settlement: seller cash and money supply + amount;
 * - refund: buyer cash and money supply + amount.
 *
 * Every receipt advances the sender's watermark, so a repeated envelope throws (CA3), and every
 * contract move follows `INTER_TOWN_CONTRACT_TRANSITIONS`; a fact that breaks either is refused.
 */
import { assertInterTownTransition, type InterTownContractStatus } from '@aivilization/commerce';
import { normalizeInventoryQuantity } from '@aivilization/economy';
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

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_TRADE_EVENT_TYPES);

type Payload<T extends InterTownTradeEventType> = InterTownTradeEventPayloadByType[T];

const fail = (detail: string): never => {
  throw new Error(`inter-town-trade-applier:${detail}`);
};

/** Move one resident's cash (and the town's money supply) by `deltaCents`. */
function moveCash(projection: WorldProjection, agentId: string, deltaCents: number) {
  const agent = projection.agents[agentId] ?? fail(`unknown-agent:${agentId}`);
  const balance = agent.balance + deltaCents;
  if (balance < -1e-9) fail(`negative-balance:${agentId}`);
  return {
    ...projection,
    moneySupply: projection.moneySupply + deltaCents,
    agents: cowSet('agents', projection.agents, agentId, { ...agent, balance }),
  };
}

/** Move one resident's goods by `delta`. */
function moveGoods(
  projection: WorldProjection,
  agentId: string,
  commodity: string,
  delta: number,
): WorldProjection {
  const agent = projection.agents[agentId] ?? fail(`unknown-agent:${agentId}`);
  const rawQuantity = (agent.inventory[commodity] ?? 0) + delta;
  if (rawQuantity < -1e-9) fail(`negative-stock:${agentId}:${commodity}`);
  const quantity = normalizeInventoryQuantity(rawQuantity);
  const inventory = { ...agent.inventory };
  if (quantity === 0) delete inventory[commodity];
  else inventory[commodity] = quantity;
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, agentId, { ...agent, inventory }),
  };
}

/** Move cash or goods of either a resident or an enterprise account (trade v2). */
function moveAccountCash(
  projection: WorldProjection,
  account: { readonly agentId: string; readonly enterpriseId?: string },
  deltaCents: number,
): WorldProjection {
  if (account.enterpriseId !== undefined) {
    const enterprise =
      projection.enterprises[account.enterpriseId] ??
      fail(`unknown-enterprise:${account.enterpriseId}`);
    const balance = enterprise.balance + deltaCents;
    if (balance < -1e-9) fail(`negative-enterprise-balance:${account.enterpriseId}`);
    return {
      ...projection,
      moneySupply: projection.moneySupply + deltaCents,
      enterprises: cowSet('enterprises', projection.enterprises, account.enterpriseId, {
        ...enterprise,
        balance,
      }),
    };
  }
  return moveCash(projection, account.agentId, deltaCents);
}

function moveAccountGoods(
  projection: WorldProjection,
  account: { readonly agentId: string; readonly enterpriseId?: string },
  commodity: string,
  delta: number,
): WorldProjection {
  if (account.enterpriseId !== undefined) {
    const enterprise =
      projection.enterprises[account.enterpriseId] ??
      fail(`unknown-enterprise:${account.enterpriseId}`);
    const rawQuantity = (enterprise.inventory[commodity] ?? 0) + delta;
    if (rawQuantity < -1e-9) fail(`negative-enterprise-stock:${account.enterpriseId}:${commodity}`);
    const quantity = normalizeInventoryQuantity(rawQuantity);
    const inventory = { ...enterprise.inventory };
    if (quantity === 0) delete inventory[commodity];
    else inventory[commodity] = quantity;
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, account.enterpriseId, {
        ...enterprise,
        inventory,
      }),
    };
  }
  return moveGoods(projection, account.agentId, commodity, delta);
}

function accountOfContract(
  contract: {
    readonly buyerId?: string;
    readonly sellerId?: string;
    readonly buyerEnterpriseId?: string;
    readonly sellerEnterpriseId?: string;
  },
  side: 'buyer' | 'seller',
): { readonly agentId: string; readonly enterpriseId?: string } {
  if (side === 'buyer') {
    const agentId = contract.buyerId ?? fail('missing-buyer');
    return {
      agentId,
      ...(contract.buyerEnterpriseId === undefined
        ? {}
        : { enterpriseId: contract.buyerEnterpriseId }),
    };
  }
  const agentId = contract.sellerId ?? fail('missing-seller');
  return {
    agentId,
    ...(contract.sellerEnterpriseId === undefined
      ? {}
      : { enterpriseId: contract.sellerEnterpriseId }),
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
        if (state.version === 'inter-town-trade-state-v2') {
          const totalCents = contract.totalCents ?? contract.escrowCents;
          const moved = moveAccountCash(
            projection,
            accountOfContract(contract, 'buyer'),
            -totalCents,
          );
          return writeInterTownTradeState(moved, {
            ...next,
            freightPaidCents: next.freightPaidCents + (contract.freightCents ?? 0),
          });
        }
        return writeInterTownTradeState(
          moveCash(projection, contract.buyerId, -contract.escrowCents),
          next,
        );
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
        ...(state.version === 'inter-town-trade-state-v2'
          ? {}
          : { freightPaidCents: next.freightPaidCents + p.freightCents }),
      };
      if (state.version === 'inter-town-trade-state-v2') {
        const moved = moveAccountGoods(
          projection,
          accountOfContract(contract, 'seller'),
          p.commodity,
          -p.quantity,
        );
        return writeInterTownTradeState(moved, next);
      }
      const moved = moveCash(
        moveGoods(projection, p.sellerId, p.commodity, -p.quantity),
        p.sellerId,
        -p.freightCents,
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
      if (state.version === 'inter-town-trade-state-v2') {
        return writeInterTownTradeState(
          moveAccountGoods(
            projection,
            accountOfContract(contract, 'buyer'),
            p.commodity,
            p.quantity,
          ),
          next,
        );
      }
      return writeInterTownTradeState(
        moveGoods(projection, p.buyerId, p.commodity, p.quantity),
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
      if (state.version === 'inter-town-trade-state-v2') {
        return writeInterTownTradeState(
          moveAccountCash(projection, accountOfContract(contract, 'seller'), p.amountCents),
          next,
        );
      }
      return writeInterTownTradeState(moveCash(projection, p.sellerId, p.amountCents), next);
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
      if (state.version === 'inter-town-trade-state-v2') {
        const refund = contract.totalCents ?? p.amountCents;
        return writeInterTownTradeState(
          moveAccountCash(projection, accountOfContract(contract, 'buyer'), refund),
          next,
        );
      }
      return writeInterTownTradeState(moveCash(projection, p.buyerId, p.amountCents), next);
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyInterTownTradeEvent);
