/**
 * The definition-time static audit's aggregation entry (RFC W0 §4 D4, §6 Track B):
 * `definition-audit-v1`.
 *
 * Each bounded context owns its own rules (`economy/definitionAudit.ts` for the process graph,
 * units and no-arbitrage; `society/definitionAudit.ts` for demand reachability; materials and
 * premises for their own resource and construction references). This file is the application
 * seam: it resolves the effective terms from a bare `TownDefinition` or a founded town's
 * `worldPolicies`, derives the external reference prices and the reference wage, calls each
 * context's audit, sorts and deduplicates the findings, and produces a content-addressed report.
 *
 * It only reports. It never calls `assertTownDefinition` (loading validation is unchanged), never
 * throws on a business finding, and never writes a town. Two audits of the same input are
 * byte-identical: findings are sorted by rule/path/witness with a locale-independent comparison
 * and the digest is sha256 of the canonical JSON.
 */
import {
  auditEconomyTerms,
  type DefinitionAuditFinding,
  type DefinitionAuditSeverity,
} from '@aivilization/economy';
import { auditMaterialsTerms } from '@aivilization/materials';
import { auditPremisesTerms, premisesMaintenanceCostPerSecond } from '@aivilization/premises';
import { auditSocietyDemand } from '@aivilization/society';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { AreaId } from './areas';
import { foundingMarketPools } from './townFounding';
import {
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from './townDefinition';

export type { DefinitionAuditFinding, DefinitionAuditSeverity } from '@aivilization/economy';

export const DEFINITION_AUDIT_VERSION = 'definition-audit-v1';

export type DefinitionAuditReport = {
  readonly version: typeof DEFINITION_AUDIT_VERSION;
  readonly definition: {
    readonly id: string;
    readonly digest: string;
    readonly reference: string;
  };
  readonly effectiveTerms: {
    readonly referenceWagePerHour: number | null;
    readonly referenceWageSource: string;
    readonly outsideHalfSpread: number;
    readonly referencePrices: Readonly<Record<string, number>>;
    readonly premisesMaintenanceCostPerSecond: number;
  };
  readonly counts: {
    readonly error: number;
    readonly warn: number;
    readonly info: number;
  };
  readonly findings: readonly DefinitionAuditFinding[];
  /** sha256 of this report's canonical JSON without `digest`. */
  readonly digest: string;
};

export type DefinitionAuditInput = {
  readonly definition: TownDefinition;
  /**
   * The effective policy terms a founded town records (`manifest.worldPolicies`). Absent: a bare
   * definition. This is what turns a reference wage on: v0 and definition files have none, a
   * town founded by the current runtime records `laborPay.referenceSeconds`.
   */
  readonly policies?: Readonly<Record<string, unknown>>;
  /** Explicit reference wage per hour; overrides the derivation from `policies`. */
  readonly referenceWagePerHour?: number;
};

export function auditTownDefinition(input: DefinitionAuditInput): DefinitionAuditReport {
  const definition = input.definition;
  const findings: DefinitionAuditFinding[] = [];
  const wage = resolveReferenceWage(definition, input);
  if (wage.perHour === null) {
    findings.push({
      rule: 'definition.reference-wage-missing',
      severity: 'warn',
      path: 'policies.laborPay',
      witness:
        'the effective terms declare no labor reference period; recipe time is costed at 0 and arbitrage findings are warnings, because the missing labour cost is exactly what could remove the profit',
    });
  }

  const referencePrices = referencePricesOf(definition);
  const outsideHalfSpread = outsideHalfSpreadOf(definition);
  const wagesPerHour = wage.perHour;
  const importPrice = (good: string): number | undefined => {
    const spot = referencePrices[good];
    return spot === undefined ? undefined : spot * (1 + outsideHalfSpread);
  };
  const premisesCostPerSecond = premisesMaintenanceCostPerSecond({
    premises: definition.premises,
    importPrice,
    referenceWagePerHour: wagesPerHour,
  });
  if (definition.economy.goods.recipes.length > 0) {
    findings.push({
      rule: 'definition.unpriced-physical-costs',
      severity: 'info',
      path: 'economy.goods.recipes',
      witness:
        'recipe energyCost and satietyCost have no monetary price in the definition; production cost counts only material inputs, recipe time at the reference wage and premises maintenance',
    });
  }

  findings.push(
    ...auditEconomyTerms({
      goods: definition.economy.goods,
      referencePrices,
      halfSpread: outsideHalfSpread,
      referenceWagePerHour: wagesPerHour,
      premisesCostPerSecond,
      workSecondsPerRecipeSecond: definition.materials.recipeTiming.workMsPerRecipeSecond / 1000,
    }),
  );
  findings.push(
    ...auditSocietyDemand({
      goods: definition.economy.goods,
      society: definition.society,
    }),
  );
  findings.push(
    ...auditMaterialsTerms({
      goods: definition.economy.goods,
      materials: definition.materials,
    }),
  );
  findings.push(
    ...auditPremisesTerms({
      goods: definition.economy.goods,
      premises: definition.premises,
    }),
  );

  const sorted = sortFindings(findings);
  const counts = {
    error: sorted.filter((finding) => finding.severity === 'error').length,
    warn: sorted.filter((finding) => finding.severity === 'warn').length,
    info: sorted.filter((finding) => finding.severity === 'info').length,
  };
  const definitionDigest = townDefinitionDigest(definition);
  const body: Omit<DefinitionAuditReport, 'digest'> = {
    version: DEFINITION_AUDIT_VERSION,
    definition: {
      id: definition.id,
      digest: definitionDigest,
      reference: townDefinitionReference(definition),
    },
    effectiveTerms: {
      referenceWagePerHour: wage.perHour,
      referenceWageSource: wage.source,
      outsideHalfSpread,
      referencePrices,
      premisesMaintenanceCostPerSecond: premisesCostPerSecond,
    },
    counts,
    findings: sorted,
  };
  return { ...body, digest: canonicalJsonDigest(body) };
}

/** The report as deterministic text: one header block and one block per finding. */
export function formatDefinitionAuditReport(report: DefinitionAuditReport): string {
  const lines: string[] = [];
  lines.push(`${report.version} ${report.definition.reference}`);
  lines.push(
    `reference wage: ${
      report.effectiveTerms.referenceWagePerHour === null
        ? 'none (labour not costed; arbitrage findings are warnings)'
        : `${formatNumber(report.effectiveTerms.referenceWagePerHour)} per hour (${report.effectiveTerms.referenceWageSource})`
    }`,
  );
  lines.push(`outside half spread: ${formatNumber(report.effectiveTerms.outsideHalfSpread)}`);
  lines.push(
    `premises maintenance: ${formatNumber(report.effectiveTerms.premisesMaintenanceCostPerSecond)} per second`,
  );
  lines.push(
    `findings: ${report.counts.error} error, ${report.counts.warn} warn, ${report.counts.info} info`,
  );
  for (const finding of report.findings) {
    lines.push(`[${finding.severity.toUpperCase()}] ${finding.rule} ${finding.path}`);
    lines.push(`  ${finding.witness}`);
  }
  lines.push(`report digest: ${report.digest}`);
  return `${lines.join('\n')}\n`;
}

function sortFindings(findings: readonly DefinitionAuditFinding[]): DefinitionAuditFinding[] {
  return [...findings].sort(
    (left, right) =>
      severityRank(left.severity) - severityRank(right.severity) ||
      compareText(left.rule, right.rule) ||
      compareText(left.path, right.path) ||
      compareText(left.witness, right.witness),
  );
}

function severityRank(severity: DefinitionAuditSeverity): number {
  return severity === 'error' ? 0 : severity === 'warn' ? 1 : 2;
}

function resolveReferenceWage(
  definition: TownDefinition,
  input: DefinitionAuditInput,
): { readonly perHour: number | null; readonly source: string } {
  if (input.referenceWagePerHour !== undefined) {
    if (!Number.isFinite(input.referenceWagePerHour) || input.referenceWagePerHour < 0)
      throw new Error('invalid-definition-audit-reference-wage');
    return { perHour: input.referenceWagePerHour, source: 'explicit' };
  }
  const laborPay = asRecord(input.policies?.laborPay);
  const referenceSeconds = positiveNumber(laborPay?.referenceSeconds);
  const occupations = definition.society.occupations.occupations;
  if (
    laborPay?.version === 'labor-proportional-pay-v1' &&
    referenceSeconds !== undefined &&
    occupations.length > 0
  ) {
    const lowest = [...occupations].sort(
      (left, right) => left.baseWage - right.baseWage || compareText(left.name, right.name),
    )[0]!;
    return {
      perHour: (lowest.baseWage * 3600) / referenceSeconds,
      source: `effective-terms:laborPay ${referenceSeconds}s, ${lowest.name} base wage ${formatNumber(lowest.baseWage)}`,
    };
  }
  return { perHour: null, source: 'none' };
}

function referencePricesOf(definition: TownDefinition): Readonly<Record<string, number>> {
  const settlements = auditSettlements(definition);
  const pools = foundingMarketPools(definition.founding, definition.economy.goods, settlements);
  const prices: Record<string, number> = {};
  for (const good of definition.economy.goods.goods) {
    if (good.marketed === false) continue;
    const pool = pools.find((candidate) => candidate.commodity === good.name);
    if (pool === undefined || !(pool.commodityReserve > 0)) continue;
    const price = pool.currencyReserve / pool.commodityReserve;
    if (Number.isFinite(price) && price > 0) prices[good.name] = price;
  }
  return prices;
}

/**
 * One settlement per district is redundant for price ratios (every district of a replicated
 * layout shares the same endowment), so the audit uses one. An explicit layout names its own
 * areas and endowments, so each area with a gateway is one settlement.
 */
function auditSettlements(definition: TownDefinition): readonly { readonly areaId?: AreaId }[] {
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas') return [{}];
  return spatial.areas
    .filter((area) => area.gatewayLocationId !== undefined)
    .map((area) => ({ areaId: area.areaId as AreaId }));
}

function outsideHalfSpreadOf(definition: TownDefinition): number {
  const halfSpread = definition.economy.outsideTrader?.halfSpread;
  return typeof halfSpread === 'number' && Number.isFinite(halfSpread)
    ? Math.min(Math.max(halfSpread, 0), 1)
    : 0;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function formatNumber(value: number): string {
  const fixed = value.toFixed(6);
  return fixed === '-0.000000' ? '0.000000' : fixed;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
