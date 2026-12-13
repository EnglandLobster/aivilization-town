import type { AgentId } from '@aivilization/sim-core';
import {
  initialResidentMoodState,
  residentMoodEfficiency,
  type MoodEfficiency,
  type ResidentMoodPolicy,
  type ResidentMoodState,
} from '@aivilization/society';
import type { ResidentIllnessState } from './events';
import type { WorldAgentState, WorldProjection } from './projection';

type WorldAgentWithLaborCapacity = WorldAgentState & { readonly laborCapacity?: number };

/** childhood-v1: a life reason's labour capacity below 1 (a pregnancy); absent at 1. */
export function readAgentLaborCapacity(agent: WorldAgentState | undefined): number | undefined {
  return (agent as WorldAgentWithLaborCapacity | undefined)?.laborCapacity;
}

export function withAgentLaborCapacity(
  agent: WorldAgentState,
  multiplier: number,
): WorldAgentState {
  const { laborCapacity: _previous, ...rest } = agent as WorldAgentWithLaborCapacity;
  void _previous;
  return multiplier === 1
    ? rest
    : ({ ...rest, laborCapacity: multiplier } as WorldAgentWithLaborCapacity);
}

/**
 * resident-mood-v1 world adapter. The domain decision lives in `@aivilization/society`; this file
 * only holds the projection shape, the derived efficiency every use path reads, and the parts of
 * the settlement that are world facts (the actual work window).
 *
 * Mood and stress are private: nothing here is a public read. Only the resident's own `self` view
 * and their own interrupt signals may show them.
 */

export type MoodLaborBucket = {
  /** Settlement instant the labour was credited at (the interval end). */
  readonly at: number;
  readonly laborMs: number;
};

/** Durable per-resident state, present only in towns that enabled `resident-mood-v1`. */
export type WorldMoodState = {
  readonly mood: number;
  readonly stress: number;
  /** Last instant the two dimensions and the illness risk were evaluated at. */
  readonly moodSettledAt: number;
  /** Labour inside the policy's overwork window, the sum of `laborBuckets`. */
  readonly recentLaborMs: number;
  readonly laborBuckets: readonly MoodLaborBucket[];
  readonly illness?: ResidentIllnessState;
  readonly lastMeal?: { readonly at: number; readonly dietTier: number };
};

export type WorldMoodProjection = Readonly<Record<string, WorldMoodState>>;

export function initialWorldMoodState(policy: ResidentMoodPolicy, settledAt = 0): WorldMoodState {
  if (!Number.isSafeInteger(settledAt) || settledAt < 0) {
    throw new Error('resident mood settledAt must be a non-negative safe integer');
  }
  const initial = initialResidentMoodState(policy);
  return { ...initial, moodSettledAt: settledAt, recentLaborMs: 0, laborBuckets: [] };
}

/** The current state, defaulting a resident seen for the first time to the policy's initial one. */
export function residentMoodState(
  projection: Pick<WorldProjection, 'moodByAgent'>,
  agentId: AgentId | string,
  policy: ResidentMoodPolicy,
): WorldMoodState {
  return projection.moodByAgent?.[agentId] ?? initialWorldMoodState(policy);
}

/** The multiplier the labour, production and study paths apply. Never exposed to other residents. */
export function agentMoodEfficiency(input: {
  readonly projection: Pick<WorldProjection, 'moodByAgent'> &
    Partial<Pick<WorldProjection, 'agents'>>;
  readonly agentId: AgentId | string;
  readonly policy: ResidentMoodPolicy | undefined;
}): MoodEfficiency {
  // childhood-v1: a life reason's labour capacity (a pregnancy) scales real work like mood does.
  const capacity = readAgentLaborCapacity(input.projection.agents?.[input.agentId]) ?? 1;
  if (input.policy === undefined) return { multiplier: capacity, raw: capacity };
  const state = residentMoodState(input.projection, input.agentId, input.policy);
  const efficiency = residentMoodEfficiency({
    policy: input.policy,
    mood: { mood: state.mood, stress: state.stress },
    ill: state.illness !== undefined,
  });
  return capacity === 1
    ? efficiency
    : { ...efficiency, multiplier: efficiency.multiplier * capacity };
}

/**
 * Production phrase the materials domain consumes: a *time* multiplier. An efficiency of 1.1
 * shortens the recipe by 1/1.1; illness (×0.6) lengthens it. 1 when no mood policy is on.
 */
export function agentMoodTimeMultiplier(input: {
  readonly projection: Pick<WorldProjection, 'moodByAgent'>;
  readonly agentId: AgentId | string;
  readonly policy: ResidentMoodPolicy | undefined;
}): number {
  return 1 / agentMoodEfficiency(input).multiplier;
}

