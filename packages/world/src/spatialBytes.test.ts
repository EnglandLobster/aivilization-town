import { createHash } from 'node:crypto';

import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';

import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  normalizeLegacyWorldProjectionSnapshot,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldLocationStateInput,
  type WorldProjection,
} from './index';

// Pins the bytes a world without areas produces through movement, observation
// and conflict commands. The digests were recorded on the sources before the
// heap router, the occupancy index and the optional area fields existed, so a
// change to routes, tie-breaks, occupancy counts, observer or witness order, or
// any new key on an area-free projection shows up here.
const PINNED_EVENTS_SHA256 = '4022b813c784f19d5a4ee21c3f70828643ec76e9e5e0161389269ff9ca503801';
const PINNED_PROJECTION_SHA256 = '97e7b253625b2c9ba534423b1cf9cf257e91dec97502b6867f4c40a332f17b2b';

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 1, health: 1 },
  conflict: {
    policyVersion: 'town-conflict-v1',
    grievanceRelationThreshold: 0,
    baseDamage: 15,
    attackerEnergyDamageFactor: 0.05,
    targetEnergyDefenseFactor: 0.02,
    minDamage: 1,
    maxDamage: 40,
    attackerEnergyCost: 10,
    minHealthAfterAttack: 0,
    witnessAttitudePenaltyScale: 0.5,
  },
};

/** A 3×3 grid with equal edge durations (many equal-cost routes) and mixed-case ids. */
function createGridLocations(): WorldLocationStateInput[] {
  const id = (row: number, column: number) => `${row === 1 ? 'Plot' : 'plot'}-${row}${column}`;
  const locations: WorldLocationStateInput[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const neighbours = [
        [row - 1, column],
        [row + 1, column],
        [row, column - 1],
        [row, column + 1],
      ].filter(([r, c]) => r! >= 0 && r! < 3 && c! >= 0 && c! < 3);
      locations.push({
        locationId: asLocationId(id(row, column)),
        name: `Plot ${row}${column}`,
        kind: row === 2 && column === 2 ? 'residence' : 'social',
        activityAffinities: ['socialize'],
        capacity: row === 0 && column === 2 ? 2 : 6,
        mapPosition: { x: (column + 0.5) / 3, y: (row + 0.5) / 3, width: 0.2, height: 0.2 },
        connections: neighbours.map(([r, c]) => ({
          targetLocationId: asLocationId(id(r!, c!)),
          travelDurationSeconds: 60,
        })),
        regionId: column === 0 ? 'west' : 'east',
      });
    }
  }
  return locations;
}

function createInitialProjection(): WorldProjection {
  const agentIds = ['b-7', 'A-2', 'a-10', 'c-1', 'B-3', 'a-1', 'd-4', 'C-9'];
  const homes = ['plot-00', 'plot-00', 'plot-00', 'plot-00', 'Plot-11', 'Plot-11', 'plot-22', null];
  return createWorldProjection({
    clock: { now: 0, tickDurationMs: 1_000 },
    locations: createGridLocations(),
    agents: agentIds.map((agentId, index) => ({
      agentId: asAgentId(agentId),
      locationId: homes[index] === null ? null : asLocationId(homes[index]!),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 10,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    moneySupply: 80,
  });
}

const SCRIPT: readonly {
  readonly actorId?: string;
  readonly type: string;
  readonly payload: unknown;
}[] = [
  { actorId: 'b-7', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-22' } },
  { actorId: 'A-2', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-22' } },
  { actorId: 'a-10', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-22' } },
  { actorId: 'c-1', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-02' } },
  { actorId: 'a-1', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-02' } },
  { actorId: 'B-3', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-02' } },
  { actorId: 'C-9', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-20' } },
  { type: 'AdvanceSimulationTime', payload: { deltaMs: 600_000 } },
  { actorId: 'd-4', type: 'AgentObserveLocation', payload: {} },
  { actorId: 'd-4', type: 'AgentConfront', payload: { targetAgentId: 'b-7', statement: 'Move.' } },
  { actorId: 'B-3', type: 'AgentMoveTo', payload: { targetLocationId: 'plot-02' } },
  { actorId: 'b-7', type: 'AgentObserveLocation', payload: {} },
];

function runScript(): { readonly events: WorldEvent[]; readonly projection: WorldProjection } {
  let projection = createInitialProjection();
  const events: WorldEvent[] = [];
  for (const [index, step] of SCRIPT.entries()) {
    const produced = dispatchWorldCommand({
      command: createCommandEnvelope({
        id: `cmd-${index}`,
        simulationId: 'sim-spatial-bytes',
        ...(step.actorId === undefined ? {} : { actorId: step.actorId }),
        source: step.actorId === undefined ? 'system' : 'agent-runtime',
        type: step.type as 'AgentMoveTo',
        payload: step.payload,
        issuedAt: projection.clock.now,
      }),
      projection,
      policies,
      nextSequence: events.length + 1,
    });
    projection = produced.reduce(applyWorldEvent, projection);
    events.push(...produced);
  }
  return { events, projection };
}

function sha256(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

describe('area-free world bytes', () => {
  test('movement, observation and conflict produce the pinned events and projection', () => {
    const { events, projection } = runScript();
    expect(events.map((event) => event.type)).toContain('AgentTravelStarted');
    expect(events.map((event) => event.type)).toContain('LocationObserved');
    expect(events.map((event) => event.type)).toContain('ConfrontationRecorded');
    expect({ events: sha256(events), projection: sha256(projection) }).toEqual({
      events: PINNED_EVENTS_SHA256,
      projection: PINNED_PROJECTION_SHA256,
    });
  });

  test('a projection without areas carries no area keys and round-trips byte-identically', () => {
    const { projection } = runScript();
    const bytes = JSON.stringify(projection);
    expect(Object.hasOwn(projection, 'areas')).toBe(false);
    expect(Object.values(projection.locations).some((location) => 'areaId' in location)).toBe(
      false,
    );
    const hydrated = normalizeLegacyWorldProjectionSnapshot(JSON.parse(bytes) as WorldProjection);
    expect(JSON.stringify(hydrated)).toBe(bytes);
  });
});
