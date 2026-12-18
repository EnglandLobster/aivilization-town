/**
 * resident-memory-v2 (step 3): sleep consolidation's pure diff parser/validator, deterministic
 * experience weights and forgetting, background scheduling on the shared prefix with background
 * priority, and byte-identical replay of the log. No real model is called here.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
} from '@aivilization/llm';
import {
  createDossierResidentDriver,
  waitForPendingConsolidations,
} from '../brainInput/dossierDriver';
import {
  applyConsolidationReply,
  consolidationDue,
  consolidationRequest,
  consolidationUnknownRefs,
  overLimitRetryText,
} from './consolidation';
import { scheduleConsolidation } from './consolidationScheduler';
import { appendMemoryEvent, loadWorkingMemory, readMemoryLog } from './memoryLog';
import {
  CONSOLIDATION_DOORS_MAX,
  CONSOLIDATION_SELF_CHARS,
  dailyIncomeOf,
  episodeVisible,
  episodeWeight,
  jotWeight,
  projectWorkingMemory,
  referencedEpisodeSeqs,
  WEIGHT_FORGET_DAYS,
  type ConsolidationBlocks,
  type Consolidation,
  type Episode,
  type Jot,
} from './workingMemory';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-consolidate-'));
  dirs.push(dir);
  return dir;
};

const roster = new Map([
  ['g2-r2', '王二'],
  ['g2-r3', '赵六'],
]);

const REPLY = [
  '## 我',
  '改写：我是李四，种地。 => 我是李四，想攒钱开面包店。[E2]',
  '',
  '## 人',
  '### 王二（g2-r2）',
  '新增：他答应明天还我 30 元。[E2]',
  '### 赵六（g2-r3）',
  '新增：新认识，住在东街。[E2]',
  '',
  '## 门道',
  '新增：茶馆下午茶便宜。[E2]',
  '',
  '## 心事',
  '保留：答应高雪梅一起玩｜线索：见到高雪梅。[E1]',
  '新增：明天去卫生院看病。[E2]',
].join('\n');

const previousBlocks: ConsolidationBlocks = {
  self: '我是李四，种地。',
  people: [{ id: 'g2-r2', name: '王二', text: '邻居，靠得住。[E1]' }],
  doors: ['茶馆下午茶便宜。[E1]'],
  worries: ['答应高雪梅一起玩｜线索：见到高雪梅。[E1]'],
};

test('a four-block diff is applied incrementally and keeps unmentioned old entries', () => {
  const parsed = applyConsolidationReply(REPLY, {
    previous: previousBlocks,
    roster,
    lastSeq: 2,
    lastJotSeq: 0,
    material: 'E1 E2',
  });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.blocks.self).toBe('我是李四，想攒钱开面包店。[E2]');
  expect(parsed.blocks.people).toEqual([
    { id: 'g2-r2', name: '王二', text: '邻居，靠得住。[E1]；他答应明天还我 30 元。[E2]' },
    { id: 'g2-r3', name: '赵六', text: '新认识，住在东街。[E2]' },
  ]);
  expect(parsed.blocks.doors).toEqual(['茶馆下午茶便宜。[E2]', '茶馆下午茶便宜。[E1]']);
  expect(parsed.blocks.worries).toEqual([
    '答应高雪梅一起玩｜线索：见到高雪梅。[E1]',
    '明天去卫生院看病。[E2]',
  ]);
  expect(parsed.unknownRefs).toEqual([]);
  expect(parsed.wrongNames).toEqual([]);

  // 新增 in 我 appends to the old self instead of dropping it; an empty/unmentioned 人/门道/心事
  // keeps old entries.
  const addOnly = [
    '## 我',
    '新增：还想学木工。[E2]',
    '## 人',
    '（无）',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const merged = applyConsolidationReply(addOnly, {
    previous: previousBlocks,
    roster,
    lastSeq: 2,
    lastJotSeq: 0,
    material: 'E1 E2',
  });
  expect(merged.ok).toBe(true);
  if (!merged.ok) return;
  expect(merged.blocks.self).toContain('我是李四，种地。');
  expect(merged.blocks.self).toContain('还想学木工。[E2]');
  expect(merged.blocks.people).toEqual(previousBlocks.people);
  expect(merged.blocks.doors).toEqual(previousBlocks.doors);
  expect(merged.blocks.worries).toEqual(previousBlocks.worries);
});

test('missing headings, bad person lines and over-limit answers are rejected, never truncated', () => {
  const missing = applyConsolidationReply('## 我\n新增：是我。\n## 人\n（无）\n## 门道\n（无）', {
    roster,
    lastSeq: 0,
    lastJotSeq: 0,
    material: '',
  });
  expect(missing).toMatchObject({ ok: false, reason: 'missing', missing: ['## 心事'] });

  const badPerson = applyConsolidationReply(
    '## 我\n新增：是我。\n## 人\n新增：没有名字的人\n## 门道\n（无）\n## 心事\n（无）',
    { roster, lastSeq: 0, lastJotSeq: 0, material: '' },
  );
  expect(badPerson).toMatchObject({ ok: false, reason: 'format' });

  const tooLong = '长'.repeat(CONSOLIDATION_SELF_CHARS + 1);
  const over = applyConsolidationReply(
    `## 我\n新增：${tooLong}\n## 人\n（无）\n## 门道\n${Array.from({ length: CONSOLIDATION_DOORS_MAX + 1 }, (_, i) => `新增：门道${i}`).join('\n')}\n## 心事\n（无）`,
    { roster, lastSeq: 0, lastJotSeq: 0, material: '' },
  );
  expect(over.ok).toBe(false);
  if (over.ok) return;
  expect(over.reason).toBe('over-limit');
  expect(over.over?.join('；')).toContain('我：');
  expect(over.over?.join('；')).toContain('门道：');
  expect(overLimitRetryText(over.over ?? [])).toContain('没有截断');
});

test('promises cannot be forgotten without a cited source; large losses are refused', () => {
  const previous: ConsolidationBlocks = {
    self: '我是李四。',
    people: [
      { id: 'g2-r2', name: '王二', text: '他答应明天还我 30 元。[E1]' },
      { id: 'g2-r3', name: '赵六', text: '一般邻居。[E1]' },
    ],
    doors: ['茶馆便宜。[E1]', '菜场早上新鲜。[E1]'],
    worries: ['答应高雪梅一起玩。[E1]', '想买一双鞋。[E1]'],
  };
  const uncited = [
    '## 我',
    '（无）',
    '## 人',
    '### 王二（g2-r2）',
    '淡忘：他答应明天还我 30 元。 — 不再来往',
    '## 门道',
    '（无）',
    '## 心事',
    '淡忘：答应高雪梅一起玩。 — 没去',
  ].join('\n');
  const kept = applyConsolidationReply(uncited, {
    previous,
    roster,
    lastSeq: 1,
    lastJotSeq: 0,
    material: 'E1',
  });
  expect(kept.ok).toBe(true);
  if (!kept.ok) return;
  // Both the person card promise and the worry stay when no source citation is given.
  expect(kept.blocks.people.find((card) => card.id === 'g2-r2')?.text).toContain('答应明天还我');
  expect(kept.blocks.worries).toContain('答应高雪梅一起玩。[E1]');

  const cited = [
    '## 我',
    '（无）',
    '## 人',
    '### 王二（g2-r2）',
    '淡忘：他答应明天还我 30 元。 — 已还清 [E3]',
    '## 门道',
    '淡忘：茶馆便宜。[E1] — 关门了',
    '## 心事',
    '淡忘：想买一双鞋。[E1] — 不买了 [E3]',
  ].join('\n');
  const deleted = applyConsolidationReply(cited, {
    previous,
    roster,
    lastSeq: 3,
    lastJotSeq: 0,
    material: 'E1 E3',
  });
  expect(deleted.ok).toBe(true);
  if (!deleted.ok) return;
  expect(deleted.blocks.people.find((card) => card.id === 'g2-r2')).toBeUndefined();
  expect(deleted.blocks.doors).toEqual(['菜场早上新鲜。[E1]']);
  expect(deleted.blocks.worries).toEqual(['答应高雪梅一起玩。[E1]']);
});

test('deleting more than half of old entries is refused as a whole', () => {
  const previous: ConsolidationBlocks = {
    self: '我是李四。',
    people: [],
    doors: ['a', 'b', 'c', 'd'],
    worries: ['w1', 'w2'],
  };
  const reply = [
    '## 我',
    '（无）',
    '## 人',
    '（无）',
    '## 门道',
    '淡忘：a — 旧了',
    '淡忘：b — 旧了',
    '淡忘：c — 旧了',
    '## 心事',
    '淡忘：w1 — 已兑现 [E2]',
    '淡忘：w2 — 已兑现 [E2]',
  ].join('\n');
  expect(
    applyConsolidationReply(reply, {
      previous,
      roster,
      lastSeq: 2,
      lastJotSeq: 0,
      material: 'E2',
    }),
  ).toMatchObject({ ok: false, reason: 'loss-limit' });
});

test('unknown citations and wrong name/id pairs are accepted but counted', () => {
  const reply = [
    '## 我',
    '新增：我记得 [E9] 和 [J4] 和 [msg-deadbeef]。',
    '## 人',
    '### 王二（g2-r3）',
    '新增：一起喝过茶。[E1]',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const parsed = applyConsolidationReply(reply, {
    roster,
    lastSeq: 1,
    lastJotSeq: 0,
    material: 'E1',
  });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.unknownRefs).toEqual(['E9', 'J4', 'msg-deadbeef']);
  expect(parsed.wrongNames).toHaveLength(1);
  expect(parsed.wrongNames[0]).toContain('王二（g2-r3）');
  expect(consolidationUnknownRefs(reply, { lastSeq: 1, lastJotSeq: 0, material: 'E1' })).toEqual([
    'E9',
    'J4',
    'msg-deadbeef',
  ]);
});

const episode = (seq: number, extra: Partial<Episode> = {}): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: seq * 1_000,
  atLabel: `Day 1 · 0${seq}:00`,
  end: 'reply',
  text: `今天做了第 ${seq} 件事。`,
  acts: [],
  people: seq === 50 ? Array.from({ length: 14 }, (_, i) => `r${i + 1}`) : ['r1'],
  sources: [],
  tier: 'dossier',
  ...extra,
});
const jot = (seq: number, extra: Partial<Jot> = {}): Jot => ({
  type: 'jot',
  seq,
  turnId: `j-${seq}`,
  at: seq * 1_000,
  text: `记下第 ${seq} 句。`,
  ...extra,
});
const accepted = (blocks: ConsolidationBlocks, through: number, at = 5_000): Consolidation => ({
  type: 'consolidation',
  turnId: 'c',
  at,
  through,
  throughJot: 0,
  raw: '',
  requestSha256: 'sha',
  model: 'm',
  promptVersion: 'p',
  unknownRefs: [],
  accepted: true,
  blocks,
});
const rejected = (at: number, reason = 'missing'): Consolidation => ({
  type: 'consolidation',
  turnId: 'c2',
  at,
  through: 0,
  throughJot: 0,
  raw: '',
  requestSha256: 'sha',
  model: 'm',
  promptVersion: 'p',
  unknownRefs: [],
  accepted: false,
  reason,
});

test('the consolidation request carries old blocks, bounded material, roster and town changes only as contrast', () => {
  const events = [
    ...Array.from({ length: 50 }, (_, i) => episode(i + 1)),
    ...Array.from({ length: 70 }, (_, i) => jot(i + 1)),
    accepted(
      {
        self: '旧的我',
        people: Array.from({ length: 14 }, (_, i) => ({
          id: `r${i + 1}`,
          name: `人${i + 1}`,
          text: `旧卡${i + 1}。`,
        })),
        doors: ['旧门道'],
        worries: ['旧心事'],
      },
      0,
    ),
  ];
  const memory = projectWorkingMemory(events);
  const map = new Map(Array.from({ length: 14 }, (_, i) => [`r${i + 1}`, `人${i + 1}`]));
  const request = consolidationRequest({
    memory,
    now: 100_000,
    roster: map,
    nameOf: (id) => map.get(id) ?? id,
    townChanges: ['王二还了你 30 元', '约定 o1 履行完毕'],
  });
  expect(request).toContain('睡眠整理');
  expect(request).toContain('旧的我');
  expect(request).toContain('旧门道');
  expect(request).toContain('旧心事');
  expect(request).toContain('[E50]');
  expect(request).not.toContain('[E10]');
  expect(request).toContain('记下第 70 句');
  expect(request).not.toContain('记下第 10 句');
  // At most 12 old person cards (12 involved ids; cards beyond 12 are omitted and noted as kept).
  expect(request).toContain('旧卡12');
  expect(request).not.toContain('旧卡13');
  expect(request).toContain('另有 2 张旧人卡今天没牵涉到');
  expect(request).toContain('王二还了你 30 元');
  expect(request).toContain('只作对照');
  expect(request).toContain('人1（r1）');
  // Pending only: episodes/jots at or below the last accepted consolidation are not repeated.
  const done = projectWorkingMemory([
    episode(1),
    jot(1),
    { ...accepted({ self: '我', people: [], doors: [], worries: [] }, 1), throughJot: 1 },
  ]);
  const noNew = consolidationRequest({ memory: done, now: 9_000, roster: new Map() });
  expect(noNew).not.toContain('今天做了第 1 件事');
  expect(noNew).not.toContain('记下第 1 句');
});

test('consolidation is due on sleep or after 24 simulated hours, and only with new material', () => {
  const empty = projectWorkingMemory([]);
  expect(consolidationDue({ memory: empty, sleeping: true, at: 0, dayLengthMs: 1_000 })).toBe(
    false,
  );
  const memory = projectWorkingMemory([episode(1)]);
  expect(consolidationDue({ memory, sleeping: true, at: 1_000, dayLengthMs: 1_000 })).toBe(true);
  expect(consolidationDue({ memory, sleeping: false, at: 1_000, dayLengthMs: 1_000 })).toBe(false);
  expect(consolidationDue({ memory, sleeping: false, at: 10_000, dayLengthMs: 86_400_000 })).toBe(
    false,
  );
  expect(
    consolidationDue({ memory, sleeping: false, at: 1_000 + 86_400_000, dayLengthMs: 86_400_000 }),
  ).toBe(true);
  const done = projectWorkingMemory([
    episode(1),
    accepted({ self: '我', people: [], doors: [], worries: [] }, 1),
  ]);
  expect(consolidationDue({ memory: done, sleeping: true, at: 100_000, dayLengthMs: 1_000 })).toBe(
    false,
  );
  const withJot = projectWorkingMemory([
    episode(1),
    accepted({ self: '我', people: [], doors: [], worries: [] }, 1),
    jot(1),
  ]);
  expect(
    consolidationDue({ memory: withJot, sleeping: true, at: 100_000, dayLengthMs: 1_000 }),
  ).toBe(true);
});

test('weights are deterministic and forgetting follows 2 days / 14 days / never while cited stays', () => {
  expect(dailyIncomeOf({ dailyIncome: 120 })).toBe(120);
  expect(dailyIncomeOf({ standing: { dailyIncome: 80 } })).toBe(80);
  expect(dailyIncomeOf({ dailyIncome: 0 })).toBeUndefined();
  expect(dailyIncomeOf({})).toBeUndefined();

  expect(episodeWeight({ acts: [], text: '父亲去世了。' })).toBe(3);
  expect(episodeWeight({ acts: ['agree → a1'], text: '' })).toBe(3);
  expect(episodeWeight({ acts: ['give amount=500 → p1'], text: '' }, 500)).toBe(3);
  expect(episodeWeight({ acts: ['give amount=200 → p1'], text: '' }, 500)).toBe(2);
  expect(episodeWeight({ acts: [], text: '认识了新邻居。' })).toBe(2);
  expect(episodeWeight({ acts: ['give recipient=r2'], text: '' })).toBe(2);
  expect(episodeWeight({ acts: [], text: '今天走了很多路。' })).toBe(1);
  expect(episodeWeight({ acts: [], text: '普通', weight: 3 })).toBe(3);
  expect(jotWeight({ when: undefined })).toBe(2);
  expect(jotWeight({ when: '下次见到他' })).toBe(3);
  expect(jotWeight({ when: undefined, weight: 1 })).toBe(1);
  expect(WEIGHT_FORGET_DAYS).toEqual({ 1: 2, 2: 14, 3: undefined });

  const day = 86_400_000;
  const light: Episode = { ...episode(1, { at: 0, text: '普通', acts: [] }), weight: 1 };
  const medium: Episode = { ...episode(2, { at: 0, text: '认识新人' }), weight: 2 };
  const heavy: Episode = { ...episode(3, { at: 0, text: '去世' }), weight: 3 };
  const base = { dayLengthMs: day };
  expect(episodeVisible(light, { ...base, now: 2 * day })).toBe(true);
  expect(episodeVisible(light, { ...base, now: 2 * day + 1 })).toBe(false);
  expect(episodeVisible(medium, { ...base, now: 14 * day })).toBe(true);
  expect(episodeVisible(medium, { ...base, now: 14 * day + 1 })).toBe(false);
  expect(episodeVisible(heavy, { ...base, now: 1_000 * day })).toBe(true);
  expect(episodeVisible(light, { ...base, now: 100 * day, referenced: new Set([1]) })).toBe(true);

  const blocks = {
    self: '我 [E1]',
    people: [{ id: 'g2-r2', name: '王二', text: '他说 [E2]' }],
    doors: ['门道 [E3]'],
    worries: ['心事 [E4]'],
  };
  const refs = referencedEpisodeSeqs({
    consolidation: accepted(blocks, 4),
    checkpoint: {
      type: 'checkpoint',
      through: 5,
      turnId: 'p',
      at: 0,
      text: '旧检查点 [E5]',
      unknownRefs: [],
      promptVersion: 'p',
    },
  });
  expect([...refs].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
});

test('the projection keeps the latest accepted consolidation and replays byte-identically', () => {
  const dir = directory();
  const first = accepted({ self: '第一版', people: [], doors: [], worries: [] }, 1, 10_000);
  const second = accepted(
    {
      self: '第二版 [E2]',
      people: [{ id: 'g2-r2', name: '王二', text: '靠得住。' }],
      doors: ['茶馆便宜。'],
      worries: ['答应还钱。'],
    },
    2,
    20_000,
  );
  const fail = rejected(30_000);
  const events: (Episode | Jot | Consolidation)[] = [
    episode(1),
    episode(2),
    first,
    second,
    fail,
    jot(1, { weight: 2 }),
  ];
  const memory = projectWorkingMemory(events);
  expect(memory.consolidation).toEqual(second);
  expect(memory.consolidationAt).toBe(30_000);
  expect(memory.pending).toEqual([]);
  expect(memory.nextSeq).toBe(3);
  expect(memory.nextJotSeq).toBe(2);

  // A checkpoint can also fold episodes; the pending cut is the farthest of the two.
  const withCheckpoint = projectWorkingMemory([
    episode(1),
    episode(2),
    episode(3),
    accepted({ self: '我', people: [], doors: [], worries: [] }, 1),
    {
      type: 'checkpoint',
      through: 2,
      turnId: 'cp',
      at: 1_000,
      text: '## 经过\n- 一',
      unknownRefs: [],
      promptVersion: 'p',
    },
  ]);
  expect(withCheckpoint.pending.map((e) => e.seq)).toEqual([3]);

  for (const event of events) appendMemoryEvent(dir, event);
  const loaded = loadWorkingMemory(dir);
  expect(readMemoryLog(dir).skipped).toBe(0);
  expect(JSON.stringify(loaded)).toBe(
    JSON.stringify(projectWorkingMemory(readMemoryLog(dir).events)),
  );
  expect(loaded.consolidation).toEqual(second);
  expect(loaded.episodes.map((e) => e.seq)).toEqual([1, 2]);
  expect(loaded.jots.map((e) => e.seq)).toEqual([1]);
});

type Sent = Omit<ChatCompletionRequest, 'signal'>;
function scripted(replies: (string | ChatAssistantMessage)[]) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      const { signal, ...sent } = request;
      void signal;
      requests.push(structuredClone(sent));
      const next = replies.shift();
      if (next === undefined) return Promise.reject(new Error('script exhausted'));
      const message: ChatAssistantMessage =
        typeof next === 'string' ? { role: 'assistant', content: next } : next;
      return Promise.resolve({
        model: 'm',
        message,
        finishReason: message.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}

const sleepCall: ChatAssistantMessage = {
  role: 'assistant',
  content: null,
  toolCalls: [{ id: 'sleep-1', name: 'go', arguments: JSON.stringify({ to: 'sleep' }) }],
};

test('sleep schedules consolidation in the background on the shared prefix, polluting neither wake nor usage', async () => {
  const dir = directory();
  const provider = scripted([sleepCall, '去睡了。', REPLY]);
  const driver = createDossierResidentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 'test-token' },
    client: provider.client,
    model: 'small',
    directory: dir,
    memory: 'resident-memory-v2',
    loadTownReference: () => Promise.reject(new Error('no reference')),
    invoke: () => Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1 }),
  });
  const context = {
    identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
    wakeReason: 'free-activity',
    toolSet: 'gen2',
    memoryVersion: 'resident-memory-v2',
    simulationTime: 120_600_000,
    revision: 1,
    clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
    budget: { maxCallsPerTurn: 40, usedCalls: 0 },
    standing: {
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
    },
    personCards: [{ id: 'r2', name: '王二', why: ['here'], facts: [] }],
  };
  const started = await driver.run({
    actorId: 'r1',
    turnId: 'turn-sleep',
    context,
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  await waitForPendingConsolidations();

  expect(started.status).toBe('completed');
  // Wake used two completions; the background consolidation is not counted in wake usage.
  expect(started.usage).toMatchObject({ completions: 2 });
  expect(provider.requests).toHaveLength(3);
  const wakeSystem = provider.requests[0]!.messages[0]!;
  const background = provider.requests[2]!;
  expect(background.messages[0]).toEqual(wakeSystem);
  expect(background.toolChoice).toBe('none');
  expect(background.admission).toEqual({ priority: 'background' });
  expect(String(background.messages[1]?.content)).toMatch(/^睡眠整理/u);

  const memory = loadWorkingMemory(dir);
  expect(memory.consolidation?.accepted).toBe(true);
  if (memory.consolidation?.accepted === true) {
    expect(memory.consolidation.blocks.self).toContain('面包店');
    expect(memory.consolidation.through).toBe(1);
    expect(memory.consolidation.throughJot).toBe(0);
    expect(memory.consolidation.model).toBe('small');
    expect(memory.consolidation.requestSha256).toMatch(/^[0-9a-f]{64}$/u);
  }
  const trace = JSON.parse(readFileSync(join(dir, 'turn-sleep.json'), 'utf8')) as {
    memory?: { consolidation?: { scheduled?: boolean; sleeping?: boolean } };
  };
  expect(trace.memory?.consolidation).toEqual({ scheduled: true, sleeping: true });
});

test('a stopped background consolidation sends no retry or new request and leaves the log untouched', async () => {
  const tooLong = '长'.repeat(CONSOLIDATION_SELF_CHARS + 1);
  const overReply = [
    '## 我',
    `新增：${tooLong}`,
    '## 人',
    '（无）',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const dir = directory();
  const controller = new AbortController();
  const seenSignals: (AbortSignal | undefined)[] = [];
  let requests = 0;
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      requests++;
      seenSignals.push(request.signal);
      controller.abort('run-stopped');
      return Promise.resolve({
        model: 'small',
        message: { role: 'assistant', content: overReply },
        finishReason: 'stop',
        attempts: 1,
      });
    },
  };
  scheduleConsolidation({
    directory: dir,
    client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-stopped',
    context: {},
    memory: loadWorkingMemory(dir),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => id,
    roster,
    signal: controller.signal,
  });
  await waitForPendingConsolidations();
  expect(requests).toBe(1);
  expect(seenSignals[0]).toBe(controller.signal);
  expect(readMemoryLog(dir).events).toHaveLength(0);

  // A signal already aborted before scheduling sends nothing either.
  const dir2 = directory();
  let calls = 0;
  scheduleConsolidation({
    directory: dir2,
    client: {
      url: 'https://llm.example.test/v1/chat/completions',
      complete: () => {
        calls++;
        return Promise.reject(new Error('must-not-request'));
      },
    },
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-stopped-before',
    context: {},
    memory: loadWorkingMemory(dir2),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => id,
    roster,
    signal: controller.signal,
  });
  await waitForPendingConsolidations();
  expect(calls).toBe(0);
  expect(readMemoryLog(dir2).events).toHaveLength(0);
});

test('an over-limit consolidation answer is asked to merge once, then kept or rejected without touching old blocks', async () => {
  const dir = directory();
  const tooLong = '长'.repeat(CONSOLIDATION_SELF_CHARS + 1);
  const overReply = [
    '## 我',
    `新增：${tooLong}`,
    '## 人',
    '（无）',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const provider = scripted([sleepCall, '去睡了。', overReply, REPLY]);
  const driver = createDossierResidentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 'test-token' },
    client: provider.client,
    model: 'small',
    directory: dir,
    memory: 'resident-memory-v2',
    loadTownReference: () => Promise.reject(new Error('no reference')),
    invoke: () => Promise.resolve({ ok: true, data: {}, revision: 1, simulationTime: 1 }),
  });
  const context = {
    identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
    wakeReason: 'free-activity',
    toolSet: 'gen2',
    memoryVersion: 'resident-memory-v2',
    simulationTime: 120_600_000,
    clock: { now: 'Day 2 · 09:30', nowMs: 120_600_000, dayLengthMs: 86_400_000 },
    budget: { maxCallsPerTurn: 40, usedCalls: 0 },
    standing: {
      version: 'resident-standing-v1',
      name: '李四',
      now: 'Day 2 · 09:30',
      day: 2,
      place: null,
      residence: null,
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
    personCards: [],
  };
  await driver.run({
    actorId: 'r1',
    turnId: 'turn-over',
    context,
    signal: new AbortController().signal,
    invoke: () => Promise.reject(new Error('unused')),
  });
  await waitForPendingConsolidations();
  // 2 wake completions + over-limit answer + one retry answer.
  expect(provider.requests).toHaveLength(4);
  expect(String(provider.requests[3]!.messages[1]?.content)).toContain('超出上限');
  const memory = loadWorkingMemory(dir);
  expect(memory.consolidation?.accepted).toBe(true);
  if (memory.consolidation?.accepted === true) {
    expect(memory.consolidation.retries).toBe(1);
    expect(memory.consolidation.blocks.self).toContain('面包店');
  }
});

test('a source-upgrade rejection is asked to keep provenance once, then accepted with retries=1', async () => {
  const dir = directory();
  const previous: ConsolidationBlocks = {
    self: '我是李四。',
    people: [{ id: 'g2-r2', name: '王二', text: '听说他手头紧。[E1]', provenance: 'hearsay' }],
    doors: [],
    worries: [],
  };
  const seeded: Consolidation = {
    type: 'consolidation',
    turnId: 'seed',
    at: 1_000,
    through: 1,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: previous,
  };
  appendMemoryEvent(dir, seeded);
  const bad = [
    '## 我',
    '（无）',
    '## 人',
    '### 王二（g2-r2）',
    '改写：听说他手头紧。[E1] => 他手头紧。[E1]',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const good = [
    '## 我',
    '（无）',
    '## 人',
    '### 王二（g2-r2）',
    '改写：听说他手头紧。[E1] => 听说他手头紧，还在找活。[E1]',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const provider = scripted([bad, good]);
  scheduleConsolidation({
    directory: dir,
    client: provider.client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-source',
    context: {},
    memory: loadWorkingMemory(dir),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => roster.get(id) ?? id,
    roster,
  });
  await waitForPendingConsolidations();
  expect(provider.requests).toHaveLength(2);
  expect(String(provider.requests[1]!.messages[1]?.content)).toContain('保留原来的来源分级');
  const memory = loadWorkingMemory(dir);
  expect(memory.consolidation?.accepted).toBe(true);
  if (memory.consolidation?.accepted === true) {
    expect(memory.consolidation.retries).toBe(1);
    expect(memory.consolidation.blocks.people[0]?.text).toContain('听说他手头紧');
    expect(memory.consolidation.blocks.people[0]?.provenance).toBe('hearsay');
  }
});

test('a forbidden rejection is asked once to drop favorability scores and favors-as-debt', async () => {
  const dir = directory();
  const bad = [
    '## 我',
    '（无）',
    '## 人',
    '### 王二（g2-r2）',
    '新增：对他好感度 +10，还帮我送礼折成欠款 50 元。',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const good = [
    '## 我',
    '新增：我是李四。[E1]',
    '## 人',
    '### 王二（g2-r2）',
    '新增：爱在茶馆坐着。[E1]',
    '## 门道',
    '（无）',
    '## 心事',
    '（无）',
  ].join('\n');
  const provider = scripted([bad, good]);
  scheduleConsolidation({
    directory: dir,
    client: provider.client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-forbidden',
    context: {},
    memory: projectWorkingMemory([]),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => roster.get(id) ?? id,
    roster,
  });
  await waitForPendingConsolidations();
  expect(provider.requests).toHaveLength(2);
  const retryText = String(provider.requests[1]!.messages[1]?.content);
  expect(retryText).toContain('不要写好感度/好感值/亲密度数字');
  expect(retryText).toContain('不要自动折成欠款或债权');
  const memory = loadWorkingMemory(dir);
  expect(memory.consolidation?.accepted).toBe(true);
  if (memory.consolidation?.accepted === true) {
    expect(memory.consolidation.retries).toBe(1);
    expect(memory.consolidation.blocks.people[0]?.text).toBe('爱在茶馆坐着。[E1]');
  }
});

test('each rejection type is retried at most once; a second refusal is logged without old blocks lost', async () => {
  const dir = directory();
  const previous: ConsolidationBlocks = {
    self: '我是李四。',
    people: [],
    doors: [],
    worries: [],
  };
  appendMemoryEvent(dir, {
    type: 'consolidation',
    turnId: 'seed',
    at: 1_000,
    through: 0,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: previous,
  });
  const bad = [
    '## 我',
    '（无）',
    '## 人',
    '（无）',
    '## 门道',
    '（无）',
    '## 心事',
    '新增：好感度 99。',
  ].join('\n');
  const provider = scripted([bad, bad]);
  scheduleConsolidation({
    directory: dir,
    client: provider.client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-forbidden-twice',
    context: {},
    memory: loadWorkingMemory(dir),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => roster.get(id) ?? id,
    roster,
  });
  await waitForPendingConsolidations();
  expect(provider.requests).toHaveLength(2);
  // The rejected attempt is logged with its reason and retry count; the last accepted blocks
  // stay the projected blocks, and consolidationAt records the latest attempt.
  const lastEvent = readMemoryLog(dir).events.at(-1);
  expect(lastEvent).toMatchObject({
    type: 'consolidation',
    accepted: false,
    reason: 'forbidden',
    retries: 1,
  });
  const memory = loadWorkingMemory(dir);
  expect(memory.consolidation?.accepted).toBe(true);
  expect(memory.consolidationAt).toBe(2_000);
});

test('scope-widening rewrites are rejected, retried once, and failure keeps the old qualified blocks (gap 3)', async () => {
  const previous: ConsolidationBlocks = {
    self: '今天我只在茶馆帮忙收钱。[E1]',
    people: [],
    doors: ['仅在茶馆收钱可靠。[E1]'],
    worries: ['只在今天替王二看铺子。[E1]'],
  };
  const widened = [
    '## 我',
    '改写：今天我只在茶馆帮忙收钱。[E1] => 我负责茶馆收钱。[E1]',
    '## 人',
    '（无）',
    '## 门道',
    '改写：仅在茶馆收钱可靠。[E1] => 茶馆收钱都可靠。[E1]',
    '## 心事',
    '保留：只在今天替王二看铺子。[E1]',
  ].join('\n');
  const renamed = [
    '## 我',
    '保留：今天我只在茶馆帮忙收钱。[E1]',
    '## 人',
    '（无）',
    '## 门道',
    '保留：仅在茶馆收钱可靠。[E1]',
    '## 心事',
    '保留：只在今天替王二看铺子。[E1]',
  ].join('\n');

  const rejected = applyConsolidationReply(widened, {
    previous,
    roster,
    lastSeq: 1,
    lastJotSeq: 0,
    material: 'E1',
  });
  expect(rejected).toMatchObject({ ok: false, reason: 'scope-widening' });

  const dir = directory();
  appendMemoryEvent(dir, {
    type: 'consolidation',
    turnId: 'seed',
    at: 1_000,
    through: 1,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: previous,
  });
  const provider = scripted([widened, renamed]);
  scheduleConsolidation({
    directory: dir,
    client: provider.client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-scope',
    context: {},
    memory: loadWorkingMemory(dir),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => roster.get(id) ?? id,
    roster,
  });
  await waitForPendingConsolidations();
  expect(provider.requests).toHaveLength(2);
  expect(String(provider.requests[1]!.messages[1]?.content)).toContain(
    '不要改写成无条件的永久授权或全领域断言',
  );
  const accepted = loadWorkingMemory(dir);
  expect(accepted.consolidation?.accepted).toBe(true);
  if (accepted.consolidation?.accepted === true) {
    expect(accepted.consolidation.retries).toBe(1);
    expect(accepted.consolidation.blocks.self).toContain('只在茶馆');
    expect(accepted.consolidation.blocks.doors[0]).toContain('仅在茶馆');
  }

  // A second widening rejection is logged and the old accepted blocks stay untouched.
  const dir2 = directory();
  appendMemoryEvent(dir2, {
    type: 'consolidation',
    turnId: 'seed',
    at: 1_000,
    through: 1,
    throughJot: 0,
    raw: '',
    requestSha256: 'sha',
    model: 'small',
    promptVersion: 'p',
    unknownRefs: [],
    accepted: true,
    blocks: previous,
  });
  const provider2 = scripted([widened, widened]);
  scheduleConsolidation({
    directory: dir2,
    client: provider2.client,
    model: 'small',
    system: 'SYSTEM',
    tools: [],
    promptVersion: 'p',
    turnId: 'turn-scope-twice',
    context: {},
    memory: loadWorkingMemory(dir2),
    at: 2_000,
    dayLengthMs: 86_400_000,
    nameOf: (id) => roster.get(id) ?? id,
    roster,
  });
  await waitForPendingConsolidations();
  expect(provider2.requests).toHaveLength(2);
  const failed = readMemoryLog(dir2).events.at(-1);
  expect(failed).toMatchObject({
    type: 'consolidation',
    accepted: false,
    reason: 'scope-widening',
    retries: 1,
  });
  const kept = loadWorkingMemory(dir2);
  expect(kept.consolidation?.accepted).toBe(true);
  if (kept.consolidation?.accepted === true)
    expect(kept.consolidation.blocks.self).toBe(previous.self);
});

test('guess dimension cannot be upgraded to fact, is preserved, and can be overturned with evidence (gap 4)', () => {
  const previous: ConsolidationBlocks = {
    self: '我是李四。',
    people: [
      {
        id: 'g2-r2',
        name: '王二',
        text: '我猜他可能缺钱。',
        provenance: 'guess',
        guess: '可能缺钱。',
      },
    ],
    doors: [],
    worries: [],
  };
  const base = (personLines: string[]) =>
    [
      '## 我',
      '保留：我是李四。',
      '## 人',
      '### 王二（g2-r2）',
      ...personLines,
      '## 门道',
      '（无）',
      '## 心事',
      '（无）',
    ].join('\n');

  expect(
    applyConsolidationReply(base(['改写：我猜他可能缺钱。 => 王二确实缺钱。']), {
      previous,
      roster,
      lastSeq: 1,
      lastJotSeq: 0,
      material: 'E1',
    }),
  ).toMatchObject({ ok: false, reason: 'source-upgrade' });
  // "核实" without marked new evidence is still an upgrade, not a correction.
  expect(
    applyConsolidationReply(base(['改写：我猜他可能缺钱。 => 后来核实他并不缺钱。']), {
      previous,
      roster,
      lastSeq: 1,
      lastJotSeq: 0,
      material: 'E1',
    }),
  ).toMatchObject({ ok: false, reason: 'source-upgrade' });

  const kept = applyConsolidationReply(base(['新增：爱在茶馆坐着。']), {
    previous,
    roster,
    lastSeq: 1,
    lastJotSeq: 0,
    material: 'E1',
  });
  expect(kept.ok).toBe(true);
  if (kept.ok) {
    expect(kept.blocks.people[0]).toMatchObject({
      provenance: 'guess',
      guess: '可能缺钱。',
    });
    expect(kept.blocks.people[0]?.text).toContain('爱在茶馆坐着');
  }

  // A new guess line keeps its own 猜测 dimension and forced source tag in rendering.
  const fresh = applyConsolidationReply(
    [
      '## 我',
      '保留：我是李四。',
      '## 人',
      '### 赵六（g2-r3）',
      '猜测：他可能欠了债。',
      '## 门道',
      '（无）',
      '## 心事',
      '（无）',
    ].join('\n'),
    { previous, roster, lastSeq: 1, lastJotSeq: 0, material: 'E1' },
  );
  expect(fresh.ok).toBe(true);
  if (fresh.ok) {
    const card = fresh.blocks.people.find((person) => person.id === 'g2-r3');
    expect(card).toMatchObject({ guess: '他可能欠了债。', provenance: 'guess' });
  }

  // Explicit correction with new evidence overturns the guess while keeping the old record.
  const overturned = applyConsolidationReply(
    base(['改写：我猜他可能缺钱。 => 后来核实他其实并不缺钱〔来源：亲眼见〕']),
    {
      previous,
      roster,
      lastSeq: 1,
      lastJotSeq: 0,
      material: 'E1',
      at: 120_600_000,
      dayLengthMs: 86_400_000,
    },
  );
  expect(overturned.ok).toBe(true);
  if (overturned.ok) {
    const card = overturned.blocks.people[0];
    expect(card?.guess).toBeUndefined();
    expect(card?.provenance).not.toBe('guess');
    expect(card?.text).toContain('原以为');
    expect(card?.text).toContain('Day 2 得知');
    expect(card?.revisedAt).toBe(120_600_000);
  }
});

test('first-person turning points survive consolidation rewrites and forgetting (gap 1)', () => {
  const previous: ConsolidationBlocks = {
    self: '转折：我决定离开粮站去学手艺 [E4]',
    people: [],
    doors: ['〔转折〕那晚我离开了家 [E5]'],
    worries: ['转折：我决定自己开铺子 [E6]'],
  };
  const result = applyConsolidationReply(
    [
      '## 我',
      '改写：转折：我决定离开粮站去学手艺 [E4] => 我留在镇上打零工。',
      '## 人',
      '（无）',
      '## 门道',
      '改写：〔转折〕那晚我离开了家 [E5] => 我离开了家。',
      '## 心事',
      '淡忘：转折：我决定自己开铺子 [E6] — 不想了',
    ].join('\n'),
    { previous, roster, lastSeq: 6, lastJotSeq: 0, material: 'E4 E5 E6' },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.blocks.self).toContain('转折：我决定离开粮站去学手艺 [E4]');
  expect(result.blocks.self).toContain('我留在镇上打零工。');
  expect(result.blocks.doors).toContain('〔转折〕那晚我离开了家 [E5]');
  expect(result.blocks.worries).toContain('转折：我决定自己开铺子 [E6]');
});
