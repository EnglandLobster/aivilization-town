/**
 * `outside-port-v3` command handler and applier (Track D).
 *
 * The handler is pure: it reads the projection and the town's outside port (terms and book),
 * decides one trade and returns the event. The applier is pure too: it moves inventory,
 * balance and the money supply by exactly the transaction the event carries. The central
 * `projection.ts` dispatch line is the integration seam (RFC §7: the projection core belongs to
 * Track S); this file owns the rule and the effect so the line is one call.
 */
import { withGoodsBought } from '../firmBooks';
import { resolveEnterpriseTradingPlaceId } from '../townFacilities';
import { withFreight } from '../freight';
import { trafficOf, withLoad } from '../traffic';
import { isPiped } from './utilityNetwork';
import {
  addInventory,
  assertMoneySupplyDelta,
  createMoneyTransfer,
  decidePortTrade,
  economicAccount,
  getInventoryQuantity,
  portGateAt,
  removeInventory,
  withPortTrade,
  type OutsidePort,
} from '@aivilization/economy';
import {
  createEventEnvelope,
  type SimulationClock,
  refusal,
  type RefusalReason,
  reasonOfError,
} from '@aivilization/sim-core';
import type { W1EventOf } from '../w1Events';
import { type LienPort } from '../ports';
import { applyEnterpriseCommerceCash, enterpriseMayOperate } from '@aivilization/enterprise';
import type { WorldAgentState, WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';

/** Manifest provenance value: this town's `world.import`/`world.export` use this port handler. */
export const OUTSIDE_PORT_COMMANDS_PROVENANCE = 'outside-port-commands' as const;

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
      readonly event: W1EventOf<'PortTradeSettled'>;
      /** The port with this trade in its book. */
      readonly port: OutsidePort;
    }
  | {
      readonly status: 'rejected';
      readonly reason: RefusalReason;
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
): TradeActor | RefusalReason {
  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) return `unknown enterprise ${payload.asEnterpriseId}`;
    if (enterprise.status === 'closed') return `enterprise ${payload.asEnterpriseId} is closed`;
    // An open enterprise is not an account anyone may trade from.
    if (!enterpriseMayOperate(enterprise, command.actorId, 'trade'))
      return refusal('enterprise-not-yours-to-trade');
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
 * Decides one port trade. The price is the port's quote at this instant; the depth is
 * checked before anything moves, so a rejection is a pure answer with the remaining quantity.
 */
