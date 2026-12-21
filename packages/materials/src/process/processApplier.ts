/**
 * The `production-process-v2` applier (W1 Track A). It validates recorded facts and rebuilds state;
 * it never decides whether a session should have started, completed or spoiled. That decision is
 * already in the event (AGENTS.md §2). Object key order is canonical so a re-serialized journal
 * applies identically.
 */
import { assertByproductLedgerEntry, assertDurableBatch, assertPerishableBatch } from '../process';
import {
  activeSessions,
  assertProcessPolicy,
  intervalOverlaps,
  lanesOverlap,
  positiveAmount,
  processRecipeOf,
  resolveSkillRequirement,
  safeTime,
  validName,
  type ProcessSessionRecord,
  type ProcessEvent,
  type ProcessState,
} from './processModel';

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : item,
  );

const sameBase = (a: ProcessSessionRecord, b: ProcessSessionRecord): boolean =>
  canonical({
    sessionId: a.sessionId,
    processId: a.processId,
    actorId: a.actorId,
    stationId: a.stationId,
    siteSlot: a.siteSlot,
    slots: a.slots,
    startedAt: a.startedAt,
    endsAt: a.endsAt,
    workMs: a.workMs,
    skillTier: a.skillTier,
    toolBatchIds: a.toolBatchIds,
    targetBatchId: a.targetBatchId,
    inputsHeld: a.inputsHeld,
  }) ===
  canonical({
    sessionId: b.sessionId,
    processId: b.processId,
    actorId: b.actorId,
    stationId: b.stationId,
    siteSlot: b.siteSlot,
    slots: b.slots,
    startedAt: b.startedAt,
    endsAt: b.endsAt,
    workMs: b.workMs,
    skillTier: b.skillTier,
    toolBatchIds: b.toolBatchIds,
    targetBatchId: b.targetBatchId,
    inputsHeld: b.inputsHeld,
  });

function invalid(detail: string): never {
  throw new Error(`invalid-process-v2-event:${detail}`);
}

const conflict = (
  state: ProcessState,
  session: ProcessSessionRecord,
  exclude?: string,
): string | undefined => {
  for (const active of activeSessions(state)) {
    if (active.sessionId === exclude || active.sessionId === session.sessionId) continue;
    if (
      !intervalOverlaps(
        { from: active.startedAt, to: active.endsAt },
        { from: session.startedAt, to: session.endsAt },
      )
    )
      continue;
    if (active.actorId === session.actorId) return 'actor-busy';
    if (
      active.stationId === session.stationId &&
      lanesOverlap(active.siteSlot, active.slots, session.siteSlot, session.slots)
    )
      return 'station-slot-taken';
    if (active.toolBatchIds.some((id) => session.toolBatchIds.includes(id))) return 'tool-busy';
  }
  return undefined;
};

function validateStarted(state: ProcessState, session: ProcessSessionRecord): void {
  if (session.status !== 'active') invalid('started-status');
  if (state.sessions[session.sessionId] !== undefined) invalid('duplicate-session');
  if (!safeTime(session.startedAt) || !safeTime(session.workMs) || session.workMs < 1)
    invalid('session-time');
  if (session.endsAt !== session.startedAt + session.workMs) invalid('session-end');
  if (!Number.isSafeInteger(session.siteSlot) || session.siteSlot < 0) invalid('site-slot');
  if (!Number.isSafeInteger(session.slots) || session.slots < 1) invalid('slots');
  if (!Number.isSafeInteger(session.siteSlot + session.slots)) invalid('site-slot-range');
  if (!validName(session.actorId) || !validName(session.stationId)) invalid('session-identity');
  if (new Set(session.toolBatchIds).size !== session.toolBatchIds.length) invalid('tool-duplicate');
  for (const batchId of session.toolBatchIds)
    if (state.durableBatches[batchId] === undefined) invalid(`tool-unknown:${batchId}`);
  const recipe = processRecipeOf(state.policy, session.processId);
  if (recipe === undefined) invalid('recipe-unknown');
  const requirement = resolveSkillRequirement(recipe, session.skillTier);
  if (requirement === undefined || requirement.workMs !== session.workMs)
    invalid('session-skill-work');
  if (recipe.siteCapacity.slots !== session.slots) invalid('session-slots');
  if (canonical(recipe.inputs) !== canonical(session.inputsHeld)) invalid('session-inputs');
  const busy = conflict(state, session);
  if (busy !== undefined) invalid(busy);
}

