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

test('key order is not a change: a key added mid-object is one line, not a whole replacement', () => {
  const a = {
    memories: { items: [{ id: 'e1', summary: 'x' }], total: 1, expandedBy: 'memory.search' },
    self: { balance: 1 },
  };
  const b = {
    memories: {
      items: [{ id: 'e1', summary: 'x' }],
      total: 1,
      historicalRecords: 2,
      expandedBy: 'memory.search',
    },
    self: { balance: 2 },
  };
  const changes = diffContext(a, b);
  expect(renderContextDiff(changes).split('\n')).toEqual([
    '= memories.historicalRecords 2',
    '= self.balance 2',
  ]);
  expect(applyContextDiff(a, changes)).toEqual(b);
  // The same values with their keys in another order: nothing changed.
  expect(
    diffContext({ o: { x: 1, y: [{ p: 1, q: 2 }] } }, { o: { y: [{ q: 2, p: 1 }], x: 1 } }),
  ).toEqual([]);
});

test('items that all start with the same unique name diff by it, like a signpost’s place', () => {
  const line = (place: string, total: number) => ({
    place,
    what: `${place}: a long unchanged description`,
    total,
    readWith: `town ${place} list`,
  });
  const a = { signposts: { places: [line('posts', 1), line('history', 4)] } };
  const b = { signposts: { places: [line('posts', 3), line('history', 4), line('groups', 0)] } };
  const changes = diffContext(a, b);
  expect(renderContextDiff(changes).split('\n')).toEqual([
    '= signposts.places[place=posts].total 3',
    `+ signposts.places[place=groups] ${JSON.stringify(line('groups', 0))}`,
  ]);
  expect(applyContextDiff(a, changes)).toEqual(b);
  // Not every item starts with it, or a value repeats: replaced whole.
  const mixed = {
    l: [
      { place: 'a', n: 1 },
      { n: 2, place: 'b' },
    ],
  };
  const mixedAfter = {
    l: [
      { place: 'a', n: 2 },
      { n: 2, place: 'b' },
    ],
  };
  expect(diffContext(mixed, mixedAfter)).toEqual([{ op: 'set', path: ['l'], value: mixedAfter.l }]);
  const repeated = {
    l: [
      { place: 'a', n: 1 },
      { place: 'a', n: 2 },
    ],
  };
  const repeatedAfter = {
    l: [
      { place: 'a', n: 1 },
      { place: 'a', n: 3 },
    ],
  };
  expect(diffContext(repeated, repeatedAfter)).toEqual([
    { op: 'set', path: ['l'], value: repeatedAfter.l },
  ]);
});
