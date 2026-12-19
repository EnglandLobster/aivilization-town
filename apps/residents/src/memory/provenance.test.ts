/**
 * resident-memory-v2 (resident-harness-14 §5.2/§5.4): deterministic provenance grading, nature
 * labels, uncertainty checks, citation extraction and the guard that never turns hearsay or a
 * guess into a stated fact (including through repeated consolidation rewrites).
 */
import { expect, test } from 'vitest';
import {
  allCitationRefs,
  citationRefs,
  detectNature,
  detectProvenance,
  hasScopeQualifier,
  hasUncertaintyMarker,
  isExplicitCorrection,
  isTurningPointLine,
  isUncertain,
  lifeSpineRefs,
  MEMORY_PROVENANCES,
  provenanceOfOwnMemory,
  provenanceTag,
  scopeQualifiersOf,
  staleNote,
  wouldUpgradeProvenance,
  wouldWidenScope,
} from './provenance';
import { applyConsolidationReply } from './consolidation';
import type { ConsolidationBlocks } from './workingMemory';

test('four provenance grades stay distinct; uncertainty markers win over first-hand words', () => {
  expect(MEMORY_PROVENANCES).toEqual(['witnessed', 'told', 'hearsay', 'guess']);
  expect(provenanceTag('witnessed')).toBe('〔来源：亲眼见〕');
  expect(provenanceTag('told')).toBe('〔来源：亲口说〕');
  expect(provenanceTag('hearsay')).toBe('〔来源：第三人转述〕');
  expect(provenanceTag('guess')).toBe('〔来源：自己猜测〕');
  expect(provenanceTag(undefined)).toBe('');

  expect(detectProvenance('亲眼看见茶馆关门了')).toBe('witnessed');
  expect(detectProvenance('张三亲口跟我说他明天还钱')).toBe('told');
  expect(detectProvenance('听说张三欠了钱')).toBe('hearsay');
  expect(detectProvenance('据老王说张三欠了钱')).toBe('hearsay');
  expect(detectProvenance('我猜张三可能欠了钱')).toBe('guess');
  expect(detectProvenance('我亲眼看见他说，但听说后来反悔了')).toBe('hearsay');
  expect(detectProvenance('今天天气不错')).toBeUndefined();
  // The resident's own unmarked memory defaults to witnessed; markers still decide.
  expect(provenanceOfOwnMemory('今天天气不错')).toBe('witnessed');
  expect(provenanceOfOwnMemory('听说张三欠钱')).toBe('hearsay');
  expect(isUncertain('hearsay')).toBe(true);
  expect(isUncertain('guess')).toBe(true);
  expect(isUncertain('witnessed')).toBe(false);
  expect(isUncertain(undefined)).toBe(false);
});

test('wouldUpgradeProvenance rejects turning hearsay/guess into fact, allows tagged rewrites', () => {
  expect(wouldUpgradeProvenance('听说张三欠钱', '张三欠钱')).toBe(true);
  expect(wouldUpgradeProvenance('我猜张三会来', '张三会来')).toBe(true);
  expect(wouldUpgradeProvenance('听说张三欠钱', '听说张三欠了钱')).toBe(false);
  expect(wouldUpgradeProvenance('听说张三欠钱', '张三欠钱〔来源：第三人转述〕')).toBe(false);
  expect(wouldUpgradeProvenance('亲眼看见关门', '茶馆今天关门了')).toBe(false);
  expect(hasUncertaintyMarker('据说有事')).toBe(true);
  expect(hasUncertaintyMarker('他答应还钱')).toBe(false);
  expect(detectNature('答应明天去帮忙')).toBe('承诺');
  expect(detectNature('给王二送了礼')).toBe('往来');
  expect(detectNature('听说他要结婚')).toBe('见闻');
  expect(detectNature('第一次认识他')).toBe('相识');
  expect(detectNature('和他吵了一架')).toBe('冲突');
  expect(detectNature('今天去店里')).toBeUndefined();
  expect(citationRefs('回复了 [E3] 和 [E7]，记在 [J2]')).toEqual({
    episodes: [3, 7],
    jots: [2],
  });
});

