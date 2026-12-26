import { refusal, reasonOfError } from '@aivilization/sim-core';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { formatYuan, type OutsidePort } from '@aivilization/economy';
import { isEnterpriseOperational } from '@aivilization/enterprise';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { assertAgentExportCommodityPayload, assertAgentImportCommodityPayload } from '../commands';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { stateOwnedExportRefusal } from '../stateOwned';
import { handleAgentTradePortCommand } from './outsidePort';
import {
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  type WorldCommandHandlerInput,
} from './shared';

/** What a resident or a firm sells to the outside or buys from it: the port settles it. */
export function handleAgentExportCommodityCommand(input: {
  readonly command: CommandEnvelope<'AgentExportCommodity', unknown>;
  readonly projection: WorldProjection;
  readonly outsidePort?: OutsidePort;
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
  readonly outsidePort?: OutsidePort;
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
  input: WorldCommandHandlerInput & {},
  direction: 'export' | 'import',
  payload: {
    readonly commodityName: string;
    readonly quantity: number;
    readonly asEnterpriseId?: string;
  },
  outsidePort: OutsidePort,
): WorldEvent[] {
  const commandType = direction === 'export' ? 'AgentExportCommodity' : 'AgentImportCommodity';
  const command = input.command;
  const enterprise =
    payload.asEnterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.asEnterpriseId];
  if (payload.asEnterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise))
      return rejectCommand(input, commandType, refusal('enterprise-closed'));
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
      port: outsidePort,
      asked: true,
    });
  } catch (error) {
    return rejectCommand(input, commandType, reasonOfError(error));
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
          : `Bought ${quantity} ${payload.commodityName} from the external market for ${formatYuan(payment)}; it comes by lorry.`,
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
    readonly outsidePort?: OutsidePort;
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

  const enterprise =
    payload.asEnterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.asEnterpriseId];
  if (payload.asEnterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise)) {
      return rejectCommand(input, commandType, refusal('enterprise-closed'));
    }
    if (!enterpriseMayOperate(enterprise, agent.agentId, direction)) {
      return rejectCommand(input, commandType, refusal('enterprise-not-yours-to-trade'));
    }
  }
  if (input.outsidePort === undefined)
    return rejectCommand(input, commandType, 'missing outside port');
  return settleOutsidePortTrade(input, direction, payload, input.outsidePort);
}
