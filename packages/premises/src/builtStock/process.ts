/**
 * `built-stock-v1` processes (Track B).
 *
 * New build, renovation, an added floor, a use change and demolition are process completions, never
 * direct writes. A process is opened with a plan, records work, and only `completeBuiltStockProcess`
 * can turn it into one built-stock fact; the aggregate then applies that fact. That is the whole
 * "no process, no change to built stock" invariant: there is no other producer.
 *
 * The decisions are pure. They receive the definition law and the parcel area limits as data and
 * return either one fact plus the next ledger, or a stable refusal reason.
 */
import { isBuiltFloorUse, type BuiltFloor } from '../builtStock';
import {
  applyBuiltStockEvent,
  builtStockSpecOf,
  type BuiltStockFact,
  type BuiltStockLedger,
} from './aggregate';
import {
  conditionNumberToUnits,
  conditionUnitsToNumber,
  settleConditionTime,
  type BuiltBuilding,
} from './depreciation';
import {
  builtDemolitionYield,
  builtStockSpec,
  type BuiltStockLaw,
  type BuiltStockSpec,
} from './law';

export type BuiltStockProcessKind =
  | 'new-build'
  | 'renovate'
  | 'add-floor'
  | 'change-use'
  | 'demolish';

export type BuiltStockProcessPlan =
  | {
      readonly kind: 'new-build';
      readonly specId: string;
      readonly floors: readonly BuiltFloor[];
    }
  | { readonly kind: 'renovate'; readonly targetCondition: number }
  | { readonly kind: 'add-floor'; readonly floor: BuiltFloor }
  | { readonly kind: 'change-use'; readonly floors: readonly BuiltFloor[] }
  | { readonly kind: 'demolish' };

/** One process session; the application layer owns when it is opened and worked. */
export type BuiltStockProcess = {
  readonly processId: string;
  readonly buildingId: string;
  readonly parcelId: string;
  readonly openedAt: number;
  readonly requiredWorkMs: number;
  readonly workedMs: number;
  readonly status: 'open' | 'cancelled';
  readonly plan: BuiltStockProcessPlan;
};

/** The definition context a decision needs: the law and each parcel's floor-area ceiling. */
export type BuiltStockContext = {
  readonly law: BuiltStockLaw;
  readonly parcelAreaM2: Readonly<Record<string, number>>;
};

export type BuiltStockAcceptance = {
  readonly accepted: true;
  readonly event: BuiltStockFact;
  readonly next: BuiltStockLedger;
};

export type BuiltStockRefusal = { readonly accepted: false; readonly reason: string };

export type BuiltStockDecision = BuiltStockAcceptance | BuiltStockRefusal;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const refuse = (reason: string): BuiltStockRefusal => ({ accepted: false, reason });

/** Opens a process; the caller has already decided that the work is allowed to begin. */
export function openBuiltStockProcess(input: {
  readonly processId: string;
  readonly buildingId: string;
  readonly parcelId: string;
  readonly openedAt: number;
  readonly requiredWorkMs: number;
  readonly plan: BuiltStockProcessPlan;
}): BuiltStockProcess {
  if (!isName(input.processId) || !isName(input.buildingId) || !isName(input.parcelId))
    throw new Error('invalid-built-stock-process:id');
  if (!isTime(input.openedAt)) throw new Error('invalid-built-stock-process:opened-at');
  if (!Number.isSafeInteger(input.requiredWorkMs) || input.requiredWorkMs <= 0)
    throw new Error('invalid-built-stock-process:work');
  return {
    processId: input.processId,
    buildingId: input.buildingId,
    parcelId: input.parcelId,
    openedAt: input.openedAt,
    requiredWorkMs: input.requiredWorkMs,
    workedMs: 0,
    status: 'open',
    plan: input.plan,
  };
}

/** Records work toward completion; a cancelled or over-worked session is refused. */
export function recordBuiltStockWork(
  process: BuiltStockProcess,
  workMs: number,
): BuiltStockProcess {
  if (process.status !== 'open') throw new Error('invalid-built-stock-process:not-open');
  if (!Number.isSafeInteger(workMs) || workMs <= 0)
    throw new Error('invalid-built-stock-process:work-step');
  return { ...process, workedMs: process.workedMs + workMs };
}

