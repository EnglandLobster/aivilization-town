/**
 * resident-memory-v2 hook for the unified continuing conversation (resident-harness-14 §5, §8):
 * the memory view is filtered by what this wake is about even in a large window, preserves
 * provenance labels and citable [E#]/[J#] refs, reloads from disk after in-place compaction, and
 * records each wake as an enriched experience linked to related earlier ones.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { memoryHookFor } from './compactionHook';
import { appendMemoryEvent, loadWorkingMemory } from './memoryLog';
import {
  LARGE_TIER_MEMORY_BUDGET,
  RESIDENT_MEMORY_V2_VERSION,
  type ConsolidationBlocks,
  type Episode,
} from './workingMemory';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-hook-'));
  dirs.push(dir);
  return dir;
};

const day = 86_400_000;
const now = 100 * day + 9 * 3_600_000;

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  task: '去茶馆看看',
  toolSet: 'gen2',
  simulationTime: now,
  revision: 1,
  clock: { now: 'Day 100 · 09:00', nowMs: now, dayLengthMs: day },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: {
    version: 'resident-standing-v1',
    name: '李四',
    now: 'Day 100 · 09:00',
    day: 100,
    place: { id: 'county-teahouse', name: '茶馆' },
    residence: { id: 'county-home-1', name: '西街一号院' },
    body: { energy: 80, satiety: 70, health: 100 },
    balance: 120,
    job: null,
    roles: [],
    rolesTotal: 0,
    household: [],
    householdTotal: 0,
    educationScore: 50,
    inTownSince: 'founding',
    acquaintances: [],
    acquaintancesTotal: 0,
    provenance: 'world-fact',
  },
  personCards: [{ id: 'r2', name: '王二', why: ['here'], facts: [] }],
  ...extra,
});

const episode = (seq: number, extra: Partial<Episode> = {}): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: now - (20 - seq) * 60_000,
  atLabel: `Day 100 · 0${seq}:00`,
  end: 'reply',
  text: '普通的一天。',
  acts: [],
  people: [],
  sources: [],
  tier: 'dossier',
  ...extra,
});

test('v2 opening filters memory by this wake and keeps provenance labels and citations', () => {
  const dir = directory();
  const blocks: ConsolidationBlocks = {
    self: '我是李四，想攒钱开面包店。',
    people: [
      {
        id: 'r2',
        name: '王二',
        text: '嘴上凶，其实讲理。[E2]',
        provenance: 'hearsay',
      },
      { id: 'r3', name: '赵六', text: '普通邻居。' },
      { id: 'r4', name: '孙七', text: '普通邻居。' },
      { id: 'r5', name: '周八', text: '普通邻居。' },
      { id: 'r6', name: '吴九', text: '普通邻居。' },
    ],
    doors: [
      '茶馆下午茶三杯两元。[E2]',
      ...Array.from({ length: 8 }, (_, i) => `偏门${i}号旁门左道。`),
    ],
    worries: ['答应王二明天还茶钱｜线索：见到王二。[E3]'],
  };
  appendMemoryEvent(dir, {
    type: 'consolidation',
    turnId: 'c1',
    at: now - day,
    through: 6,
    throughJot: 1,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks,
  });
  const episodes: Episode[] = [
    episode(1, { text: '去北山砍了一片柴。', places: ['北山'] }),
    episode(2, {
      text: '在茶馆和王二说了茶钱的事。',
      people: ['r2'],
      places: ['茶馆'],
      provenance: 'witnessed',
    }),
    episode(3),
    episode(4),
    episode(5),
    episode(6, { text: '第六次醒来，普通一天。' }),
    ...Array.from({ length: 4 }, (_, i) =>
      episode(7 + i, { text: `第${7 + i}次醒来，普通一天。` }),
    ),
  ];
  for (const item of episodes) appendMemoryEvent(dir, item);
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 2,
    turnId: 'j2',
    at: now - 4_000,
    atLabel: 'Day 100 · 08:00',
    text: '北山砍柴很累',
    provenance: 'witnessed',
  });
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 3,
    turnId: 'j3',
    at: now - 3_000,
    atLabel: 'Day 100 · 08:01',
    text: '南河钓鱼',
    provenance: 'witnessed',
  });
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 4,
    turnId: 'j4',
    at: now - 2_000,
    atLabel: 'Day 100 · 08:02',
    text: '西市买布',
    provenance: 'witnessed',
  });
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 5,
    turnId: 'j5',
    at: now - 1_000,
    atLabel: 'Day 100 · 08:03',
    text: '听说王二在茶馆欠了钱',
    people: ['r2'],
    places: ['茶馆'],
    provenance: 'hearsay',
    nature: '见闻',
    relatedSeqs: [2],
  });

  const hook = memoryHookFor(RESIDENT_MEMORY_V2_VERSION);
  const text = hook.newConversationOpening(loadWorkingMemory(dir), {
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    seq: 11,
    through: undefined,
  });
  expect(text).toContain('HOW YOUR MEMORY WORKS IN THIS TOWN');
  expect(text).toContain('人｜王二（r2）：嘴上凶，其实讲理。[E2] 〔来源：第三人转述〕');
  expect(text).toContain('门道：茶馆下午茶三杯两元。[E2]');
  expect(text).toContain('心事：答应王二明天还茶钱');
  expect(text).toContain(
    '[J5] Day 100 · 08:03：听说王二在茶馆欠了钱｜性质：见闻｜关联：[E2] 〔来源：第三人转述〕',
  );
  expect(text).toContain('[E2]');
  expect(text).toContain('〔来源：亲眼见〕');
  // Irrelevant old people, doors, jots and episodes are not dumped into a large window.
  expect(text).not.toContain('赵六');
  expect(text).not.toContain('偏门7号');
  expect(text).not.toContain('北山砍柴');
  expect(text).not.toContain('北山砍了一片柴');
  expect(text).not.toContain('第六次醒来');
  expect(text).toContain('第10次醒来');
  expect(text).toMatch(/MEMORY: this wake is E11\.$/u);
});

test('v2 recordWake enriches the episode, links related experiences and returns no fold prompt', () => {
  const dir = directory();
  appendMemoryEvent(
    dir,
    episode(1, {
      text: '在茶馆和王二谈了茶钱。',
      people: ['r2'],
      names: { r2: '王二' },
      places: ['茶馆'],
      provenance: 'witnessed',
    }),
  );
  const before = loadWorkingMemory(dir);
  const hook = memoryHookFor(RESIDENT_MEMORY_V2_VERSION);
  const messages = [
    { role: 'user' as const, content: '新的一觉醒来。' },
    {
      role: 'assistant' as const,
      content: '今天在茶馆见到王二，答应明天还他茶钱。',
    },
  ];
  const result = hook.recordWake({
    directory: dir,
    policy: RESIDENT_MEMORY_V2_VERSION,
    turnId: 'turn-2',
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    current: before,
    end: 'reply',
    status: 'completed',
    summary: '今天在茶馆见到王二，答应明天还他茶钱。',
    lastText: '今天在茶馆见到王二，答应明天还他茶钱。',
    messages,
    startIndex: 0,
    closingAt: undefined,
    closingText: undefined,
    heldCalls: [],
    tailTokens: 0,
    promptVersion: 'p',
  });

  expect(
    hook.compactionPrompt(result.state, {
      context: context(),
      budget: LARGE_TIER_MEMORY_BUDGET,
      seq: 3,
      through: 2,
    }),
  ).toBeUndefined();
  expect(result.trace).toMatchObject({
    policy: RESIDENT_MEMORY_V2_VERSION,
    episode: 2,
  });
  const stored = result.state.episodes.find((item) => item.seq === 2);
  expect(stored).toMatchObject({
    text: '今天在茶馆见到王二，答应明天还他茶钱。',
    people: ['r2'],
    provenance: 'told',
    nature: '承诺',
    relatedSeqs: [1],
  });
  expect(stored?.places).toContain('茶馆');
  expect(stored?.places).toContain('county-teahouse');

  const suffix = hook.continuedWakeSuffix(result.state, {
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    seq: 3,
    through: 1,
  });
  expect(suffix).toContain('LIVED OUTSIDE THIS CONVERSATION');
  expect(suffix).toContain('[E2]');
  expect(suffix).toContain('〔来源：亲口说〕');
  expect(suffix).toContain('MEMORY: this wake is E3.');

  const opening = hook.compactionOpening(result.state, {
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    seq: 3,
    through: 2,
  });
  expect(opening).toContain(
    'refreshed from disk when this conversation was softly compacted in place, through E2',
  );
  expect(opening).toContain('MEMORY: this conversation holds your memory through E2.');
});

test('v2 opening shows life spine, guess dimension, stale/time notes and turning points (gaps 1/2/4/5)', () => {
  const dir = directory();
  const blocks: ConsolidationBlocks = {
    self: '我是李四，在茶馆帮忙。',
    people: [
      {
        id: 'r2',
        name: '王二',
        text: '嘴上凶，其实讲理。[E2]',
        provenance: 'hearsay',
        guess: '可能缺钱',
        supersededBy: 'J9',
        revisedAt: 99 * day + 12 * 3_600_000,
      },
    ],
    doors: [],
    worries: [],
  };
  appendMemoryEvent(dir, {
    type: 'consolidation',
    turnId: 'c1',
    at: now - day,
    through: 2,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks,
  });
  appendMemoryEvent(dir, episode(1, { text: '在茶馆见过王二。', people: ['r2'] }));
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 5,
    turnId: 'j5',
    at: now - 1_000,
    atLabel: 'Day 101 · 08:50',
    text: '决定留下学手艺',
    provenance: 'witnessed',
    occurredAt: 99 * day,
    learnedAt: now - 2_000,
    turningPoint: true,
    supersededBy: 'J6',
    revisedAt: 99 * day + 10 * 3_600_000,
  });
  appendMemoryEvent(dir, {
    type: 'jot',
    seq: 6,
    turnId: 'j6',
    at: now - 500,
    atLabel: 'Day 101 · 08:55',
    text: '王二可能已经搬走了',
    stance: 'guess',
    provenance: 'guess',
  });
  const lifeSpine = [
    {
      eventId: 'ev-job',
      seq: 7,
      occurredAt: 90 * day,
      category: 'employment',
      text: '被安排做教师',
      peerIds: [],
    },
    {
      eventId: 'ev-left',
      seq: 8,
      occurredAt: 91 * day,
      learnedAt: 91 * day,
      invalidatedAt: 99 * day + 12 * 3_600_000,
      category: 'employment',
      text: '辞去教师工作',
      peerIds: [],
    },
  ];
  const primaryContext = context({ lifeSpine });
  const hook = memoryHookFor(RESIDENT_MEMORY_V2_VERSION);
  const memory = loadWorkingMemory(dir);
  const text = hook.newConversationOpening(memory, {
    context: primaryContext,
    budget: LARGE_TIER_MEMORY_BUDGET,
    seq: 3,
    through: undefined,
  });
  expect(text).toContain('【人生脉络】');
  expect(text).toContain('[L7] Day 91 被安排做教师');
  expect(text).toContain('[L8] Day 92 辞去教师工作（已过时/于 Day 100 更正）');
  expect(text).toContain(
    '人｜王二（r2）：嘴上凶，其实讲理。[E2] 〔来源：第三人转述〕 （已过时/于 Day 100 更正）',
  );
  expect(text).toContain('人｜王二｜猜测：可能缺钱〔来源：自己猜测〕 （已过时/于 Day 100 更正）');
  expect(text).toContain('[J5] Day 101 · 08:50：决定留下学手艺');
  expect(text).toContain('｜发生：8553600000');
  expect(text).toContain(`｜得知：${now - 2_000}`);
  expect(text).toContain('〔转折〕');
  expect(text).toContain('（已过时/于 Day 100 更正）');
  expect(text).toContain('[J6] Day 101 · 08:55：王二可能已经搬走了 〔来源：自己猜测〕');

  // Without a life spine or v2.5 fields the old opening has no new section.
  const plainDir = directory();
  appendMemoryEvent(plainDir, {
    type: 'consolidation',
    turnId: 'c2',
    at: now - day,
    through: 1,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: { self: '我是李四。', people: [], doors: [], worries: [] },
  });
  const plain = hook.newConversationOpening(loadWorkingMemory(plainDir), {
    context: context(),
    budget: LARGE_TIER_MEMORY_BUDGET,
    seq: 2,
    through: undefined,
  });
  expect(plain).not.toContain('【人生脉络】');
});
