/**
 * `household-durables-v1` world handlers (Track C).
 *
 * A durable is acquired, wears by real use/time and is repaired by a process; when the wear fact
 * crosses the definition's replacement line the handler emits a replacement-need fact. Nothing
 * here draws a probability: every wear number is a deterministic function of the use count,
 * elapsed time and the item's `durability` attribute (RFC §4 D9, AGENTS.md §4).
 *
 * The handler reads the committed ledger from the projection to know what a wear or repair
 * applies to, but it decides no price and no rule of its own.
 */
import {
  householdDurabilityOf,
  householdRemainingDurability,
  householdWearFor,
  wearHouseholdDurable,
  type HouseholdDurableEntry,
  type HouseholdDurableLedger,
} from '@aivilization/materials';
import { createEventEnvelope } from '@aivilization/sim-core';
import { householdDurablesProjectionOf } from '../cApplier';
import type { WorldProjection } from '../projection';
import type { W2AEventOf } from '../w2aEvents';

export type HouseholdDurableAcquireCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: {
    readonly durableId: string;
    readonly ownerId: string;
    readonly commodity: string;
    readonly attributes: Readonly<Record<string, number>>;
    readonly qualityTier?: number;
    readonly initialDurability?: number;
  };
};

export type HouseholdDurableAcquireResult =
  | { readonly status: 'accepted'; readonly event: W2AEventOf<'HouseholdDurableAcquired'> }
  | { readonly status: 'rejected'; readonly reason: string };