function validateCompleted(state: ProcessState, session: ProcessSessionRecord): void {
  const old = state.sessions[session.sessionId];
  if (old === undefined || old.status !== 'active') invalid('completed-not-active');
  if (session.status !== 'completed') invalid('completed-status');
  if (session.completedAt === undefined || !safeTime(session.completedAt))
    invalid('completed-time');
  if (session.completedAt < old.endsAt) invalid('completed-early');
  if (!sameBase(old, session)) invalid('completed-changed-session');
  const recipe = processRecipeOf(state.policy, session.processId);
  if (recipe === undefined) invalid('recipe-unknown');
  if (canonical(session.outputs ?? {}) !== canonical(recipe.outputs)) invalid('completed-outputs');
  if (canonical(session.byproducts ?? {}) !== canonical(recipe.byproducts))
    invalid('completed-byproducts');
}

function completeLedger(state: ProcessState, session: ProcessSessionRecord): ProcessState {
  const entries = { ...state.byproductLedger };
  for (const [commodity, quantity] of Object.entries(session.byproducts ?? {})) {
    const entryId = `${session.sessionId}:${commodity}`;
    if (entries[entryId] !== undefined) invalid(`duplicate-byproduct:${entryId}`);
    const entry = {
      entryId,
      commodity,
      quantity,
      at: session.completedAt ?? session.endsAt,
      processId: session.processId,
    };
    assertByproductLedgerEntry(entry);
    entries[entryId] = entry;
  }
  return { ...state, byproductLedger: entries };
}

