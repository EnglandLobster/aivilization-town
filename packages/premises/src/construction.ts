/**
 * A building going up: so much material and so much of people's work. Work turns material into
 * building at one even rate, so how far it is, what it still needs and what it has used are one
 * number seen from three sides. Nobody working, or nothing to work with: it stands as it is.
 *
 * Pure: whose hands and whose stock is the caller's.
 */
import type { BuiltFloor } from './builtStock';

type Goods = Readonly<Record<string, number>>;

export type Construction = {
  readonly processId: string;
  readonly parcelId: string;
  readonly buildingId: string;
  readonly specId: string;
  /** Which of the town's house types it is. */
  readonly houseTypeId: string;
  readonly houseName: string;
  readonly floors: readonly BuiltFloor[];
  /** Everything the building takes, from the first brick to the last. */
  readonly materials: Goods;
  /** One person's time to build it alone. */
  readonly workMs: number;
};
export type ConstructionProgress = Construction & {
  readonly workedMs: number;
  /** What has gone into it. */
  readonly used: Goods;
};

/** Work is booked in steps of this much of one person's time. */
export const CONSTRUCTION_STEP_MS = 600_000;

const round = (n: number) => Math.round(n * 1e6) / 1e6;
const SLACK = 1e-6;

/** The time a building takes one person, in whole steps. */
export const constructionWorkMs = (floorAreaSqm: number, workMsPerSqm: number): number =>
  Math.ceil((floorAreaSqm * workMsPerSqm) / CONSTRUCTION_STEP_MS) * CONSTRUCTION_STEP_MS;

export const workLeftMs = (one: ConstructionProgress): number => one.workMs - one.workedMs;

/** What the next `workMs` of work takes; steps add up to exactly the whole. */
export function materialsForWork(one: ConstructionProgress, workMs: number): Goods {
  const to = Math.min(one.workMs, one.workedMs + workMs);
  const goods: Record<string, number> = {};
  for (const [good, whole] of Object.entries(one.materials)) {
    const quantity = round(
      round((whole * to) / one.workMs) - round((whole * one.workedMs) / one.workMs),
    );
    if (quantity > 0) goods[good] = quantity;
  }
  return goods;
}

/** How much of the work left a stock has the materials for, in whole steps. */
export function workStockAllows(one: ConstructionProgress, stock: Goods): number {
  let steps = workLeftMs(one) / CONSTRUCTION_STEP_MS;
  for (const [good, whole] of Object.entries(one.materials)) {
    if (!(whole > 0)) continue;
    const reaches = (((stock[good] ?? 0) + SLACK) / whole) * one.workMs;
    steps = Math.min(steps, Math.floor(reaches / CONSTRUCTION_STEP_MS + SLACK));
  }
  return Math.max(0, steps) * CONSTRUCTION_STEP_MS;
}

/** What so many steps of work with this stock do, or undefined: nothing. */
export function decideConstructionWork(
  one: ConstructionProgress,
  stock: Goods,
  steps: number,
): { readonly steps: number; readonly consumed: Goods } | undefined {
  const done = Math.min(steps, workStockAllows(one, stock) / CONSTRUCTION_STEP_MS);
  if (!(done > 0)) return undefined;
  const consumed = Object.fromEntries(
    Object.entries(materialsForWork(one, done * CONSTRUCTION_STEP_MS))
      .map(([good, quantity]): [string, number] => [good, Math.min(quantity, stock[good] ?? 0)])
      .filter(([, quantity]) => quantity > 0)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  return { steps: done, consumed };
}

export function applyConstructionWork<T extends ConstructionProgress>(
  one: T,
  work: { readonly steps: number; readonly consumed: Goods },
): T {
  const used = { ...one.used };
  for (const [good, quantity] of Object.entries(work.consumed))
    used[good] = round((used[good] ?? 0) + quantity);
  return { ...one, used, workedMs: one.workedMs + work.steps * CONSTRUCTION_STEP_MS };
}
