/**
 * `product-definition-v1`: a resident's successful trial becomes a versioned, content-addressed
 * product definition. The display name and description are labels only; the frozen method snapshot
 * and chosen parameters are the physics. Later steps write the trial/registration decisions; S0
 * freezes the record and its structural validation.
 */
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
