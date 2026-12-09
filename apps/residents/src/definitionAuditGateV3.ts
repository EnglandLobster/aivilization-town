/**
 * The `definition-audit-v3` `init` gate (W2a Track K, RFC §4 D2).
 *
 * It applies only to a definition that carries the optional `w2` part; v0, the county v1 and every
 * pre-W2a profile have no `w2`, so founding them is unchanged. A non-zero error count refuses the
 * town and prints the complete witness, not a summary.
 *
 * Prices, consumer types and renewal demand are definition data the composition root supplies. The
 * fallbacks here are deliberately conservative: one consumer type per valued dimension (so "no
 * point dominates every type" has real content) and positive renewal demand for every produced
 * good. They are an audit default, not a behavioural rule.
 */
import {
  auditAttributeSpaceV3,
  formatAttributeAuditV3Report,
  lawInputCommodities,
  type AttributeAuditConsumerType,
  type AttributeAuditV3Input,
  type AttributeAuditV3Report,
} from '@aivilization/world';
import type { W2Terms } from '@aivilization/world';

/** The three clauses the v3 proof reads; a full `W2Terms` is assignable to it. */
export type AttributeAuditTerms = Pick<
  W2Terms,
  'attributeSpace' | 'hedonicPricing' | 'combinationLaws'
>;

export type DefinitionAuditGateV3Options = {
  /**
   * Whether the town's manifest declared the v3 gate (`w2.auditGate`). `false` skips the proof so a
   * definition that never opted in is never misgated; absent means the caller already decided to
   * run the gate.
   */
  readonly declared?: boolean;
  /** Reference price per input commodity. Missing prices are errors, never silently assumed. */
  readonly inputPrices: Readonly<Record<string, number>>;
  readonly consumerTypes?: readonly AttributeAuditConsumerType[];
  readonly independentDemandCommodities?: readonly string[];
  readonly renewalDemand?: Readonly<Record<string, number>>;
  readonly techniqueValues?: readonly number[];
  readonly hiddenParameterValues?: readonly number[];
  readonly masteryValues?: readonly number[];
};

/** The definition fields the gate needs; a full `TownDefinition` is assignable to it. */
export type DefinitionAuditGateV3Definition = {
  readonly id: string;
  readonly w2?: AttributeAuditTerms;
};

/** One consumer type per valued dimension; a fallback when the caller has no richer data. */
export function deriveConsumerTypes(
  terms: AttributeAuditTerms,
): readonly AttributeAuditConsumerType[] {
  const types: AttributeAuditConsumerType[] = [];
  for (const term of terms.hedonicPricing.terms) {
    if (Math.abs(term.weight) <= 1e-9) continue;
    types.push({
      consumerTypeId: `prefers-${term.dimensionId}`,
      weights: { [term.dimensionId]: Math.sign(term.weight) },
    });
  }
  if (types.length < 2)
    types.push({
      consumerTypeId: 'balanced',
      weights: Object.fromEntries(
        terms.attributeSpace.dimensions.map((dimension) => [dimension.id, 1]),
      ),
    });
  return types;
}

/** Intermediate goods: outputs that some law consumes (T3 requires each one to have demand). */
export function deriveIntermediateCommodities(terms: AttributeAuditTerms): readonly string[] {
  const consumed = new Set<string>();
  for (const law of terms.combinationLaws)
    for (const inputId of lawInputCommodities(law)) consumed.add(inputId);
  const produced = new Set(terms.combinationLaws.map((law) => law.outputCommodity));
  return [...produced].filter((commodity) => consumed.has(commodity)).sort();
}

/** Assemble the proof input from a definition's `w2` part and the caller's audit data. */
export function deriveDefinitionAuditV3Input(
  terms: AttributeAuditTerms,
  options: DefinitionAuditGateV3Options,
): AttributeAuditV3Input {
  const independents = options.independentDemandCommodities ?? deriveIntermediateCommodities(terms);
  const produced = terms.combinationLaws.map((law) => law.outputCommodity);
  const renewalDemand =
    options.renewalDemand ??
    Object.fromEntries([...new Set([...produced, ...independents])].map((id) => [id, 1]));
  return {
    attributeSpace: terms.attributeSpace,
    hedonicPricing: terms.hedonicPricing,
    combinationLaws: terms.combinationLaws,
    inputPrices: options.inputPrices,
    consumerTypes: options.consumerTypes ?? deriveConsumerTypes(terms),
    independentDemandCommodities: independents,
    renewalDemand,
    ...(options.techniqueValues === undefined ? {} : { techniqueValues: options.techniqueValues }),
    ...(options.hiddenParameterValues === undefined
      ? {}
      : { hiddenParameterValues: options.hiddenParameterValues }),
    ...(options.masteryValues === undefined ? {} : { masteryValues: options.masteryValues }),
  };
}

/**
 * Refuse a definition that declares `w2` and fails the v3 proof. Returns the report (or `undefined`
 * when the definition has no `w2`), so a caller can log it.
 */
export function assertDefinitionAuditGateV3(input: {
  readonly definition: DefinitionAuditGateV3Definition;
  readonly options: DefinitionAuditGateV3Options;
}): AttributeAuditV3Report | undefined {
  const terms = input.definition.w2;
  if (terms === undefined) return undefined;
  if (input.options.declared === false) return undefined;
  const report = auditAttributeSpaceV3(deriveDefinitionAuditV3Input(terms, input.options));
  if (report.counts.error === 0) return report;
  const formatted = formatAttributeAuditV3Report(report);
  throw new Error(
    `definition-audit-v3-gate-failed:${input.definition.id}:${report.counts.error}-error(s)\n${formatted}`,
  );
}
