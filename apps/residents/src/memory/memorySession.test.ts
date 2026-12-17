/**
 * resident-memory-v2 (step 2): append-only `remember` and read-only `recall` on a frozen snapshot.
 * `remember` writes only the resident's own `memory.jsonl` (one `jot`), returns only "记下了", is
 * idempotent within one wake, sets a best-effort reminder only for a town-time `when`, and never
 * echoes into the wake; `recall` searches the frozen snapshot and returns at most five entries.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createResidentMemorySession } from './memorySession';
import { loadWorkingMemory, memoryLogPath, readMemoryLog } from './memoryLog';
import { projectWorkingMemory, type MemoryEvent } from './workingMemory';
import type { ResidentAgentInvoke } from '../residentAgentTools';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-v2-'));
  dirs.push(dir);
  return dir;
};

const standing = {
  version: 'resident-standing-v1',
  name: '李四',
  now: 'Day 2 · 09:30',
  day: 2,
  place: { id: 'county-teahouse', name: '茶馆' },
  residence: { id: 'county-home-1', name: '西街一号院' },
  body: { energy: 80, satiety: 70, health: 100 },
  balance: 120,
  job: null,
  roles: [],
  rolesTotal: 0,
  household: [{ id: 'r2', name: '王二', relation: '邻居' }],
  householdTotal: 1,
  educationScore: 50,
  inTownSince: 'founding',
  acquaintances: [],
  acquaintancesTotal: 0,
  provenance: 'world-fact',
};

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  toolSet: 'gen2',
  simulationTime: 120_600_000,
  revision: 1,
  clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing,
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['here'],
      facts: [],
      met: { count: 2, lastAt: 'Day 2 · 09:00' },
      reach: 'message',
    },
  ],
  action: { travel: { toLocationId: 'county-teahouse', toLocationName: '茶馆' } },
  ...extra,
});

const connection = { endpoint: 'http://127.0.0.1:1', token: 't' };

test('remember appends one jot, resolves person/place/agreement from the roster, returns only 记下了', async () => {
  const dir = directory();
  const memory = projectWorkingMemory([]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  const calls: unknown[] = [];
  const invoke: ResidentAgentInvoke = (request) => {
    calls.push(request);
    return Promise.resolve({ ok: true, data: {} });
  };

  const result = await session.remember(
    { text: '王二答应明天还我 30 元', about: '王二', when: '明天 8:00' },
    connection,
    invoke,
  );
  expect(result).toEqual({
    capability: 'memory.remember',
    ok: true,
    content: JSON.stringify({ ok: true, message: '记下了' }),
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    name: 'schedule.remind',
    arguments: { atTime: '明天 8:00', text: '王二答应明天还我 30 元' },
  });
  expect((calls[0] as { requestId?: unknown }).requestId).toEqual(expect.any(String));

  const events = readMemoryLog(dir).events;
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    type: 'jot',
    seq: 1,
    turnId: 't1',
    at: 120_600_000,
    atLabel: 'Day 2 · 09:30',
    text: '王二答应明天还我 30 元',
    about: { kind: 'person', id: 'r2', name: '王二' },
    when: '明天 8:00',
    people: ['r2'],
  });

  // Frozen snapshot: the jot is not in this wake's snapshot, so recall cannot see it yet.
  expect(session.snapshot.jots).toHaveLength(0);
  expect(JSON.parse(session.recall({ query: '王二' }).content)).toMatchObject({
    ok: true,
    items: [],
    total: 0,
  });

  // Idempotent within the wake: same sentence again appends nothing and sets no second reminder.
  const again = await session.remember(
    { text: '王二答应明天还我 30 元', about: '王二', when: '明天 8:00' },
    connection,
    invoke,
  );
  expect(again.content).toBe(result.content);
  expect(calls).toHaveLength(1);
  expect(readMemoryLog(dir).events).toHaveLength(1);
});

test('remember keeps unresolved about as written, clamps text, and does not guess people or places', async () => {
  const dir = directory();
  const memory = projectWorkingMemory([]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  const invoke: ResidentAgentInvoke = () => Promise.resolve({ ok: true, data: {} });

  await session.remember(
    { text: '茶馆的茶便宜', about: '茶馆', when: '下次见到他' },
    connection,
    invoke,
  );
  await session.remember({ text: '赵六说他周三走', about: '赵六' }, connection, invoke);
  await session.remember({ text: '借给王二的约定是 A12.2', about: 'A12.2' }, connection, invoke);
  await session.remember({ text: '很长'.repeat(100) }, connection, invoke);

  const jots = loadWorkingMemory(dir).jots;
  expect(jots).toHaveLength(4);
  expect(jots[0]).toMatchObject({
    about: { kind: 'place', id: 'county-teahouse', name: '茶馆' },
    places: ['county-teahouse'],
    when: '下次见到他',
  });
  expect(jots[1]).toMatchObject({ about: { kind: 'other', name: '赵六' } });
  expect(jots[1]!.people).toBeUndefined();
  expect(jots[2]).toMatchObject({ about: { kind: 'agreement', id: 'A12.2', name: 'A12.2' } });
  expect([...jots[3]!.text].length).toBeLessThanOrEqual(120);
  expect(jots[0]!.seq).toBe(1);
  expect(jots[3]!.seq).toBe(4);
});

test('remember is best-effort on the reminder and refuses an empty sentence', async () => {
  const dir = directory();
  const memory = projectWorkingMemory([]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  let attempts = 0;
  const invoke: ResidentAgentInvoke = () => {
    attempts++;
    return Promise.reject(new Error('town down'));
  };
  const failed = await session.remember(
    { text: '晚上要去茶馆', when: '今晚 20:00' },
    connection,
    invoke,
  );
  expect(failed.ok).toBe(true);
  expect(attempts).toBe(1);
  expect(loadWorkingMemory(dir).jots[0]!.text).toBe('晚上要去茶馆');

  // A cue that is not a town time never calls the town.
  const session2 = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory: loadWorkingMemory(dir),
    turnId: 't2',
  });
  await session2.remember({ text: '见到王二问问钱', when: '下次见到他' }, connection, invoke);
  expect(attempts).toBe(1);

  const before = readMemoryLog(dir).events.length;
  const empty = await session2.remember({ text: '   ' }, connection, invoke);
  expect(empty.ok).toBe(false);
  expect(JSON.parse(empty.content)).toMatchObject({ ok: false });
  expect(readMemoryLog(dir).events).toHaveLength(before);
});

const episode = (seq: number, at: number, text: string, people: string[] = []): MemoryEvent => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at,
  atLabel: `Day 2 · 0${seq}:00`,
  end: 'reply',
  text,
  acts: [],
  people,
  names: people.includes('r2') ? { r2: '王二' } : {},
  sources: [],
  tier: 'dossier',
});

const jot = (
  seq: number,
  at: number,
  text: string,
  extra: Record<string, unknown> = {},
): MemoryEvent => ({
  type: 'jot',
  seq,
  turnId: `t-${seq}`,
  at,
  atLabel: `Day 2 · 0${seq}:00`,
  text,
  ...extra,
});

test('recall is read-only, searches episodes, jots and memory blocks, and returns at most five newest', () => {
  const dir = directory();
  const episodes = Array.from({ length: 8 }, (_, index) =>
    episode(index + 1, 100_000 + index * 1_000, `第${index + 1}次：在茶馆和王二说茶钱。`, ['r2']),
  );
  const memory = projectWorkingMemory([
    ...episodes,
    {
      type: 'checkpoint',
      through: 8,
      turnId: 't-8',
      at: 200_000,
      text: [
        '## 对人的看法',
        '- 王二（r2）：嘴上凶，其实讲理。[E1]',
        '## 摸清的门道',
        '- 茶馆：下午茶三杯 2 元。[E2]',
      ].join('\n'),
      unknownRefs: [],
      promptVersion: 'p',
    },
    jot(1, 250_000, '王二在茶馆托我明天还他工具', {
      when: '明天',
      people: ['r2'],
      about: { kind: 'person', id: 'r2', name: '王二' },
    }),
  ]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't9',
  });

  const all = JSON.parse(session.recall({ query: '茶馆' }).content) as {
    ok: boolean;
    items: Record<string, unknown>[];
    total: number;
    returned: number;
    more?: number;
  };
  expect(all.ok).toBe(true);
  expect(all.items).toHaveLength(5);
  expect(all.returned).toBe(5);
  expect(all.total).toBe(10);
  expect(all.more).toBe(5);
  // Newest first by simulated time.
  expect(all.items[0]).toMatchObject({ kind: 'jot', text: '王二在茶馆托我明天还他工具' });
  expect(all.items[1]).toMatchObject({ kind: 'memory', text: '茶馆：下午茶三杯 2 元。[E2]' });
  expect(all.items.at(-1)).toMatchObject({ kind: 'episode', ref: 'E6' });

  const byPerson = JSON.parse(session.recall({ person: '王二' }).content) as { items: unknown[] };
  expect(byPerson.items.length).toBeGreaterThan(0);
  const byId = JSON.parse(session.recall({ person: 'r2' }).content) as { items: unknown[] };
  expect(byId.items).toEqual(byPerson.items);

  const byPlace = JSON.parse(session.recall({ place: '茶馆' }).content) as { items: unknown[] };
  expect(byPlace.items.length).toBeGreaterThan(0);

  const byAbout = JSON.parse(session.recall({ about: '王二' }).content) as { items: unknown[] };
  expect(byAbout.items.length).toBeGreaterThan(0);

  // The recall wrote nothing to the log.
  expect(readMemoryLog(dir).events).toHaveLength(0);
  // No argument is refused.
  const missing = session.recall({});
  expect(missing.ok).toBe(false);
  expect(JSON.parse(missing.content)).toMatchObject({
    ok: false,
    error: 'recall: give query, person, place or about',
  });
});

test('a new wake sees jots written in the previous wake in its snapshot', async () => {
  const dir = directory();
  const first = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory: projectWorkingMemory([]),
    turnId: 't1',
  });
  await first.remember({ text: '王二答应明天还钱', about: '王二' }, connection, () =>
    Promise.resolve({ ok: true, data: {} }),
  );
  // The log is the only place the jot lives; a new session projects it into the snapshot.
  const memory = loadWorkingMemory(dir);
  expect(readFileSync(memoryLogPath(dir), 'utf8')).toContain('王二答应明天还钱');
  const second = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't2',
  });
  expect(second.snapshot.jots).toHaveLength(1);
  const recalled = JSON.parse(second.recall({ person: '王二' }).content) as { items: unknown[] };
  expect(recalled.items).toEqual([
    expect.objectContaining({ kind: 'jot', text: '王二答应明天还钱' }),
  ]);
  // A second remember in the new wake takes the next seq, not 1.
  await second.remember({ text: '又想起一件事' }, connection, () =>
    Promise.resolve({ ok: true, data: {} }),
  );
  expect(loadWorkingMemory(dir).jots.map((j) => j.seq)).toEqual([1, 2]);
});

test('remember records provenance, nature and related experiences, and recall returns them', async () => {
  const dir = directory();
  const memory = projectWorkingMemory([episode(1, 100_000, '在茶馆和王二聊过茶钱。', ['r2'])]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  const invoke: ResidentAgentInvoke = () => Promise.resolve({ ok: true, data: {} });

  await session.remember({ text: '听说茶馆后巷闹鬼', about: '茶馆' }, connection, invoke);
  await session.remember({ text: '答应帮王二照看一天铺子', about: '王二' }, connection, invoke);
  await session.remember({ text: '我觉得王二可能缺钱', about: '王二' }, connection, invoke);

  const jots = loadWorkingMemory(dir).jots;
  expect(jots[0]).toMatchObject({
    provenance: 'hearsay',
    nature: '见闻',
    places: ['county-teahouse'],
    relatedSeqs: [1],
  });
  expect(jots[1]).toMatchObject({
    provenance: 'told',
    nature: '承诺',
    people: ['r2'],
    relatedSeqs: [1],
  });
  expect(jots[2]).toMatchObject({ provenance: 'guess' });

  // The wake's own session snapshot stays frozen; a later wake recalls what was written.
  const recalled = JSON.parse(
    createResidentMemorySession({
      directory: dir,
      context: context(),
      memory: loadWorkingMemory(dir),
      turnId: 't2',
    }).recall({ person: '王二' }).content,
  ) as {
    items: Record<string, unknown>[];
  };
  const jotItems = recalled.items.filter((item) => item.kind === 'jot');
  expect(jotItems[0]).toMatchObject({
    text: '我觉得王二可能缺钱',
    provenance: 'guess',
    relatedSeqs: [1],
  });
  // Hearsay stays hearsay when recalled; it is never rewritten into a fact.
  expect(jots[0]!.provenance).toBe('hearsay');
});
