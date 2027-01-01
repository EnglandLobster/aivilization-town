/**
 * resident-memory-v2 (resident-harness-14 §5.2/§5.4): deterministic provenance grading, nature
 * labels, uncertainty checks, citation extraction and the guard that never turns hearsay or a
 * guess into a stated fact (including through repeated consolidation rewrites).
 */
import { expect, test } from 'vitest';
import { applyConsolidationReply } from './consolidation';
import type { ConsolidationBlocks } from './workingMemory';

test('consolidation rejects source upgrades and keeps provenance through repeated rewrites', () => {
  const blocks: ConsolidationBlocks = {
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
  const stamp = (id: string) => [{ id, version: 1 }];
  const old = {
    blocks,
    entryStamps: {
      self: stamp('我1'),
      people: stamp('人1'),
      doors: stamp('门1'),
      worries: stamp('心1'),
    },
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
