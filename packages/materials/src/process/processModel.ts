/**
 * The `production-process-v2` aggregate (W1 Track A): process sessions, durable batches,
 * perishable batches and the byproduct ledger.
 *
 * This file is the state shape, the command shape and the ports. The decisions live in
 * `processV2Session.ts`, the batch rules in `processV2Batches.ts` and the event applier in
 * `processV2Applier.ts`. A process is data: goods in, goods out, a skill-tier work time, a site
 * capacity block and the tools it wears. No concrete good, industry or facility is named here
 * (AGENTS.md §8, code-zero-content-names).
 */
import type { Inventory } from '@aivilization/economy';
import {
  PROCESS_RECIPE_VERSION,
  PROCESS_SKILL_TIERS,
  assertProcessRecipeCatalog,
  coversSkillTier,
  type ByproductLedgerEntry,
  type DurableBatch,
  type PerishableBatch,
  type ProcessRecipeCatalog,
  type ProcessRecipe,
  type ProcessSkillRequirement,
  type ProcessSkillTier,
} from '../process';

export const PROCESS_POLICY_VERSION = PROCESS_RECIPE_VERSION;

/** A town's process-v2 calibration: the recipes plus the aggregation and checkpoint bounds. */
export type ProcessPolicy = {
  readonly version: typeof PROCESS_POLICY_VERSION;
  readonly recipes: ProcessRecipeCatalog;
  readonly maxOpenSessions: number;
  /** Spoilage is settled only at a multiple of this interval (a day in a real town). */
  readonly spoilageCheckpointMs: number;
};

/** A durable batch with its holder and, when it is in place, its station. */
export type OwnedDurableBatch = DurableBatch & {
  readonly ownerId: string;
  readonly stationId?: string;
  readonly leasedTo?: readonly string[];
};

/** A perishable batch with its holder and, when it is stored, its station. */
export type OwnedPerishableBatch = PerishableBatch & {
  readonly ownerId: string;
  readonly stationId?: string;
};

export type ProcessSessionStatus = 'active' | 'completed' | 'interrupted';

/**
 * One process session. `inputsHeld` is the material removed from the worker when the session
 * started; it stays in the session until completion consumes it or interruption returns it.
 * `wearByBatch` is fixed at start: a session wears its tools whether or not it finishes.
 */
export type ProcessSessionRecord = {
  readonly sessionId: string;
  readonly processId: string;
  readonly actorId: string;
  readonly stationId: string;
  readonly siteSlot: number;
  /** Lane units this session occupies for its whole interval. */
  readonly slots: number;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly workMs: number;
  readonly skillTier: ProcessSkillTier;
  readonly toolBatchIds: readonly string[];
  /** The durable batch a repair recipe restores when this session completes. */
  readonly targetBatchId?: string;
  readonly inputsHeld: Inventory;
  readonly status: ProcessSessionStatus;
  readonly completedAt?: number;
  readonly outputs?: Inventory;
  readonly byproducts?: Inventory;
  readonly wearByBatch?: Readonly<Record<string, number>>;
  readonly reason?: string;
};

export type ProcessState = {
  readonly policy: ProcessPolicy;
  readonly sessions: Readonly<Record<string, ProcessSessionRecord>>;
  readonly durableBatches: Readonly<Record<string, OwnedDurableBatch>>;
  readonly perishableBatches: Readonly<Record<string, OwnedPerishableBatch>>;
  readonly byproductLedger: Readonly<Record<string, ByproductLedgerEntry>>;
  /** The last daily checkpoint already settled; `0` means none. */
  readonly lastCheckpointAt: number;
};

