import type { Inventory } from '@aivilization/economy';
import { describe, expect, test } from 'vitest';
import {
  applyMaterialEvent,
  applyProcessV2Event,
  assertProcessV2Conservation,
  assertProcessV2Policy,
  createMaterialsPolicy,
  decideProcessV2,
  emptyMaterialsState,
  isProcessV2Event,
  minimumSkillTier,
  normalizeProcessRecipeV2,
  type ProcessRecipeCatalogV2,
  type ProcessV2Event,
  type ProcessV2Policy,
  type ProcessV2Ports,
  type ProcessV2State,
} from '../index';

const recipes: ProcessRecipeCatalogV2 = {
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
        { tier: 'professional', workMs: 200 },
      ],
      siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
      tools: [{ commodity: 'millstone', wearPerSession: 1 }],
      industryTag: 'milling',
      shelfLifeMs: 2_000,
    },
    {
      version: 'production-process-v2',
      id: 'fine',
      inputs: { grain: 1 },
      outputs: { flour: 2 },
      byproducts: {},
      skillRequirements: [{ tier: 'skilled', workMs: 400 }],
      siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
      tools: [],
      industryTag: 'milling',
    },
    {
      version: 'production-process-v2',
      id: 'repair',
      inputs: {},
      outputs: {},
      byproducts: {},
      skillRequirements: [{ tier: 'general', workMs: 300 }],
      siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
      tools: [],
      industryTag: 'milling',
      restoresDurability: { commodity: 'millstone', amount: 2 },
    },
  ],
};

const policy: ProcessV2Policy = {
  version: 'production-process-v2',
  recipes,
  maxOpenSessions: 8,
  spoilageCheckpointMs: 10_000,
};

const change = (inventory: Inventory, items: Inventory, sign: 1 | -1): Inventory => {
  const next = { ...inventory };
  for (const [commodity, quantity] of Object.entries(items)) {
    const value = (next[commodity] ?? 0) + quantity * sign;
    if (value === 0) delete next[commodity];
    else next[commodity] = value;
  }
  return next;
};

function fixture() {
  let state = applyProcessV2Event(undefined, {
    type: 'MaterialProcessV2Enabled',
    policy,
  });
  let inventory: Record<string, Inventory> = { a: { grain: 8 }, b: { grain: 8 } };
  const tiers: Record<string, 'general' | 'skilled' | 'professional'> = {
    a: 'skilled',
    b: 'general',
  };
  const pledged = new Set<string>();
  const ports: ProcessV2Ports = {
    inventoryOf: (actorId) => inventory[actorId] ?? {},
    present: () => true,
    skillTier: (actorId) => tiers[actorId],
    toolInPlace: (batchId, stationId, actorId) => {
      const batch = state.durableBatches[batchId];
      return (
        batch !== undefined &&
        batch.stationId === stationId &&
        (batch.ownerId === actorId || (batch.leasedTo ?? []).includes(actorId))
      );
    },
    stationSlots: () => 2,
    mayConsume: (assetId) => !pledged.has(assetId),
  };
  const apply = (events: readonly ProcessV2Event[]) => {
    for (const event of events) {
      state = applyProcessV2Event(state, event);
      if (event.type === 'ProcessSessionStarted')
        inventory[event.session.actorId] = change(
          inventory[event.session.actorId] ?? {},
          event.session.inputsHeld,
          -1,
        );
      else if (event.type === 'ProcessSessionInterrupted')
        inventory[event.session.actorId] = change(
          inventory[event.session.actorId] ?? {},
          event.session.inputsHeld,
          1,
        );
      else if (event.type === 'ProcessSessionCompleted') {
        inventory[event.session.actorId] = change(
          inventory[event.session.actorId] ?? {},
          event.session.outputs ?? {},
          1,
        );
        inventory[event.session.actorId] = change(
          inventory[event.session.actorId] ?? {},
          event.session.byproducts ?? {},
          1,
        );
      } else if (event.type === 'BatchSpoiled')
        inventory[event.ownerId] = change(
          inventory[event.ownerId] ?? {},
          { [event.commodity]: event.quantity },
          -1,
        );
      else if (event.type === 'PerishableBatchConsumed' && event.inventoryDelta)
        inventory[event.ownerId] = change(
          inventory[event.ownerId] ?? {},
          { [event.commodity]: event.quantity },
          -1,
        );
    }
  };
  const run = (command: Parameters<typeof decideProcessV2>[1], at: number) => {
    const decision = decideProcessV2(state, command, at, ports);
    if (decision.accepted) apply(decision.events);
    return decision;
  };
  return {
    get state(): ProcessV2State {
      return state;
    },
    get inventory() {
      return inventory;
    },
    setInventory: (next: Record<string, Inventory>) => {
      inventory = next;
    },
    setState: (next: ProcessV2State) => {
      state = next;
    },
    pledged,
    ports,
    run,
    apply,
    addDurable: (batchId: string, durability: number, durabilityMax = 3, ownerId = 'a') => {
      const decision = decideProcessV2(
        state,
        {
          type: 'add-durable-batch',
          batch: {
            batchId,
            commodity: 'millstone',
            quantity: 1,
            durability,
            durabilityMax,
            acquiredAt: 0,
            ownerId,
            stationId: 'station',
          },
        },
        0,
        ports,
      );
      expect(decision.accepted).toBe(true);
      if (decision.accepted) apply(decision.events);
    },
    addPerishable: (
      batchId: string,
      quantity: number,
      producedAt: number,
      expiresAt?: number,
      commodity = 'grain',
    ) => {
      const decision = decideProcessV2(
        state,
        {
          type: 'add-perishable-batch',
          batch: {
            batchId,
            commodity,
            quantity,
            producedAt,
            ...(expiresAt === undefined ? {} : { expiresAt }),
            ownerId: 'a',
            stationId: 'station',
          },
        },
        producedAt,
        ports,
      );
      expect(decision.accepted).toBe(true);
      if (decision.accepted) apply(decision.events);
    },
  };
}

