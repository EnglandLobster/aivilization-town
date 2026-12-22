import { expect, test } from 'vitest';
import { buildingFloors, floorActivities, homesOn, workRoomOn } from './builtStock';

const shed = { maxFloors: 1, maxFloorAreaM2: 800 };
const brick = { maxFloors: 2, maxFloorAreaM2: 260 };

test('floors are counted from the ground, so a building of one floor can be finished', () => {
  expect(buildingFloors(200, 'industrial', shed)).toEqual([
    { level: 0, areaM2: 200, use: 'industrial' },
  ]);
  expect(buildingFloors(400, 'commercial', brick)?.map((floor) => floor.level)).toEqual([0, 1]);
  expect(buildingFloors(600, 'commercial', brick)).toBeUndefined();
});

test('a mixed building is a shop below and homes above', () => {
  const floors = buildingFloors(80, 'mixed', brick)!;
  expect(floorActivities(floors)).toEqual(['trade', 'work', 'socialize', 'sleep']);
  expect([homesOn(floors), workRoomOn(floors, 4)]).toEqual([2, 10]);
  expect(buildingFloors(80, 'mixed', shed)).toBeUndefined();
});
