import { expect, test } from 'vitest';
import { buildingFloorsOf, floorActivities, homesOn, workRoomOn } from './builtStock';

test('a mixed building is a shop below and homes above', () => {
  const floors = buildingFloorsOf(80, ['commercial', 'residential']);
  // Counted from the ground, so a building of one floor can be finished.
  expect(floors.map(({ level }) => level)).toEqual([0, 1]);
  expect(floorActivities(floors)).toEqual(['trade', 'work', 'socialize', 'sleep']);
  expect([homesOn(floors), workRoomOn(floors, 4)]).toEqual([2, 10]);
});
