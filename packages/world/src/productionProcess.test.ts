import { createMaterialsPolicy, type ProcessV2Policy } from '@aivilization/materials';
import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { handleAdvanceSimulationTimeCommand } from './agentActions';
import type { WorldEvent } from './events';
import { applyWorldEvent, createWorldProjection } from './projection';
import {
  enableProductionProcessV2Event,
  handleAgentStartProcessCommand,
} from './handlers/productionProcess';
import {
  createProjectedProcessSessionPort,
  processSessionPortForState,
} from './processSessionPort';
import { enableResidentMaterialsEvent } from './residentMaterials';

const processPolicy: ProcessV2Policy = {
  version: 'production-process-v2',
  recipes: {
    version: 'production-process-v2',
    recipes: [
      {
        version: 'production-process-v2',
        id: 'mill',
        inputs: { grain: 2 },
        outputs: { flour: 1 },
        byproducts: { bran: 1 },
        skillRequirements: [
          { tier: 'general', workMs: 1_000 },
          { tier: 'skilled', workMs: 500 },
        ],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
        tools: [{ commodity: 'millstone', wearPerSession: 1 }],
        industryTag: 'milling',
      },
    ],
  },
  maxOpenSessions: 10,
  spoilageCheckpointMs: 86_400_000,
};

function fixture() {
  const initial = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('a'),
        balance: 100,
        inventory: { grain: 8 },
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        residentialTier: 1,
        job: null,
        locationId: asLocationId('station'),
      },
    ],
    locations: [
      {
        locationId: asLocationId('station'),
        name: 'Station',
        kind: 'production',
        activityAffinities: [],
        capacity: 10,
      },
    ],
    moneySupply: 100,
  });
  let w = initial;
  let sequence = 1;
  const events: WorldEvent[] = [];
  const commit = (batch: readonly WorldEvent[]) => {
    for (const event of batch) {
      w = applyWorldEvent(w, event);
      events.push(event);
    }
  };
  const context = () => ({
    projection: w,
    requestId: `r${sequence}`,
    simulationId: 'sim',
    nextSequence: sequence++,
    at: w.clock.now,
    qualifications: { tierFor: () => 'skilled' as const },
    stationSlots: () => 1,
  });
  const run = (request: Parameters<typeof handleAgentStartProcessCommand>[0]['request']) => {
    const result = handleAgentStartProcessCommand({ ...context(), request });
    expect(result.accepted, JSON.stringify(result)).toBe(true);
    if (result.accepted) commit(result.events);
    return result;
  };
  const time = (deltaMs: number) =>
    commit(
      handleAdvanceSimulationTimeCommand({
        projection: w,
        nextSequence: sequence++,
        command: createCommandEnvelope({
          id: `time${sequence}`,
          simulationId: 'sim',
          source: 'system',
          type: 'AdvanceSimulationTime',
          issuedAt: w.clock.now,
          payload: { deltaMs },
        }),
      }),
    );
  commit([
    enableResidentMaterialsEvent({
      simulationId: 'sim',
      requestId: 'enable-materials',
      nextSequence: sequence++,
      at: w.clock.now,
      policy: createMaterialsPolicy([
        {
          id: 'legacy',
          version: 'resident-processing-v1',
          inputs: { grain: 1 },
          outputs: { flour: 1 },
          workMs: 1_000,
          energyCost: 0,
          satietyCost: 0,
          minResidentialTier: 1,
        },
      ]),
    }),
  ]);
  commit([
    enableProductionProcessV2Event({
      simulationId: 'sim',
      requestId: 'enable-process',
      nextSequence: sequence++,
      at: w.clock.now,
      policy: processPolicy,
    }),
  ]);
  return {
    get w() {
      return w;
    },
    commit,
    context,
    run,
    time,
    replay: () => expect(events.reduce(applyWorldEvent, initial)).toEqual(w),
  };
}

