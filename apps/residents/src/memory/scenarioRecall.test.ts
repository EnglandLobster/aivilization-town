/**
 * resident-memory-v2 (resident-harness-14 §5.3–§5.5): scenario dossier recall — people remember
 * their own view, shared history, recent interaction, an unfinished favor and hearsay (never
 * stated as fact); near-date promises rise before they are due; place memory cites [E#]; and
 * the decision-time recall section brings back similar prior experience with its source.
 */
import { expect, test } from 'vitest';
import { renderDossierV2 } from '../brainInput/dossier';
import { provenanceTag, type MemoryProvenance } from './provenance';
import type {
  Consolidation,
  ConsolidationBlocks,
  Episode,
  Jot,
  WorkingMemory,
} from './workingMemory';

const day = 86_400_000;
/** Day 100 · 09:00 in the town clock (Day 1 starts at 0). */
const now = 99 * day + 9 * 3_600_000;

const standing = {
  version: 'resident-standing-v1',
  name: '徐桂英',
  now: 'Day 100 · 09:00',
  day: 100,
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
  identity: { id: 'r1', displayName: '徐桂英', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  toolSet: 'gen2',
  simulationTime: now,
  revision: 1,
  clock: { now: 'Day 100 · 09:00', nowMs: now, dayLengthMs: day },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing,
  notebook: { selfPage: { statement: '我是徐桂英。' } },
  personCards: [
    {
      id: 'r2',
      name: '王二',
      why: ['here'],
      facts: [{ at: 'Day 99 · 09:00', kind: 'message', fact: '王二给你发了消息：茶钱的事' }],
      met: { count: 6, lastAt: 'Day 99 · 09:00', lastPlace: '茶馆' },
      reach: 'message',
    },
  ],
  stakes: { version: 'stake-relations-v1', lines: [] },
  appointments: { items: [] },
  reminders: [],
  ...extra,
});

const ep = (
  seq: number,
  text: string,
  people: string[] = [],
  extra: Partial<Episode> = {},
): Episode => ({
  type: 'episode',
  seq,
  turnId: `t-${seq}`,
  at: now - seq * 1_000,
  atLabel: `Day 99 · 0${seq}:00`,
  end: 'reply',
  text,
  acts: [],
  people,
  sources: [],
  tier: 'dossier',
  ...extra,
});

const jot = (seq: number, text: string, extra: Partial<Jot> = {}): Jot => ({
  type: 'jot',
  seq,
  turnId: `j-${seq}`,
  at: now - 1_000,
  text,
  ...extra,
});

const memoryOf = (
  episodes: Episode[],
  jots: Jot[] = [],
  blocks?: ConsolidationBlocks,
): WorkingMemory => {
  const consolidation: Consolidation | undefined =
    blocks === undefined
      ? undefined
      : {
          type: 'consolidation',
          turnId: 'c1',
          at: now - 5_000,
          through: episodes.at(-1)?.seq ?? 0,
          throughJot: jots.at(-1)?.seq ?? 0,
          raw: '',
          requestSha256: 'sha',
          model: 'small',
          promptVersion: 'p',
          unknownRefs: [],
          accepted: true,
          blocks,
        };
  return {
    checkpoint: undefined,
    episodes,
    pending: episodes,
    nextSeq: (episodes.at(-1)?.seq ?? 0) + 1,
    jots,
    nextJotSeq: (jots.at(-1)?.seq ?? 0) + 1,
    consolidation,
    consolidationAt: consolidation?.at,
  };
};

test('people card brings shared history, recent interaction, unfinished favor and hearsay with source', () => {
  const episodes = [
    ep(1, 'Day 98 · 08:00 醒来。和王二（r2）在茶馆聊茶钱。', ['r2'], {
      provenance: 'witnessed' as MemoryProvenance,
    }),
    ep(2, 'Day 98 · 12:00 醒来。听说王二最近手头紧，还在茶馆干活。', ['r2'], {
      provenance: 'hearsay' as MemoryProvenance,
    }),
    ep(3, 'Day 99 · 09:00 醒来。王二发来消息说明天还茶钱。', ['r2'], {
      provenance: 'told' as MemoryProvenance,
    }),
  ];
  const jots = [
    jot(1, '答应帮王二照看一天铺子', {
      people: ['r2'],
      nature: '承诺',
      provenance: 'told' as MemoryProvenance,
    }),
  ];
  const blocks = {
    self: '我是徐桂英。',
    people: [
      {
        id: 'r2',
        name: '王二',
        text: '嘴上凶，其实讲理。[E3]',
        provenance: 'hearsay' as MemoryProvenance,
      },
    ],
    doors: [],
    worries: [],
  };
  const text = renderDossierV2(context({ simulationTime: now }), 2_600, {
    memory: memoryOf(episodes, jots, blocks),
  }).text;
  expect(text).toContain('看：嘴上凶，其实讲理。');
  expect(text).toContain(provenanceTag('hearsay'));
  expect(text).toContain('共同：');
  expect(text).toContain('最近：');
  expect(text).toContain('[E3]');
  expect(text).toContain('听说：');
  expect(text).toContain(provenanceTag('hearsay'));
  expect(text).toContain('未了：');
  expect(text).toContain('[J1]');
});

