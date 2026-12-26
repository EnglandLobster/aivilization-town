/**
 * resident-memory-v2 (step 2): append-only `remember` and read-only `recall` on a frozen snapshot.
 * `remember` writes only the resident's own `memory.jsonl` (one `jot`), says whether its reminder was set, is
 * idempotent within one wake, sets a best-effort reminder only for a town-time `when`, and never
 * echoes into the wake; `recall` searches the frozen snapshot and returns at most five entries.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createResidentMemorySession } from './memorySession';
import { appendMemoryEvent, loadWorkingMemory, memoryLogPath, readMemoryLog } from './memoryLog';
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
  // Empty recall is a bounded overview, never an error.
  const overview = session.recall({});
  expect(overview.ok).toBe(true);
  const parsed = JSON.parse(overview.content) as {
    ok: boolean;
    items: Record<string, unknown>[];
    returned: number;
  };
  expect(parsed.ok).toBe(true);
  expect(parsed.items.length).toBeLessThanOrEqual(5);
  expect(parsed.returned).toBe(parsed.items.length);
  expect(parsed.items[0]).toMatchObject({ kind: 'jot', text: '王二在茶馆托我明天还他工具' });
});

test('recall {} returns a bounded overview of recent, heavy, unfinished and milestone memories (cached)', () => {
  const dir = directory();
  const at = 100_000;
  const episodes = Array.from({ length: 6 }, (_, index) =>
    episode(index + 1, at + index * 1_000, `第${index + 1}次散步。`, []),
  );
  const consolidation: MemoryEvent = {
    type: 'consolidation',
    turnId: 'c1',
    at: at + 9_000,
    through: 6,
    throughJot: 1,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: {
      self: '我是李四。',
      people: [],
      doors: [],
      worries: ['还王二茶钱 [J1]'],
    },
  };
  const memory = projectWorkingMemory([
    ...episodes,
    jot(1, at + 8_000, '明天要还王二茶钱', { when: '明天', people: ['r2'] }),
    consolidation,
  ]);
  const day1At = 10 * 3_600_000;
  const lifeSpine = [
    {
      eventId: 'ev-job',
      seq: 7,
      occurredAt: day1At,
      category: 'employment',
      text: '被安排做教师',
      peerIds: [],
    },
  ];
  const session = createResidentMemorySession({
    directory: dir,
    context: context({ lifeSpine }),
    memory,
    turnId: 't9',
  });
  const first = session.recall({});
  expect(first.ok).toBe(true);
  const parsed = JSON.parse(first.content) as {
    ok: boolean;
    items: Record<string, unknown>[];
    returned: number;
    total: number;
    hint?: string;
  };
  expect(parsed.ok).toBe(true);
  expect(parsed.items).toHaveLength(5);
  expect(parsed.returned).toBe(5);
  expect(parsed.total).toBeGreaterThan(5);
  expect(parsed.hint).toContain(
    '可再按人（person）、地点（place）、事由（about）或关键词（query）细查',
  );
  expect(parsed.items[0]).toMatchObject({ kind: 'lifeSpine', ref: 'L7', text: '被安排做教师' });
  expect(parsed.items[1]).toMatchObject({ kind: 'memory', section: '心事' });
  expect(parsed.items[2]).toMatchObject({ kind: 'jot', text: '明天要还王二茶钱' });
  // Same-wake read-only cache returns the same bytes and writes nothing.
  expect(session.recall({}).content).toBe(first.content);
  expect(readMemoryLog(dir).events).toHaveLength(0);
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

test('bitemporal facts are invisible until learnedAt and stale records are annotated on recall (gap 2)', () => {
  const dir = directory();
  const occurredAt = 10 * 3_600_000; // 第 1 天 10:00
  const learnedLater = 3 * DAY; // 第 4 天 00:00
  const memory = projectWorkingMemory([
    episode(1, occurredAt, '旧事：在茶馆丢了伞。', [], {
      occurredAt,
      learnedAt: learnedLater,
    }),
    episode(2, occurredAt + 1_000, '王二借了我的茶钱。', ['r2'], {
      occurredAt: occurredAt + 1_000,
      learnedAt: occurredAt + 1_000,
    }),
    jot(1, baseNow, '后来得知王二已经还清茶钱', {
      supersedes: 'E2',
      occurredAt: baseNow - 1_000,
      learnedAt: baseNow,
    }),
  ]);

  const early = createResidentMemorySession({
    directory: dir,
    context: context({
      simulationTime: baseNow,
      clock: { now: '第 2 天 09:30', nowMs: baseNow, dayLengthMs: DAY },
    }),
    memory,
    turnId: 't1',
  });
  const earlyDrop = JSON.parse(early.recall({ query: '丢了伞' }).content) as {
    items: Record<string, unknown>[];
  };
  expect(earlyDrop.items).toEqual([]);
  const earlyCash = JSON.parse(early.recall({ query: '茶钱' }).content) as {
    items: Record<string, unknown>[];
  };
  expect(earlyCash.items.find((item) => item.ref === 'E2')).toMatchObject({
    stale: '（已过时/于第 2 天更正）',
  });

  const later = createResidentMemorySession({
    directory: dir,
    context: context({
      simulationTime: learnedLater,
      clock: { now: '第 4 天 00:00', nowMs: learnedLater, dayLengthMs: DAY },
    }),
    memory,
    turnId: 't2',
  });
  const laterDrop = JSON.parse(later.recall({ query: '丢了伞' }).content) as {
    items: Record<string, unknown>[];
  };
  expect(laterDrop.items).toHaveLength(1);
  expect(laterDrop.items[0]).toMatchObject({ kind: 'episode', ref: 'E1' });

  // A validUntil in the past is annotated stale and never presented as current.
  const expired = projectWorkingMemory([
    jot(2, baseNow - 5_000, '茶馆只在今天打折', {
      validUntil: baseNow,
      provenance: 'witnessed',
    }),
  ]);
  const expiredSession = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory: expired,
    turnId: 't3',
  });
  const expiredRecall = JSON.parse(expiredSession.recall({ query: '打折' }).content) as {
    items: Record<string, unknown>[];
  };
  expect(expiredRecall.items[0]?.stale).toMatch(/^（已过时/);
});

test('guess stance is forced, preserved, and the owner can overturn it with a correction (gap 4)', async () => {
  const dir = directory();
  const firstGuess = jot(1, baseNow - 20_000, '王二可能缺钱', {
    people: ['r2'],
    about: { kind: 'person', id: 'r2', name: '王二' },
    provenance: 'guess',
    stance: 'guess',
  });
  appendMemoryEvent(dir, firstGuess);
  const memory = loadWorkingMemory(dir);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't1',
  });
  const invoke: ResidentAgentInvoke = () => Promise.resolve({ ok: true, data: {} });
  await session.remember(
    { text: '王二手头宽裕', about: '王二', stance: 'guess' },
    connection,
    invoke,
  );
  const guessed = loadWorkingMemory(dir).jots[1]!;
  expect(guessed).toMatchObject({
    text: '王二手头宽裕',
    provenance: 'guess',
    stance: 'guess',
  });

  // The owner corrects the old guess with new evidence; the old guess stays in the log, stale.
  const dir2 = directory();
  appendMemoryEvent(
    dir2,
    jot(1, baseNow - 20_000, '我猜王二缺钱', {
      people: ['r2'],
      about: { kind: 'person', id: 'r2', name: '王二' },
      provenance: 'guess',
      stance: 'guess',
    }),
  );
  const guessMemory = loadWorkingMemory(dir2);
  const owner = createResidentMemorySession({
    directory: dir2,
    context: context(),
    memory: guessMemory,
    turnId: 't2',
  });
  await owner.remember({ text: '后来核实王二其实并不缺钱', about: '王二' }, connection, invoke);
  const reloaded = loadWorkingMemory(dir2);
  expect(reloaded.jots[0]).toMatchObject({
    provenance: 'guess',
    supersededBy: 'J2',
    revisedAt: baseNow,
  });
  expect(reloaded.jots[1]).toMatchObject({ supersedes: 'J1', provenance: 'witnessed' });
  const recalled = JSON.parse(
    createResidentMemorySession({
      directory: dir2,
      context: context(),
      memory: reloaded,
      turnId: 't3',
    }).recall({ query: '缺钱', provenance: 'guess' }).content,
  ) as { items: Record<string, unknown>[] };
  expect(recalled.items).toHaveLength(1);
  expect(recalled.items[0]).toMatchObject({
    ref: 'J1',
    provenance: 'guess',
    stale: '（已过时/于第 2 天更正）',
  });
});

test('hybrid recall filters by day window and provenance, ranks anchors, includes life spine, and caches read-only (gap 5)', () => {
  const dir = directory();
  const day1At = 10 * 3_600_000; // 第 1 天 10:00
  const day2At = DAY + 8 * 3_600_000; // 第 2 天 08:00
  const episodes: MemoryEvent[] = [
    episode(1, day1At, '在茶馆和王二谈茶钱。', ['r2'], {
      places: ['county-teahouse'],
      provenance: 'witnessed',
    }),
    episode(2, day2At, '王二在茶馆收工。', ['r2'], {
      places: ['county-teahouse'],
      provenance: 'witnessed',
    }),
    episode(3, day2At + 1_000, '北山砍柴。', [], { provenance: 'witnessed' }),
    episode(4, day2At + 2_000, '南河钓鱼。', [], { provenance: 'witnessed' }),
    episode(5, day2At + 3_000, '西市买布。', [], { provenance: 'witnessed' }),
    episode(6, day2At + 4_000, '东街扫地。', [], { provenance: 'witnessed' }),
  ];
  const memory = projectWorkingMemory([
    ...episodes,
    jot(1, day2At + 5_000, '王二可能缺钱', {
      people: ['r2'],
      about: { kind: 'person', id: 'r2', name: '王二' },
      provenance: 'guess',
      stance: 'guess',
    }),
    jot(2, day2At + 6_000, '听说王二在茶馆欠了钱', {
      people: ['r2'],
      places: ['county-teahouse'],
      provenance: 'hearsay',
    }),
    jot(3, day2At + 7_000, '转折：我决定留在茶馆 [L7]', {
      turningPoint: true,
      provenance: 'witnessed',
    }),
  ]);
  const lifeSpine = [
    {
      eventId: 'ev-job',
      seq: 7,
      occurredAt: day1At,
      category: 'employment',
      text: '被安排做教师',
      peerIds: [],
    },
    {
      eventId: 'ev-left',
      seq: 8,
      occurredAt: day2At,
      learnedAt: day2At,
      invalidatedAt: day2At + 10_000,
      category: 'employment',
      text: '辞去教师工作',
      peerIds: [],
    },
  ];
  const session = createResidentMemorySession({
    directory: dir,
    context: context({ lifeSpine }),
    memory,
    turnId: 't1',
  });
  const parse = (args: Record<string, unknown>) =>
    JSON.parse(session.recall(args).content) as {
      ok: boolean;
      items: Record<string, unknown>[];
      total: number;
      returned: number;
      more?: number;
    };

  // Life spine milestones are included by default with anchors, times and provenance labels.
  const anchor = parse({ query: '[L7]' });
  expect(anchor.ok).toBe(true);
  expect(anchor.items.length).toBeGreaterThan(0);
  expect(anchor.items.some((item) => item.kind === 'lifeSpine' && item.ref === 'L7')).toBe(true);
  const milestone = parse({ query: '教师' }).items.find(
    (item) => item.kind === 'lifeSpine' && item.eventId === 'ev-job',
  );
  expect(milestone).toMatchObject({
    kind: 'lifeSpine',
    provenance: 'witnessed',
    provenanceLabel: '〔来源：亲眼见〕',
    occurredAt: day1At,
    learnedAt: day1At,
  });
  expect(
    parse({ query: '教师', includeLifeSpine: false }).items.some(
      (item) => item.kind === 'lifeSpine',
    ),
  ).toBe(false);

  // Exact anchor match wins over higher lexical overlap.
  const anchored = parse({ query: '茶钱 王二 [E2]' });
  expect(anchored.items[0]).toMatchObject({ kind: 'episode', ref: 'E2' });

  // Day window excludes outside days and is bounded to five returned with `more`.
  const window = parse({ fromDay: 1, toDay: 1, includeLifeSpine: false });
  expect(window.items.length).toBeGreaterThan(0);
  expect(window.items.every((item) => item.ref === 'E1' || item.kind === 'memory')).toBe(true);
  expect(window.items.some((item) => item.ref === 'E2')).toBe(false);
  const bounded = parse({ includeLifeSpine: true });
  expect(bounded.returned).toBe(5);
  expect(bounded.items).toHaveLength(5);
  expect(bounded.more).toBeGreaterThan(0);

  // Provenance filter and label; every item carries occurred/learned times and a source label.
  const guesses = parse({ provenance: 'guess' });
  expect(guesses.items).toHaveLength(1);
  expect(guesses.items[0]).toMatchObject({
    kind: 'jot',
    ref: 'J1',
    provenance: 'guess',
    provenanceLabel: '〔来源：自己猜测〕',
  });
  for (const item of guesses.items) {
    expect(typeof item.occurredAt).toBe('number');
    expect(typeof item.learnedAt).toBe('number');
    expect(typeof item.provenanceLabel).toBe('string');
  }
  expect(parse({ provenance: 'rumor' })).toMatchObject({
    ok: false,
    error: 'recall: provenance must be witnessed, told, hearsay or guess',
  });

  // Same-wake cache: repeated identical recall returns the same bytes and writes nothing.
  const first = session.recall({ query: '茶馆', provenance: 'hearsay' }).content;
  const second = session.recall({ query: '茶馆', provenance: 'hearsay' }).content;
  expect(second).toBe(first);
  expect(readMemoryLog(dir).events).toHaveLength(0);
});

test('recall splits multi-word/punctuated queries, matches any term by coverage, and treats 最近 as overview', () => {
  const dir = directory();
  const now = 200_000;
  const episodes: MemoryEvent[] = [
    episode(1, now - 50_000, '去北山砍柴。', []),
    episode(2, now - 40_000, '在合作社帮忙记账。', []),
    episode(3, now - 30_000, '生产队组织工人去修渠。', []),
  ];
  const memory = projectWorkingMemory([
    ...episodes,
    jot(1, now - 10_000, '明天要去家具铺找木工。', { when: '明天', people: [] }),
  ]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context(),
    memory,
    turnId: 't9',
  });
  const parse = (query: string) =>
    JSON.parse(session.recall({ query }).content) as {
      ok: boolean;
      items: Record<string, unknown>[];
      returned: number;
      hint?: string;
    };

  // The real-model query "合作社 工人 生产" must not be treated as one literal substring.
  const coop = parse('合作社 工人 生产');
  expect(coop.ok).toBe(true);
  expect(coop.items.some((item) => item.text === '在合作社帮忙记账。')).toBe(true);
  expect(coop.items.some((item) => item.text === '生产队组织工人去修渠。')).toBe(true);
  // Matching more query terms ranks above matching only one.
  const fullIndex = coop.items.findIndex((item) => item.text === '生产队组织工人去修渠。');
  const partialIndex = coop.items.findIndex((item) => item.text === '在合作社帮忙记账。');
  expect(fullIndex).toBeGreaterThanOrEqual(0);
  expect(partialIndex).toBeGreaterThanOrEqual(0);
  expect(fullIndex).toBeLessThan(partialIndex);

  // Slash/punctuation separators work the same way.
  const slashed = parse('合作社/木工');
  expect(slashed.items.some((item) => item.text === '在合作社帮忙记账。')).toBe(true);
  expect(slashed.items.some((item) => item.text === '明天要去家具铺找木工。')).toBe(true);

  // Generic recency words fall back to a bounded recent/heavy overview, not literal text matching.
  const recent = parse('最近');
  expect(recent.ok).toBe(true);
  expect(recent.returned).toBeLessThanOrEqual(5);
  expect(recent.items[0]).toMatchObject({ kind: 'jot', text: '明天要去家具铺找木工。' });
  expect(recent.hint).toContain(
    '可再按人（person）、地点（place）、事由（about）或关键词（query）细查',
  );
  expect(readMemoryLog(dir).events).toHaveLength(0);
});

test('recall({ person }) returns that peer’s compact objective PeerFactLedger facts read-only and cached', () => {
  const dir = directory();
  const peerFacts = {
    version: 'peer-fact-ledger-v1',
    viewerId: 'r1',
    peers: [
      {
        peerId: 'r3',
        peerName: '刘三',
        relationTags: ['雇主', '通讯录'],
        lastInteractionAt: 130,
        interactionCount: 4,
        facts: [
          {
            sourceId: 'emp-1',
            channel: 'employment',
            occurredAt: 100,
            learnedAt: 100,
            invalidatedAt: 120,
            summary: '你在「小铺」为刘三工作，任伙计，日薪 1 元（已离职）',
          },
          {
            sourceId: 'loan-1',
            channel: 'credit',
            occurredAt: 110,
            learnedAt: 110,
            summary: '你借给刘三 5 元（状态：已违约）',
          },
          {
            sourceId: 'gift-1',
            channel: 'ledger-v1',
            occurredAt: 115,
            learnedAt: 115,
            summary: '你向刘三支付 2 元（用途：随礼；关联：activity-wedding）',
          },
          {
            sourceId: 'act-1',
            channel: 'activity-v1',
            occurredAt: 130,
            learnedAt: 130,
            summary: '刘三邀请你参加结婚「喜宴」（状态：答应赴宴，活动已举办）',
          },
        ],
      },
    ],
  };
  const memory = projectWorkingMemory([]);
  const session = createResidentMemorySession({
    directory: dir,
    context: context({ peerFacts }),
    memory,
    turnId: 't1',
  });
  const byName = session.recall({ person: '刘三' });
  expect(byName.ok).toBe(true);
  const parsed = JSON.parse(byName.content) as {
    ok: boolean;
    items: unknown[];
    peerFacts: {
      peerId: string;
      peerName: string;
      relationTags: string[];
      interactionCount: number;
      facts: {
        sourceId: string;
        channel: string;
        occurredAt: number;
        learnedAt: number;
        invalidatedAt?: number;
        summary: string;
      }[];
    };
  };
  expect(parsed.ok).toBe(true);
  expect(parsed.items).toEqual([]);
  expect(parsed.peerFacts).toMatchObject({
    peerId: 'r3',
    peerName: '刘三',
    relationTags: ['雇主', '通讯录'],
    interactionCount: 4,
  });
  expect(parsed.peerFacts.facts).toHaveLength(4);
  expect(parsed.peerFacts.facts.map((fact) => fact.channel)).toEqual([
    'employment',
    'credit',
    'ledger-v1',
    'activity-v1',
  ]);
  expect(parsed.peerFacts.facts[0]).toMatchObject({
    occurredAt: 100,
    learnedAt: 100,
    invalidatedAt: 120,
  });
  expect(JSON.stringify(parsed.peerFacts)).not.toMatch(/(?:score|好感|评分|排序)/iu);

  // Same-wake cache and id lookup return the same bytes; a query without person never leaks it.
  expect(session.recall({ person: '刘三' }).content).toBe(byName.content);
  expect(session.recall({ person: 'r3' }).content).toBe(byName.content);
  const withoutPerson = JSON.parse(session.recall({}).content) as Record<string, unknown>;
  expect(withoutPerson).not.toHaveProperty('peerFacts');
  expect(JSON.parse(session.recall({ person: '赵六' }).content)).not.toHaveProperty('peerFacts');

  // A context without peerFacts keeps the old response shape byte-for-byte.
  const oldSession = createResidentMemorySession({
    directory: directory(),
    context: context(),
    memory,
    turnId: 't1',
  });
  expect(JSON.parse(oldSession.recall({ person: '王二' }).content)).not.toHaveProperty('peerFacts');
});

test('resident-associative-recall extended recall finds goods/category/time/activity only when gated', () => {
  const dir = directory();
  const memory = projectWorkingMemory([
    episode(1, 100_000, '冬天圣诞节下雪，走路去白鹭咖啡馆，第一次喝黄油拿铁。', [], {
      places: ['bai-lu'],
    }),
    episode(2, 110_000, '在集市买了大米和蔬菜。', [], { places: ['market'] }),
  ]);
  const associativeContext = context({
    associativeRecall: {
      version: 'resident-associative-recall-v1',
      variant: 'facts',
      scene: {
        at: 120_600_000,
        place: { id: 'bai-lu', name: '白鹭咖啡馆' },
        weather: 'snowy',
        activity: 'walking',
      },
      goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
    },
  });
  const on = createResidentMemorySession({
    directory: dir,
    context: associativeContext,
    memory,
    turnId: 't-on',
    associativeRecall: true,
  });
  const refs = (args: Record<string, unknown>) => {
    const parsed = JSON.parse(on.recall(args).content) as {
      items: { ref?: string }[];
    };
    return parsed.items.map((item) => item.ref);
  };
  expect(refs({ goods: '黄油拿铁' })).toContain('E1');
  expect(refs({ category: '食物' })).toContain('E1');
  expect(refs({ subcategory: 'meal' })).toContain('E1');
  expect(refs({ time: '冬天' })).toContain('E1');
  expect(refs({ activity: '走路' })).toContain('E1');
  expect(refs({ goods: '黄油拿铁' })).not.toContain('E2');
  // The extended args include place-qualified metadata and a hint on empty/overview calls only
  // through the gated variant; the read-only log stays untouched.
  expect(readMemoryLog(dir).events).toHaveLength(0);

  const off = createResidentMemorySession({
    directory: dir,
    context: associativeContext,
    memory,
    turnId: 't-off',
  });
  const plain = JSON.parse(off.recall({ goods: '黄油拿铁' }).content) as {
    items: unknown[];
  };
  // Switch off: the old recall path ignores the new fields and falls back to its old overview.
  expect(plain.items.length).toBeLessThanOrEqual(5);
  expect(plain.items.length).toBeGreaterThan(0);
});

test('scenario 8: a resident actively queries a debt through recall (not only spontaneous snippets)', () => {
  const dir = directory();
  const debt = jot(1, 260_000, '我欠王二 30 元茶钱，约定明天还。', {
    when: '明天 8:00',
    people: ['r2'],
    about: { kind: 'person', id: 'r2', name: '王二' },
  });
  const memory = projectWorkingMemory([
    episode(1, 100_000, '在茶馆和王二喝茶，茶钱先说欠着。', ['r2'], {
      places: ['county-teahouse'],
    }),
    debt,
  ]);
  const associativeContext = context({
    stakes: {
      version: 'stake-relations-v1',
      lines: [{ text: '你欠 王二（r2） 30 元：茶钱' }],
    },
    associativeRecall: {
      version: 'resident-associative-recall-v1',
      variant: 'facts',
      scene: {
        at: 120_600_000,
        place: { id: 'county-teahouse', name: '茶馆' },
        people: ['r2'],
        attention: {
          activityStage: 'walking',
          items: [{ kind: 'other', text: '王二提醒茶钱' }],
        },
      },
    },
  });
  const session = createResidentMemorySession({
    directory: dir,
    context: associativeContext,
    memory,
    turnId: 't-debt',
    associativeRecall: true,
  });
  const byPerson = JSON.parse(session.recall({ person: '王二', query: '欠' }).content) as {
    ok: boolean;
    items: { kind: string; text: string; ref?: string }[];
  };
  expect(byPerson.ok).toBe(true);
  expect(byPerson.items.some((item) => item.text.includes('欠王二 30 元'))).toBe(true);
  const byAbout = JSON.parse(session.recall({ about: '茶钱' }).content) as {
    items: { text: string }[];
  };
  expect(byAbout.items.some((item) => item.text.includes('茶钱'))).toBe(true);
  // Active query is read-only: it writes nothing back to memory or a trace.
  expect(readMemoryLog(dir).events).toHaveLength(0);
});
