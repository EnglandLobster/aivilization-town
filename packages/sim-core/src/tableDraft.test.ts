import { describe, expect, test } from 'vitest';
import {
  beginProjectionDraft,
  cowRecord,
  cowSet,
  createProjectionDraft,
  endProjectionDraft,
  registerTableIndex,
  withoutProjectionDraft,
  withProjectionDraft,
  withWritableTables,
} from './tableDraft';

describe('table drafts', () => {
  test('without a draft every write copies, exactly like a spread', () => {
    const source = { a: 1, b: 2 };
    const next = cowSet('t', source, 'c', 3);
    expect(next).not.toBe(source);
    expect(source).toEqual({ a: 1, b: 2 });
    expect(JSON.stringify(next)).toBe(JSON.stringify({ ...source, c: 3 }));
  });

  test('one draft copies a table once and writes the copy in place afterwards', () => {
    const source: Record<string, number> = { a: 1, b: 2 };
    const draft = beginProjectionDraft();
    try {
      const first = cowSet('t', source, 'a', 10);
      const second = cowSet('t', first, 'c', 3);
      expect(second).toBe(first);
      delete cowRecord('t', second).b;
      expect(JSON.stringify(second)).toBe(JSON.stringify({ a: 10, c: 3 }));
    } finally {
      endProjectionDraft(draft);
    }
    expect(source).toEqual({ a: 1, b: 2 });
  });

  test('an inactive draft keeps its copies across activations, and only while active', () => {
    const source: Record<string, number> = { a: 1 };
    const draft = createProjectionDraft();
    const first = withProjectionDraft(draft, () => cowSet('t', source, 'a', 2));
    // Between activations no draft is visible: a writer copies as it always did.
    const outside = cowSet('t', first, 'a', 3);
    expect(outside).not.toBe(first);
    expect(first.a).toBe(2);
    const again = withProjectionDraft(draft, () => cowSet('t', first, 'b', 4));
    expect(again).toBe(first);
    expect(source).toEqual({ a: 1 });
  });

  test('an in-place write evicts the table from every registered index', () => {
    const index = registerTableIndex(new WeakMap<object, number>());
    const source: Record<string, number> = { a: 1 };
    const draft = beginProjectionDraft();
    try {
      const copy = cowSet('t', source, 'a', 2);
      index.set(copy, 1);
      index.set(source, 1);
      cowSet('t', copy, 'b', 3);
      expect(index.has(copy)).toBe(false);
      // The committed source is never written, so its index stays valid.
      expect(index.has(source)).toBe(true);
    } finally {
      endProjectionDraft(draft);
    }
  });

  test('tables an advance owns are written in place, and narrowed views see no draft', () => {
    const owned = new WeakSet<object>();
    const table: Record<string, number> = { a: 1 };
    owned.add(table);
    expect(withWritableTables(owned, () => cowSet('t', table, 'b', 2))).toBe(table);
    const draft = beginProjectionDraft();
    try {
      const copy = cowSet('t', { a: 1 }, 'a', 2);
      const narrowed = withoutProjectionDraft(() => cowSet('t', copy, 'a', 3));
      expect(narrowed).not.toBe(copy);
      expect(copy.a).toBe(2);
    } finally {
      endProjectionDraft(draft);
    }
  });
});