describe('production-process-v2 executor', () => {
  test('a higher tier covers a lower one and does less work; a lower tier cannot cover a higher one', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addPerishable('grain-1', 8, 0, 9_000);
    const started = f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
    );
    expect(started.accepted).toBe(true);
    const session = f.state.sessions.s1;
    expect(session?.skillTier).toBe('skilled');
    expect(session?.workMs).toBe(500);
    expect(session?.endsAt).toBe(500);
    expect(f.inventory.a).toEqual({ grain: 6 });

    const low = f.run(
      {
        type: 'start-process',
        sessionId: 's2',
        processId: 'fine',
        actorId: 'b',
        stationId: 'station',
        siteSlot: 1,
      },
      100,
    );
    expect(low).toEqual({ accepted: false, reason: 'process-skill-insufficient' });
  });

  test('inputs must be complete before work starts', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.setInventory({ a: { grain: 1 }, b: {} });
    const decision = f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
    );
    expect(decision).toEqual({ accepted: false, reason: 'process-inputs-missing:grain' });
    expect(f.state.sessions).toEqual({});
  });

  test('completion produces outputs and byproducts into the byproduct ledger', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addPerishable('grain-1', 8, 0, 9_000);
    f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
    );
    const completed = f.run({ type: 'complete-process', sessionId: 's1', at: 500 }, 500);
    expect(completed.accepted).toBe(true);
    expect(f.state.sessions.s1?.status).toBe('completed');
    expect(f.state.sessions.s1?.outputs).toEqual({ flour: 1 });
    expect(f.state.sessions.s1?.byproducts).toEqual({ bran: 1 });
    expect(f.state.byproductLedger['s1:bran']).toMatchObject({
      commodity: 'bran',
      quantity: 1,
      processId: 'mill',
    });
    expect(f.state.perishableBatches['s1:flour']).toMatchObject({
      commodity: 'flour',
      quantity: 1,
      producedAt: 500,
      expiresAt: 2_500,
    });
    expect(f.inventory.a).toEqual({ grain: 6, flour: 1, bran: 1 });
    expect(f.state.durableBatches['tool-1']?.durability).toBe(2);
  });

  test('a station lane, a worker and a tool are exclusive across overlapping intervals', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addDurable('tool-3', 3, 3, 'b');
    f.addPerishable('grain-1', 20, 0, 9_000);
    f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
        toolBatchIds: ['tool-1'],
      },
      0,
    );
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's2',
          processId: 'mill',
          actorId: 'b',
          stationId: 'station',
          siteSlot: 0,
          toolBatchIds: ['tool-3'],
        },
        100,
      ),
    ).toEqual({ accepted: false, reason: 'process-station-slot-taken' });
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's4',
          processId: 'fine',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 1,
        },
        100,
      ),
    ).toEqual({ accepted: false, reason: 'process-actor-busy' });
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's3',
          processId: 'mill',
          actorId: 'b',
          stationId: 'station',
          siteSlot: 1,
          toolBatchIds: ['tool-3'],
        },
        100,
      ).accepted,
    ).toBe(true);
  });

  test('tool wear is consumed per session and exhaustion blocks further use until repair', () => {
    const f = fixture();
    f.addDurable('tool-1', 1);
    f.addPerishable('grain-1', 20, 0, 9_000);
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's1',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        0,
      ).accepted,
    ).toBe(true);
    expect(f.state.durableBatches['tool-1']?.durability).toBe(0);
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's2',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        500,
      ),
    ).toEqual({ accepted: false, reason: 'process-tool-exhausted:millstone' });

    const repaired = f.run(
      {
        type: 'start-process',
        sessionId: 'repair-1',
        processId: 'repair',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 1,
        targetBatchId: 'tool-1',
      },
      600,
    );
    expect(repaired.accepted).toBe(true);
    f.run({ type: 'complete-process', sessionId: 'repair-1', at: 900 }, 900);
    expect(f.state.durableBatches['tool-1']?.durability).toBe(2);
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's3',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        1_000,
      ).accepted,
    ).toBe(true);
  });

  test('interruption returns held inputs and releases station, worker and tool occupancy', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addPerishable('grain-1', 8, 0, 9_000);
    f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
    );
    expect(f.inventory.a).toEqual({ grain: 6 });
    const interrupted = f.run({ type: 'interrupt-process', sessionId: 's1', reason: 'left' }, 200);
    expect(interrupted.accepted).toBe(true);
    expect(f.state.sessions.s1?.status).toBe('interrupted');
    expect(f.inventory.a).toEqual({ grain: 8 });
    expect(f.state.durableBatches['tool-1']?.durability).toBe(2);
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's2',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        200,
      ).accepted,
    ).toBe(true);
  });

  test('a lien blocks using a pledged tool', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.pledged.add('tool-1');
    const decision = f.run(
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
    );
    expect(decision).toEqual({ accepted: false, reason: 'process-tool-pledged:tool-1' });
  });

  test('a lien also protects a pledged inventory batch from consumption', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addPerishable('grain-lien', 2, 0, 9_000);
    f.pledged.add('grain-lien');
    expect(
      f.run(
        {
          type: 'start-process',
          sessionId: 's1',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        0,
      ),
    ).toEqual({ accepted: false, reason: 'process-input-pledged:grain-lien' });
    expect(
      f.run(
        {
          type: 'consume-perishable',
          ownerId: 'a',
          commodity: 'grain',
          quantity: 1,
          at: 0,
        },
        0,
      ),
    ).toEqual({ accepted: false, reason: 'process-input-pledged:grain-lien' });
  });

  test('one advance and segmented advances emit byte-identical facts', () => {
    const play = () => {
      const f = fixture();
      f.addDurable('tool-1', 3);
      f.addPerishable('grain-1', 8, 0, 9_000);
      f.run(
        {
          type: 'start-process',
          sessionId: 's1',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        0,
      );
      return f;
    };
    const one = play();
    const oneShot: ProcessV2Event[] = [];
    const single = one.run({ type: 'advance-processes', at: 2_100 }, 2_100);
    expect(single.accepted).toBe(true);
    if (single.accepted) oneShot.push(...single.events);
    const segmented = play();
    const split: ProcessV2Event[] = [];
    for (const at of [400, 900, 2_100]) {
      const decision = segmented.run({ type: 'advance-processes', at }, at);
      expect(decision.accepted).toBe(true);
      if (decision.accepted) split.push(...decision.events);
    }
    expect(JSON.stringify(oneShot)).toBe(JSON.stringify(split));
  });

  test('spoilage is settled at the daily checkpoint and enters the byproduct ledger', () => {
    const f = fixture();
    f.addPerishable('grain-old', 2, 0, 1_000);
    f.addPerishable('grain-new', 3, 0, 20_000);
    const checkpoint = f.run({ type: 'check-perishables', at: 10_000 }, 10_000);
    expect(checkpoint.accepted).toBe(true);
    expect(f.state.perishableBatches['grain-old']).toBeUndefined();
    expect(f.state.byproductLedger['spoiled:grain-old:1000']).toMatchObject({
      commodity: 'grain',
      quantity: 2,
      at: 1_000,
    });
    expect(f.inventory.a?.grain).toBe(6);
    assertProcessV2Conservation({
      opening: { grain: 8 },
      produced: {},
      imported: {},
      closing: { grain: 6 },
      consumed: {},
      exported: {},
      spoiled: { grain: 2 },
    });
  });

  test('a touch spoils only that commodity and consumes FIFO', () => {
    const f = fixture();
    f.addPerishable('grain-old', 2, 0, 100);
    f.addPerishable('grain-mid', 2, 50, 9_000);
    f.addPerishable('grain-new', 2, 200, 9_000);
    f.addPerishable('other-old', 5, 0, 100, 'other');
    const touch = f.run(
      { type: 'consume-perishable', ownerId: 'a', commodity: 'grain', quantity: 3, at: 1_000 },
      1_000,
    );
    expect(touch.accepted).toBe(true);
    expect(f.state.perishableBatches['grain-old']).toBeUndefined();
    expect(f.state.perishableBatches['other-old']?.quantity).toBe(5);
    expect(f.state.perishableBatches['grain-mid']).toBeUndefined();
    expect(f.state.perishableBatches['grain-new']?.quantity).toBe(1);
    expect(f.inventory.a?.grain).toBe(3);
  });

  test('a legacy recipe normalizes into a runnable general-labor process', () => {
    const legacy = normalizeProcessRecipeV2({
      id: 'legacy',
      version: 'resident-processing-v1',
      inputs: { grain: 1 },
      outputs: { flour: 1 },
      workMs: 400,
      energyCost: 0,
      satietyCost: 0,
      minResidentialTier: 1,
    });
    let state = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy: {
        ...policy,
        recipes: { version: 'production-process-v2', recipes: [legacy] },
      },
    });
    const ports: ProcessV2Ports = {
      inventoryOf: () => ({ grain: 1 }),
      present: () => true,
      skillTier: () => 'general',
      toolInPlace: () => true,
    };
    const started = decideProcessV2(
      state,
      {
        type: 'start-process',
        sessionId: 'legacy-1',
        processId: 'legacy',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
      ports,
    );
    expect(started.accepted).toBe(true);
    if (!started.accepted) throw new Error(started.reason);
    for (const event of started.events) state = applyProcessV2Event(state, event);
    const completed = decideProcessV2(
      state,
      { type: 'complete-process', sessionId: 'legacy-1', at: 400 },
      400,
      ports,
    );
    expect(completed.accepted).toBe(true);
  });

  test('the old material state is unchanged until the feature is explicitly enabled', () => {
    const legacy = emptyMaterialsState(
      createMaterialsPolicy([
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
    );
    expect(Object.keys(legacy).sort()).toEqual(['policy', 'productions', 'receipts', 'stocks']);
    expect(legacy.processV2).toBeUndefined();
    expect(isProcessV2Event({ type: 'MaterialStockChanged' })).toBe(false);
    const enabled = applyMaterialEvent(legacy, {
      type: 'MaterialProcessV2Enabled',
      policy,
    });
    expect(enabled.processV2?.policy.version).toBe('production-process-v2');
    expect(legacy.processV2).toBeUndefined();
  });

  test('random process sequences keep every commodity balanced', () => {
    const f = fixture();
    f.addDurable('tool-1', 20, 20);
    f.addPerishable('grain-1', 1_000, 0, 10_000_000);
    f.setInventory({ a: { grain: 1_000 }, b: {} });
    const opening: Inventory = { grain: 1_000 };
    let seed = 7;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    let session = 0;
    for (let step = 0; step < 120; step += 1) {
      const at = step * 300;
      const active = Object.values(f.state.sessions).filter((value) => value.status === 'active');
      if (active.length === 0) {
        const decision = f.run(
          {
            type: 'start-process',
            sessionId: `r${session++}`,
            processId: 'fine',
            actorId: 'a',
            stationId: 'station',
            siteSlot: 0,
          },
          at,
        );
        expect(decision.accepted).toBe(true);
      } else if (next() < 0.5) {
        const target = active[0]!;
        f.run(
          { type: 'complete-process', sessionId: target.sessionId, at: target.endsAt },
          target.endsAt,
        );
      } else {
        f.run({ type: 'interrupt-process', sessionId: active[0]!.sessionId }, at);
      }
    }
    for (const sessionRecord of Object.values(f.state.sessions))
      if (sessionRecord.status === 'active')
        f.run(
          {
            type: 'complete-process',
            sessionId: sessionRecord.sessionId,
            at: sessionRecord.endsAt,
          },
          sessionRecord.endsAt,
        );
    const produced: Record<string, number> = {};
    const consumed: Record<string, number> = {};
    const spoiled: Record<string, number> = {};
    for (const sessionRecord of Object.values(f.state.sessions))
      if (sessionRecord.status === 'completed') {
        for (const [commodity, quantity] of Object.entries(sessionRecord.outputs ?? {}))
          produced[commodity] = (produced[commodity] ?? 0) + quantity;
        for (const [commodity, quantity] of Object.entries(
          recipes.recipes.find((recipe) => recipe.id === sessionRecord.processId)?.inputs ?? {},
        ))
          consumed[commodity] = (consumed[commodity] ?? 0) + quantity;
      }
    for (const entry of Object.values(f.state.byproductLedger))
      if (entry.entryId.startsWith('spoiled:'))
        spoiled[entry.commodity] = (spoiled[entry.commodity] ?? 0) + entry.quantity;
    assertProcessV2Conservation({
      opening,
      produced,
      imported: {},
      closing: f.inventory.a ?? {},
      consumed,
      exported: {},
      spoiled,
    });
    for (const value of Object.values(f.inventory.a ?? {})) expect(value).toBeGreaterThanOrEqual(0);
  });
});

