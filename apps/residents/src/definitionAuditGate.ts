import {
  auditTownDefinitionV2,
  formatDefinitionAuditV2Report,
  type TownDefinition,
} from '@aivilization/worker';

/**
 * The `init` gate (RFC §4 D14, Track D). It applies only to a definition that explicitly carries
 * `w1.auditGate`; v0 and every pre-W1 profile have no `w1` part, so founding them is unchanged.
 * A non-zero error count refuses the town and prints the complete witness, not a summary.
 */
export function assertDefinitionAuditGate(definition: TownDefinition): void {
  if (definition.w1?.auditGate === undefined) return;
  const report = auditTownDefinitionV2({ definition });
  if (report.counts.error === 0) return;
  const formatted = formatDefinitionAuditV2Report(report);
  throw new Error(
    `definition-audit-gate-failed:${report.definition.reference}:${report.counts.error}-error(s)\n${formatted}`,
  );
}
