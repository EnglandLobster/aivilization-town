import { expect, test } from 'vitest';
import {
  houseFits,
  houseFloors,
  houseSleeps,
  houseSpec,
  houseUse,
  type HouseType,
} from './houseType';

const kind = (uses: HouseType['uses'], areaSqm: number): HouseType => ({
  houseTypeId: 'x',
  name: 'x',
  looks: '',
  uses,
  areaSqm,
  widthM: 9,
  depthM: 9,
});
const spec = (specId: string, maxFloors: number) => ({
  specId,
  maxFloors,
  maxFloorAreaM2: 260,
  materialCosts: { 砖: 1 },
  workMsPerSqm: 1,
  designLifeMs: 1,
});
const specs = [spec('brick', 2), spec('frame', 4), spec('shed', 1)];

test('floors, beds, use and structure all follow from the type', () => {
  const overShop = kind(['commercial', 'residential', 'residential'], 180);
  expect(houseFloors(overShop).map(({ areaM2 }) => areaM2)).toEqual([60, 60, 60]);
  expect(houseSleeps(overShop)).toBe(6);
  expect(houseUse(overShop)).toBe('mixed-use');
  expect(houseSpec(overShop, specs)?.specId).toBe('frame');
  expect(houseSpec(kind(['residential'], 45), specs)?.specId).toBe('brick');
  expect(houseSpec(kind(['industrial'], 60), specs)?.specId).toBe('shed');
});

test('a type fits a lot only as it lies', () => {
  const type = kind(['residential'], 45);
  expect(houseFits(type, { widthM: 10, depthM: 20 })).toBe(true);
  expect(houseFits(type, { widthM: 20, depthM: 8 })).toBe(false);
});
