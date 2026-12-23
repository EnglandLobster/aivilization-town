/**
 * `waste-stock-v1` + `environment-field-v1` byproduct emission for generation-2 towns.
 *
 * Real consumption (`AgentEat`) and firm production (the unified generation-2 factory batch engine,
 * with legacy `ResidentLaborCommitted.made` still serving standing-crop harvests and old towns)
 * generate committed waste and place-level pollution sources. Only runs when the town's
 * `wasteStock` ledger is enabled (and `gen2` is present), keeping legacy towns byte-identical.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  environmentFieldLedgerOf,
  factoryStateOf,
  wasteStockLedgerOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';

const WASTE_COMMODITY = '垃圾';

/**
 * Appends `WasteGenerated` and `EnvironmentFieldSourceRecorded` facts for consumption and firm
 * production events produced in one world command step.
 */
export function appendEnvironmentalByproducts(input: {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly simulationId: string;
  readonly commandId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  if (wasteStockLedgerOf(input.world) === undefined) return input.events;
  const hasFields = environmentFieldLedgerOf(input.world) !== undefined;
  const extra: WorldEvent[] = [];
  const push = (
    type: 'WasteGenerated' | 'EnvironmentFieldSourceRecorded',
    payload: unknown,
    at: number,
  ) => {
    const sequence = input.nextSequence + extra.length;
    extra.push(
      createEventEnvelope({
        id: `${input.commandId}:byproduct:${extra.length}`,
        simulationId: input.simulationId,
        commandId: input.commandId,
        type,
        occurredAt: at,
        sequence,
        payload,
      }) as unknown as WorldEvent,
    );
  };

  for (const event of input.events) {
    if (
      event.type === 'InventoryChanged' &&
      event.payload.reason === 'eat' &&
      event.payload.delta < 0
    ) {
      const agent = input.world.agents[event.payload.agentId];
      const locationId = agent?.locationId ?? null;
      if (locationId === null) continue;
      const quantity = Math.max(0.5, Math.round(Math.abs(event.payload.delta) * 0.5 * 100) / 100);
      push(
        'WasteGenerated',
        {
          locationId,
          at: event.occurredAt,
          change: 'generated',
          commodity: WASTE_COMMODITY,
          quantity,
          source: 'consumption',
        },
        event.occurredAt,
      );
      continue;
    }

    if (
      event.type === 'ResidentLaborCommitted' &&
      event.payload.made !== undefined &&
      event.payload.made.units > 0
    ) {
      const enterprise = input.world.enterprises[event.payload.enterpriseId];
      const actor = input.world.agents[event.payload.actorId];
      const locationId = enterprise?.placeId ?? actor?.locationId ?? null;
      if (locationId === null) continue;
      const units = event.payload.made.units;
      push(
        'WasteGenerated',
        {
          locationId,
          at: event.occurredAt,
          change: 'generated',
          commodity: WASTE_COMMODITY,
          quantity: units,
          source: 'process',
          processId: event.payload.made.recipeId,
        },
        event.occurredAt,
      );
      if (hasFields) {
        const magnitude = Math.min(25, Math.max(1, units * 2));
        push(
          'EnvironmentFieldSourceRecorded',
          {
            locationId,
            at: event.occurredAt,
            kind: 'pollution',
            magnitude,
            source: 'byproduct',
          },
          event.occurredAt,
        );
      }
      continue;
    }

    if (event.type === 'FactoryBatchCompleted' || event.type === 'FactoryBatchInterrupted') {
      const session = factoryStateOf(input.world).sessions[event.payload.sessionId];
      if (session === undefined || session.enterpriseId === undefined) continue;
      const units =
        event.type === 'FactoryBatchInterrupted'
          ? event.payload.batches
          : session.evaluation.batches;
      if (!(units > 0)) continue;
      const enterprise = input.world.enterprises[session.enterpriseId];
      const actor = input.world.agents[session.workerId];
      const locationId = enterprise?.placeId ?? session.stationId ?? actor?.locationId ?? null;
      if (locationId === null) continue;
      const processId =
        session.source.kind === 'recipe' ? session.source.recipeId : session.source.definitionId;
      push(
        'WasteGenerated',
        {
          locationId,
          at: event.occurredAt,
          change: 'generated',
          commodity: WASTE_COMMODITY,
          quantity: units,
          source: 'process',
          processId,
        },
        event.occurredAt,
      );
      if (hasFields) {
        const magnitude = Math.min(25, Math.max(1, units * 2));
        push(
          'EnvironmentFieldSourceRecorded',
          {
            locationId,
            at: event.occurredAt,
            kind: 'pollution',
            magnitude,
            source: 'byproduct',
          },
          event.occurredAt,
        );
      }
    }
  }

  return extra.length === 0 ? input.events : [...input.events, ...extra];
}
