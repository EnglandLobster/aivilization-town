/**
 * `built-stock-v1` aggregate and replay applier (Track B).
 *
 * The ledger owns the buildings on the town's parcels. A building changes only through one of the
 * three frozen W2a facts: it is completed, renovated (which also carries an added floor or a use
 * change), or demolished. The applier below is the sole state transition: it validates the fact
 * against the building law kept beside the ledger, recomputes the exact integer condition from the
 * law (so a replay never trusts a float to reproduce a remainder), and refuses anything the fact
 * cannot prove.
 *
 * Lazy depreciation is not an event. `settleBuiltStockLedger` is a deterministic read-time
 * settlement over the same integers; because the settlement is additive, one final settlement and
 * any number of intermediate ones produce the same ledger.
 */
import {
  BUILT_STOCK_VERSION,
  assertBuiltStock,
  builtFloorArea,
  isBuiltFloorUse,
  type BuiltFloor,
  type BuiltFloorUse,
  type BuiltStock,
} from '../builtStock';
import {
  addGoodsLedgers,
  assertBuiltStockLaw,
  builtDemolitionYield,
  builtStockSpec,
  type BuiltStockLaw,
  type BuiltStockSpec,
} from './law';
import {
  assertBuiltStockCondition,
  conditionNumberToUnits,
  conditionUnitsToNumber,
  restoredCondition,
  settleConditionTime,
  type BuiltBuilding,
  type BuiltStockCondition,
} from './depreciation';

export const BUILT_STOCK_LEDGER_VERSION = BUILT_STOCK_VERSION;

/** The projection slice a built-stock town keeps in `premises.builtStock`. */
export type BuiltStockLedger = {
  readonly version: typeof BUILT_STOCK_LEDGER_VERSION;
  /** The definition law this ledger was opened with; immutable for the life of the town. */
  readonly law: BuiltStockLaw;
  /** Each parcel's floor-area ceiling, seeded from the definition beside the law. */
  readonly parcelAreaM2: Readonly<Record<string, number>>;
  readonly buildings: Readonly<Record<string, BuiltBuilding>>;
  /** Process ids already consumed; a second completion of one process is refused. */
  readonly completedProcessIds: readonly string[];
  /** Goods returned by demolitions, accumulated as a materials-stock input. */
  readonly recoveredGoods: Readonly<Record<string, number>>;
  /** Goods that became waste on demolition, ready for the waste-stock stream. */
  readonly wasteGoods: Readonly<Record<string, number>>;
};

