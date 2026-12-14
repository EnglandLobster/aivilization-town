/**
 * `product-definition-v1`: a resident's successful trial becomes a versioned, content-addressed
 * product definition. The display name and description are labels only; the frozen method snapshot
 * and chosen parameters are the physics. Later steps write the trial/registration decisions; S0
 * freezes the record and its structural validation.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  assertMethodParameters,
  assertMethodSpec,
  type MethodFamily,
  type MethodSpec,
} from './transformation';

export const PRODUCT_DEFINITION_VERSION = 'product-definition-v1' as const;
export type ProductDefinitionVersion = typeof PRODUCT_DEFINITION_VERSION;

export type ProductDefinitionLineage = {
  /** Definitions this trial used as inputs, if any; content ids only, never names. */
  readonly parentDefinitionIds: readonly string[];
};

export type ProductDefinition = {
  readonly version: typeof PRODUCT_DEFINITION_VERSION;
  /** `pd:<contentHash>` assigned by the registration decision; immutable. */
  readonly definitionId: string;
  /** Free-form label chosen by the author; never enters the physics or content hash. */
  readonly displayName: string;
  readonly description: string;
  readonly authorId: string;
  readonly createdAt: number;
  /** The committed successful trial fact that proved this definition can be made. */
  readonly sourceTrialFactId: string;
  /** Frozen method snapshot: later catalog edits cannot change how old facts replay. */
  readonly method: MethodSpec;
  readonly family: MethodFamily;
  /** The parameters actually chosen for this definition, inside the method's declared ranges. */
  readonly parameters: Readonly<Record<string, number>>;
  /** 1 for a definition made from seed goods; one plus the deepest input otherwise. */
  readonly depth: number;
  readonly lineage: ProductDefinitionLineage;
  readonly policyVersion: string;
};

export type ProductDefinitionDraft = Omit<
  ProductDefinition,
  'version' | 'definitionId' | 'authorId' | 'createdAt' | 'sourceTrialFactId' | 'policyVersion'
>;

/** The physics a product definition is identified by. Labels, author and time never enter. */
export type ProductDefinitionContent = {
  readonly version: typeof PRODUCT_DEFINITION_VERSION;
  readonly method: MethodSpec;
  readonly family: MethodFamily;
  readonly parameters: Readonly<Record<string, number>>;
  readonly depth: number;
  readonly lineage: ProductDefinitionLineage;
};

export function productDefinitionContentHash(content: ProductDefinitionContent): string {
  const normalizedParameters = Object.fromEntries(
    Object.entries(content.parameters).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );
  const parentDefinitionIds = [...new Set(content.lineage.parentDefinitionIds)].sort();
  return canonicalJsonDigest({
    version: content.version,
    method: content.method,
    family: content.family,
    parameters: normalizedParameters,
    depth: content.depth,
    lineage: { parentDefinitionIds },
  });
}

/** `pd:<contentHash>` — the immutable identity of a physics definition. */
export function productDefinitionIdFor(content: ProductDefinitionContent): string {
  return `pd:${productDefinitionContentHash(content)}`;
}

/** Build a complete ProductDefinition from a draft; the display name stays only a label. */
export function createProductDefinition(input: {
  readonly draft: ProductDefinitionDraft;
  readonly authorId: string;
  readonly createdAt: number;
  readonly sourceTrialFactId: string;
  readonly policyVersion: string;
}): ProductDefinition {
  const content: ProductDefinitionContent = {
    version: PRODUCT_DEFINITION_VERSION,
    method: input.draft.method,
    family: input.draft.family,
    parameters: input.draft.parameters,
    depth: input.draft.depth,
    lineage: input.draft.lineage,
  };
  const definition: ProductDefinition = {
    version: PRODUCT_DEFINITION_VERSION,
    definitionId: productDefinitionIdFor(content),
    displayName: input.draft.displayName,
    description: input.draft.description,
    authorId: input.authorId,
    createdAt: input.createdAt,
    sourceTrialFactId: input.sourceTrialFactId,
    method: input.draft.method,
    family: input.draft.family,
    parameters: input.draft.parameters,
    depth: input.draft.depth,
    lineage: input.draft.lineage,
    policyVersion: input.policyVersion,
  };
  assertProductDefinition(definition);
  if (
    definition.definitionId !==
    productDefinitionIdFor({
      version: definition.version,
      method: definition.method,
      family: definition.family,
      parameters: definition.parameters,
      depth: definition.depth,
      lineage: definition.lineage,
    })
  )
    throw new Error('invalid-product-definition:id-mismatch');
  return definition;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-product-definition:<detail>`. */
export function assertProductDefinition(definition: ProductDefinition): void {
  if (!isRecord(definition)) throw new Error('invalid-product-definition:shape');
  if (definition.version !== PRODUCT_DEFINITION_VERSION)
    throw new Error(`invalid-product-definition:version:${String(definition.version)}`);
  for (const [field, value] of [
    ['definition', definition.definitionId],
    ['name', definition.displayName],
    ['author', definition.authorId],
    ['trial', definition.sourceTrialFactId],
    ['policy', definition.policyVersion],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-product-definition:${field}`);
  if (typeof definition.description !== 'string')
    throw new Error('invalid-product-definition:description');
  if (!isTime(definition.createdAt)) throw new Error('invalid-product-definition:created-at');
  if (!isRecord(definition.method)) throw new Error('invalid-product-definition:method');
  try {
    assertMethodSpec(definition.method);
  } catch (error) {
    throw new Error(
      `invalid-product-definition:method:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (definition.family !== definition.method.family)
    throw new Error('invalid-product-definition:family-mismatch');
  if (!isRecord(definition.parameters)) throw new Error('invalid-product-definition:parameters');
  try {
    assertMethodParameters(definition.method, definition.parameters);
  } catch (error) {
    throw new Error(
      `invalid-product-definition:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!Number.isSafeInteger(definition.depth) || definition.depth < 1)
    throw new Error('invalid-product-definition:depth');
  if (!isRecord(definition.lineage)) throw new Error('invalid-product-definition:lineage');
  if (!Array.isArray(definition.lineage.parentDefinitionIds))
    throw new Error('invalid-product-definition:lineage:parents');
  const parents = new Set<string>();
  for (const parent of definition.lineage.parentDefinitionIds) {
    if (!isName(parent)) throw new Error('invalid-product-definition:lineage:parent');
    if (parents.has(parent))
      throw new Error(`invalid-product-definition:lineage:duplicate:${parent}`);
    if (parent === definition.definitionId)
      throw new Error('invalid-product-definition:lineage:self');
    parents.add(parent);
  }
}
