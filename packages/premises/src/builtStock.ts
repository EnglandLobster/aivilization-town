/**
 * `built-stock-v1` contract (W2a.1): a building is a durable stock, not a static capacity.
 *
 * Each parcel's building records its floors (area and use), the structural spec it was built to,
 * when it was completed and its condition. Condition decays lazily by a definition law and feeds
 * experience and (in W2b) fire risk. Every change to area, use, spec or condition goes through a
 * process event; this file only fixes the shape (RFC §4 D6–D7).
 *
 * Shape and structural validation only. The depreciation law, renovation/addition/demolition
 * handlers and the premises projection arrive with Track B.
 */

import { assertRequirement, type Requirement } from '@aivilization/industry';

export const BUILT_STOCK_VERSION = 'built-stock-v1' as const;
export type BuiltStockVersion = typeof BUILT_STOCK_VERSION;

/** What a floor is used for. A mixed building has a use per floor (shop below, home above). */
export const BUILT_FLOOR_USES = [
  'residential',
  'commercial',
  'industrial',
  'public',
  'storage',
] as const;
export type BuiltFloorUse = (typeof BUILT_FLOOR_USES)[number];

/** A building law: the materials, floor and area limits, cost and design life. */
export type StructuralSpec = {
  readonly specId: string;
  /** Calibrated goods consumed per square metre; names are definition data. */
  readonly materialCosts: Readonly<Record<string, number>>;
  /**
   * S1 additive field: the same construction material demand expressed as use requirements, each
   * `Requirement.quantity` being units per square metre. When present the builder may satisfy each
   * slot with any batch/profile that meets it; the calibrated `materialCosts` stays for legacy
   * definitions and demolition/embodied accounting.
   */
  readonly materialRequirements?: readonly Requirement[];
  readonly maxFloors: number;
  readonly maxFloorAreaM2: number;
  /** One person's work on a square metre, in milliseconds. */
  readonly workMsPerSqm: number;
  /** Design life in simulation milliseconds. */
  readonly designLifeMs: number;
};

/** One floor: its level (floor 0 is the ground floor) and its area and use. */
export type BuiltFloor = {
  readonly level: number;
  readonly areaM2: number;
  readonly use: BuiltFloorUse;
};

/** What a building is put up for: one use throughout, or a shop below and homes above. */
export type BuildingUse = BuiltFloorUse | 'mixed';

/**
 * The floors of a new building, counted from the ground floor (level 0) and all of one size, or
 * undefined when the structure cannot hold them. A mixed building needs an upstairs.
 */
export function buildingFloors(
  areaM2: number,
  use: BuildingUse,
  spec: Pick<StructuralSpec, 'maxFloors' | 'maxFloorAreaM2'>,
): readonly BuiltFloor[] | undefined {
  if (!isPositive(areaM2)) return undefined;
  const count = Math.max(use === 'mixed' ? 2 : 1, Math.ceil(areaM2 / spec.maxFloorAreaM2));
  if (count > spec.maxFloors) return undefined;
  return Array.from({ length: count }, (_, level) => ({
    level,
    areaM2: areaM2 / count,
    use: use !== 'mixed' ? use : level === 0 ? 'commercial' : 'residential',
  }));
}

const FLOOR_ACTIVITIES: Readonly<Record<BuiltFloorUse, readonly string[]>> = {
  residential: ['sleep', 'socialize'],
  commercial: ['trade', 'work', 'socialize'],
  industrial: ['work', 'produce', 'trade'],
  public: ['socialize'],
  storage: ['work'],
};

/** What people can do in a building: what each of its floors is for. */
export const floorActivities = (floors: readonly BuiltFloor[]): readonly string[] => [
  ...new Set(floors.flatMap((floor) => FLOOR_ACTIVITIES[floor.use])),
];

/** One person's home takes this much floor. */
const HOME_AREA_M2 = 20;

/** How many people can live on a building's residential floors. */
export const homesOn = (floors: readonly BuiltFloor[]): number =>
  Math.floor(floorAreaFor(floors, (use) => use === 'residential') / HOME_AREA_M2);

/** How many people its other floors hold, at the town's floor area a person. */
export const workRoomOn = (floors: readonly BuiltFloor[], areaPerOccupant: number): number =>
  Math.floor(floorAreaFor(floors, (use) => use !== 'residential') / areaPerOccupant);

const floorAreaFor = (floors: readonly BuiltFloor[], counts: (use: BuiltFloorUse) => boolean) =>
  floors.reduce((sum, floor) => sum + (counts(floor.use) ? floor.areaM2 : 0), 0);

/** The mutable condition of a built stock, changed only by process events or the decay law. */
export type BuiltStockState = {
  /** `[0, 1]`; 1 is new. */
  readonly condition: number;
  readonly builtAt: number;
  /** Set when a process last changed the stock; absent for founding stock. */
  readonly lastChangedAt?: number;
};

/** One building on one parcel. */
export type BuiltStock = {
  readonly version: BuiltStockVersion;
  readonly buildingId: string;
  readonly parcelId: string;
  readonly specId: string;
  readonly floors: readonly BuiltFloor[];
  readonly state: BuiltStockState;
};