/** One committed built-stock fact, structurally identical to the W2a event payload. */
export type BuiltStockFact = {
  readonly type: 'BuiltStockCompleted' | 'BuiltStockRenovated' | 'BuiltStockDemolished';
  readonly buildingId: string;
  readonly parcelId: string;
  readonly at: number;
  readonly change: 'completed' | 'renovated' | 'added-floor' | 'use-changed' | 'demolished';
  readonly floors?: readonly BuiltFloor[];
  readonly condition?: number;
  readonly use?: BuiltFloorUse;
  readonly recoveredGoods?: Readonly<Record<string, number>>;
  readonly wasteGoods?: Readonly<Record<string, number>>;
  readonly specId?: string;
  readonly processId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isCondition = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const isGoods = (value: unknown): value is Readonly<Record<string, number>> => {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return Object.entries(value).every(
    ([good, quantity]) =>
      isName(good) && typeof quantity === 'number' && Number.isFinite(quantity) && quantity >= 0,
  );
};

/** An empty ledger opened with one town's law and parcel ceilings. */
export function emptyBuiltStockLedger(
  law: BuiltStockLaw,
  parcelAreaM2: Readonly<Record<string, number>> = {},
): BuiltStockLedger {
  assertBuiltStockLaw(law);
  assertParcelAreaMap(parcelAreaM2);
  return {
    version: BUILT_STOCK_LEDGER_VERSION,
    law,
    parcelAreaM2,
    buildings: {},
    completedProcessIds: [],
    recoveredGoods: {},
    wasteGoods: {},
  };
}

function assertParcelAreaMap(parcelAreaM2: Readonly<Record<string, number>>): void {
  if (!isRecord(parcelAreaM2)) throw new Error('invalid-built-stock-ledger:parcels');
  for (const [parcelId, area] of Object.entries(parcelAreaM2)) {
    if (!isName(parcelId) || typeof area !== 'number' || !Number.isFinite(area) || area <= 0)
      throw new Error(`invalid-built-stock-ledger:parcel:${parcelId}`);
  }
}

/** Throws `invalid-built-stock-ledger:<detail>`. */
export function assertBuiltStockLedger(ledger: BuiltStockLedger): void {
  if (!isRecord(ledger) || ledger.version !== BUILT_STOCK_LEDGER_VERSION)
    throw new Error('invalid-built-stock-ledger:version');
  assertBuiltStockLaw(ledger.law);
  assertParcelAreaMap(ledger.parcelAreaM2);
  if (!isRecord(ledger.buildings)) throw new Error('invalid-built-stock-ledger:buildings');
  for (const building of Object.values(ledger.buildings)) {
    assertBuiltBuilding(building, ledger.law);
  }
  for (const parcelId of Object.keys(ledger.parcelAreaM2)) {
    const buildings = buildingsOnParcel(ledger, parcelId);
    if (buildings.length === 0) continue;
    const area = buildings.reduce((sum, building) => sum + builtFloorArea(building), 0);
    if (area > ledger.parcelAreaM2[parcelId]!)
      throw new Error(`invalid-built-stock-ledger:parcel-over-limit:${parcelId}`);
  }
  if (!Array.isArray(ledger.completedProcessIds) || !ledger.completedProcessIds.every(isName))
    throw new Error('invalid-built-stock-ledger:processes');
  if (new Set(ledger.completedProcessIds).size !== ledger.completedProcessIds.length)
    throw new Error('invalid-built-stock-ledger:duplicate-process');
  for (const goods of [ledger.recoveredGoods, ledger.wasteGoods]) {
    if (!isGoods(goods)) throw new Error('invalid-built-stock-ledger:goods');
  }
}

/** Throws `invalid-built-stock-building:<detail>`. */
export function assertBuiltBuilding(building: BuiltBuilding, law: BuiltStockLaw): void {
  if (typeof building !== 'object' || building === null || building.version !== BUILT_STOCK_VERSION)
    throw new Error('invalid-built-stock-building:version');
  if (!isName(building.buildingId) || !isName(building.parcelId) || !isName(building.specId))
    throw new Error('invalid-built-stock-building:id');
  builtStockSpec(law, building.specId);
  // The frozen validator owns the structural ceiling; state.ts's optional field makes this the
  // same building shape plus the integer condition bookkeeping.
  assertBuiltStock(building, law.specs);
  if (building.floors.length === 0) throw new Error('invalid-built-stock-building:floors');
  const levels = new Set<number>();
  for (const floor of building.floors) {
    if (typeof floor !== 'object' || floor === null)
      throw new Error('invalid-built-stock-building:floor');
    if (!Number.isSafeInteger(floor.level) || floor.level < 0)
      throw new Error('invalid-built-stock-building:floor-level');
    if (levels.has(floor.level)) throw new Error('invalid-built-stock-building:duplicate-level');
    levels.add(floor.level);
    if (typeof floor.areaM2 !== 'number' || !Number.isFinite(floor.areaM2) || floor.areaM2 <= 0)
      throw new Error('invalid-built-stock-building:floor-area');
    if (!isBuiltFloorUse(floor.use)) throw new Error('invalid-built-stock-building:floor-use');
  }
  assertBuiltStockCondition(building.state);
}

function sameFloors(
  left: readonly BuiltFloor[],
  right: readonly BuiltFloor[],
  compareUse: boolean,
): boolean {
  if (left.length !== right.length) return false;
  const byLevel = new Map(right.map((floor) => [floor.level, floor]));
  for (const floor of left) {
    const other = byLevel.get(floor.level);
    if (other === undefined || other.areaM2 !== floor.areaM2) return false;
    if (compareUse && other.use !== floor.use) return false;
  }
  return true;
}

function floorUseChanged(left: readonly BuiltFloor[], right: readonly BuiltFloor[]): boolean {
  const byLevel = new Map(right.map((floor) => [floor.level, floor]));
  return left.some((floor) => byLevel.get(floor.level)?.use !== floor.use);
}

function refute(detail: string): never {
  throw new Error(`invalid-built-stock-event:${detail}`);
}

function assertFloors(
  floors: readonly BuiltFloor[] | undefined,
): asserts floors is readonly BuiltFloor[] {
  if (floors === undefined || floors.length === 0) refute('floors');
  const levels = new Set<number>();
  for (const floor of floors) {
    if (!Number.isSafeInteger(floor.level) || floor.level < 0) refute('floor-level');
    if (levels.has(floor.level)) refute('duplicate-level');
    levels.add(floor.level);
    if (typeof floor.areaM2 !== 'number' || !Number.isFinite(floor.areaM2) || floor.areaM2 <= 0)
      refute('floor-area');
    if (!isBuiltFloorUse(floor.use)) refute('floor-use');
  }
}

/** The spec a building was built to. */
export function builtStockSpecOf(building: BuiltBuilding, law: BuiltStockLaw): BuiltStockSpec {
  return builtStockSpec(law, building.specId);
}

/**
 * Applies one committed built-stock fact. The only transition into the ledger; a fact that cannot
 * be reconciled with the law, the current building or its own arithmetic throws a stable error.
 */
export function applyBuiltStockEvent(
  ledger: BuiltStockLedger,
  fact: BuiltStockFact,
): BuiltStockLedger {
  assertBuiltStockLedger(ledger);
  if (!isName(fact.buildingId) || !isName(fact.parcelId)) refute('id');
  if (!isTime(fact.at)) refute('at');
  if (fact.processId !== undefined && !isName(fact.processId)) refute('process');
  if (fact.processId !== undefined && ledger.completedProcessIds.includes(fact.processId))
    refute('process-already-completed');
  if (fact.type !== 'BuiltStockCompleted' && fact.processId === undefined)
    refute('process-required');
  const nextProcesses =
    fact.processId === undefined
      ? ledger.completedProcessIds
      : [...ledger.completedProcessIds, fact.processId];

  switch (fact.type) {
    case 'BuiltStockCompleted': {
      if (fact.change !== 'completed') refute('change');
      if (ledger.buildings[fact.buildingId] !== undefined) refute('already-exists');
      assertFloors(fact.floors);
      if (!isCondition(fact.condition)) refute('condition');
      const buildingSpec = builtStockSpec(ledger.law, resolvedSpecId(fact, ledger));
      const state: BuiltStockCondition = {
        condition: fact.condition,
        conditionUnits: conditionNumberToUnits(fact.condition),
        builtAt: fact.at,
        lastChangedAt: fact.at,
        settledAt: fact.at,
        decayCarry: 0,
      };
      const building: BuiltBuilding = {
        version: BUILT_STOCK_VERSION,
        buildingId: fact.buildingId,
        parcelId: fact.parcelId,
        specId: buildingSpec.specId,
        floors: fact.floors.map((floor) => ({ ...floor })),
        state,
      };
      assertBuiltBuilding(building, ledger.law);
      assertParcelFits(ledger, building, undefined);
      return {
        ...ledger,
        buildings: { ...ledger.buildings, [building.buildingId]: building },
        completedProcessIds: nextProcesses,
      };
    }
    case 'BuiltStockRenovated': {
      const old = ledger.buildings[fact.buildingId];
      if (old === undefined) refute('unknown-building');
      if (old.parcelId !== fact.parcelId) refute('parcel-mismatch');
      if (fact.at < old.state.settledAt) refute('backwards');
      const buildingSpec = builtStockSpecOf(old, ledger.law);
      const settled = settleConditionTime(old.state, buildingSpec.designLifeMs, fact.at);
      let floors: readonly BuiltFloor[] = old.floors;
      let state: BuiltStockCondition;
      if (fact.change === 'renovated') {
        if (fact.floors !== undefined && !sameFloors(fact.floors, old.floors, true))
          refute('renovation-changes-floors');
        assertFloors(fact.floors ?? old.floors);
        if (!isCondition(fact.condition)) refute('condition');
        const targetUnits = conditionNumberToUnits(fact.condition);
        if (targetUnits <= settled.conditionUnits) refute('renovation-not-restoring');
        state = restoredCondition(settled, targetUnits, fact.at);
      } else if (fact.change === 'added-floor') {
        assertFloors(fact.floors);
        if (fact.floors.length !== old.floors.length + 1) refute('add-floor-count');
        const existing = fact.floors.filter((floor) =>
          old.floors.some((oldFloor) => oldFloor.level === floor.level),
        );
        if (!sameFloors(existing, old.floors, true)) refute('add-floor-changes-existing');
        floors = fact.floors.map((floor) => ({ ...floor }));
        if (!isCondition(fact.condition)) refute('condition');
        if (conditionNumberToUnits(fact.condition) !== settled.conditionUnits)
          refute('add-floor-condition-mismatch');
        state = { ...settled, lastChangedAt: fact.at };
      } else if (fact.change === 'use-changed') {
        assertFloors(fact.floors);
        if (!sameFloors(fact.floors, old.floors, false)) refute('use-change-moves-area');
        if (!floorUseChanged(fact.floors, old.floors)) refute('use-change-only-in-name');
        floors = fact.floors.map((floor) => ({ ...floor }));
        if (!isCondition(fact.condition)) refute('condition');
        if (conditionNumberToUnits(fact.condition) !== settled.conditionUnits)
          refute('use-change-condition-mismatch');
        state = { ...settled, lastChangedAt: fact.at };
      } else {
        refute('renovated-change');
      }
      const building: BuiltBuilding = {
        ...old,
        floors,
        state,
      };
      assertBuiltBuilding(building, ledger.law);
      assertParcelFits(ledger, building, old.buildingId);
      return {
        ...ledger,
        buildings: { ...ledger.buildings, [building.buildingId]: building },
        completedProcessIds: nextProcesses,
      };
    }
    case 'BuiltStockDemolished': {
      if (fact.change !== 'demolished') refute('change');
      const old = ledger.buildings[fact.buildingId];
      if (old === undefined) refute('unknown-building');
      if (old.parcelId !== fact.parcelId) refute('parcel-mismatch');
      if (fact.at < old.state.settledAt) refute('backwards');
      if (!isGoods(fact.recoveredGoods) || !isGoods(fact.wasteGoods)) refute('goods');
      const buildingSpec = builtStockSpecOf(old, ledger.law);
      const settled = settleConditionTime(old.state, buildingSpec.designLifeMs, fact.at);
      const expected = builtDemolitionYield(old, buildingSpec, settled.conditionUnits);
      if (
        !sameGoods(fact.recoveredGoods ?? {}, expected.recoveredGoods) ||
        !sameGoods(fact.wasteGoods ?? {}, expected.wasteGoods)
      )
        refute('demolition-not-conserving');
      const buildings = { ...ledger.buildings };
      delete buildings[fact.buildingId];
      return {
        ...ledger,
        buildings,
        completedProcessIds: nextProcesses,
        recoveredGoods: addGoodsLedgers(ledger.recoveredGoods, fact.recoveredGoods ?? {}),
        wasteGoods: addGoodsLedgers(ledger.wasteGoods, fact.wasteGoods ?? {}),
      };
    }
    default:
      return refute('type');
  }
}

function resolvedSpecId(fact: BuiltStockFact, ledger: BuiltStockLedger): string {
  if (fact.specId !== undefined) return fact.specId;
  // A Wave 0 completion may omit the optional spec id. Infer only when the law's specs make the
  // answer unique; ambiguity is a definition error, never a guess.
  if (ledger.law.specs.length === 1) return ledger.law.specs[0]!.specId;
  const floors = fact.floors ?? [];
  const matches = ledger.law.specs.filter(
    (spec) =>
      floors.length <= spec.maxFloors &&
      floors.every((floor) => floor.level < spec.maxFloors && floor.areaM2 <= spec.maxFloorAreaM2),
  );
  if (matches.length !== 1) refute('spec-unresolved');
  return matches[0]!.specId;
}

function assertParcelFits(
  ledger: BuiltStockLedger,
  building: BuiltBuilding,
  replacedBuildingId: string | undefined,
): void {
  const limit = ledger.parcelAreaM2[building.parcelId];
  if (limit === undefined) refute('unknown-parcel');
  let used = builtFloorArea(building);
  for (const other of Object.values(ledger.buildings)) {
    if (other.parcelId !== building.parcelId || other.buildingId === replacedBuildingId) continue;
    used += builtFloorArea(other);
  }
  if (used > limit) refute('parcel-area-above-limit');
}

function sameGoods(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if ((left[key] ?? 0) !== (right[key] ?? 0)) return false;
  return true;
}

/**
 * Settles every building to `at`; optional usage is a per-building integer wear in the same units.
 * Iteration is sorted so two replays with the same ledger settle in the same order.
 */
export function settleBuiltStockLedger(
  ledger: BuiltStockLedger,
  at: number,
  usageByBuilding: Readonly<Record<string, number>> = {},
): BuiltStockLedger {
  assertBuiltStockLedger(ledger);
  if (!isTime(at)) throw new Error('invalid-built-stock-settlement:at');
  const buildings: Record<string, BuiltBuilding> = {};
  for (const buildingId of Object.keys(ledger.buildings).sort()) {
    const building = ledger.buildings[buildingId]!;
    const spec = builtStockSpecOf(building, ledger.law);
    const usage = usageByBuilding[buildingId] ?? 0;
    if (!Number.isSafeInteger(usage) || usage < 0)
      throw new Error(`invalid-built-stock-settlement:usage:${buildingId}`);
    let state = settleConditionTime(building.state, spec.designLifeMs, at);
    if (usage > 0) {
      const conditionUnits = Math.max(0, state.conditionUnits - usage);
      state = {
        ...state,
        condition: conditionUnitsToNumber(conditionUnits),
        conditionUnits,
      };
    }
    buildings[buildingId] = { ...building, state };
  }
  return { ...ledger, buildings };
}

/** Every building on one parcel, in building-id order. */
export function buildingsOnParcel(ledger: BuiltStockLedger, parcelId: string): BuiltBuilding[] {
  return Object.values(ledger.buildings)
    .filter((building) => building.parcelId === parcelId)
    .sort((left, right) => left.buildingId.localeCompare(right.buildingId));
}

/** The contract building view (float condition) for a projection or an observation fact. */
export function builtStockOf(building: BuiltBuilding): BuiltStock {
  return building;
}

/**
 * The public condition in `[0, 1]` that downstream experience and W2b's fire-danger rate read.
 * It is deliberately just the settled fact: this track computes no experience or fire outcome.
 */
export function builtConditionOf(building: BuiltBuilding): number {
  return building.state.condition;
}
