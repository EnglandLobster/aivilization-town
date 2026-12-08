/**
 * `outside-port-v3` command handler and applier (Track D).
 *
 * The handler is pure: it reads the projection, the day's depth usage and the definition's port
 * terms, decides one trade and returns the event. The applier is pure too: it moves inventory,
 * balance and the money supply by exactly the transaction the event carries. The central
 * `projection.ts` dispatch line is the integration seam (RFC §7: the projection core belongs to
 * Track S); this file owns the rule and the effect so the line is one call.
 */
import {
  addInventory,
  addPortDepthUsage,
  assertMoneySupplyDelta,
  createMoneyTransfer,
  decidePortTrade,
  economicAccount,
  getInventoryQuantity,
  portDayOf,
  portDepthRemaining,
  portGoodOf,
  portReferencePriceAt,
  removeInventory,
  type OutsidePortV3Terms,
  type PortDepthUsage,
} from '@aivilization/economy';
import { createEventEnvelope, type SimulationClock } from '@aivilization/sim-core';
import type { W1EventOf } from '../w1Events';
import type { WorldAgentState, WorldProjection } from '../projection';

export type PortTradeCommandPayload = {
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly asEnterpriseId?: string;
};

/** The command envelope fields the handler needs; identity is the command's actor, never the payload. */
export type PortTradeCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: PortTradeCommandPayload;
};

export type PortTradeHandlerResult =
  | {
      readonly status: 'accepted';
      readonly event: W1EventOf<'PortTradeSettledV3'>;
      readonly usage: PortDepthUsage;
    }
  | {
      readonly status: 'rejected';
      readonly reason: string;
      readonly remaining: number;
    };

/** Reads a trade payload without trusting its shape; the reason is stable and testable. */
export function parsePortTradePayload(value: unknown): PortTradeCommandPayload {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid-port-trade:shape');
  const record = value as Record<string, unknown>;
  const commodity = record.commodity;
  const direction = record.direction;
  const quantity = record.quantity;
  if (typeof commodity !== 'string' || commodity.trim() !== commodity || commodity.length === 0)
    throw new Error('invalid-port-trade:commodity');
  if (direction !== 'import' && direction !== 'export')
    throw new Error('invalid-port-trade:direction');
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0)
    throw new Error('invalid-port-trade:quantity');
  const asEnterpriseId = record.asEnterpriseId;
  if (
    asEnterpriseId !== undefined &&
    (typeof asEnterpriseId !== 'string' || asEnterpriseId.length === 0)
  )
    throw new Error('invalid-port-trade:enterprise');
  return {
    commodity,
    direction,
    quantity,
    ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
  };
}

type TradeActor = {
  readonly balance: number;
  readonly inventory: WorldAgentState['inventory'];
  readonly kind: 'agent' | 'enterprise';
  readonly accountSector: 'agent' | 'enterprise';
};

function resolveActor(
  projection: WorldProjection,
  command: PortTradeCommand,
  payload: PortTradeCommandPayload,
): TradeActor | string {
  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) return `unknown enterprise ${payload.asEnterpriseId}`;
    if (enterprise.status === 'closed') return `enterprise ${payload.asEnterpriseId} is closed`;
    return {
      kind: 'enterprise',
      accountSector: 'enterprise',
      balance: enterprise.balance,
      inventory: enterprise.inventory,
    };
  }
  const agent = projection.agents[command.actorId];
  if (agent === undefined) return `unknown agent ${command.actorId}`;
  return {
    kind: 'agent',
    accountSector: 'agent',
    balance: agent.balance,
    inventory: agent.inventory,
  };
}

/**
 * Decides one port trade. The price comes from the seeded reference path of the trade's day; the
 * depth is checked before anything moves, so a rejection is a pure answer with the remaining
 * quantity and no side effect.
 */