describe('production-process-v2 rejections and policy bounds', () => {
  test('the policy validator refuses bad bounds and catalogs', () => {
    expect(() => assertProcessV2Policy({ ...policy, maxOpenSessions: 0 })).toThrow(
      'invalid-process-v2-policy:max-open-sessions',
    );
    expect(() => assertProcessV2Policy({ ...policy, spoilageCheckpointMs: 0 })).toThrow(
      'invalid-process-v2-policy:spoilage-checkpoint',
    );
    expect(() => assertProcessV2Policy({ ...policy, version: 'other' as never })).toThrow(
      'invalid-process-v2-policy:version',
    );
    expect(() =>
      assertProcessV2Policy({ ...policy, recipes: { version: 'other' as never, recipes: [] } }),
    ).toThrow('invalid-process-catalog:version:other');
    expect(minimumSkillTier(recipes.recipes[0]!)).toBe('general');
    expect(isProcessV2Event({ type: 'ProcessSessionStarted' })).toBe(true);
    expect(isProcessV2Event({ type: 'ProcessCheckpointReached' })).toBe(true);
    expect(isProcessV2Event({ type: 'MaterialStockChanged' })).toBe(false);
  });

  test('every command fails closed before the feature is enabled', () => {
    const ports = fixture().ports;
    for (const command of [
      {
        type: 'start-process' as const,
        sessionId: 's',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      { type: 'interrupt-process' as const, sessionId: 's' },
      { type: 'complete-process' as const, sessionId: 's', at: 0 },
      { type: 'advance-processes' as const, at: 0 },
      { type: 'check-perishables' as const, at: 0 },
      { type: 'consume-perishable' as const, ownerId: 'a', commodity: 'grain', quantity: 1, at: 0 },
      { type: 'restore-durable-batch' as const, batchId: 't', amount: 1, at: 0 },
      {
        type: 'add-durable-batch' as const,
        batch: {
          batchId: 't',
          commodity: 'tool',
          quantity: 1,
          durability: 1,
          durabilityMax: 1,
          acquiredAt: 0,
          ownerId: 'a',
        },
      },
      {
        type: 'add-perishable-batch' as const,
        batch: { batchId: 'p', commodity: 'grain', quantity: 1, producedAt: 0, ownerId: 'a' },
      },
    ])
      expect(decideProcessV2(undefined, command, 0, ports)).toEqual({
        accepted: false,
        reason: 'process-not-enabled',
      });
  });

  test('start rejects identity, time, limit, station and tool faults', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addDurable('tool-2', 3, 3, 'b');
    f.addPerishable('grain-1', 10, 0, 9_000);
    const start = (patch: Record<string, unknown>, ports = f.ports) =>
      decideProcessV2(
        f.state,
        {
          type: 'start-process',
          sessionId: 's1',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
          ...patch,
        } as never,
        0,
        ports,
      );
    expect(start({ sessionId: '' })).toEqual({
      accepted: false,
      reason: 'process-invalid-session-or-process',
    });
    expect(start({}, { ...f.ports })).not.toEqual({
      accepted: false,
      reason: 'process-invalid-session-or-process',
    });
    expect(
      decideProcessV2(
        f.state,
        {
          type: 'start-process',
          sessionId: 's1',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        Number.NaN,
        f.ports,
      ),
    ).toEqual({
      accepted: false,
      reason: 'process-invalid-time',
    });
    expect(start({ processId: 'missing' })).toEqual({
      accepted: false,
      reason: 'process-recipe-unknown',
    });
    expect(start({ actorId: 'z' })).toEqual({
      accepted: false,
      reason: 'process-skill-tier-unknown',
    });
    expect(start({ siteSlot: -1 })).toEqual({
      accepted: false,
      reason: 'process-site-slot-invalid',
    });
    expect(start({}, { ...f.ports, present: () => false })).toEqual({
      accepted: false,
      reason: 'process-worker-not-present',
    });
    expect(start({}, { ...f.ports, stationSlots: () => 0 })).toEqual({
      accepted: false,
      reason: 'process-station-capacity-insufficient',
    });
    expect(start({ toolBatchIds: ['tool-1', 'tool-1'] })).toEqual({
      accepted: false,
      reason: 'process-tool-selection-invalid',
    });
    expect(start({ toolBatchIds: ['missing'] })).toEqual({
      accepted: false,
      reason: 'process-tool-unknown:missing',
    });
    expect(start({ toolBatchIds: ['tool-2'] })).toEqual({
      accepted: false,
      reason: 'process-tool-not-in-place:tool-2',
    });
    expect(start({ processId: 'fine', toolBatchIds: ['tool-1'] })).toEqual({
      accepted: false,
      reason: 'process-tool-selection-mismatch',
    });
    expect(start({ processId: 'repair' })).toEqual({
      accepted: false,
      reason: 'process-repair-target-required',
    });
    expect(start({ processId: 'repair', targetBatchId: 'tool-2' })).toEqual({
      accepted: false,
      reason: 'process-repair-target-invalid',
    });
    const limited = { ...f.state, policy: { ...f.state.policy, maxOpenSessions: 1 } };
    const first = decideProcessV2(
      limited,
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
      f.ports,
    );
    expect(first.accepted).toBe(true);
    if (!first.accepted) throw new Error(first.reason);
    const after = applyProcessV2Event(limited, first.events[first.events.length - 1]!);
    expect(
      decideProcessV2(
        after,
        {
          type: 'start-process',
          sessionId: 's2',
          processId: 'mill',
          actorId: 'a',
          stationId: 'station',
          siteSlot: 0,
        },
        1_000,
        f.ports,
      ),
    ).toEqual({
      accepted: false,
      reason: 'process-session-limit',
    });
  });

  test('batch, repair, checkpoint and completion commands reject impossible facts', () => {
    const f = fixture();
    f.addDurable('tool-1', 3);
    f.addPerishable('grain-1', 5, 0, 9_000);
    const addDurable = (patch: Record<string, unknown>) =>
      decideProcessV2(
        f.state,
        {
          type: 'add-durable-batch',
          batch: {
            batchId: 'tool-1',
            commodity: 'tool',
            quantity: 1,
            durability: 1,
            durabilityMax: 2,
            acquiredAt: 0,
            ownerId: 'a',
            stationId: 'station',
            ...patch,
          },
        } as never,
        0,
        f.ports,
      );
    expect(addDurable({})).toEqual({ accepted: false, reason: 'process-durable-batch-exists' });
    expect(addDurable({ batchId: 'tool-x', ownerId: '' })).toEqual({
      accepted: false,
      reason: 'process-durable-batch-owner',
    });
    expect(addDurable({ batchId: 'tool-x', stationId: '' })).toEqual({
      accepted: false,
      reason: 'process-durable-batch-station',
    });
    const addPerishable = (patch: Record<string, unknown>) =>
      decideProcessV2(
        f.state,
        {
          type: 'add-perishable-batch',
          batch: {
            batchId: 'grain-1',
            commodity: 'grain',
            quantity: 1,
            producedAt: 0,
            ownerId: 'a',
            ...patch,
          },
        } as never,
        0,
        f.ports,
      );
    expect(addPerishable({})).toEqual({
      accepted: false,
      reason: 'process-perishable-batch-exists',
    });
    expect(addPerishable({ batchId: 'grain-x', ownerId: '' })).toEqual({
      accepted: false,
      reason: 'process-perishable-batch-owner',
    });
    expect(
      decideProcessV2(
        f.state,
        { type: 'restore-durable-batch', batchId: 'missing', amount: 1, at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-durable-batch-unknown' });
    expect(
      decideProcessV2(
        f.state,
        { type: 'restore-durable-batch', batchId: 'tool-1', amount: 0, at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-restore-invalid' });
    expect(
      decideProcessV2(
        f.state,
        { type: 'restore-durable-batch', batchId: 'tool-1', amount: 5, at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-restore-exceeds-maximum' });
    expect(
      decideProcessV2(
        f.state,
        { type: 'consume-perishable', ownerId: 'a', commodity: 'grain', quantity: 0, at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-consumption-invalid' });
    expect(
      decideProcessV2(
        f.state,
        {
          type: 'consume-perishable',
          ownerId: 'a',
          commodity: 'grain',
          quantity: 1,
          at: Number.NaN,
        },
        Number.NaN,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-consumption-invalid' });
    expect(
      decideProcessV2(
        f.state,
        { type: 'consume-perishable', ownerId: 'a', commodity: 'grain', quantity: 50, at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-perishable-insufficient' });
    expect(
      decideProcessV2(f.state, { type: 'check-perishables', at: Number.NaN }, Number.NaN, f.ports),
    ).toEqual({ accepted: false, reason: 'process-invalid-time' });
    expect(decideProcessV2(f.state, { type: 'check-perishables', at: 0 }, 0, f.ports)).toEqual({
      accepted: false,
      reason: 'process-no-checkpoint-due',
    });
    expect(
      decideProcessV2(f.state, { type: 'advance-processes', at: Number.NaN }, Number.NaN, f.ports),
    ).toEqual({ accepted: false, reason: 'process-invalid-time' });
    expect(
      decideProcessV2(
        f.state,
        { type: 'complete-process', sessionId: 'missing', at: 0 },
        0,
        f.ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-session-not-active' });
    expect(
      decideProcessV2(f.state, { type: 'interrupt-process', sessionId: 'missing' }, 0, f.ports),
    ).toEqual({ accepted: false, reason: 'process-session-not-active' });

    const started = decideProcessV2(
      f.state,
      {
        type: 'start-process',
        sessionId: 's1',
        processId: 'mill',
        actorId: 'a',
        stationId: 'station',
        siteSlot: 0,
      },
      0,
      f.ports,
    );
    expect(started.accepted).toBe(true);
    if (!started.accepted) throw new Error(started.reason);
    const active = started.events.reduce(applyProcessV2Event, f.state);
    expect(
      decideProcessV2(active, { type: 'complete-process', sessionId: 's1', at: 100 }, 100, f.ports),
    ).toEqual({ accepted: false, reason: 'process-session-not-due' });
    expect(
      decideProcessV2(active, { type: 'interrupt-process', sessionId: 's1' }, 600, f.ports),
    ).toEqual({ accepted: false, reason: 'process-interrupt-time-invalid' });
    expect(
      decideProcessV2(active, { type: 'interrupt-process', sessionId: 's1' }, -1, f.ports),
    ).toEqual({ accepted: false, reason: 'process-interrupt-time-invalid' });
  });
});

describe('batch and conservation edge cases', () => {
  test('a batch without an expiry never spoils at a checkpoint', () => {
    const f = fixture();
    f.addPerishable('grain-stable', 4, 0);
    f.addPerishable('grain-short', 1, 0, 1_000);
    f.run({ type: 'check-perishables', at: 10_000 }, 10_000);
    expect(f.state.perishableBatches['grain-stable']?.quantity).toBe(4);
    expect(f.state.perishableBatches['grain-short']).toBeUndefined();
  });

  test('conservation refuses an unexplained disappearance', () => {
    expect(() =>
      assertProcessV2Conservation({
        opening: { grain: 2 },
        produced: {},
        imported: {},
        closing: { grain: 1 },
        consumed: {},
        exported: {},
        spoiled: {},
      }),
    ).toThrow('process-v2-conservation-violated:grain');
  });
});
