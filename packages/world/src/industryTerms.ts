/**
 * The `industry` part of a town definition: the frozen seed use-space, seed transformation
 * methods and the transformation policy. Definition data only; the evaluator and registry are
 * code plus policy version.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  assertMethodSpec,
  assertUseSpacePolicy,
  assertUseSpaceTerms,
  auditMethodSpec,
  methodFitsUseSpace,
  type MethodSpec,
  type UseSpaceConfig,
  type UseSpacePolicy,
  type UseSpaceTerms,
} from '@aivilization/industry';

export const INDUSTRY_TERMS_VERSION = 'industry-terms-v1' as const;
export const TRANSFORMATION_POLICY_VERSION = 'transformation-policy-v1' as const;

export type TransformationPolicyTerms = {
  readonly version: typeof TRANSFORMATION_POLICY_VERSION;
  /** Maximum provenance depth of an input batch accepted by a transformation. */
  readonly maxDepth: number;
  readonly home?: HomeKitchen;
};

/** What any home in the town has for making things, beside what its people hold. */
export type HomeKitchen = {
  /** The trade whose practice counts when somebody makes something at home. */
  readonly trade: string;
  /** What its stove and knives can do (`cap.heat`, `cap.cut`); they do not wear out. */
  readonly equipment: Readonly<Record<string, number>>;
  /**
   * The network goods a home draws from its wiring and its pipes instead of holding them. They are
   * paid by the month with the household's usage (`householdUsage`), which counts what its people
   * cook with.
   */
  readonly mains: readonly string[];
};

export type IndustryTerms = {
  readonly version: typeof INDUSTRY_TERMS_VERSION;
  readonly useSpace: UseSpaceTerms;
  /** S1 conversion policy (`use-space-policy-v1`) turning coordinates into consumer effects. */
  readonly useSpacePolicy?: UseSpacePolicy;
  readonly methods: readonly MethodSpec[];
  readonly policy: TransformationPolicyTerms;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-industry-terms:<detail>`. */
export function assertIndustryTerms(terms: IndustryTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-industry-terms:shape');
  if (terms.version !== INDUSTRY_TERMS_VERSION)
    throw new Error(`invalid-industry-terms:version:${String(terms.version)}`);
  try {
    assertUseSpaceTerms(terms.useSpace);
  } catch (error) {
    throw new Error(
      `invalid-industry-terms:use-space:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (terms.useSpacePolicy !== undefined) {
    try {
      assertUseSpacePolicy(terms.useSpacePolicy);
    } catch (error) {
      throw new Error(
        `invalid-industry-terms:use-space-policy:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!Array.isArray(terms.methods) || terms.methods.length === 0)
    throw new Error('invalid-industry-terms:methods');
  const ids = new Set<string>();
  const listedMethods: readonly MethodSpec[] = terms.methods;
  for (const method of listedMethods) {
    try {
      assertMethodSpec(method);
      if (!methodFitsUseSpace(method, terms.useSpace)) throw new Error('use-space-mismatch');
      const audit = auditMethodSpec(method, terms.useSpace);
      if (!audit.ok)
        throw new Error(
          audit.findings.map((finding) => `${finding.code}:${finding.detail}`).join(','),
        );
    } catch (error) {
      throw new Error(
        `invalid-industry-terms:method:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (ids.has(method.methodId))
      throw new Error(`invalid-industry-terms:duplicate-method:${method.methodId}`);
    ids.add(method.methodId);
  }
  const policy = terms.policy;
  if (!isRecord(policy) || policy.version !== TRANSFORMATION_POLICY_VERSION)
    throw new Error('invalid-industry-terms:policy:version');
  if (!Number.isSafeInteger(policy.maxDepth) || policy.maxDepth < 1)
    throw new Error('invalid-industry-terms:policy:max-depth');
  const { home } = policy;
  if (home === undefined) return;
  const abilities = new Set(terms.useSpace.dimensions.map((one) => one.id));
  if (!Object.keys(home.equipment).every((id) => id.startsWith('cap.') && abilities.has(id)))
    throw new Error('invalid-industry-terms:policy:home-equipment');
  const known = new Set(terms.useSpace.points.map((one) => one.definitionId));
  if (!home.mains.every((good) => known.has(good)))
    throw new Error('invalid-industry-terms:policy:home-mains');
}

/** The S1 use-space terms + conversion policy when the definition carries both. */
export function industryUseSpaceConfigOf(
  terms: IndustryTerms | undefined,
): UseSpaceConfig | undefined {
  if (terms?.useSpace === undefined || terms.useSpacePolicy === undefined) return undefined;
  return { terms: terms.useSpace, policy: terms.useSpacePolicy };
}

/** Every good name the Industry clauses name (for the definition's cross-part check). */
export function industryNamedGoods(terms: IndustryTerms): string[] {
  return terms.useSpace?.points?.map((point) => point.definitionId) ?? [];
}

export const INDUSTRY_CATALOG_FREEZE_VERSION = 'seed-catalog-v1' as const;

/** Content-addressed seed catalog recorded in the manifest; a changed catalog no longer matches. */
export type IndustryCatalogFreeze = {
  readonly version: typeof INDUSTRY_CATALOG_FREEZE_VERSION;
  readonly goodsDigest: string;
  readonly useSpaceDigest: string;
  readonly methodsDigest: string;
};

export function industryCatalogFreezeOf(definition: {
  readonly economy: { readonly goods: { readonly goods: readonly unknown[] } };
  readonly industry?: IndustryTerms;
}): IndustryCatalogFreeze | undefined {
  if (definition.industry === undefined) return undefined;
  return {
    version: INDUSTRY_CATALOG_FREEZE_VERSION,
    goodsDigest: canonicalJsonDigest(definition.economy.goods.goods),
    useSpaceDigest: canonicalJsonDigest(definition.industry.useSpace),
    methodsDigest: canonicalJsonDigest(definition.industry.methods),
  };
}

export function industryCatalogFreezeMatches(
  definition: {
    readonly economy: { readonly goods: { readonly goods: readonly unknown[] } };
    readonly industry?: IndustryTerms;
  },
  freeze: IndustryCatalogFreeze,
): boolean {
  const expected = industryCatalogFreezeOf(definition);
  return (
    expected !== undefined &&
    freeze.version === expected.version &&
    freeze.goodsDigest === expected.goodsDigest &&
    freeze.useSpaceDigest === expected.useSpaceDigest &&
    freeze.methodsDigest === expected.methodsDigest
  );
}

export { toolTimeSavingBps } from '@aivilization/industry';