export function handleAgentTradePortCommand(input: {
  readonly command: PortTradeCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
  readonly terms: OutsidePortV3Terms;
  readonly seed: string;
  readonly usage: PortDepthUsage;
  readonly clock?: SimulationClock;
  /** Explicit reference price for replay; absent derives it from the seed and the day. */
  readonly referencePrice?: number;
}): PortTradeHandlerResult {
  let payload: PortTradeCommandPayload;
  try {
    payload = parsePortTradePayload(input.command.payload);
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
      remaining: 0,
    };
  }
  const good = portGoodOf(input.terms, payload.commodity);
  if (good === undefined)
    return {
      status: 'rejected',
      reason: `the port does not trade ${payload.commodity}`,
      remaining: 0,
    };
  const at = input.clock?.now ?? input.command.issuedAt;
  const referencePrice =
    input.referencePrice ?? portReferencePriceAt(good, input.seed, portDayOf(at));
  const decision = decidePortTrade({
    terms: input.terms,
    commodity: payload.commodity,
    direction: payload.direction,
    quantity: payload.quantity,
    referencePrice,
    usage: input.usage,
    at,
  });
  if (!decision.accepted)
    return { status: 'rejected', reason: decision.detail, remaining: decision.remaining };

  const actor = resolveActor(input.projection, input.command, payload);
  if (typeof actor === 'string') return { status: 'rejected', reason: actor, remaining: 0 };

  const quote = decision.quote;
  if (payload.direction === 'import') {
    if (actor.balance < quote.total)
      return {
        status: 'rejected',
        reason: `insufficient balance: required ${quote.total}, available ${actor.balance}`,
        remaining: quote.depthRemaining,
      };
  } else {
    const available = getInventoryQuantity(actor.inventory, payload.commodity);
    if (available < payload.quantity)
      return {
        status: 'rejected',
        reason: `insufficient ${payload.commodity}: required ${payload.quantity}, available ${available}`,
        remaining: quote.depthRemaining,
      };
  }

  const transaction = createMoneyTransfer({
    transactionId: `${input.command.id}:port`,
    // `external-trade` makes the closed-set classifier place the flow in goods, not unclassified.
    reason: `external-trade-${payload.direction}`,
    from:
      payload.direction === 'import'
        ? economicAccount(actor.accountSector, payload.asEnterpriseId ?? input.command.actorId)
        : economicAccount('external', 'port'),
    to:
      payload.direction === 'import'
        ? economicAccount('external', 'port')
        : economicAccount(actor.accountSector, payload.asEnterpriseId ?? input.command.actorId),
    amount: quote.total,
  });

  const event: W1EventOf<'PortTradeSettledV3'> = createEventEnvelope({
    id: `${input.command.id}:event:0`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'PortTradeSettledV3',
    occurredAt: at,
    sequence: input.nextSequence,
    payload: {
      actorId: input.command.actorId,
      ...(payload.asEnterpriseId === undefined ? {} : { asEnterpriseId: payload.asEnterpriseId }),
      commodity: payload.commodity,
      direction: payload.direction,
      quantity: payload.quantity,
      referencePrice: quote.referencePrice,
      unitPrice: quote.unitPrice,
      freight: quote.freight,
      total: quote.total,
      at,
      counterparty: 'outside',
      transaction,
    },
  });
  return {
    status: 'accepted',
    event,
    usage: addPortDepthUsage(input.usage, payload.commodity, payload.direction, payload.quantity),
  };
}

/** The depth still available today for a commodity and direction (a query, no side effect). */
export function portTradeRemaining(input: {
  readonly terms: OutsidePortV3Terms;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly usage: PortDepthUsage;
}): number {
  const good = portGoodOf(input.terms, input.commodity);
  return good === undefined ? 0 : portDepthRemaining(good, input.direction, input.usage);
}

/**
 * Applies one `PortTradeSettledV3` event. Inventory, balance and the money supply move by exactly
 * the event's recorded transaction: an import burns cash into the outside and adds goods, an
 * export removes goods and receives outside cash. Replays derive the same numbers from the payload.
 */
export function applyPortTradeSettledV3(
  projection: WorldProjection,
  event: W1EventOf<'PortTradeSettledV3'>,
): WorldProjection {
  const payload = event.payload;
  const transaction = payload.transaction;
  if (transaction === undefined) throw new Error('port-trade-missing-transaction');
  const actorId = payload.asEnterpriseId ?? payload.actorId;
  if (actorId === undefined) throw new Error('port-trade-missing-actor');
  const sign = payload.direction === 'import' ? -1 : 1;
  const delta = sign * payload.total;
  assertMoneySupplyDelta({ transaction, moneySupplyDelta: delta });

  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) throw new Error('port-trade-unknown-enterprise');
    const balance = enterprise.balance + delta;
    if (balance < 0) throw new Error('port-trade-negative-enterprise-balance');
    const inventory =
      payload.direction === 'import'
        ? addInventory(enterprise.inventory, payload.commodity, payload.quantity)
        : removeInventory(enterprise.inventory, payload.commodity, payload.quantity);
    return {
      ...projection,
      moneySupply: projection.moneySupply + delta,
      enterprises: {
        ...projection.enterprises,
        [payload.asEnterpriseId]: { ...enterprise, balance, inventory },
      },
    };
  }

  const agent = projection.agents[actorId];
  if (agent === undefined) throw new Error('port-trade-unknown-agent');
  const balance = agent.balance + delta;
  if (balance < 0) throw new Error('port-trade-negative-agent-balance');
  const inventory =
    payload.direction === 'import'
      ? addInventory(agent.inventory, payload.commodity, payload.quantity)
      : removeInventory(agent.inventory, payload.commodity, payload.quantity);
  return {
    ...projection,
    moneySupply: projection.moneySupply + delta,
    agents: { ...projection.agents, [actorId]: { ...agent, balance, inventory } },
  };
}
