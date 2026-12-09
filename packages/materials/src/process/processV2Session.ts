/**
 * The `production-process-v2` decisions (W1 Track A).
 *
 * `state + command + policy -> events | rejection`. All time, inventory, qualification and tool
 * facts arrive through ports; this file reads no clock and no environment (AGENTS.md §4). A
 * session occupies its worker, its station lanes and its tools for the whole interval; interruption
 * releases every occupancy that has not been consumed. Inputs must be complete before work starts.
 */
import type { Inventory } from '@aivilization/economy';
import {
  assertDurableBatch,
  assertPerishableBatch,
  type ProcessToolRequirement,
} from '../processV2';
import { applyProcessV2Event } from './processV2Applier';
import {
  activeSessions,
  intervalOverlaps,
  lanesOverlap,
  noProcess,
  positiveAmount,
  processRecipeOf,
  resolveSkillRequirement,
  safeTime,
  validName,
  type OwnedDurableBatch,
  type OwnedPerishableBatch,
  type ProcessSessionRecord,
  type ProcessV2Command,
  type ProcessV2Decision,
  type ProcessV2Event,
  type ProcessV2Ports,
  type ProcessV2State,
} from './processV2Model';
import {
  checkpointsBetween,
  consumePerishableBatches,
  perishableSpoilageAt,
} from './processV2Batches';

const inputQuantity = (items: Inventory, commodity: string): number => items[commodity] ?? 0;

const spoiledQuantity = (events: readonly ProcessV2Event[], commodity: string): number =>
  events.reduce(
    (sum, event) =>
      event.type === 'BatchSpoiled' && event.commodity === commodity ? sum + event.quantity : sum,
    0,
  );

const validInventoryInput = (items: Inventory): boolean =>
  Object.entries(items).every(
    ([commodity, quantity]) => validName(commodity) && positiveAmount(quantity),
  );

const overlapOf = (session: ProcessSessionRecord, at: number, until: number): boolean =>
  intervalOverlaps({ from: session.startedAt, to: session.endsAt }, { from: at, to: until });

/** The full active interval is exclusive: same worker, same station lane, same tool. */
function occupancyConflict(
  state: ProcessV2State,
  actorId: string,
  stationId: string,
  siteSlot: number,
  slots: number,
  toolBatchIds: readonly string[],
  at: number,
  until: number,
): string | undefined {
  for (const session of activeSessions(state)) {
    if (!overlapOf(session, at, until)) continue;
    if (session.actorId === actorId) return 'process-actor-busy';
    if (
      session.stationId === stationId &&
      lanesOverlap(session.siteSlot, session.slots, siteSlot, slots)
    )
      return 'process-station-slot-taken';
    if (session.toolBatchIds.some((id) => toolBatchIds.includes(id))) return 'process-tool-busy';
  }
  return undefined;
}

function chooseTool(
  state: ProcessV2State,
  requirement: ProcessToolRequirement,
  requested: readonly string[] | undefined,
  used: readonly string[],
): OwnedDurableBatch | undefined {
  const candidates = requested
    ? requested
        .map((id) => state.durableBatches[id])
        .filter((batch): batch is OwnedDurableBatch => batch !== undefined)
    : Object.values(state.durableBatches);
  return candidates.find(
    (batch) =>
      batch.commodity === requirement.commodity &&
      !used.includes(batch.batchId) &&
      batch.durability >= requirement.wearPerSession,
  );
}

