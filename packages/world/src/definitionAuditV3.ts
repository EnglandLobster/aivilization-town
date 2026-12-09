/**
 * `definition-audit-v3`: exact proofs over the closed combination-law family (W2a Track K, RFC §4
 * D2, §5). It reports; the `init` gate in `apps/residents` turns a non-zero error count into a
 * refusal, and only for a definition that declares the v3 gate.
 *
 * Unlike v2's reference-price checks, every law here is proved over its *whole reachable setting
 * set* (the technique knob's endpoints and nominal value, the local hidden parameter's endpoints,
 * and mastery 0/1), not sampled:
 *
 * - T1 `law-no-arbitrage`: no single step's hedonic output value exceeds its input cost, and no
 *   input is priced below its own hedonic value (which would make "step not profitable, buy the
 *   intermediate and sell the final" an arbitrage).
 * - T2 `extensive-conservation` / `intensive-bounded-mixing` / `law-output-bounded`: extensive
 *   output never exceeds the conserved input total; every coordinate lies inside its dimension.
 * - T3 `stepping-stone-demand`: every intermediate good (an output that another law consumes) has
 *   independent demand.
 * - T4 `no-dominant-point`: no single point is best for every declared consumer type.
 * - T10 `destruction-and-renewal`: every produced good still has positive renewal demand.
 *
 * The rule ids mirror the frozen vocabulary in `@aivilization/observability` (which `world` may not
 * import); an `apps/worker` test pins that the two lists are identical.
 */
import {
  hedonicValue,
  type AttributeDimension,
  type AttributeSpaceTerms,
  type HedonicPricing,
  type NamedPoint,
} from '@aivilization/economy';
import {
  ATTRIBUTE_LAW_EPSILON,
  attributeLawWithinConservation,
  evaluateCombinationLaw,
  reachableAttributeLawSettings,
  type AttributeLawSetting,
  type AttributeLawInput,
  type CombinationLaw,
} from '@aivilization/materials';
import { canonicalJsonDigest } from '@aivilization/sim-core';

export const DEFINITION_AUDIT_V3_REPORT_VERSION = 'definition-audit-v3' as const;

/** Mirrors `DEFINITION_AUDIT_V3_RULE_IDS` in `@aivilization/observability`. */
export const ATTRIBUTE_AUDIT_V3_RULE_IDS = [
  'attribute-bounds',
  'extensive-conservation',
  'intensive-bounded-mixing',
  'law-no-arbitrage',
  'law-output-bounded',
  'stepping-stone-demand',
  'no-dominant-point',
  'destruction-and-renewal',
] as const;
export type AttributeAuditV3RuleId = (typeof ATTRIBUTE_AUDIT_V3_RULE_IDS)[number];

/** One declared consumer type: how much it values each dimension. */
export type AttributeAuditConsumerType = {
  readonly consumerTypeId: string;
  readonly weights: Readonly<Record<string, number>>;
};

/**
 * Everything the proof needs. Prices, demand and consumer types are definition data; a caller that
 * does not have richer data may derive them (the residents gate derives one type per valued
 * dimension and a positive renewal demand for every produced good).
 */
export type AttributeAuditV3Input = {
  readonly attributeSpace: AttributeSpaceTerms;
  readonly hedonicPricing: HedonicPricing;
  readonly combinationLaws: readonly CombinationLaw[];
  /** Reference price per input commodity, in money per unit. */
  readonly inputPrices: Readonly<Record<string, number>>;
  readonly consumerTypes: readonly AttributeAuditConsumerType[];
  /** Commodities that have independent demand; an intermediate must appear here. */
  readonly independentDemandCommodities: readonly string[];
  /** Positive demand the good still has after destruction; a produced good must be > 0. */
  readonly renewalDemand: Readonly<Record<string, number>>;
  readonly techniqueValues?: readonly number[];
  readonly hiddenParameterValues?: readonly number[];
  readonly masteryValues?: readonly number[];
};

