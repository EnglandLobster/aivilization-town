import { getInventoryQuantity, resolveInventoryRequest } from '@aivilization/economy';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { residentProduct } from '@aivilization/materials';
import { resolveCommodityConsumptionRule, type ConsumptionPolicy } from '@aivilization/society';
import { assertAgentConsumePayload } from '../commands';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './shared';

export function handleAgentConsumeCommand(input: {
  readonly command: CommandEnvelope<'AgentConsume', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ConsumptionPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentConsumePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentConsume', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const ruleResult = parsePayload(() =>
    resolveCommodityConsumptionRule(input.policy, payload.commodityName),
  );
  if (ruleResult.status === 'invalid') {
    return rejectCommand(input, 'AgentConsume', ruleResult.reason);
  }
  // A resident-defined product (resident-products-v1) is consumable with its inputs' utility.
  const product = residentProduct(input.projection.materials, payload.commodityName);
  const rule =
    ruleResult.payload ??
    (product?.effects.utility
      ? { kind: 'consumable' as const, utilityPoints: product.effects.utility }
      : undefined);
  if (rule === undefined) {
    return rejectCommand(input, 'AgentConsume', `${payload.commodityName} is not a final good`);
  }
  const available = getInventoryQuantity(agent.inventory, payload.commodityName);
  const resolved = resolveInventoryRequest(available, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentConsume',
      `insufficient ${payload.commodityName}: required ${payload.quantity}, available ${available}`,
    );
  }
  const durableLotId = `${input.command.id}:durable:${payload.commodityName}`;
  const events: WorldEvent[] = [
    makeEvent(input, 0, 'CommodityConsumed', {
      agentId: agent.agentId,
      commodityName: payload.commodityName,
      quantity: resolved.quantity,
      ...(resolved.quantityResolution ? { quantityResolution: resolved.quantityResolution } : {}),
      utilityPoints: rule.utilityPoints * resolved.quantity,
      kind: rule.kind,
      policyVersion:
        ruleResult.payload === undefined && product
          ? product.recipe.version
          : input.policy.policyVersion,
      ...(rule.kind === 'durable'
        ? {
            durableLotId,
            expiresAt: input.projection.clock.now + rule.lifetimeSeconds * 1000,
          }
        : {}),
    }),
  ];
  events.push(
    makeMemoryEvent(input, 1, {
      summary:
        rule.kind === 'durable'
          ? `Put ${resolved.quantity} ${payload.commodityName} into use.`
          : `Consumed ${resolved.quantity} ${payload.commodityName}.`,
      status: 'succeeded',
      tags: ['consume', rule.kind, payload.commodityName],
      sourceEventOffsets: [0],
    }),
  );
  return events;
}