export function handleAgentTradePortCommand(input: {
  readonly command: PortTradeCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
  readonly port: OutsidePort;
  readonly clock?: SimulationClock;
  /** Somebody's own command, not a shop's standing order. */
  readonly asked?: true;
  /** The owning context's lien verdict for tracked batches an export would remove. */
  readonly lien?: Pick<LienPort, 'activeLien' | 'mayMove'>;
}): PortTradeHandlerResult {
  let payload: PortTradeCommandPayload;
  try {
    payload = parsePortTradePayload(input.command.payload);
  } catch (error) {
    return {
      status: 'rejected',
      reason: reasonOfError(error),
      remaining: 0,
    };
  }
  const at = input.clock?.now ?? input.command.issuedAt;
  const trade = {
    commodity: payload.commodity,
    direction: payload.direction,
    quantity: payload.quantity,
    at,
  };
  const decision = decidePortTrade(input.port, trade);
  if (!decision.accepted)
    return {
      status: 'rejected',
      reason:
        decision.reason === 'depth-exceeded'
          ? refusal('port-depth', { commodity: payload.commodity, remaining: decision.remaining })
          : decision.reason === 'unknown-good'
            ? refusal('port-does-not-trade', { commodity: payload.commodity })
            : 'invalid-port-trade:quantity',
      remaining: decision.remaining,
    };

  const actor = resolveActor(input.projection, input.command, payload);
  if (typeof actor === 'string' || !('balance' in actor))
    return { status: 'rejected', reason: actor, remaining: 0 };

  const quote = decision.quote;
  const ownerId = payload.asEnterpriseId ?? input.command.actorId;
  if (payload.direction === 'import') {
    if (actor.balance < quote.total)
      return {
        status: 'rejected',
        reason: refusal('balance-short', {
          requiredCents: quote.total,
          availableCents: actor.balance,
        }),
        remaining: quote.remaining,
      };
  } else {
    const available = getInventoryQuantity(actor.inventory, payload.commodity);
    if (available < payload.quantity - 1e-9)
      return {
        status: 'rejected',
        reason: refusal('goods-short', {
          commodity: payload.commodity,
          required: payload.quantity,
          available,
        }),
        remaining: quote.remaining,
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

  const event: W1EventOf<'PortTradeSettled'> = createEventEnvelope({
    id: `${input.command.id}:event:0`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'PortTradeSettled',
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
      ...(payload.direction === 'export' || isPiped(input.projection, payload.commodity)
        ? {}
        : { gateAt: portGateAt(input.port.terms, at) }),
      ...(input.asked === true ? { asked: input.asked } : {}),
      counterparty: 'outside',
      transaction,
    },
  });
  return {
    status: 'accepted',
    event,
    port: { ...input.port, book: withPortTrade(input.port.book, trade) },
  };
}

/**
 * Applies one `PortTradeSettled` event. Balance and the money supply move by exactly the event's
 * recorded transaction: an import burns cash into the outside and puts goods on the way to whoever
 * paid, an export removes goods and receives outside cash. Replays derive the same numbers from the
 * payload.
 */
export function applyPortTradeSettled(
  projection: WorldProjection,
  event: W1EventOf<'PortTradeSettled'>,
): WorldProjection {
  const payload = event.payload;
  const { transaction, gateAt } = payload;
  if (transaction === undefined) throw new Error('port-trade-missing-transaction');
  const actorId = payload.asEnterpriseId ?? payload.actorId;
  if (actorId === undefined) throw new Error('port-trade-missing-actor');
  const sign = payload.direction === 'import' ? -1 : 1;
  const delta = sign * payload.total;
  assertMoneySupplyDelta({ transaction, moneySupplyDelta: delta });
  const gate = trafficOf(projection)?.terms.gate;
  const stockAfter = (inventory: WorldAgentState['inventory']) =>
    payload.direction === 'export'
      ? removeInventory(inventory, payload.commodity, payload.quantity)
      : gateAt === undefined
        ? addInventory(inventory, payload.commodity, payload.quantity)
        : inventory;
  const onTheWay = (w: WorldProjection): WorldProjection =>
    gateAt === undefined
      ? w
      : withFreight(w, {
          id: event.id,
          goods: payload.commodity,
          quantity: payload.quantity,
          for:
            payload.asEnterpriseId === undefined
              ? { kind: 'agent', id: actorId }
              : {
                  kind: 'enterprise',
                  id: payload.asEnterpriseId,
                  buyerId: payload.actorId ?? payload.asEnterpriseId,
                },
          from: gate ?? '',
          orderedAt: payload.at,
          readyAt: gateAt,
          ...(payload.asked === true ? { asked: true } : {}),
        });

  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) throw new Error('port-trade-unknown-enterprise');
    const paid = applyEnterpriseCommerceCash(
      enterprise,
      delta,
      payload.direction === 'import' ? 'purchase' : 'sale',
    );
    const settled: WorldProjection = {
      ...projection,
      moneySupply: projection.moneySupply + delta,
      enterprises: cowSet('enterprises', projection.enterprises, payload.asEnterpriseId, {
        ...paid,
        inventory: stockAfter(enterprise.inventory),
      }),
    };
    if (payload.direction === 'import')
      return onTheWay(
        withGoodsBought(
          settled,
          payload.asEnterpriseId,
          payload.commodity,
          payload.quantity,
          payload.total,
        ),
      );
    const place = resolveEnterpriseTradingPlaceId(projection, enterprise);
    return withLoad(settled, {
      ...(gate === undefined || place === undefined ? {} : { from: place, to: gate }),
      goods: payload.commodity,
      of: payload.asEnterpriseId,
    });
  }

  const agent = projection.agents[actorId];
  if (agent === undefined) throw new Error('port-trade-unknown-agent');
  const balance = agent.balance + delta;
  if (balance < 0) throw new Error('port-trade-negative-agent-balance');
  return onTheWay({
    ...projection,
    moneySupply: projection.moneySupply + delta,
    agents: cowSet('agents', projection.agents, actorId, {
      ...agent,
      balance,
      inventory: stockAfter(agent.inventory),
    }),
  });
}