test('a promise due within the next 24 simulated hours rises in 有约要履行 with its source', () => {
  const blocks = {
    self: '我是徐桂英。',
    people: [],
    doors: [],
    worries: ['Day 100 · 17:00 前把茶钱还给王二（r2）｜线索：到点。[E1]'],
  };
  const episodes = [
    ep(1, 'Day 99 · 09:00 醒来。答应王二明天下午还茶钱。', ['r2'], {
      provenance: 'told' as MemoryProvenance,
    }),
  ];
  const text = renderDossierV2(context({ simulationTime: now }), 2_600, {
    memory: memoryOf(episodes, [], blocks),
  }).text;
  expect(text).toContain('【有约要履行】');
  expect(text).toContain('临近约定：Day 100 · 17:00 前把茶钱还给王二（r2）');
  expect(text).toContain('当初说：「');
  expect(text).toContain('[E1]');
});

test('decision-time recall brings back a similar experience and lesson with citations and provenance', () => {
  const blocks = {
    self: '我是徐桂英，想盘个铺子。',
    people: [],
    doors: ['盘铺子先问清租期和押金，别急着交定金。[E4]'],
    worries: [],
  };
  const episodes = [
    ep(4, 'Day 90 · 09:00 醒来。以前盘铺子没问清租期，交了押金后吃了一次亏。', [], {
      provenance: 'witnessed' as MemoryProvenance,
      nature: '往来',
    }),
    ep(5, 'Day 99 · 09:00 醒来。今天天气不错。', []),
  ];
  const jots = [
    jot(2, '听说镇口那间铺子要转租，租金可能很便宜', {
      provenance: 'hearsay' as MemoryProvenance,
      nature: '见闻',
    }),
  ];
  const text = renderDossierV2(
    context({
      simulationTime: now,
      wakeReason: 'free-activity',
      task: '想去盘铺子，先问问租期和押金',
    }),
    2_600,
    { memory: memoryOf(episodes, jots, blocks) },
  ).text;
  expect(text).toContain('【想起旧事】');
  expect(text).toContain('经验：盘铺子先问清租期和押金');
  expect(text).toContain('想起：');
  expect(text).toContain('[E4]');
  expect(text).toContain(provenanceTag('witnessed'));
  expect(text).toContain('[J2]');
  expect(text).toContain(provenanceTag('hearsay'));
});

test('person cards show guess/看法 dimensions and stale notes; life spine and recalled old facts mark staleness (gaps 1/2/4)', () => {
  const revisedAt = 98 * day + 12 * 3_600_000; // Day 99
  const blocks = {
    self: '我是徐桂英。',
    people: [
      {
        id: 'r2',
        name: '王二',
        text: '嘴上凶，其实讲理。[E3]',
        provenance: 'hearsay' as MemoryProvenance,
        guess: '可能缺钱',
        supersededBy: 'J9',
        revisedAt,
      },
    ],
    doors: [],
    worries: [],
  };
  const episodes = [
    ep(3, 'Day 99 · 09:00 醒来。在茶馆跟王二聊茶钱。', ['r2'], {
      provenance: 'hearsay' as MemoryProvenance,
      supersededBy: 'J9',
      revisedAt,
    }),
  ];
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
      invalidatedAt: revisedAt,
      category: 'employment',
      text: '辞去教师工作',
      peerIds: [],
    },
  ];
  const text = renderDossierV2(
    context({
      simulationTime: now,
      task: '去茶馆找王二谈茶钱',
      placeName: '茶馆',
      lifeSpine,
    }),
    2_600,
    { memory: memoryOf(episodes, [], blocks) },
  ).text;
  expect(text).toContain('看：');
  expect(text).toContain('嘴上凶，其实讲理。');
  expect(text).toContain(provenanceTag('hearsay'));
  expect(text).toContain('猜：');
  expect(text).toContain('可能缺钱〔来源：自己猜测〕');
  expect(text).toContain('（已过时/于 Day 99 更正）');
  expect(text).toContain('【人生脉络】');
  expect(text).toContain('Day 91 被安排做教师 [L7]');
  expect(text).toContain('Day 92 辞去教师工作 [L8] （已过时/于 Day 99 更正）');
  expect(text).toContain('【想起旧事】');
  expect(text).toContain('想起：');
  expect(text).toContain('[E3]');
  // The stale episode is annotated wherever the card/recall line appears.
  const staleCount = text.split('（已过时/于 Day 99 更正）').length - 1;
  expect(staleCount).toBeGreaterThanOrEqual(3);
});

