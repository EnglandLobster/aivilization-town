/**
 * `built-stock-v1` building law (Track B).
 *
 * The Wave 0 contract fixes the shape of a building (floors, spec reference, condition); this file
 * adds the parts of the definition law that a process needs: the money cost per square metre, the
 * facility capacity a floor use yields per square metre, and how much of the embodied material a
 * demolition returns instead of turning into waste.
 *
 * Every spec field is optional so a Wave 0 fixture that only lists materials, floors, area and
 * design life keeps validating. Absent values mean "this law says nothing": cost 0, capacity 0 and
 * the mechanism's default demolition recovery.
 */
import {
  BUILT_FLOOR_USES,
  assertBuiltStockTerms,
  builtFloorArea,
  isBuiltFloorUse,
  type BuiltFloorUse,
  type BuiltStockVersion,
  type BuiltStock,
  type StructuralSpec,
} from '../builtStock';
import { CONDITION_SCALE } from './depreciation';

/** Basis points of embodied material a demolition recovers when the spec does not say. */
export const DEFAULT_DEMOLITION_RECOVERY_BPS = 5_000;

/** A structural spec plus the cost, capacity and demolition clauses Track B executes. */
export type BuiltStockSpec = StructuralSpec & {
  /** Money per square metre of finished floor area. */
  readonly costPerM2?: number;
  /** Facility units per square metre, by the use of the floor. */
  readonly capacityPerM2?: Readonly<Partial<Record<BuiltFloorUse, number>>>;
  /** Basis points (0–10,000) of embodied material recovered on demolition. */
  readonly demolitionRecoveryBps?: number;
};

/** The definition's building law: structural specs with the Track B clauses. */
export type BuiltStockLaw = {
  readonly version: BuiltStockVersion;
  readonly specs: readonly BuiltStockSpec[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isBasisPoints = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 10_000;

/** Throws `invalid-built-stock-law:<detail>`. */
export function assertBuiltStockLaw(law: BuiltStockLaw): void {
  if (!isRecord(law)) throw new Error('invalid-built-stock-law:shape');
  // The Wave 0 validator owns the frozen fields; this one adds only the Track B clauses.
  assertBuiltStockTerms({ version: law.version, specs: law.specs });
  for (const spec of law.specs) {
    if (spec.costPerM2 !== undefined && !isNonNegative(spec.costPerM2))
      throw new Error(`invalid-built-stock-law:cost:${spec.specId}`);
    if (spec.capacityPerM2 !== undefined) {
      if (!isRecord(spec.capacityPerM2))
        throw new Error(`invalid-built-stock-law:capacity:${spec.specId}`);
      for (const [use, rate] of Object.entries(spec.capacityPerM2)) {
        if (!isBuiltFloorUse(use) || !isNonNegative(rate))
          throw new Error(`invalid-built-stock-law:capacity:${spec.specId}:${use}`);
      }
    }
    if (spec.demolitionRecoveryBps !== undefined && !isBasisPoints(spec.demolitionRecoveryBps))
      throw new Error(`invalid-built-stock-law:recovery:${spec.specId}`);
  }
}

/** The spec a building references; a missing id is a programming or definition error. */
export function builtStockSpec(law: BuiltStockLaw, specId: string): BuiltStockSpec {
  const spec = law.specs.find((entry) => entry.specId === specId);
  if (spec === undefined) throw new Error(`unknown-built-stock-spec:${specId}`);
  return spec;
}

/** Total finished floor area, in square metres. */
export function builtStockFloorArea(building: BuiltStock): number {
  return builtFloorArea(building);
}

/** The money a new build of this shape costs at the law's price per square metre. */
export function builtConstructionCost(building: BuiltStock, spec: BuiltStockSpec): number {
  if (spec.costPerM2 === undefined) return 0;
  return Math.round(builtFloorArea(building) * spec.costPerM2);
}

/** Facility units one floor use yields: floor area × the law's units per square metre. */
export function builtCapacityForUse(
  building: BuiltStock,
  spec: BuiltStockSpec,
  use: BuiltFloorUse,
): number {
  const rate = spec.capacityPerM2?.[use];
  if (rate === undefined || rate === 0) return 0;
  let area = 0;
  for (const floor of building.floors) if (floor.use === use) area += floor.areaM2;
  return Math.floor(area * rate);
}

/** Every use's derived capacity, in the contract's stable use order. */
export function builtCapacityByUse(
  building: BuiltStock,
  spec: BuiltStockSpec,
): Readonly<Record<BuiltFloorUse, number>> {
  const capacity = {} as Record<BuiltFloorUse, number>;
  for (const use of BUILT_FLOOR_USES) capacity[use] = builtCapacityForUse(building, spec, use);
  return capacity;
}

/** The goods embodied in a building, per square metre of each floor, in sorted key order. */
export function builtEmbodiedMaterials(
  building: BuiltStock,
  spec: BuiltStockSpec,
): Readonly<Record<string, number>> {
  const goods = Object.keys(spec.materialCosts).sort();
  const embodied: Record<string, number> = {};
  for (const good of goods) {
    const perM2 = spec.materialCosts[good];
    if (perM2 === undefined || perM2 === 0) continue;
    let quantity = 0;
    for (const floor of building.floors) quantity += floor.areaM2 * perM2;
    if (quantity !== 0) embodied[good] = quantity;
  }
  return embodied;
}

/**
 * What a demolition returns: part of each embodied good is recovered, the rest becomes waste.
 *
 * The split is exact: `recovered + waste === embodied` for every good, and the recovered share is
 * the law's basis points scaled by the building's condition (a ruin yields less). Integer basis
 * points keep the split reproducible across replays.
 */
export function builtDemolitionYield(
  building: BuiltStock,
  spec: BuiltStockSpec,
  conditionUnits: number,
): {
  readonly recoveredGoods: Readonly<Record<string, number>>;
  readonly wasteGoods: Readonly<Record<string, number>>;
} {
  const embodied = builtEmbodiedMaterials(building, spec);
  const recoveryBps = spec.demolitionRecoveryBps ?? DEFAULT_DEMOLITION_RECOVERY_BPS;
  const conditionScaledBps = Math.floor((recoveryBps * conditionUnits) / CONDITION_SCALE);
  const recoveredGoods: Record<string, number> = {};
  const wasteGoods: Record<string, number> = {};
  for (const [good, quantity] of Object.entries(embodied)) {
    const recovered = Math.floor((quantity * conditionScaledBps) / 10_000);
    recoveredGoods[good] = recovered;
    wasteGoods[good] = quantity - recovered;
  }
  return { recoveredGoods, wasteGoods };
}

/** Adds two goods ledgers, dropping zero entries so an empty result has no keys. */
export function addGoodsLedgers(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  const sum: Record<string, number> = {};
  for (const key of [...Object.keys(left), ...Object.keys(right)].sort()) {
    const quantity = (left[key] ?? 0) + (right[key] ?? 0);
    if (quantity !== 0) sum[key] = quantity;
  }
  return sum;
}