export type AttributeAuditV3Finding = {
  readonly ruleId: AttributeAuditV3RuleId;
  readonly severity: 'error' | 'warn' | 'info';
  readonly subject: string;
  readonly detail: string;
};

export type AttributeAuditV3Report = {
  readonly version: typeof DEFINITION_AUDIT_V3_REPORT_VERSION;
  readonly definition: {
    readonly commodities: number;
    readonly dimensions: number;
    readonly laws: number;
    readonly digest: string;
  };
  readonly counts: {
    readonly error: number;
    readonly warn: number;
    readonly info: number;
  };
  readonly findings: readonly AttributeAuditV3Finding[];
  readonly digest: string;
};

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const severityRank = (severity: AttributeAuditV3Finding['severity']): number =>
  severity === 'error' ? 0 : severity === 'warn' ? 1 : 2;

function dimensionMap(
  dimensions: readonly AttributeDimension[],
): ReadonlyMap<string, AttributeDimension> {
  return new Map(dimensions.map((dimension) => [dimension.id, dimension]));
}

/** The distinct input commodities a law's primitives reference, in sorted order. */
export function lawInputCommodities(law: CombinationLaw): readonly string[] {
  const ids = new Set<string>();
  for (const primitive of law.primitives) {
    if (primitive.kind === 'weighted' || primitive.kind === 'min')
      for (const inputId of primitive.inputIds) ids.add(inputId);
    else ids.add(primitive.inputId);
  }
  return [...ids].sort(compareText);
}

function pointsById(points: readonly NamedPoint[]): ReadonlyMap<string, NamedPoint> {
  return new Map(points.map((point) => [point.commodity, point]));
}

/** A consumer type's value for one point; missing coordinates count as zero. */
export function consumerPointValue(type: AttributeAuditConsumerType, point: NamedPoint): number {
  let value = 0;
  for (const [dimensionId, weight] of Object.entries(type.weights))
    value += weight * (point.coordinates[dimensionId] ?? 0);
  return value;
}

/** The argmax point ids for one consumer type (ties are all included). */
export function consumerBestPoints(
  type: AttributeAuditConsumerType,
  points: readonly NamedPoint[],
): readonly string[] {
  let best = Number.NEGATIVE_INFINITY;
  const winners: string[] = [];
  for (const point of points) {
    const value = consumerPointValue(type, point);
    if (value > best + ATTRIBUTE_LAW_EPSILON) {
      best = value;
      winners.length = 0;
      winners.push(point.commodity);
    } else if (Math.abs(value - best) <= ATTRIBUTE_LAW_EPSILON) {
      winners.push(point.commodity);
    }
  }
  return winners.sort(compareText);
}

/** The reachable settings for every law, used by the T1/T2 proofs. */
function settingsFor(
  law: CombinationLaw,
  input: AttributeAuditV3Input,
): readonly AttributeLawSetting[] {
  return reachableAttributeLawSettings(law, {
    ...(input.techniqueValues === undefined ? {} : { techniqueValues: input.techniqueValues }),
    ...(input.hiddenParameterValues === undefined
      ? {}
      : { hiddenParameterValues: input.hiddenParameterValues }),
    ...(input.masteryValues === undefined ? {} : { masteryValues: input.masteryValues }),
  });
}