function startProcess(
  state: ProcessV2State,
  command: Extract<ProcessV2Command, { readonly type: 'start-process' }>,
  at: number,
  ports: ProcessV2Ports,
): ProcessV2Decision {
  if (!safeTime(at)) return noProcess('process-invalid-time');
  if (!validName(command.sessionId) || !validName(command.processId))
    return noProcess('process-invalid-session-or-process');
  if (state.sessions[command.sessionId] !== undefined) return noProcess('process-session-exists');
  if (activeSessions(state).length >= state.policy.maxOpenSessions)
    return noProcess('process-session-limit');
  const recipe = processRecipeOf(state.policy, command.processId);
  if (recipe === undefined) return noProcess('process-recipe-unknown');
  const tier = ports.skillTier(command.actorId, recipe.industryTag);
  if (tier === undefined) return noProcess('process-skill-tier-unknown');
  const requirement = resolveSkillRequirement(recipe, tier);
  if (requirement === undefined) return noProcess('process-skill-insufficient');
  const workMs = requirement.workMs;
  if (!safeTime(workMs) || workMs < 1) return noProcess('process-work-time-invalid');
  const until = at + workMs;
  if (!safeTime(until)) return noProcess('process-end-time-overflow');
  const slots = recipe.siteCapacity.slots;
  if (!Number.isSafeInteger(command.siteSlot) || command.siteSlot < 0)
    return noProcess('process-site-slot-invalid');
  if (!ports.present(command.actorId, command.stationId))
    return noProcess('process-worker-not-present');
  const stationSlots = ports.stationSlots?.(command.stationId);
  if (!Number.isSafeInteger(command.siteSlot + slots))
    return noProcess('process-site-slot-invalid');
  if (stationSlots !== undefined) {
    if (!Number.isSafeInteger(stationSlots)) return noProcess('process-station-capacity-invalid');
    // The whole lane range must fit: a 1-slot station refuses `siteSlot=1` just as it refuses
    // `siteSlot=0` with two lanes. Comparing only the requested lane count let a session occupy a
    // slot the station does not have.
    if (stationSlots < 1 || command.siteSlot + slots > stationSlots)
      return noProcess('process-station-capacity-insufficient');
  }

  const requestedTools = command.toolBatchIds;
  if (requestedTools !== undefined) {
    if (!Array.isArray(requestedTools) || new Set(requestedTools).size !== requestedTools.length)
      return noProcess('process-tool-selection-invalid');
    for (const id of requestedTools) {
      if (!validName(id) || state.durableBatches[id] === undefined)
        return noProcess(`process-tool-unknown:${id}`);
    }
  }
  const selectedTools: OwnedDurableBatch[] = [];
  for (const tool of recipe.tools) {
    const batch = chooseTool(
      state,
      tool,
      requestedTools,
      selectedTools.map((b) => b.batchId),
    );
    if (batch === undefined) {
      const present = Object.values(state.durableBatches).some(
        (value) => value.commodity === tool.commodity,
      );
      return noProcess(
        present
          ? `process-tool-exhausted:${tool.commodity}`
          : `process-tool-missing:${tool.commodity}`,
      );
    }
    if (!ports.toolInPlace(batch.batchId, command.stationId, command.actorId))
      return noProcess(`process-tool-not-in-place:${batch.batchId}`);
    const remaining = batch.durability - tool.wearPerSession;
    if (remaining < 0) return noProcess(`process-tool-exhausted:${batch.batchId}`);
    if (ports.mayConsume?.(batch.batchId, remaining, batch.durability) === false)
      return noProcess(`process-tool-pledged:${batch.batchId}`);
    selectedTools.push(batch);
  }
  if (requestedTools !== undefined && requestedTools.length !== selectedTools.length)
    return noProcess('process-tool-selection-mismatch');

  if (recipe.restoresDurability !== undefined) {
    const target = command.targetBatchId;
    if (target === undefined) return noProcess('process-repair-target-required');
    const batch = state.durableBatches[target];
    if (
      batch === undefined ||
      batch.commodity !== recipe.restoresDurability.commodity ||
      (batch.ownerId !== command.actorId && !(batch.leasedTo ?? []).includes(command.actorId))
    )
      return noProcess('process-repair-target-invalid');
  }

  if (!validInventoryInput(recipe.inputs)) return noProcess('process-inputs-invalid');
  const inventory = ports.inventoryOf(command.actorId);
  const batchEvents: ProcessV2Event[] = [];
  for (const [commodity, required] of Object.entries(recipe.inputs)) {
    const consumption = consumePerishableBatches(
      state,
      command.actorId,
      commodity,
      required,
      at,
      false,
      ports.mayConsume,
    );
    if (consumption.blockedBatchId !== undefined)
      return noProcess(`process-input-pledged:${consumption.blockedBatchId}`);
    const spoiled = spoiledQuantity(consumption.events, commodity);
    if (inputQuantity(inventory, commodity) - spoiled < required)
      return noProcess(`process-inputs-missing:${commodity}`);
    batchEvents.push(...consumption.events);
  }

  const wearByBatch: Record<string, number> = {};
  const wearEvents: ProcessV2Event[] = [];
  for (const [index, tool] of recipe.tools.entries()) {
    const batch = selectedTools[index];
    if (batch === undefined) return noProcess(`process-tool-missing:${tool.commodity}`);
    const durability = batch.durability - tool.wearPerSession;
    wearByBatch[batch.batchId] = (wearByBatch[batch.batchId] ?? 0) + tool.wearPerSession;
    wearEvents.push({
      type: 'DurableBatchWorn',
      batchId: batch.batchId,
      wear: tool.wearPerSession,
      durability,
      at,
    });
  }

  const conflict = occupancyConflict(
    state,
    command.actorId,
    command.stationId,
    command.siteSlot,
    slots,
    selectedTools.map((batch) => batch.batchId),
    at,
    until,
  );
  if (conflict !== undefined) return noProcess(conflict);
  const external =
    ports.reservationConflict?.({
      actorId: command.actorId,
      stationId: command.stationId,
      siteSlot: command.siteSlot,
      slots,
      from: at,
      to: until,
      toolBatchIds: selectedTools.map((batch) => batch.batchId),
    }) ?? undefined;
  if (external !== undefined) return noProcess(external);

  const session: ProcessSessionRecord = {
    sessionId: command.sessionId,
    processId: command.processId,
    actorId: command.actorId,
    stationId: command.stationId,
    siteSlot: command.siteSlot,
    slots,
    startedAt: at,
    endsAt: until,
    workMs,
    skillTier: tier,
    toolBatchIds: selectedTools.map((batch) => batch.batchId),
    ...(command.targetBatchId === undefined ? {} : { targetBatchId: command.targetBatchId }),
    inputsHeld: { ...recipe.inputs },
    status: 'active',
    wearByBatch,
  };
  return {
    accepted: true,
    events: [...batchEvents, ...wearEvents, { type: 'ProcessSessionStarted', session }],
  };
}