describe('production-process-v2 world orchestration', () => {
  test('a session moves inputs out, produces outputs and byproducts, and replay matches', () => {
    const f = fixture();
    f.run({
      type: 'add-durable-batch',
      batch: {
        batchId: 'tool-1',
        commodity: 'millstone',
        quantity: 1,
        durability: 3,
        durabilityMax: 3,
        acquiredAt: 0,
        ownerId: 'a',
        stationId: 'station',
      },
    });
    f.run({
      type: 'add-perishable-batch',
      batch: {
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 8,
        producedAt: 0,
        ownerId: 'a',
        stationId: 'station',
      },
    });
    f.run({
      type: 'start-process',
      sessionId: 's1',
      processId: 'mill',
      actorId: 'a',
      stationId: 'station',
      siteSlot: 0,
    });
    expect(f.w.agents.a?.inventory).toEqual({ grain: 6 });
    expect(f.w.materials?.processV2?.sessions.s1?.status).toBe('active');
    expect(processSessionPortForState(f.w.materials!.processV2!).activeSessions()).toHaveLength(1);
    f.time(1_000);
    f.run({ type: 'complete-process', sessionId: 's1', at: 1_000 });
    expect(f.w.agents.a?.inventory).toEqual({ grain: 6, flour: 1, bran: 1 });
    expect(f.w.materials?.processV2?.sessions.s1?.status).toBe('completed');
    expect(f.w.materials?.processV2?.byproductLedger['s1:bran']).toBeDefined();
    expect(processSessionPortForState(f.w.materials!.processV2!).activeSessions()).toHaveLength(0);
    f.replay();
  });

  test('the projected session port refuses a taken lane, a busy actor and a busy tool', () => {
    const port = createProjectedProcessSessionPort([
      {
        sessionId: 's1#0',
        processId: 'mill',
        stationId: 'station',
        actorId: 'a',
        slot: 0,
        from: 0,
        to: 10,
        toolBatchIds: ['tool-1'],
      },
    ]);
    expect(
      port.request({
        sessionId: 's2#0',
        processId: 'mill',
        stationId: 'station',
        actorId: 'b',
        slot: 0,
        from: 5,
        to: 15,
        toolBatchIds: ['tool-2'],
      }),
    ).toEqual({ accepted: false, reason: 'station-slot-taken' });
    expect(
      port.request({
        sessionId: 's3#1',
        processId: 'mill',
        stationId: 'station',
        actorId: 'a',
        slot: 1,
        from: 5,
        to: 15,
      }),
    ).toEqual({ accepted: false, reason: 'actor-busy' });
    expect(
      port.request({
        sessionId: 's4#1',
        processId: 'mill',
        stationId: 'station',
        actorId: 'b',
        slot: 1,
        from: 5,
        to: 15,
        toolBatchIds: ['tool-1'],
      }),
    ).toEqual({ accepted: false, reason: 'tool-busy' });
    expect(
      port.request({
        sessionId: 's5#1',
        processId: 'mill',
        stationId: 'station',
        actorId: 'b',
        slot: 1,
        from: 5,
        to: 15,
        toolBatchIds: ['tool-2'],
      }).accepted,
    ).toBe(true);
    port.release('s1');
    expect(port.activeSessions().map((request) => request.sessionId)).toEqual(['s5#1']);
  });

  test('the handler fails closed before the feature is enabled', () => {
    const w = createWorldProjection({
      agents: [],
      locations: [],
      moneySupply: 0,
    });
    const result = handleAgentStartProcessCommand({
      projection: w,
      request: {
        type: 'start-process',
        sessionId: 's',
        processId: 'p',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      requestId: 'r',
      simulationId: 'sim',
      nextSequence: 1,
      at: 0,
      qualifications: { tierFor: () => 'general' },
    });
    expect(result).toEqual({ accepted: false, reason: 'process-v2-not-enabled' });
  });
});

describe('production-process-v2 handler edges', () => {
  test('an empty advance produces no world event and a lien can refuse a tool', () => {
    const f = fixture();
    f.run({
      type: 'add-durable-batch',
      batch: {
        batchId: 'tool-1',
        commodity: 'millstone',
        quantity: 1,
        durability: 3,
        durabilityMax: 3,
        acquiredAt: 0,
        ownerId: 'a',
        stationId: 'station',
      },
    });
    const empty = handleAgentStartProcessCommand({
      ...f.context(),
      request: { type: 'advance-processes', at: f.w.clock.now },
    });
    expect(empty).toEqual({ accepted: true, events: [] });
    const blocked = handleAgentStartProcessCommand({
      ...f.context(),
      lien: {
        activeLien: () => undefined,
        mayMove: () => ({ allowed: false, reason: 'pledged', pledgeId: 'p' }),
      },
      request: {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
    });
    expect(blocked).toEqual({
      accepted: false,
      reason: 'process-tool-pledged:tool-1',
    });
  });
});

test('a session cannot occupy a station lane the station does not have', () => {
  const f = fixture();
  const result = handleAgentStartProcessCommand({
    ...f.context(),
    request: {
      type: 'start-process',
      sessionId: 'overflow',
      processId: 'mill',
      actorId: 'a',
      stationId: 'station',
      siteSlot: 1,
    },
  });
  expect(result).toEqual({ accepted: false, reason: 'process-station-capacity-insufficient' });
});
