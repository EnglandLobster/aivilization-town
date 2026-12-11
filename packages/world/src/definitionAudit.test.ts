import { describe, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  assertTownDefinition,
  townDefinitionDigest,
  townDefinitionReference,
} from './townDefinition';
import { auditTownDefinition, formatDefinitionAuditReport } from './definitionAudit';
import {
  auditTownDefinitionV2,
  formatDefinitionAuditV2Report,
  DEFINITION_AUDIT_V2_REPORT_VERSION,
} from './index';

const V0_DIGEST = '8803aedc95f300d70831824e60dd4c923897eb5f87774d85422114766a11d019';

describe('auditTownDefinition', () => {
  test('leaves loading validation and the v0 digest exactly as they were', () => {
    expect(() => assertTownDefinition(TOWN_DEFINITION_V0)).not.toThrow();
    expect(townDefinitionDigest(TOWN_DEFINITION_V0)).toBe(V0_DIGEST);
    expect(townDefinitionReference(TOWN_DEFINITION_V0)).toBe(`aivilization-v0@${V0_DIGEST}`);
  });

  test('a bare definition has no reference wage and reports arbitrage as warnings', () => {
    const report = auditTownDefinition({ definition: TOWN_DEFINITION_V0 });
    expect(report.version).toBe('definition-audit-v1');
    expect(report.definition.digest).toBe(V0_DIGEST);
    expect(report.effectiveTerms.referenceWagePerHour).toBeNull();
    expect(report.effectiveTerms.referenceWageSource).toBe('none');
    expect(
      report.findings.some((finding) => finding.rule === 'definition.reference-wage-missing'),
    ).toBe(true);
    const arbitrage = report.findings.filter(
      (finding) =>
        finding.rule === 'economy.single-recipe-arbitrage' ||
        finding.rule === 'economy.recipe-arbitrage-cycle',
    );
    expect(arbitrage.length).toBeGreaterThan(0);
    expect(arbitrage.every((finding) => finding.severity === 'warn')).toBe(true);
    expect(report.counts.error).toBe(0);
  });

  test('effective terms with laborPay turn the reference wage on and profit into errors', () => {
    const report = auditTownDefinition({
      definition: TOWN_DEFINITION_V0,
      policies: {
        laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 28_800 },
      },
    });
    expect(report.effectiveTerms.referenceWagePerHour).toBeCloseTo(31.25, 9);
    expect(report.effectiveTerms.referenceWageSource).toContain('laborPay 28800s');
    expect(
      report.findings.some((finding) => finding.rule === 'definition.reference-wage-missing'),
    ).toBe(false);
    const errors = report.findings.filter((finding) => finding.severity === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(
      errors.some(
        (finding) =>
          finding.rule === 'economy.single-recipe-arbitrage' ||
          finding.rule === 'economy.recipe-arbitrage-cycle',
      ),
    ).toBe(true);
  });

  test('the same input produces byte-identical reports and a stable digest', () => {
    const first = auditTownDefinition({
      definition: TOWN_DEFINITION_V0,
      policies: { laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 28_800 } },
    });
    const second = auditTownDefinition({
      definition: TOWN_DEFINITION_V0,
      policies: { laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: 28_800 } },
    });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.digest).toBe(second.digest);
    expect(formatDefinitionAuditReport(first)).toBe(formatDefinitionAuditReport(second));
  });

  test('findings are sorted by severity then rule, path and witness', () => {
    const report = auditTownDefinition({ definition: TOWN_DEFINITION_V0 });
    const rank = { error: 0, warn: 1, info: 2 } as const;
    for (let index = 1; index < report.findings.length; index += 1) {
      const left = report.findings[index - 1]!;
      const right = report.findings[index]!;
      const order =
        rank[left.severity] - rank[right.severity] ||
        (left.rule < right.rule ? -1 : left.rule > right.rule ? 1 : 0) ||
        (left.path < right.path ? -1 : left.path > right.path ? 1 : 0) ||
        (left.witness < right.witness ? -1 : left.witness > right.witness ? 1 : 0);
      expect(order).toBeLessThanOrEqual(0);
    }
  });

  test('the text report is a function of the report alone', () => {
    const report = auditTownDefinition({ definition: TOWN_DEFINITION_V0 });
    const text = formatDefinitionAuditReport(report);
    expect(text).toContain(`definition-audit-v1 ${report.definition.reference}`);
    expect(text).toContain('reference wage: none');
    expect(text).toContain(`findings: ${report.counts.error} error`);
    expect(text).toContain(`report digest: ${report.digest}`);
  });
});

describe('definition-audit-v2 application report', () => {
  test('the same definition produces the same report digest and never declares an absent gate', () => {
    const first = auditTownDefinitionV2({ definition: TOWN_DEFINITION_V0 });
    const second = auditTownDefinitionV2({ definition: TOWN_DEFINITION_V0 });
    expect(first.version).toBe(DEFINITION_AUDIT_V2_REPORT_VERSION);
    expect(first.digest).toBe(second.digest);
    expect(first.gate.declared).toBe(false);
    expect(first.definition.id).toBe(TOWN_DEFINITION_V0.id);
    expect(first.counts.error + first.counts.warn + first.counts.info).toBe(first.findings.length);
  });

  test('the text report names every finding and the digest', () => {
    const report = auditTownDefinitionV2({ definition: TOWN_DEFINITION_V0 });
    const text = formatDefinitionAuditV2Report(report);
    expect(text).toContain('definition-audit-v2');
    expect(text).toContain('gate: not declared');
    expect(text).toContain(`report digest: ${report.digest}`);
    for (const finding of report.findings)
      expect(text).toContain(`[${finding.severity.toUpperCase()}] ${finding.ruleId}`);
  });
});
