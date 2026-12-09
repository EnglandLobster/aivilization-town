/**
 * World orchestration for `production-process-v2` (W1 Track A). The domain decides; this file
 * adapts the projection's agents, premises and the lien port to the domain ports and wraps the
 * resulting facts in the existing `ResidentMaterialsCommitted` event, so replay uses the same
 * materials applier as every other material fact (AGENTS.md §2, §4).
 */
import type { ProcessSkillTier, ProcessV2Command, ProcessV2Policy } from '@aivilization/materials';
import { decideProcessV2 } from '@aivilization/materials';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { lienAllowsQuantityMove, type LienPort, type ProcessSessionPort } from '../ports';

export type ProcessQualificationPort = {
  tierFor(actorId: string, industryTag: string): ProcessSkillTier | undefined;
};

export type ProcessLienPort = Pick<LienPort, 'activeLien' | 'mayMove'>;

export type ProductionProcessHandlerInput = {
  readonly projection: WorldProjection;
  readonly request: ProcessV2Command;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
  readonly at: number;
  readonly qualifications: ProcessQualificationPort;
  readonly lien?: ProcessLienPort;
  readonly stationSlots?: (stationId: string) => number | undefined;
  /** Committed occupancy outside process-v2 (a served meal), so a new session cannot overlap it. */
  readonly processSessions?: ProcessSessionPort;
};

export type ProductionProcessHandlerResult =
  | { readonly accepted: true; readonly events: readonly WorldEvent[] }
  | { readonly accepted: false; readonly reason: string };

/** The process-v2 opt-in, committed as a material fact beside `MaterialsEnabled`. */
export function enableProductionProcessV2Event(input: {
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly at: number;
  readonly policy: ProcessV2Policy;
}): WorldEvent {
  return createEventEnvelope({
    id: `${input.requestId}:process-v2-enabled`,
    simulationId: input.simulationId,
    type: 'ResidentMaterialsCommitted',
    sequence: input.nextSequence,
    occurredAt: input.at,
    payload: {
      policyVersion: 'resident-materials-v2' as const,
      events: [{ type: 'MaterialProcessV2Enabled' as const, policy: input.policy }],
    },
  });
}

/** The handler the `process-session` slot names; `request` carries the command family. */
export function handleAgentStartProcessCommand(
  input: ProductionProcessHandlerInput,
): ProductionProcessHandlerResult {
  const state = input.projection.materials?.processV2;
  if (state === undefined) return { accepted: false, reason: 'process-v2-not-enabled' };
  const decision = decideProcessV2(state, input.request, input.at, {
    inventoryOf: (actorId) => input.projection.agents[actorId]?.inventory ?? {},
    present: (actorId, stationId) => input.projection.agents[actorId]?.locationId === stationId,
    skillTier: (actorId, industryTag) => input.qualifications.tierFor(actorId, industryTag),
    toolInPlace: (batchId, stationId, actorId) => {
      const batch = state.durableBatches[batchId];
      return (
        batch !== undefined &&
        (batch.stationId === undefined || batch.stationId === stationId) &&
        (batch.ownerId === actorId || (batch.leasedTo ?? []).includes(actorId))
      );
    },
    ...(input.stationSlots === undefined ? {} : { stationSlots: input.stationSlots }),
    ...(input.processSessions === undefined
      ? {}
      : {
          reservationConflict: (request: {
            readonly actorId: string;
            readonly stationId: string;
            readonly siteSlot: number;
            readonly slots: number;
            readonly from: number;
            readonly to: number;
            readonly toolBatchIds: readonly string[];
          }) => {
            for (const active of input.processSessions!.activeSessions()) {
              if (!(active.from < request.to && request.from < active.to)) continue;
              if (active.actorId === request.actorId) return 'process-actor-busy';
              if (
                active.stationId === request.stationId &&
                active.slot >= request.siteSlot &&
                active.slot < request.siteSlot + request.slots
              )
                return 'process-station-slot-taken';
              if (
                request.toolBatchIds.length > 0 &&
                active.toolBatchIds !== undefined &&
                active.toolBatchIds.some((id) => request.toolBatchIds.includes(id))
              )
                return 'process-tool-busy';
            }
            return undefined;
          },
        }),
    ...(input.lien === undefined
      ? {}
      : {
          mayConsume: (assetId: string, remainingQuantity: number, wholeQuantity: number) =>
            lienAllowsQuantityMove(input.lien!, assetId, remainingQuantity, wholeQuantity),
        }),
  });
  if (!decision.accepted) return decision;
  if (decision.events.length === 0) return { accepted: true, events: [] };
  const event = createEventEnvelope({
    id: `${input.requestId}:process`,
    simulationId: input.simulationId,
    type: 'ResidentMaterialsCommitted',
    sequence: input.nextSequence,
    occurredAt: input.at,
    payload: {
      policyVersion: 'resident-materials-v2' as const,
      events: decision.events,
    },
  });
  return { accepted: true, events: [event] };
}
