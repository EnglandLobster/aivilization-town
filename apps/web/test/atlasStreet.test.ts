import { test, expect } from 'vitest';
import type { AtlasEntry, AtlasOccupant } from '@aivilization/observability';
import { residentsByRecord } from '../client/society/atlas/LotHistory';
import { parseAtlas } from '../client/society/atlas/source';
import { lotLabel, movedToday, originText, reasonLabel } from '../client/society/atlas/street';

const entry = (commit: number, kind: AtlasEntry['kind'], extra: Partial<AtlasEntry> = {}) => ({
  commit,
  at: commit,
  ref: 'worldEvents/0',
  kind,
  ...extra,
});

test('a house lists residents only by recorded move-ins and move-outs', () => {
  const here = new Set(['house']);
  const rows = [
    entry(1, 'complete', { resident: 'builder', location: 'house' }),
    entry(2, 'move', { resident: 'a', location: 'house', from: 'yard' }),
    entry(3, 'arrive', { resident: 'b', location: 'house' }),
    entry(4, 'move', { resident: 'c', location: 'house' }),
    entry(5, 'move', { resident: 'a', location: 'inn', from: 'house' }),
  ];
  expect(residentsByRecord(rows, here).map((e) => e.resident)).toEqual(['c']);
  expect(residentsByRecord(rows.slice(0, 3), here).map((e) => e.resident)).toEqual(['a']);
  const place = (id: string) => ({ yard: '北巷六号院', inn: '旅馆' })[id] ?? id;
  const at = (l?: string) => !!l && here.has(l);
  expect(lotLabel(rows[1]!, place, at)).toBe('从北巷六号院搬进来');
  expect(lotLabel(rows[4]!, place, at)).toBe('搬走，去旅馆');
});

test('an occupant without a recorded move-in is never given an origin', () => {
  const o = (origin: AtlasOccupant['origin'], since?: number): AtlasOccupant => ({
    id: 'a',
    kind: 'resident',
    origin,
    ...(since === undefined ? {} : { since: { commit: 1, at: since, ref: 'x' } }),
  });
  expect(originText(o({ kind: 'unseen' }), String)).toBe('住在这里，未见搬入记录');
  expect(originText(o({ kind: 'founding' }), String)).toBe('开镇时就住这里');
  expect(originText(o({ kind: 'town', town: 'chengguan' }, 0), String)).toContain('从城关迁来定居');
  expect(movedToday(o({ kind: 'founding' }), 1)).toBe(false);
  expect(movedToday(o({ kind: 'birth' }, 86_400_000), 2)).toBe(true);
  expect(reasonLabel('land-grant:homestead-allocation')).toBe('买地');
  expect(reasonLabel('anything-new')).toBe('其他记账');
});

test('a street layer must match the asked layer and never reach past the frame', () => {
  const frame = {
    schema: 'town-atlas-v1',
    at: 1,
    commit: 3,
    people: [],
    sites: [],
    foundingLocations: [],
    keyframes: [{ commit: 3 }],
    overview: { trades: {}, enterprises: {} },
  };
  const street = { schema: 'atlas-street-v1', day: 1, layer: 'money', flows: [] };
  expect(parseAtlas({ ...frame, street }, 3, undefined, 'money').street).toEqual(street);
  expect(() => parseAtlas(frame, 3, undefined, 'money')).toThrow('街区图层');
  expect(() => parseAtlas({ ...frame, street }, 3, undefined, 'homes')).toThrow('街区图层');
  const late = { ...street, flows: [{ refs: [{ commit: 4 }] }] };
  expect(() => parseAtlas({ ...frame, street: late }, 3, undefined, 'money')).toThrow('街区图层');
});