export function handleHouseholdDurableAcquireCommand(input: {
  readonly command: HouseholdDurableAcquireCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): HouseholdDurableAcquireResult {
  const { command } = input;
  const payload = command.payload;
  if (payload.ownerId !== command.actorId)
    return { status: 'rejected', reason: 'household-durable:owner-identity-mismatch' };
  if (householdDurablesProjectionOf(input.projection) === undefined)
    return { status: 'rejected', reason: 'household-durables-not-enabled' };
  try {
    householdDurabilityOf({ attributes: payload.attributes });
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  return {
    status: 'accepted',
    event: createEventEnvelope({
      id: `${command.id}:durable-acquire`,
      simulationId: command.simulationId,
      commandId: command.id,
      type: 'HouseholdDurableAcquired',
      occurredAt: command.issuedAt,
      sequence: input.nextSequence,
      payload: {
        durableId: payload.durableId,
        ownerId: payload.ownerId,
        at: command.issuedAt,
        commodity: payload.commodity,
        attributes: payload.attributes,
        ...(payload.qualityTier === undefined ? {} : { qualityTier: payload.qualityTier }),
        ...(payload.initialDurability === undefined
          ? {}
          : { initialDurability: payload.initialDurability }),
      },
    }),
  };
}

export type HouseholdDurableWearCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: {
    readonly durableId: string;
    readonly ownerId: string;
    readonly uses?: number;
    readonly elapsedMs?: number;
    readonly threshold?: number;
  };
};

export type HouseholdDurableWearResult =
  | {
      readonly status: 'accepted';
      readonly events: readonly W2AEventOf<
        'HouseholdDurableWorn' | 'HouseholdDurableReplacementNeeded'
      >[];
      readonly wear: number;
      readonly remainingDurability: number;
      readonly replacementNeeded: boolean;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/** Apply one wear fact; a crossing emits a second, separately replayable replacement-need fact. */
export function handleHouseholdDurableWearCommand(input: {
  readonly command: HouseholdDurableWearCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): HouseholdDurableWearResult {
  const { command } = input;
  const payload = command.payload;
  const ledger = householdDurablesProjectionOf(input.projection);
  if (ledger === undefined) return { status: 'rejected', reason: 'household-durables-not-enabled' };
  const entry = ledger.entries[payload.durableId];
  if (entry === undefined)
    return { status: 'rejected', reason: `household-durable-unknown:${payload.durableId}` };
  if (entry.ownerId !== payload.ownerId)
    return { status: 'rejected', reason: 'household-durable:owner-mismatch' };
  let expectedWear: number;
  try {
    expectedWear = householdWearFor({
      entry,
      ...(payload.uses === undefined ? {} : { uses: payload.uses }),
      ...(payload.elapsedMs === undefined ? {} : { elapsedMs: payload.elapsedMs }),
    });
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (expectedWear <= 0) return { status: 'rejected', reason: 'household-durable:no-wear' };
  const result = wearHouseholdDurable(ledger, {
    entry,
    at: command.issuedAt,
    ...(payload.uses === undefined ? {} : { uses: payload.uses }),
    ...(payload.elapsedMs === undefined ? {} : { elapsedMs: payload.elapsedMs }),
    ...(payload.threshold === undefined ? {} : { threshold: payload.threshold }),
  });
  const worn: W2AEventOf<'HouseholdDurableWorn'> = createEventEnvelope({
    id: `${command.id}:durable-wear`,
    simulationId: command.simulationId,
    commandId: command.id,
    type: 'HouseholdDurableWorn',
    occurredAt: command.issuedAt,
    sequence: input.nextSequence,
    payload: {
      durableId: payload.durableId,
      ownerId: payload.ownerId,
      at: command.issuedAt,
      uses: payload.uses ?? 0,
      elapsedMs: payload.elapsedMs ?? 0,
      wear: result.wear,
      remainingDurability: result.remainingDurability,
      ...(payload.threshold === undefined ? {} : { threshold: payload.threshold }),
    },
  });
  const events: W2AEventOf<'HouseholdDurableWorn' | 'HouseholdDurableReplacementNeeded'>[] = [worn];
  if (result.replacementNeeded) {
    events.push(
      createEventEnvelope({
        id: `${command.id}:durable-replacement-needed`,
        simulationId: command.simulationId,
        commandId: command.id,
        type: 'HouseholdDurableReplacementNeeded',
        occurredAt: command.issuedAt,
        sequence: input.nextSequence + 1,
        payload: {
          durableId: payload.durableId,
          ownerId: payload.ownerId,
          at: command.issuedAt,
          remainingDurability: result.remainingDurability,
          ...(payload.threshold === undefined ? {} : { threshold: payload.threshold }),
        },
      }),
    );
  }
  return {
    status: 'accepted',
    events,
    wear: result.wear,
    remainingDurability: result.remainingDurability,
    replacementNeeded: result.replacementNeeded,
  };
}

export type HouseholdDurableRepairCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: {
    readonly durableId: string;
    readonly ownerId: string;
    readonly points: number;
  };
};

export type HouseholdDurableRepairResult =
  | { readonly status: 'accepted'; readonly event: W2AEventOf<'HouseholdDurableRepaired'> }
  | { readonly status: 'rejected'; readonly reason: string };

/** Emit a repair fact; the applier clamps points to the damage actually accumulated. */
export function handleHouseholdDurableRepairCommand(input: {
  readonly command: HouseholdDurableRepairCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): HouseholdDurableRepairResult {
  const { command } = input;
  const payload = command.payload;
  const ledger: HouseholdDurableLedger | undefined = householdDurablesProjectionOf(
    input.projection,
  );
  if (ledger === undefined) return { status: 'rejected', reason: 'household-durables-not-enabled' };
  const entry: HouseholdDurableEntry | undefined = ledger.entries[payload.durableId];
  if (entry === undefined)
    return { status: 'rejected', reason: `household-durable-unknown:${payload.durableId}` };
  if (entry.ownerId !== payload.ownerId)
    return { status: 'rejected', reason: 'household-durable:owner-mismatch' };
  if (!Number.isFinite(payload.points) || payload.points < 0)
    return { status: 'rejected', reason: 'household-durable:bad-points' };
  const damage = entry.wornTotal - entry.repairedTotal;
  const repaired = Math.min(payload.points, Math.max(0, damage));
  if (repaired <= 0) return { status: 'rejected', reason: 'household-durable:nothing-to-repair' };
  const remaining = householdRemainingDurability(entry) + repaired;
  return {
    status: 'accepted',
    event: createEventEnvelope({
      id: `${command.id}:durable-repair`,
      simulationId: command.simulationId,
      commandId: command.id,
      type: 'HouseholdDurableRepaired',
      occurredAt: command.issuedAt,
      sequence: input.nextSequence,
      payload: {
        durableId: payload.durableId,
        ownerId: payload.ownerId,
        at: command.issuedAt,
        repaired,
        remainingDurability: Math.min(entry.initialDurability, remaining),
      },
    }),
  };
}