test('consolidation rejects source upgrades and keeps provenance through repeated rewrites', () => {
  const old: ConsolidationBlocks = {
    self: '我是李四。',
    people: [
      {
        id: 'g2-r2',
        name: '王二',
        text: '听说王二欠了钱〔来源：第三人转述〕',
        provenance: 'hearsay',
      },
    ],
    doors: ['听说茶馆要关门〔来源：第三人转述〕'],
    worries: ['听说王二明天要走〔来源：第三人转述〕'],
  };
  const roster = new Map([['g2-r2', '王二']]);
  const upgrade = applyConsolidationReply(
    [
      '## 我',
      '保留：我是李四。',
      '## 人',
      '### 王二（g2-r2）',
      '改写：王二欠了钱〔来源：第三人转述〕 => 王二欠了钱。',
      '## 门道',
      '保留：听说茶馆要关门〔来源：第三人转述〕',
      '## 心事',
      '保留：听说王二明天要走〔来源：第三人转述〕',
    ].join('\n'),
    { previous: old, roster, lastSeq: 2, lastJotSeq: 0, material: 'E1 E2' },
  );
  expect(upgrade).toMatchObject({ ok: false, reason: 'source-upgrade' });

  const kept = applyConsolidationReply(
    [
      '## 我',
      '保留：我是李四。',
      '## 人',
      '### 王二（g2-r2）',
      '改写：听说王二欠了钱〔来源：第三人转述〕 => 听说王二欠了钱，还没核实〔来源：第三人转述〕',
      '## 门道',
      '保留：听说茶馆要关门〔来源：第三人转述〕',
      '## 心事',
      '保留：听说王二明天要走〔来源：第三人转述〕',
    ].join('\n'),
    { previous: old, roster, lastSeq: 2, lastJotSeq: 0, material: 'E1 E2' },
  );
  expect(kept.ok).toBe(true);
  if (!kept.ok) return;
  expect(kept.blocks.people[0]?.provenance).toBe('hearsay');
  expect(kept.blocks.people[0]?.text).toContain('听说');
});

test('consolidation forbids fixed favorability numbers and auto-booking favors as debt', () => {
  const roster = new Map<string, string>();
  const reply = (line: string) =>
    applyConsolidationReply(
      `## 我\n新增：我是李四。\n## 人\n（无）\n## 门道\n新增：茶馆便宜。\n## 心事\n新增：${line}`,
      { roster, lastSeq: 1, lastJotSeq: 0, material: 'E1' },
    );
  expect(reply('王二对我的好感度 +10')).toMatchObject({ ok: false, reason: 'forbidden' });
  expect(reply('我帮了王二的忙，折合欠我100元')).toMatchObject({
    ok: false,
    reason: 'forbidden',
  });
  expect(reply('答应明天去帮王二搬砖')).toMatchObject({ ok: true });
});

