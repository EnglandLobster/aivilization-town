import { expect, test } from 'vitest';
import type { TownAtlas, AtlasSite, TownPerspectives } from '@aivilization/observability';
import { parsePerspectives } from '../client/society/atlas/source';
import { calendar } from '../client/society/atlas/calendar';
import { decorations, streetLife } from '../client/society/atlas/streetLife';
import { postHouse, cardHouse } from '../client/society/atlas/buildings/social';
import { buildingModel } from '../client/society/atlas/models';
import { Miniatures } from '../client/society/atlas/geometry';

test('pin identities and reject a post-cursor line even at the same simulation time', () => {
  const view = {
    schema: 'town-perspectives-v1',
    at: 1,
    commit: 3,
    residents: [{ id: 'a', moments: [], notes: [], evidence: [], wakes: [] }],
    facts: [],
  } as unknown as TownPerspectives;
  expect(parsePerspectives(view, 3, ['a'])).toBe(view);
  expect(() => parsePerspectives(view, 3, ['b'])).toThrow();
  expect(() => parsePerspectives({ ...view, facts: [{ commit: 4, at: 1 }] }, 3, ['a'])).toThrow();
});
test('positive festival offsets count down and negative ones look back', () => {
  const show = (offset: number) =>
    calendar({
      lunarText: '腊月初二',
      festival: {
        phase: offset > 0 ? 'upcoming' : 'after',
        name: '春节',
        daysUntil: Math.max(offset, 0),
        dayOffset: offset,
      },
    } as TownAtlas['marketDay']);
  expect(show(28)).toContain('距春节 28 天');
  expect(show(-2)).toContain('春节后 2 天');
});
test('only a marked address gains temporary scenery and rewind removes it', () => {
  const site: AtlasSite = {
    id: 'place:x',
    locationId: 'x',
    slot: 1,
    name: '快递驿站',
    kind: 'social',
    firms: [],
  };
  const plots = [{ site, x: 1, z: 2 }];
  const frame = {
    scenes: [{ location: 'x', title: '广场舞', people: [], kind: 'dance' }],
    marketDay: {
      marketPlaces: ['x'],
      crowd: { today: { marketDayExpected: 9 } },
      isMarketDay: true,
      stallPlaces: ['x', 'y'],
    },
    people: [],
  } as unknown as TownAtlas;
  const items = decorations(frame, plots);
  expect(items[0]).toMatchObject({ stalls: 1, count: 0 });
  expect(decorations({ people: [] } as unknown as TownAtlas, plots)).toEqual([]);
  const scene = streetLife(items);
  expect(scene.group.children.length).toBeGreaterThan(0);
  scene.dispose();
  expect(buildingModel(site)).toBe(postHouse);
  expect(buildingModel({ ...site, name: '棋牌室' })).toBe(cardHouse);
  for (const model of [cardHouse, postHouse]) {
    const m = new Miniatures();
    expect(model(m, site)).toBeGreaterThan(0);
    m.build();
    m.dispose();
  }
});