/** A process-v2 domain fact. These ride inside the existing materials commit event. */
export type ProcessEvent =
  | { readonly type: 'MaterialProcessV2Enabled'; readonly policy: ProcessPolicy }
  | { readonly type: 'ProcessSessionStarted'; readonly session: ProcessSessionRecord }
  | { readonly type: 'ProcessSessionCompleted'; readonly session: ProcessSessionRecord }
  | { readonly type: 'ProcessSessionInterrupted'; readonly session: ProcessSessionRecord }
  | { readonly type: 'DurableBatchAdded'; readonly batch: OwnedDurableBatch }
  | {
      readonly type: 'DurableBatchWorn';
      readonly batchId: string;
      readonly wear: number;
      readonly durability: number;
      readonly at: number;
    }
  | {
      readonly type: 'DurableBatchRestored';
      readonly batchId: string;
      readonly restored: number;
      readonly durability: number;
      readonly at: number;
    }
  | { readonly type: 'PerishableBatchAdded'; readonly batch: OwnedPerishableBatch }
  | {
      readonly type: 'PerishableBatchConsumed';
      readonly batchId: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly at: number;
      readonly ownerId: string;
      /** True only when the touch itself is the consumption, not a process input. */
      readonly inventoryDelta: boolean;
    }
  | {
      readonly type: 'BatchSpoiled';
      readonly batchId: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly at: number;
      readonly ownerId: string;
      readonly processId?: string;
    }
  | { readonly type: 'ProcessCheckpointReached'; readonly at: number };

export type ProcessCommand =
  | {
      readonly type: 'add-durable-batch';
      readonly batch: OwnedDurableBatch;
    }
  | {
      readonly type: 'add-perishable-batch';
      readonly batch: OwnedPerishableBatch;
    }
  | {
      readonly type: 'start-process';
      readonly sessionId: string;
      readonly processId: string;
      readonly actorId: string;
      readonly stationId: string;
      readonly siteSlot: number;
      readonly toolBatchIds?: readonly string[];
      /** The durable batch a repair recipe restores. */
      readonly targetBatchId?: string;
    }
  | {
      readonly type: 'interrupt-process';
      readonly sessionId: string;
      readonly reason?: string;
    }
  | { readonly type: 'complete-process'; readonly sessionId: string; readonly at: number }
  | { readonly type: 'advance-processes'; readonly at: number }
  | { readonly type: 'check-perishables'; readonly at: number }
  | {
      readonly type: 'consume-perishable';
      readonly ownerId: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly at: number;
    }
  | {
      readonly type: 'restore-durable-batch';
      readonly batchId: string;
      readonly amount: number;
      readonly at: number;
    };

export type ProcessDecision =
  | { readonly accepted: true; readonly events: readonly ProcessEvent[] }
  | { readonly accepted: false; readonly reason: string };

