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
  type OutsidePortTerms,
  type PortDepthUsage,
  type PortExportOverride,
} from '@aivilization/economy';
import {
  applyProcessEvent,
  planPerishableExport,
  type ProcessEvent,
} from '@aivilization/materials';
import {
  createEventEnvelope,
  type SimulationClock,
  refusal,
  type RefusalReason,
  reasonOfError,
} from '@aivilization/sim-core';
import type { W1EventOf, PortBatchMovement } from '../w1Events';
import { lienAllowsQuantityMove, type LienPort } from '../ports';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { enterpriseManagementAuthority } from '@aivilization/enterprise';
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
      readonly usage: PortDepthUsage;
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
  authorize?: ControlAuthorizationPort,
): TradeActor | RefusalReason {
  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) return `unknown enterprise ${payload.asEnterpriseId}`;
    if (enterprise.status === 'closed') return `enterprise ${payload.asEnterpriseId} is closed`;
    // The caller must hold the enterprise's management authority for this exact operation: its
    // resident controller, or a collective's approved decision the authenticated edge supplies.
    // An open enterprise is not an account anyone may trade from.
    if (
      enterpriseManagementAuthority(enterprise, command.actorId, payload.direction, authorize) ===
      undefined
    )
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
 * Decides one port trade. The price comes from the seeded reference path of the trade's day; the
 * depth is checked before anything moves, so a rejection is a pure answer with the remaining
 * quantity and no side effect.
 */
