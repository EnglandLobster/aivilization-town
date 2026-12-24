import { expect, test } from 'vitest';
import type { TownPerspectives } from '@aivilization/observability';
import { parsePerspectives } from '../client/society/atlas/source';
import { calendar } from '../client/society/atlas/calendar';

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