/** Audit one attribute-space definition and return every finding, deterministically sorted. */
export function auditAttributeSpaceV3(input: AttributeAuditV3Input): AttributeAuditV3Report {
  const findings: AttributeAuditV3Finding[] = [];
  const add = (
    ruleId: AttributeAuditV3RuleId,
    severity: AttributeAuditV3Finding['severity'],
    subject: string,
    detail: string,
  ): void => {
    findings.push({ ruleId, severity, subject, detail });
  };
  const dimensions = dimensionMap(input.attributeSpace.dimensions);
  const points = pointsById(input.attributeSpace.points);

  // attribute-bounds: every named point lies inside its declared dimensions.
  for (const point of input.attributeSpace.points) {
    for (const [dimensionId, value] of Object.entries(point.coordinates)) {
      const dimension = dimensions.get(dimensionId);
      if (dimension === undefined) {
        add('attribute-bounds', 'error', point.commodity, `unknown-dimension:${dimensionId}`);
        continue;
      }
      if (!isFinite(value) || value < dimension.min || value > dimension.max)
        add(
          'attribute-bounds',
          'error',
          point.commodity,
          `out-of-bounds:${dimensionId}:${String(value)}`,
        );
    }
  }

  const produced = new Set(input.combinationLaws.map((law) => law.outputCommodity));
  const consumedByLaw = new Set<string>();
  for (const law of input.combinationLaws)
    for (const inputId of lawInputCommodities(law)) consumedByLaw.add(inputId);

  for (const law of input.combinationLaws) {
    const inputs = lawInputCommodities(law);
    const missingInputPoints = inputs.filter((commodity) => !points.has(commodity));
    if (missingInputPoints.length > 0) {
      add(
        'law-no-arbitrage',
        'error',
        law.lawId,
        `unknown-input-point:${missingInputPoints.join(',')}`,
      );
      continue;
    }
    const lawInputs: AttributeLawInput[] = inputs.map((commodity) => ({
      commodity,
      quantity: 1,
      coordinates: points.get(commodity)!.coordinates,
    }));
    const inputCost = inputs.reduce((sum, commodity) => {
      const price = input.inputPrices[commodity];
      return sum + (isFinite(price) ? price : Number.NaN);
    }, 0);
    const missingPrices = inputs.filter((commodity) => !isFinite(input.inputPrices[commodity]));
    if (missingPrices.length > 0 || !isFinite(inputCost))
      add('law-no-arbitrage', 'error', law.lawId, `missing-input-price:${missingPrices.join(',')}`);

    // T1b: an input priced below its own hedonic value is a cross-step arbitrage even when each
    // single step looks unprofitable.
    for (const commodity of inputs) {
      const price = input.inputPrices[commodity];
      if (!isFinite(price)) continue;
      const point = points.get(commodity);
      if (point === undefined) continue;
      const value = hedonicValue(input.hedonicPricing, point.coordinates);
      if (value > price + ATTRIBUTE_LAW_EPSILON)
        add(
          'law-no-arbitrage',
          'error',
          law.lawId,
          `underpriced-input:${commodity}:${value}>${price}`,
        );
    }

    for (const setting of settingsFor(law, input)) {
      const evaluation = evaluateCombinationLaw({
        law,
        dimensions: input.attributeSpace.dimensions,
        inputs: lawInputs,
        quantity: 1,
        setting,
      });
      const conservation = attributeLawWithinConservation(
        law,
        input.attributeSpace.dimensions,
        evaluation,
      );
      if (!conservation.ok) {
        const ruleId: AttributeAuditV3RuleId = conservation.detail.startsWith(
          'extensive-over-input',
        )
          ? 'extensive-conservation'
          : conservation.detail.startsWith('out-of-bounds')
            ? 'law-output-bounded'
            : 'intensive-bounded-mixing';
        add(
          ruleId,
          'error',
          law.lawId,
          `${conservation.detail}:setting=${JSON.stringify(setting)}`,
        );
      }
      // T2 intensive: declared intensive coordinates are inside their bounds.
      for (const dimensionId of law.intensiveAttributeIds) {
        const dimension = dimensions.get(dimensionId);
        const coordinate = evaluation.coordinates[dimensionId];
        if (dimension === undefined) {
          add('intensive-bounded-mixing', 'error', law.lawId, `unknown-dimension:${dimensionId}`);
        } else if (
          coordinate === undefined ||
          coordinate < dimension.min - ATTRIBUTE_LAW_EPSILON ||
          coordinate > dimension.max + ATTRIBUTE_LAW_EPSILON
        ) {
          add(
            'intensive-bounded-mixing',
            'error',
            law.lawId,
            `out-of-bounds:${dimensionId}:${String(coordinate)}`,
          );
        }
      }
      // T1: no single step creates hedonic value above its input cost.
      if (isFinite(inputCost)) {
        const outputValue = hedonicValue(input.hedonicPricing, evaluation.coordinates);
        if (outputValue > inputCost + ATTRIBUTE_LAW_EPSILON)
          add(
            'law-no-arbitrage',
            'error',
            law.lawId,
            `step-profitable:${outputValue}>${inputCost}:setting=${JSON.stringify(setting)}`,
          );
      }
    }
  }

  // T3: every intermediate good (an output another law consumes) has independent demand.
  for (const law of input.combinationLaws) {
    const output = law.outputCommodity;
    if (!consumedByLaw.has(output)) continue;
    if (!input.independentDemandCommodities.includes(output))
      add('stepping-stone-demand', 'error', output, 'intermediate-without-independent-demand');
  }

  // T4: no point is best for every consumer type.
  if (input.consumerTypes.length < 2) {
    add(
      'no-dominant-point',
      'info',
      'consumer-types',
      `need-at-least-two-consumer-types:${input.consumerTypes.length}`,
    );
  } else {
    let common: Set<string> | undefined;
    for (const type of input.consumerTypes) {
      const best = new Set(consumerBestPoints(type, input.attributeSpace.points));
      common = common === undefined ? best : new Set([...common].filter((id) => best.has(id)));
    }
    for (const commodity of common ?? [])
      add('no-dominant-point', 'error', commodity, 'best-for-every-consumer-type');
  }

  // T10: every produced good still has positive renewal demand.
  for (const commodity of produced) {
    const demand = input.renewalDemand[commodity];
    if (!isFinite(demand) || demand <= 0)
      add(
        'destruction-and-renewal',
        'error',
        commodity,
        `renewal-demand-not-positive:${String(demand)}`,
      );
  }
  for (const commodity of input.independentDemandCommodities) {
    const demand = input.renewalDemand[commodity];
    if (!isFinite(demand) || demand <= 0)
      add(
        'destruction-and-renewal',
        'error',
        commodity,
        `renewal-demand-not-positive:${String(demand)}`,
      );
  }

  const sorted = [...findings].sort(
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
  const body: Omit<AttributeAuditV3Report, 'digest'> = {
    version: DEFINITION_AUDIT_V3_REPORT_VERSION,
    definition: {
      commodities: input.attributeSpace.points.length,
      dimensions: input.attributeSpace.dimensions.length,
      laws: input.combinationLaws.length,
      digest: canonicalJsonDigest({
        attributeSpace: input.attributeSpace,
        hedonicPricing: input.hedonicPricing,
        combinationLaws: input.combinationLaws,
      }),
    },
    counts,
    findings: sorted,
  };
  return { ...body, digest: canonicalJsonDigest(body) };
}

/** The report as deterministic text: one header block and one block per finding. */
export function formatAttributeAuditV3Report(report: AttributeAuditV3Report): string {
  const lines: string[] = [];
  lines.push(`${report.version} ${report.definition.digest}`);
  lines.push(
    `definition: ${report.definition.commodities} commodities, ${report.definition.dimensions} dimensions, ${report.definition.laws} laws`,
  );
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

/** True only for the frozen v3 rule ids; a guard for report consumers. */
export function isAttributeAuditV3RuleId(value: unknown): value is AttributeAuditV3RuleId {
  return (ATTRIBUTE_AUDIT_V3_RULE_IDS as readonly unknown[]).includes(value);
}

/** A definition passes when no finding is an error. */
export function attributeAuditPassed(report: AttributeAuditV3Report): boolean {
  return report.counts.error === 0;
}
