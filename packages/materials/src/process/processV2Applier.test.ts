import { describe, expect, test } from 'vitest';
import {
  applyProcessV2Event,
  type ProcessSessionRecord,
  type ProcessV2Event,
  type ProcessV2Policy,
  type ProcessV2State,
} from '../index';

const policy: ProcessV2Policy = {
  version: 'production-process-v2',
  recipes: {
    version: 'production-process-v2',
    recipes: [
      {
        version: 'production-process-v2',
        id: 'p1',
        inputs: { a: 1 },
        outputs: { b: 1 },
        byproducts: { c: 1 },
        skillRequirements: [{ tier: 'general', workMs: 100 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 100 },
        tools: [{ commodity: 'tool', wearPerSession: 1 }],
        industryTag: 'tag',
      },
    ],
  },
  maxOpenSessions: 10,
  spoilageCheckpointMs: 1_000,
};

const baseSession: ProcessSessionRecord = {
  sessionId: 's1',
  processId: 'p1',
  actorId: 'a',
  stationId: 'station',
  siteSlot: 0,
  slots: 1,
  startedAt: 0,
  endsAt: 100,
  workMs: 100,
  skillTier: 'general',
  toolBatchIds: ['tool-1'],
  inputsHeld: { a: 1 },
  status: 'active',
  wearByBatch: { 'tool-1': 1 },
};

const enabled = (): ProcessV2State =>
  applyProcessV2Event(undefined, { type: 'MaterialProcessV2Enabled', policy });

function seeded(): ProcessV2State {
  let state = enabled();
  state = applyProcessV2Event(state, {
    type: 'DurableBatchAdded',
    batch: {
      batchId: 'tool-1',
      commodity: 'tool',
      quantity: 1,
      durability: 2,
      durabilityMax: 3,
      acquiredAt: 0,
      ownerId: 'a',
      stationId: 'station',
    },
  });
  state = applyProcessV2Event(state, {
    type: 'PerishableBatchAdded',
    batch: {
      batchId: 'grain-1',
      commodity: 'grain',
      quantity: 5,
      producedAt: 0,
      expiresAt: 1_000,
      ownerId: 'a',
    },
  });
  return state;
}

const throws = (state: ProcessV2State | undefined, event: ProcessV2Event, reason: string) =>
  expect(() => applyProcessV2Event(state, event)).toThrow(`invalid-process-v2-event:${reason}`);

describe('production-process-v2 applier rejects tampered and impossible facts', () => {
  test('enabling twice and applying facts before enabling fail closed', () => {
    throws(enabled(), { type: 'MaterialProcessV2Enabled', policy }, 'already-enabled');
    throws(undefined, { type: 'ProcessSessionStarted', session: baseSession }, 'not-enabled');
  });

  test('started sessions must be complete, timed, identified and non-overlapping', () => {
    const state = seeded();
    const started = (patch: Partial<ProcessSessionRecord>): ProcessV2Event => ({
      type: 'ProcessSessionStarted',
      session: { ...baseSession, ...patch },
    });
    throws(state, started({ status: 'completed' }), 'started-status');
    throws(state, started({ startedAt: Number.NaN }), 'session-time');
    throws(state, started({ endsAt: 99 }), 'session-end');
    throws(state, started({ siteSlot: -1 }), 'site-slot');
    throws(state, started({ slots: 0 }), 'slots');
    throws(state, started({ actorId: '' }), 'session-identity');
    throws(state, started({ toolBatchIds: ['tool-1', 'tool-1'] }), 'tool-duplicate');
    throws(state, started({ toolBatchIds: ['missing'] }), 'tool-unknown:missing');
    throws(state, started({ processId: 'missing' }), 'recipe-unknown');
    throws(state, started({ workMs: 50, endsAt: 50 }), 'session-skill-work');
    throws(state, started({ slots: 2 }), 'session-slots');
    throws(state, started({ inputsHeld: { a: 2 } }), 'session-inputs');
    const active = applyProcessV2Event(state, started({}));
    throws(active, started({ sessionId: 's1' }), 'duplicate-session');
    throws(active, started({ sessionId: 's2' }), 'actor-busy');
    throws(
      active,
      started({ sessionId: 's3', actorId: 'b', toolBatchIds: ['tool-1'] }),
      'station-slot-taken',
    );
    throws(
      active,
      started({ sessionId: 's4', actorId: 'b', siteSlot: 1, toolBatchIds: ['tool-1'] }),
      'tool-busy',
    );
  });

  test('completed sessions must still be active and match the recipe exactly', () => {
    const state = seeded();
    const started = applyProcessV2Event(state, {
      type: 'ProcessSessionStarted',
      session: baseSession,
    });
    const completed = (patch: Partial<ProcessSessionRecord>): ProcessV2Event => ({
      type: 'ProcessSessionCompleted',
      session: {
        ...baseSession,
        status: 'completed',
        completedAt: 100,
        outputs: { b: 1 },
        byproducts: { c: 1 },
        ...patch,
      },
    });
    throws(state, completed({}), 'completed-not-active');
    throws(started, completed({ status: 'active' }), 'completed-status');
    throws(started, completed({ completedAt: Number.NaN }), 'completed-time');
    throws(started, completed({ completedAt: 99 }), 'completed-early');
    throws(started, completed({ actorId: 'b' }), 'completed-changed-session');
    throws(
      {
        ...started,
        policy: { ...started.policy, recipes: { ...started.policy.recipes, recipes: [] } },
      },
      completed({}),
      'recipe-unknown',
    );
    throws(started, completed({ outputs: { b: 2 } }), 'completed-outputs');
    throws(started, completed({ byproducts: { c: 2 } }), 'completed-byproducts');
    const withLedger = {
      ...started,
      byproductLedger: {
        's1:c': { entryId: 's1:c', commodity: 'c', quantity: 1, at: 100 },
      },
    };
    throws(withLedger, completed({}), 'duplicate-byproduct:s1:c');
  });

  test('interruptions must still be active and keep the session base', () => {
    const state = seeded();
    const interrupt = (patch: Partial<ProcessSessionRecord>): ProcessV2Event => ({
      type: 'ProcessSessionInterrupted',
      session: { ...baseSession, status: 'interrupted', completedAt: 50, ...patch },
    });
    throws(state, interrupt({}), 'interrupted-not-active');
    const active = applyProcessV2Event(state, {
      type: 'ProcessSessionStarted',
      session: baseSession,
    });
    throws(active, interrupt({ status: 'active' }), 'interrupted-status');
    throws(active, interrupt({ completedAt: Number.NaN }), 'interrupted-time');
    throws(active, interrupt({ completedAt: -1 }), 'interrupted-time');
    throws(active, interrupt({ completedAt: 500 }), 'interrupted-time');
    throws(active, interrupt({ actorId: 'b' }), 'interrupted-changed-session');
  });

  test('durable batch facts are bounded and unique', () => {
    const state = seeded();
    throws(
      state,
      {
        type: 'DurableBatchAdded',
        batch: {
          batchId: 'tool-1',
          commodity: 'tool',
          quantity: 1,
          durability: 2,
          durabilityMax: 3,
          acquiredAt: 0,
          ownerId: 'a',
        },
      },
      'duplicate-durable',
    );
    expect(() =>
      applyProcessV2Event(state, {
        type: 'DurableBatchAdded',
        batch: {
          batchId: 'tool-2',
          commodity: 'tool',
          quantity: 1,
          durability: 4,
          durabilityMax: 3,
          acquiredAt: 0,
          ownerId: 'a',
        },
      }),
    ).toThrow('invalid-durable-batch:durability');
    throws(
      state,
      {
        type: 'DurableBatchAdded',
        batch: {
          batchId: 'tool-3',
          commodity: 'tool',
          quantity: 1,
          durability: 1,
          durabilityMax: 3,
          acquiredAt: 0,
          ownerId: '',
        },
      },
      'durable-owner',
    );
    throws(
      state,
      { type: 'DurableBatchWorn', batchId: 'missing', wear: 1, durability: 0, at: 0 },
      'worn-unknown',
    );
    throws(
      state,
      { type: 'DurableBatchWorn', batchId: 'tool-1', wear: 0, durability: 2, at: 0 },
      'wear',
    );
    throws(
      state,
      { type: 'DurableBatchWorn', batchId: 'tool-1', wear: 1, durability: 2, at: 0 },
      'wear-amount',
    );
    throws(
      state,
      { type: 'DurableBatchWorn', batchId: 'tool-1', wear: 1, durability: -1, at: 0 },
      'wear-amount',
    );
    throws(
      state,
      { type: 'DurableBatchRestored', batchId: 'missing', restored: 1, durability: 2, at: 0 },
      'restored-unknown',
    );
    throws(
      state,
      { type: 'DurableBatchRestored', batchId: 'tool-1', restored: 0, durability: 2, at: 0 },
      'restore',
    );
    throws(
      state,
      { type: 'DurableBatchRestored', batchId: 'tool-1', restored: 1, durability: 4, at: 0 },
      'restore-amount',
    );
    throws(
      state,
      { type: 'DurableBatchRestored', batchId: 'tool-1', restored: 2, durability: 4, at: 0 },
      'restore-amount',
    );
  });

  test('perishable batch facts are bounded, FIFO-safe and ledgered once', () => {
    const state = seeded();
    throws(
      state,
      {
        type: 'PerishableBatchAdded',
        batch: {
          batchId: 'grain-1',
          commodity: 'grain',
          quantity: 1,
          producedAt: 0,
          ownerId: 'a',
        },
      },
      'duplicate-perishable',
    );
    expect(() =>
      applyProcessV2Event(state, {
        type: 'PerishableBatchAdded',
        batch: {
          batchId: 'grain-2',
          commodity: 'grain',
          quantity: 1,
          producedAt: 10,
          expiresAt: 5,
          ownerId: 'a',
        },
      }),
    ).toThrow('invalid-perishable-batch:expires-before-produced');
    throws(
      state,
      {
        type: 'PerishableBatchAdded',
        batch: {
          batchId: 'grain-3',
          commodity: 'grain',
          quantity: 1,
          producedAt: 0,
          ownerId: '',
        },
      },
      'perishable-owner',
    );
    throws(
      state,
      {
        type: 'PerishableBatchConsumed',
        batchId: 'missing',
        commodity: 'grain',
        quantity: 1,
        at: 0,
        ownerId: 'a',
        inventoryDelta: false,
      },
      'consumed-unknown',
    );
    throws(
      state,
      {
        type: 'PerishableBatchConsumed',
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 0,
        at: 0,
        ownerId: 'a',
        inventoryDelta: false,
      },
      'consumed-amount',
    );
    throws(
      state,
      {
        type: 'PerishableBatchConsumed',
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 6,
        at: 0,
        ownerId: 'a',
        inventoryDelta: false,
      },
      'consumed-amount',
    );
    throws(
      state,
      {
        type: 'PerishableBatchConsumed',
        batchId: 'grain-1',
        commodity: 'other',
        quantity: 1,
        at: 0,
        ownerId: 'a',
        inventoryDelta: false,
      },
      'consumed-amount',
    );
    throws(
      state,
      {
        type: 'PerishableBatchConsumed',
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 1,
        at: Number.NaN,
        ownerId: 'a',
        inventoryDelta: false,
      },
      'consumed-amount',
    );
    const partial = applyProcessV2Event(state, {
      type: 'PerishableBatchConsumed',
      batchId: 'grain-1',
      commodity: 'grain',
      quantity: 2,
      at: 0,
      ownerId: 'a',
      inventoryDelta: false,
    });
    expect(partial.perishableBatches['grain-1']?.quantity).toBe(3);

    throws(
      state,
      {
        type: 'BatchSpoiled',
        batchId: 'missing',
        commodity: 'grain',
        quantity: 1,
        at: 0,
        ownerId: 'a',
      },
      'spoiled-unknown',
    );
    throws(
      state,
      {
        type: 'BatchSpoiled',
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 0,
        at: 0,
        ownerId: 'a',
      },
      'spoiled-amount',
    );
    throws(
      state,
      {
        type: 'BatchSpoiled',
        batchId: 'grain-1',
        commodity: 'other',
        quantity: 1,
        at: 0,
        ownerId: 'a',
      },
      'spoiled-amount',
    );
    const partialSpoil = applyProcessV2Event(state, {
      type: 'BatchSpoiled',
      batchId: 'grain-1',
      commodity: 'grain',
      quantity: 2,
      at: 10,
      ownerId: 'a',
    });
    expect(partialSpoil.perishableBatches['grain-1']?.quantity).toBe(3);
    throws(
      partialSpoil,
      {
        type: 'BatchSpoiled',
        batchId: 'grain-1',
        commodity: 'grain',
        quantity: 1,
        at: 10,
        ownerId: 'a',
      },
      'duplicate-spoilage-ledger',
    );
  });

  test('a checkpoint advances monotonically', () => {
    const state = seeded();
    throws(state, { type: 'ProcessCheckpointReached', at: Number.NaN }, 'checkpoint-time');
    throws(state, { type: 'ProcessCheckpointReached', at: 0 }, 'checkpoint-time');
    const next = applyProcessV2Event(state, { type: 'ProcessCheckpointReached', at: 1_000 });
    expect(next.lastCheckpointAt).toBe(1_000);
    throws(next, { type: 'ProcessCheckpointReached', at: 1_000 }, 'checkpoint-time');
  });
});