/** Cancels a process; nothing in the ledger was touched and nothing will be. */
export function cancelBuiltStockProcess(process: BuiltStockProcess): BuiltStockProcess {
  if (process.status !== 'open') throw new Error('invalid-built-stock-process:not-open');
  return { ...process, status: 'cancelled' };
}

function validFloors(floors: readonly BuiltFloor[]): boolean {
  const levels = new Set<number>();
  return (
    floors.length > 0 &&
    floors.every((floor) => {
      if (!Number.isSafeInteger(floor.level) || floor.level < 0 || levels.has(floor.level))
        return false;
      levels.add(floor.level);
      return (
        typeof floor.areaM2 === 'number' &&
        Number.isFinite(floor.areaM2) &&
        floor.areaM2 > 0 &&
        isBuiltFloorUse(floor.use)
      );
    })
  );
}

function totalFloorArea(floors: readonly BuiltFloor[]): number {
  return floors.reduce((sum, floor) => sum + floor.areaM2, 0);
}

function floorsWithinSpec(floors: readonly BuiltFloor[], spec: BuiltStockSpec): string | undefined {
  if (floors.length > spec.maxFloors) return 'floors-above-spec';
  if (floors.some((floor) => floor.level >= spec.maxFloors)) return 'floor-level-above-spec';
  if (floors.some((floor) => floor.areaM2 > spec.maxFloorAreaM2)) return 'floor-area-above-spec';
  return undefined;
}

function parcelLimit(context: BuiltStockContext, parcelId: string): number | undefined {
  const limit = context.parcelAreaM2[parcelId];
  return typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : undefined;
}

function sameFootprint(left: readonly BuiltFloor[], right: readonly BuiltFloor[]): boolean {
  if (left.length !== right.length) return false;
  const byLevel = new Map(right.map((floor) => [floor.level, floor]));
  return left.every((floor) => byLevel.get(floor.level)?.areaM2 === floor.areaM2);
}

function changedUse(left: readonly BuiltFloor[], right: readonly BuiltFloor[]): boolean {
  const byLevel = new Map(right.map((floor) => [floor.level, floor]));
  return left.some((floor) => byLevel.get(floor.level)?.use !== floor.use);
}

function currentCondition(building: BuiltBuilding, spec: BuiltStockSpec, at: number): number {
  return settleConditionTime(building.state, spec.designLifeMs, at).conditionUnits;
}