/** Rebuilds the process-v2 state from one event; throws `invalid-process-v2-event:<detail>`. */
export function applyProcessEvent(
  state: ProcessState | undefined,
  event: ProcessEvent,
): ProcessState {
  if (event.type === 'MaterialProcessV2Enabled') {
    if (state !== undefined) invalid('already-enabled');
    assertProcessPolicy(event.policy);
    return {
      policy: event.policy,
      sessions: {},
      durableBatches: {},
      perishableBatches: {},
      byproductLedger: {},
      lastCheckpointAt: 0,
    };
  }
  if (state === undefined) invalid('not-enabled');
  switch (event.type) {
    case 'ProcessSessionStarted': {
      validateStarted(state, event.session);
      return {
        ...state,
        sessions: { ...state.sessions, [event.session.sessionId]: event.session },
      };
    }
    case 'ProcessSessionCompleted': {
      validateCompleted(state, event.session);
      const next = {
        ...state,
        sessions: { ...state.sessions, [event.session.sessionId]: event.session },
      };
      return completeLedger(next, event.session);
    }
    case 'ProcessSessionInterrupted': {
      const old = state.sessions[event.session.sessionId];
      if (old === undefined || old.status !== 'active') invalid('interrupted-not-active');
      if (event.session.status !== 'interrupted') invalid('interrupted-status');
      if (
        event.session.completedAt === undefined ||
        !safeTime(event.session.completedAt) ||
        event.session.completedAt < old.startedAt ||
        event.session.completedAt > old.endsAt
      )
        invalid('interrupted-time');
      if (!sameBase(old, event.session)) invalid('interrupted-changed-session');
      return {
        ...state,
        sessions: { ...state.sessions, [event.session.sessionId]: event.session },
      };
    }
    case 'DurableBatchAdded': {
      const batch = event.batch;
      if (state.durableBatches[batch.batchId] !== undefined) invalid('duplicate-durable');
      assertDurableBatch(batch);
      if (!validName(batch.ownerId)) invalid('durable-owner');
      return {
        ...state,
        durableBatches: { ...state.durableBatches, [batch.batchId]: batch },
      };
    }
    case 'DurableBatchWorn': {
      const batch = state.durableBatches[event.batchId];
      if (batch === undefined) invalid('worn-unknown');
      if (!positiveAmount(event.wear) || !safeTime(event.at)) invalid('wear');
      if (batch.durability - event.wear !== event.durability || event.durability < 0)
        invalid('wear-amount');
      return {
        ...state,
        durableBatches: {
          ...state.durableBatches,
          [event.batchId]: { ...batch, durability: event.durability },
        },
      };
    }
    case 'DurableBatchRestored': {
      const batch = state.durableBatches[event.batchId];
      if (batch === undefined) invalid('restored-unknown');
      if (!positiveAmount(event.restored) || !safeTime(event.at)) invalid('restore');
      if (
        batch.durability + event.restored !== event.durability ||
        event.durability > batch.durabilityMax
      )
        invalid('restore-amount');
      return {
        ...state,
        durableBatches: {
          ...state.durableBatches,
          [event.batchId]: { ...batch, durability: event.durability },
        },
      };
    }
    case 'PerishableBatchAdded': {
      const batch = event.batch;
      if (state.perishableBatches[batch.batchId] !== undefined) invalid('duplicate-perishable');
      assertPerishableBatch(batch);
      if (!validName(batch.ownerId)) invalid('perishable-owner');
      return {
        ...state,
        perishableBatches: { ...state.perishableBatches, [batch.batchId]: batch },
      };
    }
    case 'PerishableBatchConsumed': {
      const batch = state.perishableBatches[event.batchId];
      if (batch === undefined) invalid('consumed-unknown');
      if (
        !positiveAmount(event.quantity) ||
        event.quantity > batch.quantity ||
        event.commodity !== batch.commodity ||
        event.ownerId !== batch.ownerId ||
        !safeTime(event.at)
      )
        invalid('consumed-amount');
      const perishableBatches = { ...state.perishableBatches };
      if (event.quantity === batch.quantity) delete perishableBatches[event.batchId];
      else
        perishableBatches[event.batchId] = {
          ...batch,
          quantity: batch.quantity - event.quantity,
        };
      return { ...state, perishableBatches };
    }
    case 'BatchSpoiled': {
      const batch = state.perishableBatches[event.batchId];
      if (batch === undefined) invalid('spoiled-unknown');
      if (
        !positiveAmount(event.quantity) ||
        event.quantity > batch.quantity ||
        event.commodity !== batch.commodity ||
        event.ownerId !== batch.ownerId ||
        !safeTime(event.at)
      )
        invalid('spoiled-amount');
      const perishableBatches = { ...state.perishableBatches };
      if (event.quantity === batch.quantity) delete perishableBatches[event.batchId];
      else
        perishableBatches[event.batchId] = { ...batch, quantity: batch.quantity - event.quantity };
      const entryId = `spoiled:${event.batchId}:${event.at}`;
      if (state.byproductLedger[entryId] !== undefined) invalid('duplicate-spoilage-ledger');
      const entry = {
        entryId,
        commodity: event.commodity,
        quantity: event.quantity,
        at: event.at,
        ...(event.processId === undefined ? {} : { processId: event.processId }),
      };
      assertByproductLedgerEntry(entry);
      return {
        ...state,
        perishableBatches,
        byproductLedger: { ...state.byproductLedger, [entryId]: entry },
      };
    }
    case 'ProcessCheckpointReached': {
      if (!safeTime(event.at) || event.at <= state.lastCheckpointAt) invalid('checkpoint-time');
      return { ...state, lastCheckpointAt: event.at };
    }
  }
}

// Compile-bridge alias for Track D2
export const applyProcessV2Event = applyProcessEvent;
