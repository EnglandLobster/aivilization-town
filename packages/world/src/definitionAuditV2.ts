/**
 * The `definition-audit-v2` application seam (Track D, RFC §4 D14).
 *
 * It resolves the effective terms (reference wage, premises cost, port terms), calls the economy
 * context's v2 rules and folds the findings into a content-addressed report. It only reports; the
 * `init` gate is the caller that turns a non-zero error count into a refusal, and only for a
 * definition that explicitly declares the gate.
 */
import { equipmentCapitalPerHour } from './gen2Terms';
import {
  auditEconomyTermsV2,
  type DefinitionAuditFinding,
  type DefinitionAuditSeverity,
} from '@aivilization/economy';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { auditTownDefinition } from './definitionAudit';
import {
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from './townDefinition';

export const DEFINITION_AUDIT_V2_REPORT_VERSION = 'definition-audit-v2' as const;

export type DefinitionAuditV2ReportFinding = {
  readonly ruleId: string;
  readonly severity: DefinitionAuditSeverity;
  readonly subject: string;
  readonly detail: string;
};

export type DefinitionAuditV2Report = {
  readonly version: typeof DEFINITION_AUDIT_V2_REPORT_VERSION;
  readonly definition: {
    readonly id: string;
    readonly digest: string;
    readonly reference: string;
  };
  readonly gate: {
    /** True when the definition itself declares the zero-error gate. */
    readonly declared: boolean;
  };
  readonly counts: {
    readonly error: number;
    readonly warn: number;
    readonly info: number;
  };
  readonly findings: readonly DefinitionAuditV2ReportFinding[];
  readonly digest: string;
};

export type DefinitionAuditV2Input = {
  readonly definition: TownDefinition;
  /** The effective policy terms a founded town records; absent: a bare definition. */
  readonly policies?: Readonly<Record<string, unknown>>;
  readonly referenceWagePerHour?: number;
  readonly tierWagesPerHour?: Readonly<Record<'general' | 'skilled' | 'professional', number>>;
};

export function auditTownDefinitionV2(input: DefinitionAuditV2Input): DefinitionAuditV2Report {
  const definition = input.definition;
  const v1 = auditTownDefinition({
    definition,
    ...(input.policies === undefined ? {} : { policies: input.policies }),
    ...(input.referenceWagePerHour === undefined
      ? {}
      : { referenceWagePerHour: input.referenceWagePerHour }),
  });
  const w1 = definition.w1;
  // A bare definition has no `laborPay` policy, so v1 reports no reference wage. The gate still
  // needs one: the lowest occupation's base wage is the definition's own public wage anchor (the
  // v0 catalog states it per hour). An explicit input always wins.
  const referenceWagePerHour =
    input.referenceWagePerHour ??
    v1.effectiveTerms.referenceWagePerHour ??
    lowestOccupationWage(definition);
  const findings: DefinitionAuditFinding[] = w1
    ? auditEconomyTermsV2({
        goods: definition.economy.goods,
        recipes: w1.production.recipes,
        port: w1.port,
        sectorTax: w1.sectorTax,
        openingBalanceSheet: w1.openingBalanceSheet,
        land: { parcels: w1.land.parcels.length, leases: w1.land.leases.length },
        facilities: w1.capacity.facilities,
        referencePrices: v1.effectiveTerms.referencePrices,
        halfSpread: v1.effectiveTerms.outsideHalfSpread,
        referenceWagePerHour,
        ...(input.tierWagesPerHour === undefined
          ? {}
          : { tierWagesPerHour: input.tierWagesPerHour }),
        premisesCostPerSecond: v1.effectiveTerms.premisesMaintenanceCostPerSecond,
        workSecondsPerRecipeSecond: definition.materials.recipeTiming.workMsPerRecipeSecond / 1000,
        ...(definition.gen2?.equipment === undefined
          ? {}
          : {
              capitalCostPerHour: (recipeId: string) =>
                equipmentCapitalPerHour(definition.gen2?.equipment, recipeId),
            }),
      })
    : auditEconomyTermsV2({
        goods: definition.economy.goods,
        referencePrices: v1.effectiveTerms.referencePrices,
        halfSpread: v1.effectiveTerms.outsideHalfSpread,
        referenceWagePerHour,
        ...(input.tierWagesPerHour === undefined
          ? {}
          : { tierWagesPerHour: input.tierWagesPerHour }),
        premisesCostPerSecond: v1.effectiveTerms.premisesMaintenanceCostPerSecond,
        workSecondsPerRecipeSecond: definition.materials.recipeTiming.workMsPerRecipeSecond / 1000,
      });
  const sorted = [...findings]
    .map((finding) => ({
      ruleId: finding.rule,
      severity: finding.severity,
      subject: finding.path,
      detail: finding.witness,
    }))
    .sort(
      (left, right) =>
        severityRank(left.severity) - severityRank(right.severity) ||
        compareText(left.ruleId, right.ruleId) ||
        compareText(left.subject, right.subject) ||
        compareText(left.detail, right.detail),
    );
  const counts = {
    error: sorted.filter((finding) => finding.severity === 'error').length,
    warn: sorted.filter((finding) => finding.severity === 'warn').length,
    info: sorted.filter((finding) => finding.severity === 'info').length,
  };
  const body: Omit<DefinitionAuditV2Report, 'digest'> = {
    version: DEFINITION_AUDIT_V2_REPORT_VERSION,
    definition: {
      id: definition.id,
      digest: townDefinitionDigest(definition),
      reference: townDefinitionReference(definition),
    },
    gate: { declared: w1?.auditGate !== undefined },
    counts,
    findings: sorted,
  };
  return { ...body, digest: canonicalJsonDigest(body) };
}

/** The report as deterministic text: one header block and one block per finding. */
export function formatDefinitionAuditV2Report(report: DefinitionAuditV2Report): string {
  const lines: string[] = [];
  lines.push(`${report.version} ${report.definition.reference}`);
  lines.push(`gate: ${report.gate.declared ? 'declared (zero errors required)' : 'not declared'}`);
  lines.push(
    `findings: ${report.counts.error} error, ${report.counts.warn} warn, ${report.counts.info} info`,
  );
  for (const finding of report.findings) {
    lines.push(`[${finding.severity.toUpperCase()}] ${finding.ruleId} ${finding.subject}`);
    lines.push(`  ${finding.detail}`);
  }
  lines.push(`report digest: ${report.digest}`);
  return `${lines.join('\n')}\n`;
}

function severityRank(severity: DefinitionAuditSeverity): number {
  return severity === 'error' ? 0 : severity === 'warn' ? 1 : 2;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The lowest public occupation wage per hour; `null` when the definition names no occupation. */
function lowestOccupationWage(definition: TownDefinition): number | null {
  const occupations = definition.society.occupations.occupations;
  if (occupations.length === 0) return null;
  let lowest = Number.POSITIVE_INFINITY;
  for (const occupation of occupations)
    if (Number.isFinite(occupation.baseWage) && occupation.baseWage < lowest)
      lowest = occupation.baseWage;
  return Number.isFinite(lowest) ? lowest : null;
}
