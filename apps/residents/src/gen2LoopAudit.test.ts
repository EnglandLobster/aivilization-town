/**
 * Structural unit tests for the generation-2 life and business loop catalog (`county-g2`).
 *
 * Full end-to-end execution of every loop lives in a single authoritative CI entrypoint:
 * `pnpm --filter @aivilization/residents verify:loops` (`apps/residents/scripts/verify-gen2-loops.mjs`),
 * which runs each loop in parallel across worker processes with a per-loop timeout. Keeping full
 * loop execution out of this Vitest file avoids running the entire 50+ loop suite twice in CI and
 * prevents a single monolithic Vitest timeout from breaking as loops grow.
 */
import { describe, expect, test } from 'vitest';
import {
  formatGen2LoopAuditMarkdown,
  GEN2_LOOP_DEFINITIONS,
  KNOWN_GEN2_LOOP_GAPS,
} from './gen2LoopAudit';

describe('gen2 life and business loop audit catalog', () => {
  test('catalog covers all eleven life/business domains, has unique IDs, and references valid known gaps', () => {
    const domains = new Set(GEN2_LOOP_DEFINITIONS.map((loop) => loop.domain));
    for (const required of [
      '零售店主',
      '生产者',
      '打工者',
      '普通消费者',
      '借贷',
      '房东与租客',
      '家庭',
      '政务',
      '纠纷',
      '外部',
      '信息',
    ]) {
      expect(domains.has(required), `missing domain ${required}`).toBe(true);
    }

    const seenIds = new Set<string>();
    for (const loop of GEN2_LOOP_DEFINITIONS) {
      expect(seenIds.has(loop.id), `duplicate loop id ${loop.id}`).toBe(false);
      seenIds.add(loop.id);
    }

    const gapIds = new Set(KNOWN_GEN2_LOOP_GAPS.map((gap) => gap.id));
    for (const loop of GEN2_LOOP_DEFINITIONS) {
      if (loop.knownGapId !== undefined) {
        expect(gapIds.has(loop.knownGapId), `unknown gap ${loop.knownGapId}`).toBe(true);
      }
    }
  });

  test('markdown formatter renders report summary and loop rows', () => {
    const md = formatGen2LoopAuditMarkdown({
      profile: 'county-g2',
      seed: 'format-test',
      total: 1,
      passed: 1,
      knownGaps: 0,
      fixedGaps: 0,
      failed: 0,
      results: [
        {
          id: 'retail.shelve-and-sell',
          domain: '零售店主',
          title: '上架销售并入账',
          role: '店主',
          outcome: 'passed',
          steps: [],
        },
      ],
    });
    expect(md).toContain('# 二代小镇生活与经营闭环检查');
    expect(md).toContain('retail.shelve-and-sell');
  });
});
