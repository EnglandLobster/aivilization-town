import { expect, test } from 'vitest';
import type { AtlasPayment, AtlasSaying } from '@aivilization/observability';
import { brief, latest, signed } from '../client/society/atlas/city/voices';

const said = (resident: string, at: number, text = '早') =>
  ({ resident, at, text, to: ['x'], commit: at, ref: '' }) satisfies AtlasSaying;
const minute = 60_000;

test('a bubble shows the words of the record and only those of the moment', () => {
  const all = [
    said('a', 0),
    said('a', 5 * minute, '后来'),
    said('b', 6 * minute),
    said('c', 40 * minute),
  ];
  expect(latest(all, 10 * minute).map((s) => [s.resident, s.text])).toEqual([
    ['b', '早'],
    ['a', '后来'],
  ]);
  expect(latest(all, 30 * minute)).toEqual([]);
  const text = '博文，摊挂好了：汤面20碗6.64一碗，卖到夜里。你和春生轮着守，我去进面粉。';
  const lines = brief(text);
  expect(lines).toHaveLength(2);
  expect(lines[1]!.endsWith('…')).toBe(true);
  expect(text.startsWith(lines.join('').slice(0, -1))).toBe(true);
  expect(lines.join('|')).toContain('6.64');
  expect(brief('好。')).toEqual(['好。']);
});

test('sums are yuan with their sign', () => {
  const amounts: AtlasPayment['amount'][] = [1200, -550];
  expect(amounts.map(signed)).toEqual(['+12 元', '-5.5 元']);
});
