/**
 * resident-memory-v2 (step 2): append-only `remember` and read-only `recall` on a frozen snapshot.
 * `remember` writes only the resident's own `memory.jsonl` (one `jot`), says whether its reminder was set, is
 * idempotent within one wake, sets a best-effort reminder only for a town-time `when`, and never
 * echoes into the wake; `recall` searches the graph of the frozen snapshot.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createResidentMemorySession } from './memorySession';
import { appendMemoryEvent, loadWorkingMemory, memoryLogPath, readMemoryLog } from './memoryLog';
import { projectWorkingMemory, type MemoryEvent } from './workingMemory';
import { prepareResidentMemoryGraph } from './shadowRecall';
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
  now: '第 2 天 09:30',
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
  simulationTime: 120_600_000,
  revision: 1,
  clock: { now: '第 2 天 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing,
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['here'],
      facts: [],
      met: { count: 2, lastAt: '第 2 天 09:00' },
      reach: 'message',
    },
  ],
  action: { travel: { toLocationId: 'county-teahouse', toLocationName: '茶馆' } },
  ...extra,
});

const connection = { request: () => Promise.reject(new Error('no town')) };

test('remember appends one jot, resolves person/place/agreement from the roster, says it is noted and the reminder set', async () => {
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
    content: JSON.stringify({ ok: true, message: '记下了', reminder: '提醒设好了' }),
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
    atLabel: '第 2 天 09:30',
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
  expect(failed.content).toContain('提醒没设成');
  expect(attempts).toBe(1);
  expect(loadWorkingMemory(dir).jots[0]!.text).toBe('晚上要去茶馆');

  // Town-1: 「每天 15:40」 and 「第 5 天 放学」 were noted, the town refused them, and nobody was told.
  const session2 = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory: loadWorkingMemory(dir),
    turnId: 't2',
  });
  const unread = await session2.remember({ text: '接孩子', when: '每天 15:40' }, connection, () =>
    Promise.resolve({ ok: false, error: 'invalid-time' }),
  );
  expect(unread.ok).toBe(true);
  expect(unread.content).toContain('提醒没设成：「每天 15:40」看不出是哪天几点');

  const before = readMemoryLog(dir).events.length;
  const empty = await session2.remember({ text: '   ' }, connection, invoke);
  expect(empty.ok).toBe(false);
  expect(JSON.parse(empty.content)).toMatchObject({ ok: false });
  expect(readMemoryLog(dir).events).toHaveLength(before);
});

const episode = (
  seq: number,
  at: number,
  text: string,
  people: string[] = [],
  extra: Record<string, unknown> = {},
): MemoryEvent => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at,
  atLabel: `第 2 天 0${seq}:00`,
  end: 'reply',
  text,
  acts: [],
  people,
  names: people.includes('r2') ? { r2: '王二' } : {},
  sources: [],
  tier: 'dossier',
  ...extra,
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
  atLabel: `第 2 天 0${seq}:00`,
  text,
  ...extra,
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
    ...(await prepareResidentMemoryGraph({
      connection,
      context: context(),
      memory,
      actorId: 'r1',
      turnId: 't2',
      directory: dir,
    })),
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

const DAY = 86_400_000;
const baseNow = 120_600_000; // 第 2 天 09:30

test('remember records temporal/supersession/turning-point fields and natural correction (gap 2)', async () => {
  const dir = directory();
  const seed = episode(1, baseNow - 10_000, '王二欠我茶钱 30 元。', ['r2'], {
    provenance: 'told',
  });
  appendMemoryEvent(dir, seed);
  const memory = loadWorkingMemory(dir);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  const invoke: ResidentAgentInvoke = () => Promise.resolve({ ok: true, data: {} });
  const occurredAt = baseNow - 3_600_000;
  const learnedAt = baseNow;
  const validUntil = baseNow + DAY;
  const written = await session.remember(
    {
      text: '后来得知王二已经把茶钱还清',
      about: '王二',
      occurredAt,
      learnedAt,
      validUntil,
      turningPoint: true,
    },
    connection,
    invoke,
  );
  expect(written.ok).toBe(true);
  const jots = loadWorkingMemory(dir).jots;
  expect(jots).toHaveLength(1);
  expect(jots[0]).toMatchObject({
    text: '后来得知王二已经把茶钱还清',
    about: { kind: 'person', id: 'r2', name: '王二' },
    supersedes: 'E1',
    occurredAt,
    learnedAt,
    validUntil,
    turningPoint: true,
    provenance: 'witnessed',
  });
  const projected = loadWorkingMemory(dir);
  expect(projected.episodes[0]).toMatchObject({
    supersededBy: 'J1',
    revisedAt: baseNow,
  });

  // Explicit supersedes is stored as given and resolves to the cited jot.
  const dir2 = directory();
  appendMemoryEvent(
    dir2,
    jot(1, baseNow - 20_000, '王二明天来还钱', {
      people: ['r2'],
      about: { kind: 'person', id: 'r2', name: '王二' },
      provenance: 'told',
    }),
  );
  const seeded = loadWorkingMemory(dir2);
  const second = createResidentMemorySession({
    directory: dir2,
    context: context(),
    memory: seeded,
    turnId: 't2',
  });
  await second.remember(
    { text: '王二昨天已经还钱', about: '王二', supersedes: 'J1' },
    connection,
    invoke,
  );
  const reloaded = loadWorkingMemory(dir2);
  expect(reloaded.jots[1]).toMatchObject({ supersedes: 'J1' });
  expect(reloaded.jots[0]).toMatchObject({ supersededBy: 'J2', revisedAt: baseNow });
});
