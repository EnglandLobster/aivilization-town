import { expect, test } from 'vitest';
import type { ChatMessage } from '@aivilization/llm';
import { applyContextDiff, diffContext } from './contextDiff';
import { heldRecordSources, newHeldRecords, withoutHeldRecords } from './conversationRecords';

const assistant = (calls: { id: string; name: string; arguments: unknown }[]): ChatMessage => ({
  role: 'assistant',
  content: null,
  toolCalls: calls.map((c) => ({ ...c, arguments: JSON.stringify(c.arguments) })),
});
const result = (id: string, value: unknown): ChatMessage => ({
  role: 'tool',
  toolCallId: id,
  content: typeof value === 'string' ? value : JSON.stringify(value),
});

test('held sources are what a world command or a sent message reports it produced', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: 's' },
    { role: 'user', content: 'u' },
    assistant([
      { id: 'move', name: 'travel_go', arguments: { targetLocationId: 'x' } },
      { id: 'send', name: 'call_tool', arguments: { name: 'messages_send', arguments: {} } },
      { id: 'refused', name: 'messages_send', arguments: {} },
      { id: 'look', name: 'city_observe', arguments: { view: 'self' } },
      { id: 'cut', name: 'travel_go', arguments: {} },
      { id: 'note', name: 'cognition_update', arguments: {} },
    ]),
    result('move', { ok: true, data: { events: [{ id: 'open-1' }, { id: 'open-2' }] } }),
    result('send', { ok: true, data: { id: 'msg-1', senderId: 'r1' } }),
    result('refused', { ok: false, error: 'x', data: { id: 'msg-2' } }),
    // Not a world command: an observation lists nothing it produced.
    result('look', { ok: true, data: { events: [{ id: 'open-9' }] } }),
    // Cut at the size cap: it does not parse and holds nothing.
    result('cut', '{"ok":true,"data":{"events":[{"id":"open-3"}\n[output truncated'),
    result('note', { ok: true, data: { id: 'n1' } }),
  ];
  expect([...heldRecordSources(messages)].sort()).toEqual(['msg-1', 'open-1', 'open-2']);
});

test('held items leave both sides of the diff; others stay and the diff is exact on what it covers', () => {
  const item = (id: string, source: string) => ({ id, sourceIds: [source], summary: id });
  const before = { memories: { items: [item('e2', 'open-1'), item('e1', 'msg-0')], total: 2 } };
  const after = {
    memories: {
      items: [item('e4', 'msg-9'), item('e3', 'open-2'), item('e2', 'open-1')],
      total: 4,
    },
  };
  const held = new Set(['open-1', 'open-2']);
  const from = withoutHeldRecords(before, held);
  const to = withoutHeldRecords(after, held);
  const changes = diffContext(from, to);
  expect(applyContextDiff(from, changes)).toEqual(to);
  expect(changes).toEqual([
    { op: 'remove', path: ['memories', 'items', { by: 'id', value: 'e1' }] },
    {
      op: 'add',
      path: ['memories', 'items', { by: 'id', value: 'e4' }],
      index: 0,
      value: item('e4', 'msg-9'),
    },
    { op: 'set', path: ['memories', 'total'], value: 4 },
  ]);
  expect(newHeldRecords(before, after, held)).toBe(1);
  // Nothing held: the context itself.
  expect(withoutHeldRecords(after, new Set())).toBe(after);
  expect(withoutHeldRecords(after, new Set(['other']))).toBe(after);
  expect(withoutHeldRecords({ memories: null }, held)).toEqual({ memories: null });
});
