import { enterpriseRequiresManagement } from '@aivilization/enterprise';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { enterpriseMayOperate, enterpriseManagementAuthority } from '@aivilization/enterprise';
import {
  formatYuan,
  getInventoryQuantity,
  getSpotPrice,
  isExternalTradePolicyV2,
  quoteExternalTrade,
  resolveInventoryRequest,
  type ExternalTradePolicy,
  type ExternalTradePolicyV2,
  type OutsidePortV3Terms,
  type PortDepthUsage,
  type PortExportOverride,
} from '@aivilization/economy';
import { isEnterpriseOperational } from '@aivilization/enterprise';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { assertAgentExportCommodityPayload, assertAgentImportCommodityPayload } from '../commands';
import type { ExternalTradeActor, WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { resolveAgentRegion, resolveMarketPool } from '../regionalMarkets';
import { outsideMarketRefusal } from '../townFacilities';
import { stateOwnedExportRefusal } from '../stateOwned';
import { townExternalTradeAnchors } from '../townSafeguards';
import { handleAgentTradePortCommand } from './outsidePort';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  type WorldCommandHandlerInput,
} from './shared';

/**
 * External-trade command handlers (town ↔ external sector). The world layer
 * owns identity, enterprise authorization, regional spot-price resolution and
 * the inventory/cash checks; the pricing rule (rolling net-export balance with
 * a saturating √balance impact) is pure domain math in `@aivilization/economy`.
 * Exports inject currency from the external sector (moneySupply rises) and
 * imports burn into it (moneySupply falls); no export tax is charged because
 * an export is an external injection, not domestic sale revenue.
 */
/**
 * `outside-port-v3` execution context for a town whose manifest opted into the port handler:
 * the definition's port terms, the definition id as the reference-path seed, and the day's
 * committed depth usage. Absent on old towns: they keep the AMM external trade byte-for-byte.
 */
export type OutsidePortV3Execution = {
  readonly terms: OutsidePortV3Terms;
  readonly seed: string;
  readonly usage: PortDepthUsage;
  /** Optional per-commodity export overrides from active Outside World Node 0 demand waves. */
  readonly exportOverrides?: Readonly<Record<string, PortExportOverride>>;
};

export function handleAgentExportCommodityCommand(input: {
  readonly command: CommandEnvelope<'AgentExportCommodity', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ExternalTradePolicy | ExternalTradePolicyV2;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  readonly regionalMarketsEnabled?: boolean;
  readonly outsidePort?: OutsidePortV3Execution;
  readonly nextSequence: number;
}): WorldEvent[] {
  const payloadResult = parsePayload(() =>
    assertAgentExportCommodityPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentExportCommodity', payloadResult.reason);
  }
  return settleExternalTrade(input, 'export', payloadResult.payload);
}

export function handleAgentImportCommodityCommand(input: {
  readonly command: CommandEnvelope<'AgentImportCommodity', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ExternalTradePolicy | ExternalTradePolicyV2;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  readonly regionalMarketsEnabled?: boolean;
  readonly outsidePort?: OutsidePortV3Execution;
  readonly nextSequence: number;
}): WorldEvent[] {
  const payloadResult = parsePayload(() =>
    assertAgentImportCommodityPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentImportCommodity', payloadResult.reason);
  }
  return settleExternalTrade(input, 'import', payloadResult.payload);
}

