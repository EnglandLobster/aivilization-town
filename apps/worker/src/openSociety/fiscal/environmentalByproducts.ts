/**
 * What living and work leave behind (`waste-stock-v1`, `environment-field-v1`), and who takes it
 * away: each hour a street cleaner works clears the largest piles first, and with nobody at that
 * work the town's rubbish stays where it is.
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
import { wasteStockEntries } from '@aivilization/premises';
import type { WasteStockTerms } from '@aivilization/materials';

const WASTE_COMMODITY = '垃圾';

/** Appends what one world command step adds to the piles, and what the cleaners took from them. */
export function appendEnvironmentalByproducts(input: {
  readonly world: WorldProjection;
  readonly collection: WasteStockTerms['collection'];
  readonly events: readonly WorldEvent[];
  readonly simulationId: string;
  readonly commandId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  const ledger = wasteStockLedgerOf(input.world);
  if (ledger === undefined) return input.events;
  const piles = new Map(
    wasteStockEntries(ledger).map((entry) => [
      `${entry.locationId}\u0000${entry.commodity}`,
      entry,
    ]),
  );
  const workedMs = new Map<string, number>();
  const hasFields = environmentFieldLedgerOf(input.world) !== undefined;
  const extra: WorldEvent[] = [];
  const push = (
    type: 'WasteGenerated' | 'WasteCollected' | 'EnvironmentFieldSourceRecorded',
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

  const leave = (
    payload: { readonly locationId: string; readonly quantity: number } & (
      | { readonly source: 'consumption' }
      | { readonly source: 'process'; readonly processId: string }
    ),
    at: number,
  ) => {
    push('WasteGenerated', { ...payload, at, change: 'generated', commodity: WASTE_COMMODITY }, at);
    const key = `${payload.locationId}\u0000${WASTE_COMMODITY}`;
    const pile = piles.get(key);
    piles.set(key, {
      locationId: payload.locationId,
      commodity: WASTE_COMMODITY,
      since: pile?.since ?? at,
      quantity: (pile?.quantity ?? 0) + payload.quantity,
    });
  };
  const collect = (upTo: number, at: number) => {
    let left = upTo;
    for (const [key, pile] of [...piles].sort(
      ([a, one], [b, other]) => other.quantity - one.quantity || (a < b ? -1 : 1),
    )) {
      const quantity = Math.min(left, pile.quantity);
      if (!(quantity > 0)) return;
      left -= quantity;
      piles.set(key, { ...pile, quantity: pile.quantity - quantity });
      const { locationId, commodity } = pile;
      push('WasteCollected', { locationId, at, change: 'collected', commodity, quantity }, at);
    }
  };

  for (const event of input.events) {
    if (event.type === 'PublicLaborCommitted') {
      for (const { session } of event.payload.events) {
        if (session.terms.occupation !== input.collection.occupationName) continue;
        const before =
          workedMs.get(session.id) ??
          input.world.publicLabor?.process.sessions[session.id]?.elapsedMs ??
          0;
        workedMs.set(session.id, session.elapsedMs);
        const hours = (session.elapsedMs - before) / 3_600_000;
        if (hours > 0) collect(hours * input.collection.perHour, event.occurredAt);
      }
      continue;
    }

    if (
      event.type === 'InventoryChanged' &&
      event.payload.reason === 'eat' &&
      event.payload.delta < 0
    ) {
      const agent = input.world.agents[event.payload.agentId];
      const locationId = agent?.locationId ?? null;
      if (locationId === null) continue;
      const quantity = Math.max(0.5, Math.round(Math.abs(event.payload.delta) * 0.5 * 100) / 100);
      leave({ locationId, quantity, source: 'consumption' }, event.occurredAt);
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
      leave(
        { locationId, quantity: units, source: 'process', processId: event.payload.made.recipeId },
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
      leave({ locationId, quantity: units, source: 'process', processId }, event.occurredAt);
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
