import { expect, test } from 'vitest';
import { applyContextDiff, diffContext, renderContextDiff } from './contextDiff';

const before = {
  simulationTime: 1,
  self: { cash: 10, physiology: { energy: 80, satiety: 70 }, location: 'home' },
  inbox: {
    items: [
      { id: 'm1', senderId: 'r2', preview: '你好' },
      { id: 'm2', senderId: 'r3', preview: '在吗' },
    ],
    total: 2,
  },
  notebook: { pages: [{ key: 'self', line: '我是谁' }] },
  tags: ['a', 'b'],
  gone: true,
};
const after = {
  simulationTime: 2,
  self: { cash: 12, physiology: { energy: 80, satiety: 65 }, location: 'home' },
  inbox: {
    items: [
      { id: 'm0', senderId: 'r4', preview: '新消息' },
      { id: 'm2', senderId: 'r3', preview: '在吗？' },
    ],
    total: 2,
  },
  notebook: {
    pages: [
      { key: 'self', line: '我是谁' },
      { key: 'goal-1', line: '开店' },
    ],
  },
  tags: ['b', 'a'],
  fresh: { x: 1 },
};

test('a diff names only what changed, by key and by item identity, and reproduces the new context', () => {
  const changes = diffContext(before, after, new Set(['simulationTime']));
  expect(applyContextDiff({ ...before, simulationTime: 2 }, changes)).toEqual(after);
  expect(renderContextDiff(changes).split('\n')).toEqual([
    '- gone',
    '= self.cash 12',
    '= self.physiology.satiety 65',
    '- inbox.items[id=m1]',
    '+ inbox.items[id=m0] {"id":"m0","senderId":"r4","preview":"新消息"}',
    '= inbox.items[id=m2].preview "在吗？"',
    '+ notebook.pages[key=goal-1] {"key":"goal-1","line":"开店"}',
    // Plain arrays and reordered items are replaced whole; order is never lost.
    '= tags ["b","a"]',
    '= fresh {"x":1}',
  ]);
  expect(diffContext(after, after)).toEqual([]);
  // A first item is an addition; the last one removed is a removal.
  expect(renderContextDiff(diffContext({ l: [] }, { l: [{ id: 'a' }] }))).toBe(
    '+ l[id=a] {"id":"a"}',
  );
  expect(renderContextDiff(diffContext({ l: [{ id: 'a' }] }, { l: [] }))).toBe('- l[id=a]');
});

test('reordered identified items are replaced whole, so the diff stays exact', () => {
  const a = {
    list: [
      { id: 'x', v: 1 },
      { id: 'y', v: 2 },
    ],
  };
  const b = {
    list: [
      { id: 'y', v: 2 },
      { id: 'x', v: 3 },
    ],
  };
  const changes = diffContext(a, b);
  expect(changes).toEqual([{ op: 'set', path: ['list'], value: b.list }]);
  expect(applyContextDiff(a, changes)).toEqual(b);
});

test('exact on many generated changes', () => {
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const item = (id: number) => ({
    id: `i${id}`,
    n: Math.floor(next() * 3),
    text: next() > 0.5 ? 'a' : 'b',
  });
  const make = () => ({
    a: Math.floor(next() * 3),
    list: Array.from({ length: Math.floor(next() * 5) }, (_, i) =>
      item(Math.floor(next() * 4) * 10 + i),
    ),
    nested: { b: next() > 0.5 ? { c: 1 } : [1, 2], d: next() > 0.7 ? undefined : 'd' },
  });
  for (let i = 0; i < 300; i++) {
    const x = JSON.parse(JSON.stringify(make())) as Record<string, unknown>;
    const y = JSON.parse(JSON.stringify(make())) as Record<string, unknown>;
    expect(applyContextDiff(x, diffContext(x, y))).toEqual(y);
  }
});