function settleOutsidePortTrade(
  input: WorldCommandHandlerInput & {
    readonly enterpriseAuthorization?: ControlAuthorizationPort;
  },
  direction: 'export' | 'import',
  payload: {
    readonly commodityName: string;
    readonly quantity: number;
    readonly asEnterpriseId?: string;
  },
  outsidePort: OutsidePortV3Execution,
): WorldEvent[] {
  const commandType = direction === 'export' ? 'AgentExportCommodity' : 'AgentImportCommodity';
  const command = input.command;
  const enterprise =
    payload.asEnterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.asEnterpriseId];
  if (payload.asEnterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise))
      return rejectCommand(input, commandType, 'enterprise is missing or closed');
  }
  if (direction === 'export' && payload.asEnterpriseId !== undefined) {
    const reserveRefusal = stateOwnedExportRefusal(
      input.projection,
      payload.asEnterpriseId,
      payload.commodityName,
      payload.quantity,
    );
    if (reserveRefusal !== undefined) return rejectCommand(input, commandType, reserveRefusal);
  }
  let handled: ReturnType<typeof handleAgentTradePortCommand>;
  try {
    handled = handleAgentTradePortCommand({
      command: {
        id: command.id,
        simulationId: command.simulationId,
        issuedAt: command.issuedAt,
        actorId: command.actorId ?? '',
        payload: {
          commodity: payload.commodityName,
          direction,
          quantity: payload.quantity,
          ...(payload.asEnterpriseId === undefined
            ? {}
            : { asEnterpriseId: payload.asEnterpriseId }),
        },
      },
      projection: input.projection,
      nextSequence: input.nextSequence,
      terms: outsidePort.terms,
      seed: outsidePort.seed,
      usage: outsidePort.usage,
      ...(direction === 'export' &&
      outsidePort.exportOverrides?.[payload.commodityName] !== undefined
        ? { exportOverride: outsidePort.exportOverrides[payload.commodityName]! }
        : {}),
      ...(input.enterpriseAuthorization === undefined
        ? {}
        : { authorize: input.enterpriseAuthorization }),
    });
  } catch (error) {
    return rejectCommand(
      input,
      commandType,
      error instanceof Error ? error.message : String(error),
    );
  }
  if (handled.status !== 'accepted') return rejectCommand(input, commandType, handled.reason);
  const committed = handled.event;
  const payment = committed.payload.total;
  const quantity = committed.payload.quantity;
  return [
    committed,
    makeMemoryEvent(input, 1, {
      summary:
        direction === 'export'
          ? `Exported ${quantity} ${payload.commodityName} to the external market for ${formatYuan(payment)}.`
          : `Imported ${quantity} ${payload.commodityName} from the external market for ${formatYuan(payment)}.`,
      status: 'succeeded',
      sourceEventOffsets: [0],
      tags: [
        'external-trade',
        direction,
        payload.commodityName,
        ...(payload.asEnterpriseId === undefined ? [] : [payload.asEnterpriseId]),
      ],
    }),
  ];
}