test('peerFacts surfaces an automatic person card with objective facts beside views, guesses and hearsay; no score or debt settlement', () => {
  const peerFacts = {
    version: 'peer-fact-ledger-v1',
    viewerId: 'r1',
    peers: [
      {
        peerId: 'r3',
        peerName: '刘三',
        relationTags: ['雇主', '通讯录'],
        lastInteractionAt: 93 * day,
        interactionCount: 4,
        facts: [
          {
            sourceId: 'emp-1',
            channel: 'employment',
            occurredAt: 90 * day,
            learnedAt: 90 * day,
            invalidatedAt: 95 * day,
            summary: '你在小铺为刘三工作（已离职）',
          },
          {
            sourceId: 'loan-1',
            channel: 'credit',
            occurredAt: 91 * day,
            learnedAt: 91 * day,
            summary: '你借给刘三 5 元（已违约）',
          },
          {
            sourceId: 'gift-1',
            channel: 'ledger-v1',
            occurredAt: 92 * day,
            learnedAt: 92 * day,
            summary: '你向刘三随礼 2 元',
          },
          {
            sourceId: 'act-1',
            channel: 'activity-v1',
            occurredAt: 93 * day,
            learnedAt: 93 * day,
            summary: '刘三邀你参加婚宴（已举办）',
          },
        ],
      },
    ],
  };
  const blocks = {
    self: '我是徐桂英。',
    people: [
      {
        id: 'r3',
        name: '刘三',
        text: '干活利索，但手头紧。',
        provenance: 'told' as MemoryProvenance,
        guess: '可能不会马上还钱',
      },
    ],
    doors: [],
    worries: [],
  };
  const episodes = [
    ep(1, 'Day 99 · 09:00 醒来。听说刘三欠了别人的钱。', ['r3'], {
      provenance: 'hearsay' as MemoryProvenance,
    }),
  ];
  const jots = [
    jot(1, '答应帮刘三照看一天铺子', {
      people: ['r3'],
      nature: '承诺',
      provenance: 'told' as MemoryProvenance,
    }),
  ];
  const ctx = context({
    simulationTime: now,
    personCards: [],
    standing: { ...standing, household: [], householdTotal: 0 },
    peerFacts,
  });
  const rendered = renderDossierV2(ctx, 2_600, {
    memory: memoryOf(episodes, jots, blocks),
  });
  const text = rendered.text;
  // No personCards or --people tag: the peer from peerFacts becomes a card on its own.
  expect(text).toContain('【见到某人】');
  expect(text).toContain('刘三（r3）');
  // Both books side by side: the resident's own view/guess/hearsay and objective ledger facts.
  expect(text).toContain('看：干活利索，但手头紧。');
  expect(text).toContain('猜：可能不会马上还钱');
  expect(text).toContain('未了：');
  expect(text).toContain('听说：');
  expect(text).toContain('往来事实：');
  expect(text).toContain('已违约');
  expect(text).toContain('已离职');
  expect(text).toContain('随礼');
  expect(text).toContain('婚宴');
  expect(text).toContain('（已过时/于 Day 96 更正）');
  // No affinity score, ranking or automatic debt settlement appears.
  expect(text).not.toMatch(/(?:好感|评分|排序分|score|rank)/iu);
  expect(text).not.toMatch(/(?:自动清算|抵债|抵扣欠款|已代为还清)/u);
  // Objective facts stay intact in the frozen context (no mutation by rendering).
  expect(JSON.stringify((ctx as Record<string, unknown>).peerFacts)).toBe(
    JSON.stringify(peerFacts),
  );
});

test('old dossier context without peerFacts keeps its bytes and adds no 往来事实 line', () => {
  const ctx = context({ simulationTime: now });
  const rendered = renderDossierV2(ctx, 2_600, {
    memory: memoryOf([ep(1, 'Day 99 · 09:00 醒来。在茶馆。')]),
  });
  expect(rendered.text).not.toContain('往来事实');
  expect(rendered.text).not.toContain('peer-fact-ledger-v1');
});