export function handleAgentTradePortCommand(input: {
  readonly command: PortTradeCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
  readonly terms: OutsidePortTerms;
  readonly seed: string;
  readonly usage: PortDepthUsage;
  readonly clock?: SimulationClock;
  /** Explicit reference price for replay; absent derives it from the seed and the day. */
  readonly referencePrice?: number;
  /** The owning context's lien verdict for tracked batches an export would remove. */
  readonly lien?: Pick<LienPort, 'activeLien' | 'mayMove'>;
  /** A collective controller's approved decision for the actor, when the enterprise has one. */
  readonly authorize?: ControlAuthorizationPort;
  /** Optional Outside World Node 0 demand-wave export override (price & daily depth). */
  readonly exportOverride?: PortExportOverride;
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
  const good = portGoodOf(input.terms, payload.commodity);
  if (good === undefined)
    return {
      status: 'rejected',
      reason: refusal('port-does-not-trade', { commodity: payload.commodity }),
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
    ...(input.exportOverride === undefined ? {} : { exportOverride: input.exportOverride }),
  });
  if (!decision.accepted)
    return {
      status: 'rejected',
      reason:
        decision.reason === 'depth-exceeded'
          ? refusal('port-depth', { commodity: payload.commodity, remaining: decision.remaining })
          : decision.detail,
      remaining: decision.remaining,
    };

  const actor = resolveActor(input.projection, input.command, payload, input.authorize);
  if (typeof actor === 'string' || !('balance' in actor))
    return { status: 'rejected', reason: actor, remaining: 0 };

  const quote = decision.quote;
  const ownerId = payload.asEnterpriseId ?? input.command.actorId;
  let batchMovements: readonly PortBatchMovement[] = [];
  let spoiled = 0;
  if (payload.direction === 'import') {
    if (actor.balance < quote.total)
      return {
        status: 'rejected',
        reason: refusal('balance-short', {
          requiredCents: quote.total,
          availableCents: actor.balance,
        }),
        remaining: quote.depthRemaining,
      };
  } else {
    const processState = input.projection.materials?.process;
    if (processState !== undefined) {
      const plan = planPerishableExport(
        processState,
        ownerId,
        payload.commodity,
        payload.quantity,
        at,
        input.lien === undefined
          ? undefined
          : // The batch keeps a quantity; the register holds money. The adapter asks with the
            // registered value in proportion to what the batch keeps (see lienAllowsQuantityMove).
            (batchId, remainingQuantity, wholeQuantity) =>
              lienAllowsQuantityMove(input.lien!, batchId, remainingQuantity, wholeQuantity),
      );
      if (plan.blockedBatchId !== undefined)
        return {
          status: 'rejected',
          reason: `port-export-batch-pledged:${plan.blockedBatchId}`,
          remaining: quote.depthRemaining,
        };
      batchMovements = plan.events.flatMap((event) =>
        event.type === 'PerishableBatchConsumed' || event.type === 'BatchSpoiled'
          ? [
              {
                type: event.type,
                batchId: event.batchId,
                commodity: event.commodity,
                quantity: event.quantity,
                at: event.at,
                ownerId: event.ownerId,
              } satisfies PortBatchMovement,
            ]
          : [],
      );
      spoiled = plan.events.reduce(
        (sum, event) => (event.type === 'BatchSpoiled' ? sum + event.quantity : sum),
        0,
      );
    }
    const available = getInventoryQuantity(actor.inventory, payload.commodity);
    if (available - spoiled < payload.quantity - 1e-9)
      return {
        status: 'rejected',
        reason: refusal('goods-short', {
          commodity: payload.commodity,
          required: payload.quantity,
          available: available - spoiled,
        }),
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
      counterparty: 'outside',
      ...(batchMovements.length === 0 ? {} : { batchMovements }),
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
  readonly terms: OutsidePortTerms;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly usage: PortDepthUsage;
}): number {
  const good = portGoodOf(input.terms, input.commodity);
  return good === undefined ? 0 : portDepthRemaining(good, input.direction, input.usage);
}

/**
 * Apply the tracked batches an export moved. A consumed batch is already counted in the commodity
 * total the trade removes, so it carries `inventoryDelta: false`; a batch that spoiled at the touch
 * is an extra physical loss and is removed from the resident's inventory here as well.
 */
function applyPortBatchMovements(
  projection: WorldProjection,
  ownerId: string,
  movements: readonly PortBatchMovement[],
): WorldProjection {
  const materials = projection.materials;
  const state = materials?.process;
  if (materials === undefined || state === undefined)
    throw new Error('port-trade-batches-without-process-state');
  let processState = state;
  let next = projection;
  for (const movement of movements) {
    if (!Number.isFinite(movement.quantity) || movement.quantity <= 0)
      throw new Error('port-trade-batch-quantity-invalid');
    if (movement.ownerId !== ownerId) throw new Error('port-trade-batch-owner-mismatch');
    const event: ProcessEvent =
      movement.type === 'PerishableBatchConsumed'
        ? {
            type: 'PerishableBatchConsumed',
            batchId: movement.batchId,
            commodity: movement.commodity,
            quantity: movement.quantity,
            at: movement.at,
            ownerId: movement.ownerId,
            inventoryDelta: false,
          }
        : {
            type: 'BatchSpoiled',
            batchId: movement.batchId,
            commodity: movement.commodity,
            quantity: movement.quantity,
            at: movement.at,
            ownerId: movement.ownerId,
          };
    processState = applyProcessEvent(processState, event);
    if (movement.type === 'BatchSpoiled') {
      const agent = next.agents[ownerId];
      const enterprise = next.enterprises[ownerId];
      if (agent !== undefined)
        next = {
          ...next,
          agents: cowSet('agents', next.agents, ownerId, {
            ...agent,
            inventory: removeInventory(agent.inventory, movement.commodity, movement.quantity),
          }),
        };
      else if (enterprise !== undefined)
        next = {
          ...next,
          enterprises: cowSet('enterprises', next.enterprises, ownerId, {
            ...enterprise,
            inventory: removeInventory(enterprise.inventory, movement.commodity, movement.quantity),
          }),
        };
      else throw new Error('port-trade-batch-owner-missing');
    }
  }
  return { ...next, materials: { ...materials, process: processState } };
}

/**
 * Applies one `PortTradeSettled` event. Inventory, balance and the money supply move by exactly
 * the event's recorded transaction: an import burns cash into the outside and adds goods, an
 * export removes goods and receives outside cash. Replays derive the same numbers from the payload.
 */
export function applyPortTradeSettled(
  projection: WorldProjection,
  event: W1EventOf<'PortTradeSettled'>,
): WorldProjection {
  const payload = event.payload;
  const transaction = payload.transaction;
  if (transaction === undefined) throw new Error('port-trade-missing-transaction');
  const actorId = payload.asEnterpriseId ?? payload.actorId;
  if (actorId === undefined) throw new Error('port-trade-missing-actor');
  const sign = payload.direction === 'import' ? -1 : 1;
  const delta = sign * payload.total;
  assertMoneySupplyDelta({ transaction, moneySupplyDelta: delta });
  if (payload.direction === 'import' && payload.batchMovements !== undefined)
    throw new Error('port-trade-import-with-batch-movements');

  if (payload.asEnterpriseId !== undefined) {
    const enterprise = projection.enterprises[payload.asEnterpriseId];
    if (enterprise === undefined) throw new Error('port-trade-unknown-enterprise');
    const balance = enterprise.balance + delta;
    if (balance < 0) throw new Error('port-trade-negative-enterprise-balance');
    const inventory =
      payload.direction === 'import'
        ? addInventory(enterprise.inventory, payload.commodity, payload.quantity)
        : removeInventory(enterprise.inventory, payload.commodity, payload.quantity);
    const moved = {
      ...projection,
      moneySupply: projection.moneySupply + delta,
      enterprises: cowSet('enterprises', projection.enterprises, payload.asEnterpriseId, {
        ...enterprise,
        balance,
        inventory,
      }),
    };
    return payload.batchMovements === undefined || payload.batchMovements.length === 0
      ? moved
      : applyPortBatchMovements(moved, payload.asEnterpriseId, payload.batchMovements);
  }

  const agent = projection.agents[actorId];
  if (agent === undefined) throw new Error('port-trade-unknown-agent');
  const balance = agent.balance + delta;
  if (balance < 0) throw new Error('port-trade-negative-agent-balance');
  const inventory =
    payload.direction === 'import'
      ? addInventory(agent.inventory, payload.commodity, payload.quantity)
      : removeInventory(agent.inventory, payload.commodity, payload.quantity);
  const moved = {
    ...projection,
    moneySupply: projection.moneySupply + delta,
    agents: cowSet('agents', projection.agents, actorId, { ...agent, balance, inventory }),
  };
  return payload.batchMovements === undefined || payload.batchMovements.length === 0
    ? moved
    : applyPortBatchMovements(moved, actorId, payload.batchMovements);
}