function settleExternalTrade(
  input: WorldCommandHandlerInput & {
    readonly policy: ExternalTradePolicy | ExternalTradePolicyV2;
    readonly enterpriseAuthorization?: ControlAuthorizationPort;
    readonly regionalMarketsEnabled?: boolean;
    readonly outsidePort?: OutsidePortV3Execution;
  },
  direction: 'export' | 'import',
  payload: {
    readonly commodityName: string;
    readonly quantity: number;
    readonly asEnterpriseId?: string;
  },
): WorldEvent[] {
  const commandType = direction === 'export' ? 'AgentExportCommodity' : 'AgentImportCommodity';
  const agent = resolveCommandAgent(input.projection, input.command);
  const awayFromMarket = outsideMarketRefusal(input.projection, agent.agentId);
  if (awayFromMarket) return rejectCommand(input, commandType, awayFromMarket);

  const enterprise =
    payload.asEnterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.asEnterpriseId];
  if (payload.asEnterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise)) {
      return rejectCommand(input, commandType, 'enterprise is missing or closed');
    }
    if (
      !enterpriseMayOperate(enterprise, agent.agentId, direction, input.enterpriseAuthorization)
    ) {
      return rejectCommand(input, commandType, 'agent is not authorized for enterprise');
    }
  }
  if (input.outsidePort !== undefined)
    return settleOutsidePortTrade(input, direction, payload, input.outsidePort);

  // The external sector quotes off the domestic spot price of the market the
  // trader actually stands in — the same regional resolution as AgentTrade.
  const regionalMarketsEnabled = input.regionalMarketsEnabled === true;
  const agentRegionId = resolveAgentRegion({
    projection: input.projection,
    agentLocationId: agent.locationId,
  });
  const requestedRegionId = regionalMarketsEnabled ? agentRegionId : undefined;
  const pool = resolveMarketPool(input.projection, {
    regionId: requestedRegionId,
    commodity: payload.commodityName,
  });
  if (pool === undefined) {
    const regionHint =
      regionalMarketsEnabled && requestedRegionId !== undefined
        ? ` in region ${requestedRegionId}`
        : '';
    return rejectCommand(
      input,
      commandType,
      `missing AMM pool for ${payload.commodityName}${regionHint}`,
    );
  }
  const spotPrice = getSpotPrice(pool);
  // outside-market-trader-v1: the outside quotes its bid to an exporter and its ask to an importer.
  const outside = input.projection.outsideTrader?.policy;
  // external-trade-v2 (town safeguards, or a definition that names it): the base price is an
  // anchor a resident cannot move by trading, the same for the whole town at this instant.
  const policy = input.projection.townSafeguards?.policy.externalTrade ?? input.policy;
  const anchors = isExternalTradePolicyV2(policy)
    ? townExternalTradeAnchors(input.projection, payload.commodityName, input.projection.clock.now)
    : {};

  const available = getInventoryQuantity(
    enterprise?.inventory ?? agent.inventory,
    payload.commodityName,
  );
  const resolved =
    direction === 'export'
      ? resolveInventoryRequest(available, payload.quantity)
      : { quantity: payload.quantity };
  if (!resolved)
    return rejectCommand(
      input,
      commandType,
      `insufficient ${payload.commodityName}: required ${payload.quantity}, available ${available}`,
    );
  const quantity = resolved.quantity;
  if (direction === 'export' && payload.asEnterpriseId !== undefined) {
    const reserveRefusal = stateOwnedExportRefusal(
      input.projection,
      payload.asEnterpriseId,
      payload.commodityName,
      quantity,
    );
    if (reserveRefusal !== undefined) {
      return rejectCommand(input, commandType, reserveRefusal);
    }
  }

  const balanceBefore =
    input.projection.externalTrade?.balancesByCommodity[payload.commodityName] ?? 0;
  const quoteResult = parsePayload(() =>
    quoteExternalTrade({
      direction,
      policy,
      spotPrice,
      quantity,
      netExportBalance: balanceBefore,
      ...(outside ? { spreadRatio: outside.halfSpread } : {}),
      ...anchors,
    }),
  );
  if (quoteResult.status === 'invalid') {
    return rejectCommand(input, commandType, quoteResult.reason);
  }
  const quote = quoteResult.payload;
  const quotedPrice = quote.referencePrice;

  if (direction === 'export') {
    if (quote.total <= 0) {
      return rejectCommand(
        input,
        commandType,
        `external export price collapsed to zero at trade balance ${balanceBefore}`,
      );
    }
  } else {
    const availableBalance = enterprise?.balance ?? agent.balance;
    if (availableBalance < quote.total) {
      return rejectCommand(
        input,
        commandType,
        `insufficient balance: required ${formatYuan(quote.total)}, available ${formatYuan(availableBalance)}`,
      );
    }
  }

  const trader: ExternalTradeActor =
    payload.asEnterpriseId === undefined
      ? { agentId: agent.agentId }
      : { enterpriseId: payload.asEnterpriseId };
  const balanceAfter = direction === 'export' ? balanceBefore + quantity : balanceBefore - quantity;

  return [
    makeEvent(input, 0, 'ExternalTradeExecuted', {
      ...(enterprise && enterpriseRequiresManagement(enterprise)
        ? {
            managementAuthority: enterpriseManagementAuthority(
              enterprise,
              agent.agentId,
              direction,
              input.enterpriseAuthorization,
            )!,
          }
        : {}),
      trader,
      direction,
      commodityName: payload.commodityName,
      quantity,
      ...(resolved.quantityResolution ? { quantityResolution: resolved.quantityResolution } : {}),
      unitPrice: quote.unitPrice,
      totalCurrency: quote.total,
      balanceBefore,
      balanceAfter,
      spotPrice,
      policyVersion: policy.policyVersion,
      ...(isExternalTradePolicyV2(policy)
        ? { referencePrice: quote.referencePrice, referenceAnchor: policy.referenceAnchor }
        : {}),
      ...(outside
        ? {
            outsideQuote: {
              policyVersion: outside.version,
              halfSpread: outside.halfSpread,
              quotedPrice,
            },
          }
        : {}),
    }),
    makeMemoryEvent(input, 1, {
      summary:
        direction === 'export'
          ? `Exported ${quantity} ${payload.commodityName} to the external market for ${formatYuan(quote.total)}.`
          : `Imported ${quantity} ${payload.commodityName} from the external market for ${formatYuan(quote.total)}.`,
      status: 'succeeded',
      sourceEventOffsets: [0],
      tags: [
        'external-trade',
        direction,
        payload.commodityName,
        ...(payload.asEnterpriseId === undefined ? [] : [payload.asEnterpriseId]),
      ],
    }),
  ];
}
