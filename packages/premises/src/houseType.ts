/**
 * The kinds of building a town puts up. Whoever builds picks one; its floors, its beds, the ground
 * it takes and how it looks come with it, and what it takes to build follows from its floors by the
 * town's building law. A new kind is one more entry in the town's definition and one model.
 */
import {
  buildingFloorsOf,
  homesOn,
  type BuiltFloor,
  type BuiltFloorUse,
  type StructuralSpec,
} from './builtStock';
import type { LandUseClass } from './permits/contracts';

export type HouseType = {
  /** Also the name of its model. */
  readonly houseTypeId: string;
  readonly name: string;
  /** What it looks like, in a few words. */
  readonly looks: string;
  /** What each floor is for, from the ground up; all are of one size. */
  readonly uses: readonly BuiltFloorUse[];
  readonly areaSqm: number;
  /** The ground it takes, with its eaves and steps. */
  readonly widthM: number;
  readonly depthM: number;
};
/** A lot as it lies: how wide along its street and how deep. */
export type LotSize = { readonly widthM: number; readonly depthM: number };

export const houseFloors = ({ areaSqm, uses }: HouseType): readonly BuiltFloor[] =>
  buildingFloorsOf(areaSqm, uses);

/** How many people it sleeps. */
export const houseSleeps = (type: HouseType): number => homesOn(houseFloors(type));

export function houseUse({ uses }: HouseType): LandUseClass {
  if (uses.some((use) => use === 'industrial' || use === 'storage')) return 'industrial';
  if (uses.includes('public')) return 'civic';
  if (!uses.includes('commercial')) return 'residential';
  return uses.includes('residential') ? 'mixed-use' : 'commercial';
}

/** What people look for when they build, and the word a call says it with. */
export const HOUSE_KINDS = ['home', 'shop', 'shop-home', 'workshop'] as const;
export type HouseKind = (typeof HOUSE_KINDS)[number];
const KIND_OF: Readonly<Record<LandUseClass, HouseKind>> = {
  residential: 'home',
  commercial: 'shop',
  'mixed-use': 'shop-home',
  industrial: 'workshop',
  civic: 'shop',
};
export const houseKind = (type: HouseType): HouseKind => KIND_OF[houseUse(type)];

/** The structure it is built with: a shed for one floor of work, else the first that carries it. */
export function houseSpec<S extends StructuralSpec>(
  type: HouseType,
  specs: readonly S[],
): S | undefined {
  const floors = houseFloors(type);
  const carries = specs.filter(
    (spec) =>
      floors.length <= spec.maxFloors &&
      floors.every(({ areaM2 }) => areaM2 <= spec.maxFloorAreaM2),
  );
  return houseUse(type) === 'industrial' && floors.length === 1
    ? (carries.find((spec) => spec.maxFloors === 1) ?? carries[0])
    : carries[0];
}

export const houseFits = (type: HouseType, lot: LotSize): boolean =>
  type.widthM <= lot.widthM + 1e-9 && type.depthM <= lot.depthM + 1e-9;

/** Throws `invalid-house-types:<detail>`. */
export function assertHouseTypes(
  types: readonly HouseType[],
  specs: readonly StructuralSpec[],
): void {
  const seen = new Set<string>();
  for (const type of types) {
    const no = (what: string) => new Error(`invalid-house-types:${what}:${type.houseTypeId}`);
    if (type.houseTypeId === '' || type.name === '') throw no('name');
    if (seen.has(type.houseTypeId)) throw no('duplicate');
    seen.add(type.houseTypeId);
    if (type.uses.length === 0) throw no('floors');
    if (!(type.areaSqm > 0 && type.widthM > 0 && type.depthM > 0)) throw no('size');
    if (type.areaSqm / type.uses.length > type.widthM * type.depthM) throw no('floor-above-ground');
    if (houseSpec(type, specs) === undefined) throw no('no-structure');
  }
}