/** Queries the executor asks the world and the owning contexts; no I/O and no clock. */
export type ProcessPorts = {
  readonly inventoryOf: (actorId: string) => Inventory;
  readonly present: (actorId: string, stationId: string) => boolean;
  readonly skillTier: (actorId: string, industryTag: string) => ProcessSkillTier | undefined;
  /** True when the batch is at the station and the actor controls or leases it. */
  readonly toolInPlace: (batchId: string, stationId: string, actorId: string) => boolean;
  /** The station's lane count; absent means the caller performs no extra station bound. */
  readonly stationSlots?: (stationId: string) => number | undefined;
  /**
   * Occupancy committed outside this process aggregate (a served meal's seat or kitchen lane).
   * Returns a refusal reason when the interval/lane/actor/tool is already taken.
   */
  readonly reservationConflict?: (request: {
    readonly actorId: string;
    readonly stationId: string;
    readonly siteSlot: number;
    readonly slots: number;
    readonly from: number;
    readonly to: number;
    readonly toolBatchIds: readonly string[];
  }) => string | undefined;
  /**
   * The lien port adapter (W1.2 `LienPort`): false means a pledge forbids the move. It is asked in
   * the batch's own quantity: what the batch would keep (durability after wear, or units after a
   * consumption) out of what it holds now. The adapter converts that share to money before it asks
   * the register; a quantity is never compared with a pledged value.
   */
  readonly mayConsume?: (
    assetId: string,
    remainingQuantity: number,
    wholeQuantity: number,
  ) => boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export const noProcess = (reason: string): ProcessDecision => ({ accepted: false, reason });

export const processRecipeOf = (
  policy: ProcessPolicy,
  processId: string,
): ProcessRecipe | undefined => policy.recipes.recipes.find((recipe) => recipe.id === processId);

/** Throws `invalid-process-v2-policy:<detail>`. */
export function assertProcessPolicy(policy: ProcessPolicy): void {
  if (!isRecord(policy) || policy.version !== PROCESS_POLICY_VERSION)
    throw new Error('invalid-process-v2-policy:version');
  if (!Array.isArray(policy.recipes?.recipes)) throw new Error('invalid-process-v2-policy:recipes');
  // The catalog validator is owned by the frozen contract; reuse it rather than copy it.
  assertProcessRecipeCatalog(policy.recipes);
  if (!Number.isSafeInteger(policy.maxOpenSessions) || policy.maxOpenSessions < 1)
    throw new Error('invalid-process-v2-policy:max-open-sessions');
  if (!Number.isSafeInteger(policy.spoilageCheckpointMs) || policy.spoilageCheckpointMs < 1)
    throw new Error('invalid-process-v2-policy:spoilage-checkpoint');
}

/** The lowest tier a worker must hold for a recipe: the first requirement in ascending order. */
export function minimumSkillTier(recipe: ProcessRecipe): ProcessSkillTier {
  const first = recipe.skillRequirements[0]?.tier ?? 'general';
  return recipe.skillRequirements.reduce<ProcessSkillTier>(
    (lowest, requirement) =>
      PROCESS_SKILL_TIERS.indexOf(requirement.tier) < PROCESS_SKILL_TIERS.indexOf(lowest)
        ? requirement.tier
        : lowest,
    first,
  );
}

/**
 * The work time a worker actually spends. A higher tier may cover a lower tier's work and uses
 * its own (shorter) requirement; a lower tier may never cover a higher one (RFC §4 D2).
 */
export function resolveSkillRequirement(
  recipe: ProcessRecipe,
  held: ProcessSkillTier,
): ProcessSkillRequirement | undefined {
  let chosen: ProcessSkillRequirement | undefined;
  for (const requirement of recipe.skillRequirements)
    if (
      coversSkillTier(held, requirement.tier) &&
      (chosen === undefined || requirement.workMs < chosen.workMs)
    )
      chosen = requirement;
  return chosen;
}

export const isProcessEvent = (event: { readonly type: string }): event is ProcessEvent =>
  event.type === 'MaterialProcessV2Enabled' ||
  event.type === 'ProcessSessionStarted' ||
  event.type === 'ProcessSessionCompleted' ||
  event.type === 'ProcessSessionInterrupted' ||
  event.type === 'DurableBatchAdded' ||
  event.type === 'DurableBatchWorn' ||
  event.type === 'DurableBatchRestored' ||
  event.type === 'PerishableBatchAdded' ||
  event.type === 'PerishableBatchConsumed' ||
  event.type === 'BatchSpoiled' ||
  event.type === 'ProcessCheckpointReached';

export const intervalOverlaps = (
  a: { readonly from: number; readonly to: number },
  b: { readonly from: number; readonly to: number },
): boolean => a.from < b.to && b.from < a.to;

export const lanesOverlap = (
  aSlot: number,
  aSlots: number,
  bSlot: number,
  bSlots: number,
): boolean => aSlot < bSlot + bSlots && bSlot < aSlot + aSlots;

export const activeSessions = (state: ProcessState): readonly ProcessSessionRecord[] =>
  Object.values(state.sessions).filter((session) => session.status === 'active');

export const validTier = (tier: unknown): tier is ProcessSkillTier =>
  (PROCESS_SKILL_TIERS as readonly unknown[]).includes(tier);

export const safeTime = isTime;
export const positiveAmount = isAmount;
export const validName = isName;

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/worker drop V2 names)
// -----------------------------------------------------------------------------
export const PROCESS_V2_POLICY_VERSION = PROCESS_POLICY_VERSION;
export type ProcessV2Policy = ProcessPolicy;
export type ProcessV2State = ProcessState;
export type ProcessV2Event = ProcessEvent;
export type ProcessV2Command = ProcessCommand;
export type ProcessV2Decision = ProcessDecision;
export type ProcessV2Ports = ProcessPorts;
export const assertProcessV2Policy = assertProcessPolicy;
export const isProcessV2Event = isProcessEvent;
