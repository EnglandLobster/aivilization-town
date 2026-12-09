/**
 * `built-stock-v1` lazy depreciation (Track B).
 *
 * A building's condition is a durable integer, not a float that is nudged every tick. Condition is
 * measured in micro-units (`CONDITION_SCALE` = 1,000,000); time decays it linearly over the spec's
 * design life, and use removes integer wear units. Keeping a remainder (`decayCarry`) makes the
 * settlement exact and additive: settling once at `T` and settling at any sequence of intermediate
 * instants that ends at `T` produce the same condition and the same carry. That is what makes a
 * single genesis replay equal a live run that settled at every daily checkpoint.
 *
 * No clock, randomness or I/O: `at` and usage are arguments. The contract's float `condition` is
 * derived from the canonical integer, never the other way round.
 */
import type { BuiltStock, BuiltStockState } from '../builtStock';

/** Condition is a fixed-point integer: this many units equal 1.0. */
export const CONDITION_SCALE = 1_000_000;

/** The canonical condition, its settlement anchor and the carried remainder of the decay rate. */
export type BuiltStockCondition = BuiltStockState & {
  /** Canonical integer condition, `[0, CONDITION_SCALE]`; `condition` is derived from it. */
  readonly conditionUnits: number;
  /** The instant `conditionUnits` was last settled to. */
  readonly settledAt: number;
  /** Undivided numerator remainder, in `[0, designLifeMs)`. */
  readonly decayCarry: number;
};

/** A contract building with the integer condition bookkeeping beside its public float. */
export type BuiltBuilding = Omit<BuiltStock, 'state'> & {
  readonly state: BuiltStockCondition;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The contract's float view of a condition in `[0, 1]`, derived from the canonical integer. */
export function conditionUnitsToNumber(units: number): number {
  return units / CONDITION_SCALE;
}

/** The canonical integer for a contract condition; round-trips every integer unit exactly. */
export function conditionNumberToUnits(condition: number): number {
  return Math.round(condition * CONDITION_SCALE);
}

/** Throws `invalid-built-stock-condition:<detail>`. */
export function assertBuiltStockCondition(state: BuiltStockCondition): void {
  if (!isRecord(state)) throw new Error('invalid-built-stock-condition:shape');
  if (!isNonNegativeInteger(state.conditionUnits) || state.conditionUnits > CONDITION_SCALE)
    throw new Error('invalid-built-stock-condition:units');
  if (!isNonNegativeInteger(state.builtAt)) throw new Error('invalid-built-stock-condition:built');
  if (!isNonNegativeInteger(state.settledAt) || state.settledAt < state.builtAt)
    throw new Error('invalid-built-stock-condition:settled');
  if (
    !isNonNegativeInteger(state.decayCarry) ||
    !Number.isFinite(state.condition) ||
    conditionNumberToUnits(state.condition) !== state.conditionUnits
  )
    throw new Error('invalid-built-stock-condition:derived');
  if (state.lastChangedAt !== undefined && !isNonNegativeInteger(state.lastChangedAt))
    throw new Error('invalid-built-stock-condition:changed');
}

/** The condition view at a past or present instant, without mutating the building. */
export function conditionAt(building: BuiltBuilding, designLifeMs: number, at: number): number {
  return settleConditionTime(building.state, designLifeMs, at).conditionUnits;
}

/**
 * Settles elapsed time. The numerator is computed in BigInt because `elapsed × 1,000,000` can
 * exceed the safe integer range; the result is truncated to condition units and the remainder is
 * kept for the next settlement. The decay rate depends only on elapsed time, never on the current
 * condition, so the operation is additive.
 */
export function settleConditionTime(
  state: BuiltStockCondition,
  designLifeMs: number,
  at: number,
): BuiltStockCondition {
  if (!isNonNegativeInteger(at)) throw new Error('invalid-built-stock-decay:at');
  if (!isNonNegativeInteger(designLifeMs) || designLifeMs === 0)
    throw new Error('invalid-built-stock-decay:life');
  if (at < state.settledAt) throw new Error('invalid-built-stock-decay:backwards');
  if (at === state.settledAt) return state;
  const numerator =
    BigInt(at - state.settledAt) * BigInt(CONDITION_SCALE) + BigInt(state.decayCarry);
  const decay = numerator / BigInt(designLifeMs);
  const decayUnits = decay >= BigInt(state.conditionUnits) ? state.conditionUnits : Number(decay);
  const conditionUnits = state.conditionUnits - decayUnits;
  return {
    ...state,
    condition: conditionUnitsToNumber(conditionUnits),
    conditionUnits,
    settledAt: at,
    decayCarry: Number(numerator % BigInt(designLifeMs)),
  };
}

/** Removes integer wear units from a settled condition; a floor of zero is physical, not an error. */
export function applyConditionUsage(
  state: BuiltStockCondition,
  usageUnits: number,
): BuiltStockCondition {
  if (!isNonNegativeInteger(usageUnits)) throw new Error('invalid-built-stock-usage');
  const conditionUnits = Math.max(0, state.conditionUnits - usageUnits);
  if (conditionUnits === state.conditionUnits) return state;
  return { ...state, condition: conditionUnitsToNumber(conditionUnits), conditionUnits };
}

/** Settles time and then removes use wear, the one operation a touch or daily checkpoint calls. */
export function settleCondition(
  state: BuiltStockCondition,
  designLifeMs: number,
  at: number,
  usageUnits = 0,
): BuiltStockCondition {
  return applyConditionUsage(settleConditionTime(state, designLifeMs, at), usageUnits);
}

/** A restored state: full reset of the decay anchor and remainder at the process instant. */
export function restoredCondition(
  state: BuiltStockCondition,
  conditionUnits: number,
  at: number,
): BuiltStockCondition {
  if (!isNonNegativeInteger(conditionUnits) || conditionUnits > CONDITION_SCALE)
    throw new Error('invalid-built-stock-restoration');
  return {
    condition: conditionUnitsToNumber(conditionUnits),
    conditionUnits,
    builtAt: state.builtAt,
    lastChangedAt: at,
    settledAt: at,
    decayCarry: 0,
  };
}