function completeProcess(state: ProcessV2State, sessionId: string, at: number): ProcessV2Decision {
  const session = state.sessions[sessionId];
  if (session === undefined || session.status !== 'active')
    return noProcess('process-session-not-active');
  if (!safeTime(at) || at < session.endsAt) return noProcess('process-session-not-due');
  const recipe = processRecipeOf(state.policy, session.processId);
  if (recipe === undefined) return noProcess('process-recipe-unknown');
  const completed: ProcessSessionRecord = {
    ...session,
    status: 'completed',
    completedAt: at,
    outputs: { ...recipe.outputs },
    byproducts: { ...recipe.byproducts },
  };
  const events: ProcessV2Event[] = [{ type: 'ProcessSessionCompleted', session: completed }];
  if (recipe.shelfLifeMs !== undefined)
    for (const [commodity, quantity] of Object.entries(recipe.outputs))
      events.push({
        type: 'PerishableBatchAdded',
        batch: {
          batchId: `${sessionId}:${commodity}`,
          commodity,
          quantity,
          producedAt: session.endsAt,
          expiresAt: session.endsAt + recipe.shelfLifeMs,
          ownerId: session.actorId,
          stationId: session.stationId,
        },
      });
  if (recipe.restoresDurability !== undefined && session.targetBatchId !== undefined) {
    const batch = state.durableBatches[session.targetBatchId];
    if (batch === undefined) return noProcess('process-repair-target-missing');
    const durability = Math.min(
      batch.durabilityMax,
      batch.durability + recipe.restoresDurability.amount,
    );
    events.push({
      type: 'DurableBatchRestored',
      batchId: batch.batchId,
      restored: durability - batch.durability,
      durability,
      at,
    });
  }
  return { accepted: true, events };
}

function interruptProcess(
  state: ProcessV2State,
  sessionId: string,
  at: number,
  reason: string | undefined,
): ProcessV2Decision {
  const session = state.sessions[sessionId];
  if (session === undefined || session.status !== 'active')
    return noProcess('process-session-not-active');
  if (!safeTime(at) || at < session.startedAt || at > session.endsAt)
    return noProcess('process-interrupt-time-invalid');
  return {
    accepted: true,
    events: [
      {
        type: 'ProcessSessionInterrupted',
        session: {
          ...session,
          status: 'interrupted',
          completedAt: at,
          ...(reason === undefined ? {} : { reason }),
        },
      },
    ],
  };
}