/** Prune buckets older than the window and merge this interval's actual labour into its hour. */
export function updateMoodLaborBuckets(input: {
  readonly previous: readonly MoodLaborBucket[];
  readonly at: number;
  readonly windowMs: number;
  readonly intervalLaborMs: number;
}): readonly MoodLaborBucket[] {
  if (!Number.isSafeInteger(input.at) || input.at < 0) {
    throw new Error('mood labour bucket time must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(input.windowMs) || input.windowMs <= 0) {
    throw new Error('mood labour window must be a positive safe integer');
  }
  if (!Number.isFinite(input.intervalLaborMs) || input.intervalLaborMs < 0) {
    throw new Error('mood interval labour must be non-negative');
  }
  const windowStart = input.at - input.windowMs;
  const kept = input.previous.filter(
    (bucket) =>
      Number.isSafeInteger(bucket.at) &&
      bucket.at > windowStart &&
      Number.isFinite(bucket.laborMs) &&
      bucket.laborMs >= 0,
  );
  if (input.intervalLaborMs === 0) return kept;
  const existing = kept.find((bucket) => bucket.at === input.at);
  if (existing === undefined) return [...kept, { at: input.at, laborMs: input.intervalLaborMs }];
  return kept.map((bucket) =>
    bucket.at === input.at
      ? { at: bucket.at, laborMs: bucket.laborMs + input.intervalLaborMs }
      : bucket,
  );
}

export function sumMoodLaborBuckets(buckets: readonly MoodLaborBucket[]): number {
  return buckets.reduce((total, bucket) => total + bucket.laborMs, 0);
}

/** Validate a persisted entry; replay and snapshot hydration fail closed on malformed values. */
export function assertWorldMoodState(state: WorldMoodState): void {
  for (const [name, value] of [
    ['mood', state.mood],
    ['stress', state.stress],
  ] as const) {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error(`resident mood ${name} must be within [0, 100]`);
    }
  }
  if (!Number.isFinite(state.recentLaborMs) || state.recentLaborMs < 0) {
    throw new Error('resident recentLaborMs must be non-negative');
  }
  if (!Number.isSafeInteger(state.moodSettledAt) || state.moodSettledAt < 0) {
    throw new Error('resident moodSettledAt must be a non-negative safe integer');
  }
  for (const bucket of state.laborBuckets) {
    if (!Number.isSafeInteger(bucket.at) || bucket.at < 0) {
      throw new Error('resident mood labor bucket time must be a non-negative safe integer');
    }
    if (!Number.isFinite(bucket.laborMs) || bucket.laborMs < 0) {
      throw new Error('resident mood labor bucket must be non-negative');
    }
  }
  if (state.lastMeal !== undefined) {
    const meal = state.lastMeal;
    if (!Number.isSafeInteger(meal.at) || meal.at < 0) {
      throw new Error('resident meal time must be a non-negative safe integer');
    }
    if (!Number.isInteger(meal.dietTier) || meal.dietTier < 0 || meal.dietTier > 3) {
      throw new Error('resident meal dietTier must be an integer in [0, 3]');
    }
  }
  if (state.illness !== undefined) {
    const illness = state.illness;
    if (illness.id.trim().length === 0) throw new Error('resident illness id must not be empty');
    if (!Number.isSafeInteger(illness.startedAt) || illness.startedAt < 0) {
      throw new Error('resident illness startedAt must be a non-negative safe integer');
    }
    if (illness.trigger !== 'overwork' && illness.trigger !== 'stress') {
      throw new Error('resident illness trigger must be overwork or stress');
    }
    if (!Number.isFinite(illness.severity) || illness.severity < 0 || illness.severity > 1) {
      throw new Error('resident illness severity must be within [0, 1]');
    }
    if (
      !Number.isFinite(illness.healthDecayPerSecond) ||
      illness.healthDecayPerSecond < 0 ||
      !Number.isSafeInteger(illness.recoverAtMs) ||
      illness.recoverAtMs < illness.startedAt
    ) {
      throw new Error('resident illness health decay or recovery instant is invalid');
    }
  }
}

/** The owner's own view: the only place mood and stress may be read out. */
export type ResidentMoodSelfView = {
  readonly mood: ResidentMoodState;
  readonly ill: boolean;
  readonly illness?: ResidentIllnessState;
  readonly efficiency: MoodEfficiency;
};

export function residentMoodSelfView(input: {
  readonly projection: Pick<WorldProjection, 'moodByAgent'>;
  readonly agentId: AgentId | string;
  readonly policy: ResidentMoodPolicy;
}): ResidentMoodSelfView {
  const state = residentMoodState(input.projection, input.agentId, input.policy);
  return {
    mood: { mood: state.mood, stress: state.stress },
    ill: state.illness !== undefined,
    ...(state.illness === undefined ? {} : { illness: state.illness }),
    efficiency: agentMoodEfficiency(input),
  };
}