/** The definition's building laws. */
export type BuiltStockTerms = {
  readonly version: BuiltStockVersion;
  readonly specs: readonly StructuralSpec[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** True when `value` is a frozen floor use. */
export function isBuiltFloorUse(value: unknown): value is BuiltFloorUse {
  return (BUILT_FLOOR_USES as readonly unknown[]).includes(value);
}

/** Throws `invalid-built-stock-terms:<detail>`. */
export function assertBuiltStockTerms(terms: BuiltStockTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-built-stock-terms:shape');
  if (terms.version !== BUILT_STOCK_VERSION)
    throw new Error(`invalid-built-stock-terms:version:${String(terms.version)}`);
  if (!isArrayOf(terms.specs) || terms.specs.length === 0)
    throw new Error('invalid-built-stock-terms:specs');
  const ids = new Set<string>();
  for (const spec of terms.specs) {
    if (!isRecord(spec)) throw new Error('invalid-built-stock-terms:spec');
    if (!isName(spec.specId)) throw new Error('invalid-built-stock-terms:spec:id');
    if (ids.has(spec.specId))
      throw new Error(`invalid-built-stock-terms:spec:duplicate:${spec.specId}`);
    ids.add(spec.specId);
    if (!isRecord(spec.materialCosts) || Object.keys(spec.materialCosts).length === 0)
      throw new Error(`invalid-built-stock-terms:spec:materials:${spec.specId}`);
    for (const [good, amount] of Object.entries(spec.materialCosts)) {
      if (!isName(good) || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)
        throw new Error(`invalid-built-stock-terms:spec:material:${spec.specId}:${good}`);
    }
    if (spec.materialRequirements !== undefined) {
      if (!Array.isArray(spec.materialRequirements) || spec.materialRequirements.length === 0)
        throw new Error(`invalid-built-stock-terms:spec:material-requirements:${spec.specId}`);
      for (const requirement of spec.materialRequirements) {
        try {
          assertRequirement(requirement);
        } catch (error) {
          throw new Error(
            `invalid-built-stock-terms:spec:material-requirement:${spec.specId}:${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    if (!Number.isSafeInteger(spec.maxFloors) || spec.maxFloors < 1)
      throw new Error(`invalid-built-stock-terms:spec:max-floors:${spec.specId}`);
    if (!isPositive(spec.maxFloorAreaM2))
      throw new Error(`invalid-built-stock-terms:spec:max-area:${spec.specId}`);
    if (!Number.isSafeInteger(spec.workMsPerSqm) || spec.workMsPerSqm <= 0)
      throw new Error(`invalid-built-stock-terms:spec:work:${spec.specId}`);
    if (!isPositive(spec.designLifeMs))
      throw new Error(`invalid-built-stock-terms:spec:design-life:${spec.specId}`);
  }
}

/** Throws `invalid-built-stock:<detail>`. */
export function assertBuiltStock(stock: BuiltStock, specs: readonly StructuralSpec[] = []): void {
  if (!isRecord(stock)) throw new Error('invalid-built-stock:shape');
  if (stock.version !== BUILT_STOCK_VERSION)
    throw new Error(`invalid-built-stock:version:${String(stock.version)}`);
  if (!isName(stock.buildingId) || !isName(stock.parcelId) || !isName(stock.specId))
    throw new Error('invalid-built-stock:id');
  if (!isArrayOf(stock.floors) || stock.floors.length === 0)
    throw new Error('invalid-built-stock:floors');
  const spec = specs.find((entry) => entry.specId === stock.specId);
  if (specs.length > 0 && spec === undefined)
    throw new Error(`invalid-built-stock:unknown-spec:${stock.specId}`);
  const levels = new Set<number>();
  for (const floor of stock.floors) {
    if (!isRecord(floor)) throw new Error('invalid-built-stock:floor');
    if (!Number.isSafeInteger(floor.level) || floor.level < 0)
      throw new Error('invalid-built-stock:floor:level');
    if (levels.has(floor.level))
      throw new Error(`invalid-built-stock:floor:duplicate:${String(floor.level)}`);
    levels.add(floor.level);
    if (!isPositive(floor.areaM2)) throw new Error('invalid-built-stock:floor:area');
    if (!isBuiltFloorUse(floor.use)) throw new Error('invalid-built-stock:floor:use');
    if (spec !== undefined) {
      if (floor.level >= spec.maxFloors)
        throw new Error(`invalid-built-stock:floor:above-spec:${stock.buildingId}`);
      if (floor.areaM2 > spec.maxFloorAreaM2)
        throw new Error(`invalid-built-stock:floor:area-above-spec:${stock.buildingId}`);
    }
  }
  const state = stock.state;
  if (!isRecord(state)) throw new Error('invalid-built-stock:state');
  if (
    typeof state.condition !== 'number' ||
    !Number.isFinite(state.condition) ||
    state.condition < 0 ||
    state.condition > 1
  )
    throw new Error('invalid-built-stock:condition');
  if (!Number.isSafeInteger(state.builtAt) || state.builtAt < 0)
    throw new Error('invalid-built-stock:built-at');
  if (state.lastChangedAt !== undefined && !Number.isSafeInteger(state.lastChangedAt))
    throw new Error('invalid-built-stock:last-changed-at');
}

/** The total floor area of a building; capacity derives from this and a facility map. */
export function builtFloorArea(stock: BuiltStock): number {
  return stock.floors.reduce((sum, floor) => sum + floor.areaM2, 0);
}