function advanceProcesses(state: ProcessV2State, at: number): ProcessV2Decision {
  if (!safeTime(at)) return noProcess('process-invalid-time');
  const due = activeSessions(state)
    .filter((session) => session.endsAt <= at)
    .map((session) => ({ time: session.endsAt, kind: 'complete' as const, id: session.sessionId }));
  const checkpoints = checkpointsBetween(
    state.lastCheckpointAt,
    at,
    state.policy.spoilageCheckpointMs,
  ).map((time) => ({ time, kind: 'checkpoint' as const, id: '' }));
  const timeline = [...due, ...checkpoints].sort(
    (a, b) =>
      a.time - b.time ||
      (a.kind === b.kind ? 0 : a.kind === 'complete' ? -1 : 1) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  if (timeline.length === 0) return { accepted: true, events: [] };
  const events: ProcessV2Event[] = [];
  let next = state;
  for (const step of timeline) {
    if (step.kind === 'checkpoint') {
      const settled: ProcessV2Event[] = [
        { type: 'ProcessCheckpointReached', at: step.time },
        ...perishableSpoilageAt(next, step.time - state.policy.spoilageCheckpointMs, step.time),
      ];
      for (const event of settled) next = applyProcessV2Event(next, event);
      events.push(...settled);
    } else {
      const decision = completeProcess(next, step.id, step.time);
      if (!decision.accepted) return decision;
      for (const event of decision.events) next = applyProcessV2Event(next, event);
      events.push(...decision.events);
    }
  }
  return { accepted: true, events };
}

function checkPerishables(state: ProcessV2State, at: number): ProcessV2Decision {
  if (!safeTime(at)) return noProcess('process-invalid-time');
  const checkpoints = checkpointsBetween(
    state.lastCheckpointAt,
    at,
    state.policy.spoilageCheckpointMs,
  );
  if (checkpoints.length === 0) return noProcess('process-no-checkpoint-due');
  const events: ProcessV2Event[] = [];
  for (const checkpoint of checkpoints) {
    events.push({ type: 'ProcessCheckpointReached', at: checkpoint });
    events.push(
      ...perishableSpoilageAt(state, checkpoint - state.policy.spoilageCheckpointMs, checkpoint),
    );
  }
  return { accepted: true, events };
}

function addDurableBatch(state: ProcessV2State, batch: OwnedDurableBatch): ProcessV2Decision {
  if (state.durableBatches[batch.batchId] !== undefined)
    return noProcess('process-durable-batch-exists');
  try {
    assertDurableBatch(batch);
  } catch (error) {
    return noProcess(error instanceof Error ? error.message : 'process-durable-batch-invalid');
  }
  if (!validName(batch.ownerId)) return noProcess('process-durable-batch-owner');
  if (batch.stationId !== undefined && !validName(batch.stationId))
    return noProcess('process-durable-batch-station');
  return { accepted: true, events: [{ type: 'DurableBatchAdded', batch }] };
}

function addPerishableBatch(state: ProcessV2State, batch: OwnedPerishableBatch): ProcessV2Decision {
  if (state.perishableBatches[batch.batchId] !== undefined)
    return noProcess('process-perishable-batch-exists');
  try {
    assertPerishableBatch(batch);
  } catch (error) {
    return noProcess(error instanceof Error ? error.message : 'process-perishable-batch-invalid');
  }
  if (!validName(batch.ownerId)) return noProcess('process-perishable-batch-owner');
  return { accepted: true, events: [{ type: 'PerishableBatchAdded', batch }] };
}

function consumePerishableDecision(
  state: ProcessV2State,
  command: Extract<ProcessV2Command, { readonly type: 'consume-perishable' }>,
  ports: ProcessV2Ports,
): ProcessV2Decision {
  if (!positiveAmount(command.quantity) || !safeTime(command.at))
    return noProcess('process-consumption-invalid');
  const inventory = ports.inventoryOf(command.ownerId);
  const consumption = consumePerishableBatches(
    state,
    command.ownerId,
    command.commodity,
    command.quantity,
    command.at,
    true,
    ports.mayConsume,
  );
  if (consumption.blockedBatchId !== undefined)
    return noProcess(`process-input-pledged:${consumption.blockedBatchId}`);
  const spoiled = spoiledQuantity(consumption.events, command.commodity);
  if (inputQuantity(inventory, command.commodity) - spoiled < command.quantity)
    return noProcess('process-perishable-insufficient');
  return { accepted: true, events: consumption.events };
}

function restoreDurableBatch(
  state: ProcessV2State,
  command: Extract<ProcessV2Command, { readonly type: 'restore-durable-batch' }>,
): ProcessV2Decision {
  const batch = state.durableBatches[command.batchId];
  if (batch === undefined) return noProcess('process-durable-batch-unknown');
  if (!positiveAmount(command.amount) || !safeTime(command.at))
    return noProcess('process-restore-invalid');
  const durability = batch.durability + command.amount;
  if (durability > batch.durabilityMax) return noProcess('process-restore-exceeds-maximum');
  return {
    accepted: true,
    events: [
      {
        type: 'DurableBatchRestored',
        batchId: batch.batchId,
        restored: command.amount,
        durability,
        at: command.at,
      },
    ],
  };
}

/** The single decision entry point; the world handler and tests share it. */
export function decideProcessV2(
  state: ProcessV2State | undefined,
  command: ProcessV2Command,
  at: number,
  ports: ProcessV2Ports,
): ProcessV2Decision {
  if (command.type === 'add-durable-batch')
    return state === undefined
      ? noProcess('process-not-enabled')
      : addDurableBatch(state, command.batch);
  if (command.type === 'add-perishable-batch')
    return state === undefined
      ? noProcess('process-not-enabled')
      : addPerishableBatch(state, command.batch);
  if (state === undefined) return noProcess('process-not-enabled');
  switch (command.type) {
    case 'start-process':
      return startProcess(state, command, at, ports);
    case 'interrupt-process':
      return interruptProcess(state, command.sessionId, at, command.reason);
    case 'complete-process':
      return completeProcess(state, command.sessionId, command.at);
    case 'advance-processes':
      return advanceProcesses(state, command.at);
    case 'check-perishables':
      return checkPerishables(state, command.at);
    case 'consume-perishable':
      return consumePerishableDecision(state, command, ports);
    case 'restore-durable-batch':
      return restoreDurableBatch(state, command);
  }
}
