/**
 * Deterministic regression gate for generation-2 life and business loops (`county-g2`).
 *
 * Every loop uses only the generation-2 resident tools and menus (never `town` or `org`).
 * Working loops must stay green; registered known gaps must not regress before their known
 * breakpoint (and when fixed, are surfaced as `fixed-gap` so they can be promoted to strict gates).
 */
import { describe, expect, test } from 'vitest';
import {
  formatGen2LoopAuditMarkdown,
  GEN2_LOOP_DEFINITIONS,
  KNOWN_GEN2_LOOP_GAPS,
  runGen2LoopAudit,
} from './gen2LoopAudit';

describe('gen2 life and business loop audit', () => {
  test('catalog covers all ten life/business domains and references valid known gaps', () => {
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
    const gapIds = new Set(KNOWN_GEN2_LOOP_GAPS.map((gap) => gap.id));
    for (const loop of GEN2_LOOP_DEFINITIONS) {
      if (loop.knownGapId !== undefined) {
        expect(gapIds.has(loop.knownGapId), `unknown gap ${loop.knownGapId}`).toBe(true);
      }
    }
  });

  test(
    'every working loop passes and no registered gap regresses before its breakpoint',
    { timeout: 120_000 },
    async () => {
      const report = await runGen2LoopAudit();
      const unexpected = report.results.filter((r) => r.outcome === 'failed');
      expect(
        unexpected,
        `Unexpected loop failures:\n${unexpected
          .map((r) => `- ${r.id} @ ${r.brokenAtStep}: ${r.reason}\n  ${JSON.stringify(r.steps)}`)
          .join('\n')}`,
      ).toEqual([]);
      expect(report.total).toBe(GEN2_LOOP_DEFINITIONS.length);
      expect(report.passed).toBeGreaterThanOrEqual(25);
      const md = formatGen2LoopAuditMarkdown(report);
      expect(md).toContain('# 二代小镇生活与经营闭环检查');
      expect(md).toContain('retail.shelve-and-sell');
    },
  );
});
