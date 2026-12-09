import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  auditTownDefinitionV2,
  formatDefinitionAuditV2Report,
  DEFINITION_AUDIT_V2_REPORT_VERSION,
} from './index';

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
