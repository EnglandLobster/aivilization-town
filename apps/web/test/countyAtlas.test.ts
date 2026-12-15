import { expect, test } from 'vitest';
import type { CountyAtlas, CountyVisit, CountyTown } from '@aivilization/observability';
import {
  comparison,
  flowTotals,
  itinerary,
  parseCounty,
  story,
  through,
} from '../client/society/atlas/county/model';
import { route } from '../client/society/atlas/county/routes';
import { buildingModel } from '../client/society/atlas/models';
import { passengerStation, freightStation } from '../client/society/atlas/buildings/industry';

const arrived: CountyVisit = {
  kind: 'sojourn',
  at: 10,
  commit: 17,
  resident: 'lk:1',
  name: '小白',
  from: 'lingkou',
  to: 'hewan',
  worked: false,
};
const back: CountyVisit = {
  ...arrived,
  kind: 'return',
  from: 'hewan',
  to: 'lingkou',
  at: 20,
  commit: 7,
};
const county: CountyAtlas = {
  schema: 'county-atlas-v1',
  roads: [],
  arrivals: [arrived, back],
  towns: ['lingkou', 'hewan', 'chengguan'].map((id, i) => {
    const issue = {
      periodStartAt: 0,
      periodEndAt: 1,
      monetary: { m2Cents: 50 },
      activity: { cpiIndex: i === 2 ? null : 100, ppiIndex: 100 + i },
      livelihood: { unemployedCount: 1, workingAgeCount: (i + 1) * 10 },
    };
    return {
      id,
      present: 100 - i,
      commit: 20,
      gazettes: [],
      issues: i === 0 ? [issue, { ...issue, periodEndAt: 2 }] : [issue],
    } as CountyTown;
  }),
};
test('statistics use a common period, sum the denominators and preserve missing prices', () => {
  const { rows, period } = comparison(parseCounty(county));
  expect(period?.periodEndAt).toBe(1);
  expect(rows.at(-1)).toMatchObject({
    population: 297,
    workers: 60,
    unemployed: 3,
    cpi: NaN,
    ppi: 101,
    money: 150,
  });
  expect(() => parseCounty({ ...county, towns: county.towns.slice(1) })).toThrow();
});
test('journeys are clipped at the receiving commit with no future town or inferred work', () => {
  const member = { county, town: county.towns[1]!, cache: new Map() };
  expect(through(member, { at: 10, commit: 16 })).toEqual([]);
  expect(itinerary(member, { at: 10, commit: 17 }, 'lk:1')).toEqual(['lingkou', 'hewan']);
  expect(itinerary({ ...member, town: county.towns[0]! }, { at: 20, commit: 7 }, 'lk:1')).toEqual([
    'lingkou',
    'hewan',
    'lingkou',
  ]);
  expect(story(back)).not.toContain('打工');
  expect(story({ ...back, worked: true })).toContain('打工');
  expect(story({ ...arrived, kind: 'settle' })).toContain('搬到了河湾');
});
test('flows separate directions and count freight value independently from the trip charge', () => {
  const totals = flowTotals([
    arrived,
    back,
    arrived,
    {
      ...arrived,
      kind: 'goods',
      buyer: 'a',
      seller: 'b',
      commodity: '米',
      quantity: 1,
      cents: 450,
      freight: 30,
    },
  ]);
  expect(totals).toMatchObject([
    { people: 2, cents: 450 },
    { people: 1, cents: 0 },
  ]);
  expect(route('lingkou', 'hewan')(0.5)).toEqual(route('hewan', 'lingkou')(0.5));
  expect(route('lingkou', 'hewan')(0.5, 12)).not.toEqual(route('hewan', 'lingkou')(0.5, 12));
});
test('prefixed stations receive distinct models', () => {
  const model = (locationId: string) =>
    buildingModel({
      id: 'place:' + locationId,
      locationId,
      kind: 'social',
      slot: 7,
      name: '车站',
      firms: [],
    });
  expect(model('lk:passenger-station')).toBe(passengerStation);
  expect(model('hw:freight-station')).toBe(freightStation);
});