test('scope qualifiers are detected and stripping them widens scope (gap 3)', () => {
  expect(scopeQualifiersOf('只在茶馆帮忙收钱')).toContain('domain');
  expect(scopeQualifiersOf('今天我不在时替你进货')).toEqual(
    expect.arrayContaining(['day-limit', 'precondition']),
  );
  expect(scopeQualifiersOf('暂时由我代管账本')).toContain('temporary');
  expect(scopeQualifiersOf('去年我在粮站干活')).toContain('past');
  expect(scopeQualifiersOf('截止到月底前还清')).toContain('deadline');
  expect(hasScopeQualifier('茶馆便宜')).toBe(false);

  expect(wouldWidenScope('只在茶馆帮忙收钱', '茶馆的事都交给我')).toBe(true);
  expect(wouldWidenScope('今天我不在时替你进货', '授权他随时替我进货')).toBe(true);
  expect(wouldWidenScope('只在茶馆帮忙收钱', '只在茶馆帮忙收钱')).toBe(false);
  expect(wouldWidenScope('只在茶馆帮忙收钱', '只在茶馆收钱，晚上不干')).toBe(false);
  expect(wouldWidenScope('茶馆便宜', '茶馆很便宜')).toBe(false);
  // Relative day progression into an explicit calendar day anchor is not scope widening.
  expect(wouldWidenScope('明天去陈记面馆问活', 'Day 2已去陈记面馆问活')).toBe(false);
  expect(wouldWidenScope('今天是第一天，先看看镇子', 'Day 2继续干活')).toBe(false);
  // Strict limiters, delegation, preconditions and universal expansions remain blocked.
  expect(wouldWidenScope('仅今天代管账本', 'Day 2继续代管账本')).toBe(true);
  expect(wouldWidenScope('只这一次借他50元', 'Day 2借他50元')).toBe(true);
  expect(wouldWidenScope('今天我不在时替你进货', 'Day 2替你进货')).toBe(true);
  expect(wouldWidenScope('明天去问活', '以后随时去问活')).toBe(true);
  expect(wouldWidenScope('今天打折', '打折')).toBe(true);
  expect(wouldWidenScope('只要她答应我就去', '我去了')).toBe(true);
  // Negated hearsay advice is not classified as a rumor.
  expect(detectProvenance('找活儿别光听传闻，得亲自到店问清楚待遇和安排')).toBeUndefined();
  expect(detectProvenance('不要轻信传言，去店里看看')).toBeUndefined();
  expect(detectProvenance('听说张三欠了钱')).toBe('hearsay');
  expect(hasUncertaintyMarker('别光听传闻，先核实')).toBe(false);
  expect(hasUncertaintyMarker('听说他欠了钱')).toBe(true);
});

test('stale annotations, turning-point lines and [L#] citation anchors (gap 1/2)', () => {
  const day = 86_400_000;
  expect(staleNote({})).toBe('');
  expect(staleNote({ supersededBy: 'J3', now: 5 * day })).toBe('（已过时）');
  expect(staleNote({ revisedAt: 4 * day, now: 5 * day, dayLengthMs: day })).toBe(
    '（已过时/于 Day 5 更正）',
  );
  expect(staleNote({ invalidatedAt: 2 * day, dayLengthMs: day })).toBe('（已过时/于 Day 3 更正）');
  expect(staleNote({ validUntil: 5 * day, now: 4 * day, dayLengthMs: day })).toBe('');
  expect(staleNote({ validUntil: 5 * day, now: 5 * day, dayLengthMs: day })).toBe(
    '（已过时/于 Day 6 更正）',
  );

  expect(isTurningPointLine('转折：我决定不再种地，去学手艺 [E4]')).toBe(true);
  expect(isTurningPointLine('我决定去学手艺〔转折〕[L3]')).toBe(true);
  expect(isTurningPointLine('转折：我决定不再种地')).toBe(false);
  expect(isTurningPointLine('我决定去学手艺 [E4]')).toBe(false);

  expect(isExplicitCorrection('后来核实他并没有欠钱')).toBe(true);
  expect(isExplicitCorrection('我猜他欠钱')).toBe(false);
  expect(
    wouldUpgradeProvenance('我猜他欠钱', '后来核实他并没有欠钱〔来源：亲眼见〕', 'guess'),
  ).toBe(false);
  expect(wouldUpgradeProvenance('我猜他欠钱', '后来核实他并没有欠钱', 'guess')).toBe(true);
  expect(
    wouldUpgradeProvenance('我猜他欠钱', '后来核实他并没有欠钱〔来源：亲口说〕', 'guess'),
  ).toBe(false);
  expect(lifeSpineRefs('见 [L7] 和 [L12]')).toEqual([7, 12]);
  expect(allCitationRefs('见 [E3]、[J2]、[L7]')).toEqual({
    episodes: [3],
    jots: [2],
    lifeSpine: [7],
  });
});
