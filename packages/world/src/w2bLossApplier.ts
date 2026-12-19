/**
 * The W2b loss family (Track R1, RFC W2b §4 D6).
 *
 * A committed `LossRecorded` is the only way a building loses area or condition, a tracked stock
 * leaves its owner's inventory and the waste ledger receives the ash and scrap. The applier books
 * exactly the fact's entries; the fact itself is already conserved (the builder refuses an
 * impossible split), and the applier refuses a fact whose source stock cannot cover it.
 */
import { removeInventory } from '@aivilization/economy';
import {
  applyWasteFact,
  builtStockSpecOf,
  settleConditionTime,
  type BuiltBuilding,
} from '@aivilization/premises';
import type { LossFact, LossPremisesEntry } from '@aivilization/materials';
import { INJURY_HEALTH_MAX } from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

const CONDITION_SCALE = 1_000_000;
const EPSILON = 1e-9;

function entryOf(payload: { readonly loss: LossFact }): LossFact {
  const loss = payload.loss;
  if (loss === null || typeof loss !== 'object') throw new Error('invalid-loss-recorded:shape');
  if (
    !Array.isArray(loss.premises) ||
    !Array.isArray(loss.inventory) ||
    !Array.isArray(loss.injuries)
  )
    throw new Error('invalid-loss-recorded:entries');
  return loss;
}

/**
 * Removes the lost area from the highest floors down and lowers the integer condition. A building
 * that loses every floor is removed; its loss fact remains the trace.
 */
function applyPremisesEntry(
  building: BuiltBuilding,
  entry: LossPremisesEntry,
  at: number,
  designLifeMs: number,
): BuiltBuilding | undefined {
  const settled =
    at >= building.state.settledAt
      ? settleConditionTime(building.state, designLifeMs, at)
      : building.state;
  const lostUnits = Math.round(entry.conditionLost * CONDITION_SCALE);
  const conditionUnits = Math.max(0, settled.conditionUnits - lostUnits);
  let areaLeft = entry.areaLostM2;
  const floors = [...building.floors]
    .sort((left, right) => right.level - left.level)
    .flatMap((floor) => {
      if (areaLeft <= EPSILON) return [floor];
      const taken = Math.min(floor.areaM2, areaLeft);
      areaLeft -= taken;
      const remaining = floor.areaM2 - taken;
      return remaining <= EPSILON ? [] : [{ ...floor, areaM2: remaining }];
    })
    .sort((left, right) => left.level - right.level);
  if (floors.length === 0) return undefined;
  return {
    ...building,
    floors,
    state: {
      ...settled,
      condition: conditionUnits / CONDITION_SCALE,
      conditionUnits,
      lastChangedAt: Math.max(settled.lastChangedAt ?? settled.settledAt, at),
    },
  };
}

function applyLossEntries(
  projection: WorldProjection,
  loss: LossFact,
  physiologyEventEmitted = false,
): WorldProjection {
  let next = projection;
  if (loss.premises.length > 0) {
    const premises = next.premises;
    const ledger = premises?.builtStock;
    if (premises === undefined || ledger === undefined)
      throw new Error('loss-recorded-needs-built-stock');
    const buildings = { ...ledger.buildings };
    for (const entry of loss.premises) {
      const building = buildings[entry.buildingId];
      if (building === undefined)
        throw new Error(`loss-recorded-unknown-building:${entry.buildingId}`);
      if (building.parcelId !== entry.parcelId)
        throw new Error(`loss-recorded-parcel-mismatch:${entry.buildingId}`);
      const spec = builtStockSpecOf(building, ledger.law);
      const updated = applyPremisesEntry(building, entry, loss.at, spec.designLifeMs);
      if (updated === undefined) delete buildings[entry.buildingId];
      else buildings[entry.buildingId] = updated;
    }
    next = { ...next, premises: { ...premises, builtStock: { ...ledger, buildings } } };
  }
  if (loss.inventory.length > 0) {
    // One removal per source stock, then every ash/scrap entry lands in the waste ledger.
    const removed = new Map<string, { locationId: string; commodity: string; quantity: number }>();
    for (const entry of loss.inventory) {
      const key = `${entry.locationId}/${entry.commodity}`;
      const current = removed.get(key) ?? {
        locationId: entry.locationId,
        commodity: entry.commodity,
        quantity: 0,
      };
      removed.set(key, { ...current, quantity: current.quantity + entry.quantity });
    }
    for (const source of removed.values()) next = removeSourceStock(next, source);
    const premises = next.premises;
    if (premises?.wasteStock === undefined) throw new Error('loss-recorded-needs-waste-ledger');
    let ledger = premises.wasteStock;
    for (const entry of loss.inventory)
      ledger = applyWasteFact(ledger, {
        type: 'WasteGenerated',
        locationId: entry.locationId,
        at: loss.at,
        commodity: entry.wasteCommodity,
        quantity: entry.quantity,
        source: 'process',
        processId: loss.lossId,
      });
    next = { ...next, premises: { ...premises, wasteStock: ledger } };
  }
  if (loss.injuries.length > 0 && physiologyEventEmitted !== true) {
    const agents = { ...next.agents };
    for (const injury of loss.injuries) {
      const agent = agents[injury.residentId];
      if (agent === undefined)
        throw new Error(`loss-recorded-unknown-resident:${injury.residentId}`);
      const health = Math.max(0, agent.physiology.health - injury.healthLost * INJURY_HEALTH_MAX);
      agents[injury.residentId] = { ...agent, physiology: { ...agent.physiology, health } };
    }
    next = { ...next, agents };
  }
  return next;
}

function removeSourceStock(
  projection: WorldProjection,
  source: { locationId: string; commodity: string; quantity: number },
): WorldProjection {
  const enterprise = projection.enterprises[source.locationId];
  if (enterprise !== undefined)
    return {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [source.locationId]: {
          ...enterprise,
          inventory: removeInventory(enterprise.inventory, source.commodity, source.quantity),
        },
      },
    };
  const agent = projection.agents[source.locationId];
  if (agent !== undefined)
    return {
      ...projection,
      agents: {
        ...projection.agents,
        [source.locationId]: {
          ...agent,
          inventory: removeInventory(agent.inventory, source.commodity, source.quantity),
        },
      },
    };
  // The lost stock belonged to a place with no tracked owner; the loss fact is its only ledger.
  return projection;
}

export function applyW2bLossEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'LossRecorded') return undefined;
  const payload = event.payload;
  const loss = entryOf(payload);
  return applyLossEntries(projection, loss, payload.physiologyEventEmitted === true);
}

registerWorldEventApplier(applyW2bLossEvent);
