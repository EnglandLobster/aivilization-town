import { refusal } from '@aivilization/sim-core';
import { getInventoryQuantity, resolveInventoryRequest } from '@aivilization/economy';
import type { CommandEnvelope } from '@aivilization/sim-core';
import type { UseSpaceConfig } from '@aivilization/industry';
import { residentProduct } from '@aivilization/materials';
import {
  resolveCommodityConsumptionRule,
  type ConsumptionPolicy,
  type ResidentialPhysiologyCapPolicy,
} from '@aivilization/society';
import { useSpaceConsumptionRule } from '../useSpace';
import { assertAgentConsumePayload } from '../commands';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  resolveRecoveryMaximum,
} from './shared';

/** Bounded per-unit health relief for self-administered OTC medicine (`药品` / `medicine`). */
const OTC_MEDICINE_HEALTH_PER_UNIT = 10;

function isMedicineCommodity(commodityName: string): boolean {
  const normalized = commodityName.trim().toLowerCase();
  return commodityName.trim() === '药品' || normalized === 'medicine';
}

export function handleAgentConsumeCommand(input: {
  readonly command: CommandEnvelope<'AgentConsume', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ConsumptionPolicy;
  readonly useSpace?: UseSpaceConfig;
  readonly maxHealth?: number;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentConsumePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentConsume', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  // use-space-v1: a seed good's utility/durability coordinates are the single source when the
  // policy is present; the catalog/consumption table remains the legacy and product path.
  const product = residentProduct(input.projection.materials, payload.commodityName);
  const profileKnown =
    input.useSpace?.terms.points.some((point) => point.definitionId === payload.commodityName) ===
    true;
  const derivedRule = profileKnown
    ? useSpaceConsumptionRule(input.useSpace, payload.commodityName)
    : undefined;
  const ruleResult = profileKnown
    ? ({ status: 'valid', payload: derivedRule } as const)
    : parsePayload(() => resolveCommodityConsumptionRule(input.policy, payload.commodityName));
  if (ruleResult.status === 'invalid') {
    return rejectCommand(input, 'AgentConsume', ruleResult.reason);
  }
  const rule =
    ruleResult.payload ??
    (product?.effects.utility
      ? { kind: 'consumable' as const, utilityPoints: product.effects.utility }
      : undefined);
  if (rule === undefined) {
    return rejectCommand(input, 'AgentConsume', refusal('not-a-final-good'));
  }
  const available = getInventoryQuantity(agent.inventory, payload.commodityName);
  const resolved = resolveInventoryRequest(available, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentConsume',
      refusal('goods-short', {
        commodity: payload.commodityName,
        required: payload.quantity,
        available: available,
      }),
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
        derivedRule !== undefined
          ? input.useSpace!.policy.version
          : ruleResult.payload === undefined && product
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
  const sourceEventOffsets = [0];
  let medicineHealthNote = '';
  if (isMedicineCommodity(payload.commodityName)) {
    const capResult = resolveRecoveryMaximum({
      agent,
      policy: input.residentialPhysiologyCaps,
      fallback: input.maxHealth ?? 100,
      field: 'maxHealth',
    });
    if (capResult.status === 'accepted') {
      const prevHealth = agent.physiology.health;
      const nextHealth = Math.min(
        capResult.value,
        prevHealth + OTC_MEDICINE_HEALTH_PER_UNIT * resolved.quantity,
      );
      if (nextHealth > prevHealth) {
        events.push(
          makeEvent(input, events.length, 'PhysiologyChanged', {
            agentId: agent.agentId,
            previous: agent.physiology,
            next: { ...agent.physiology, health: nextHealth },
            reason: 'medicine',
          }),
        );
        sourceEventOffsets.push(events.length - 1);
      }
      const roundedPrev = Math.round(prevHealth * 10) / 10;
      const roundedNext = Math.round(nextHealth * 10) / 10;
      medicineHealthNote =
        nextHealth > prevHealth
          ? ` Health recovered from ${roundedPrev} to ${roundedNext}.`
          : ` Health was already at maximum (${roundedNext}).`;
    }
  }
  events.push(
    makeMemoryEvent(input, events.length, {
      summary:
        rule.kind === 'durable'
          ? `Put ${resolved.quantity} ${payload.commodityName} into use.`
          : `Consumed ${resolved.quantity} ${payload.commodityName}.${medicineHealthNote}`,
      status: 'succeeded',
      tags: ['consume', rule.kind, payload.commodityName],
      sourceEventOffsets,
    }),
  );
  return events;
}