function planFact(
  process: BuiltStockProcess,
  ledger: BuiltStockLedger,
  context: BuiltStockContext,
  at: number,
):
  | { readonly ok: true; readonly fact: BuiltStockFact }
  | { readonly ok: false; readonly reason: string } {
  const building = ledger.buildings[process.buildingId];
  const plan = process.plan;
  switch (plan.kind) {
    case 'new-build': {
      if (building !== undefined) return { ok: false, reason: 'building-already-exists' };
      if (!validFloors(plan.floors)) return { ok: false, reason: 'invalid-floors' };
      let spec: BuiltStockSpec;
      try {
        spec = builtStockSpec(context.law, plan.specId);
      } catch {
        return { ok: false, reason: 'unknown-spec' };
      }
      const specReason = floorsWithinSpec(plan.floors, spec);
      if (specReason !== undefined) return { ok: false, reason: specReason };
      const limit = parcelLimit(context, process.parcelId);
      if (limit === undefined) return { ok: false, reason: 'unknown-parcel' };
      if (totalFloorArea(plan.floors) > limit)
        return { ok: false, reason: 'parcel-area-above-limit' };
      return {
        ok: true,
        fact: {
          type: 'BuiltStockCompleted',
          buildingId: process.buildingId,
          parcelId: process.parcelId,
          at,
          change: 'completed',
          floors: plan.floors.map((floor) => ({ ...floor })),
          condition: 1,
          specId: spec.specId,
          processId: process.processId,
        },
      };
    }
    case 'renovate': {
      if (building === undefined) return { ok: false, reason: 'unknown-building' };
      if (
        !Number.isFinite(plan.targetCondition) ||
        plan.targetCondition <= 0 ||
        plan.targetCondition > 1
      )
        return { ok: false, reason: 'invalid-target-condition' };
      const spec = builtStockSpecOf(building, context.law);
      const targetUnits = conditionNumberToUnits(plan.targetCondition);
      if (targetUnits <= currentCondition(building, spec, at))
        return { ok: false, reason: 'renovation-not-restoring' };
      return {
        ok: true,
        fact: {
          type: 'BuiltStockRenovated',
          buildingId: process.buildingId,
          parcelId: process.parcelId,
          at,
          change: 'renovated',
          condition: conditionUnitsToNumber(targetUnits),
          processId: process.processId,
        },
      };
    }
    case 'add-floor': {
      if (building === undefined) return { ok: false, reason: 'unknown-building' };
      if (!validFloors([plan.floor])) return { ok: false, reason: 'invalid-floor' };
      const spec = builtStockSpecOf(building, context.law);
      const floors = [...building.floors, plan.floor];
      const specReason = floorsWithinSpec(floors, spec);
      if (specReason !== undefined) return { ok: false, reason: specReason };
      const limit = parcelLimit(context, process.parcelId);
      if (limit === undefined) return { ok: false, reason: 'unknown-parcel' };
      if (totalFloorArea(floors) > limit) return { ok: false, reason: 'parcel-area-above-limit' };
      return {
        ok: true,
        fact: {
          type: 'BuiltStockRenovated',
          buildingId: process.buildingId,
          parcelId: process.parcelId,
          at,
          change: 'added-floor',
          floors: floors.map((floor) => ({ ...floor })),
          condition: conditionUnitsToNumber(currentCondition(building, spec, at)),
          processId: process.processId,
        },
      };
    }
    case 'change-use': {
      if (building === undefined) return { ok: false, reason: 'unknown-building' };
      if (!validFloors(plan.floors)) return { ok: false, reason: 'invalid-floors' };
      if (!sameFootprint(plan.floors, building.floors))
        return { ok: false, reason: 'use-change-moves-area' };
      if (!changedUse(plan.floors, building.floors))
        return { ok: false, reason: 'use-change-only-in-name' };
      const spec = builtStockSpecOf(building, context.law);
      const changed = plan.floors.filter(
        (floor) =>
          building.floors.find((oldFloor) => oldFloor.level === floor.level)?.use !== floor.use,
      );
      const onlyChangedUse = changed.length === 1 ? changed[0]!.use : undefined;
      return {
        ok: true,
        fact: {
          type: 'BuiltStockRenovated',
          buildingId: process.buildingId,
          parcelId: process.parcelId,
          at,
          change: 'use-changed',
          floors: plan.floors.map((floor) => ({ ...floor })),
          condition: conditionUnitsToNumber(currentCondition(building, spec, at)),
          ...(onlyChangedUse === undefined ? {} : { use: onlyChangedUse }),
          processId: process.processId,
        },
      };
    }
    case 'demolish': {
      if (building === undefined) return { ok: false, reason: 'unknown-building' };
      const spec = builtStockSpecOf(building, context.law);
      const conditionUnits = currentCondition(building, spec, at);
      const { recoveredGoods, wasteGoods } = builtDemolitionYield(building, spec, conditionUnits);
      return {
        ok: true,
        fact: {
          type: 'BuiltStockDemolished',
          buildingId: process.buildingId,
          parcelId: process.parcelId,
          at,
          change: 'demolished',
          recoveredGoods,
          wasteGoods,
          processId: process.processId,
        },
      };
    }
  }
}

/**
 * Completes an open process whose work is done. Returns the one fact and the next ledger, or a
 * refusal with nothing changed.
 */
export function completeBuiltStockProcess(
  ledger: BuiltStockLedger,
  process: BuiltStockProcess,
  context: BuiltStockContext,
  at: number,
): BuiltStockDecision {
  if (process.status !== 'open') return refuse('process-not-open');
  if (!isTime(at) || at < process.openedAt) return refuse('invalid-completion-time');
  if (process.workedMs < process.requiredWorkMs) return refuse('work-incomplete');
  const planned = planFact(process, ledger, context, at);
  if (!planned.ok) return refuse(planned.reason);
  try {
    const next = applyBuiltStockEvent(ledger, planned.fact);
    return { accepted: true, event: planned.fact, next };
  } catch (error) {
    return refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);
  }
}
