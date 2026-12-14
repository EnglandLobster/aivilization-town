/**
 * `attribute-space-v2` / `use-space-v1`: the shared language of what a thing can do and how much.
 *
 * Industry S0 freezes the contract only. This module defines the bounded coarse dimensions, the
 * points/product profiles, and the `Requirement` value object that needs, recipe inputs, building
 * requirements and demand calls all read. No content catalog, reducer or menu is wired here.
 *
 * A dimension is `extensive` (mass, energy: conserved when streams are combined) or `intensive`
 * (bounded quality: composed only by a bounded mixing law). The dimension catalog is definition
 * data; runtime models and residents cannot add dimensions.
 */
export const ATTRIBUTE_SPACE_V2_VERSION = 'attribute-space-v2' as const;
export type AttributeSpaceV2Version = typeof ATTRIBUTE_SPACE_V2_VERSION;

export const USE_DIMENSION_KINDS = ['extensive', 'intensive'] as const;
export type UseDimensionKind = (typeof USE_DIMENSION_KINDS)[number];

/** What a dimension is for: conserved material, a use/quality scalar, or a tool capability. */
export const USE_DIMENSION_CATEGORIES = ['material', 'use', 'capability'] as const;
export type UseDimensionCategory = (typeof USE_DIMENSION_CATEGORIES)[number];

export type UseDimension = {
  readonly id: string;
  readonly kind: UseDimensionKind;
  readonly category: UseDimensionCategory;
  readonly min: number;
  readonly max: number;
  /** A short unit a resident may read beside the value; definition data, never a good name. */
  readonly unit?: string;
};

/** One seed product definition as a point in the use space. */
export type UsePoint = {
  readonly definitionId: string;
  readonly coordinates: Readonly<Record<string, number>>;
};

export type UseSpaceTerms = {
  readonly version: typeof ATTRIBUTE_SPACE_V2_VERSION;
  readonly dimensions: readonly UseDimension[];
  readonly points: readonly UsePoint[];
};

/** One bounded range on a dimension. All constraints in a requirement must hold at once. */
export type RequirementConstraint = {
  readonly dimensionId: string;
  readonly min: number;
  readonly max?: number;
};

/**
 * A requirement is what a consumer, a method input slot, a construction spec or a demand call asks
 * for. `preferredDefinitionId` pins a seed/legacy definition when migration needs the exact old
 * good; it is an extra restriction, never a way to skip the attribute constraints.
 */
export type Requirement = {
  readonly quantity: number;
  readonly constraints: readonly RequirementConstraint[];
  readonly preferredDefinitionId?: string;
};

/** A physical batch as matching sees it: actual coordinates produced by the law, not a promise. */
export type BatchProfile = {
  readonly batchId: string;
  readonly definitionId: string;
  readonly ownerId: string;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
  /** 1 for a seed-goods batch; each conversion adds one over its deepest input. */
  readonly provenanceDepth: number;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isRecordObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isUnknownArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);

const isArray = (value: unknown): boolean => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isPositive = (value: unknown): value is number => isFinite(value) && value > 0;

/** Throws `invalid-use-dimension:<detail>`. */
export function assertUseDimension(dimension: UseDimension): void {
  if (!isRecord(dimension)) throw new Error('invalid-use-dimension:shape');
  if (!isName(dimension.id)) throw new Error('invalid-use-dimension:id');
  if (!(USE_DIMENSION_KINDS as readonly unknown[]).includes(dimension.kind))
    throw new Error(`invalid-use-dimension:kind:${String(dimension.kind)}`);
  if (!(USE_DIMENSION_CATEGORIES as readonly unknown[]).includes(dimension.category))
    throw new Error(`invalid-use-dimension:category:${String(dimension.category)}`);
  if (!isFinite(dimension.min) || !isFinite(dimension.max) || dimension.max <= dimension.min)
    throw new Error(`invalid-use-dimension:bounds:${dimension.id}`);
  if (dimension.unit !== undefined && !isName(dimension.unit))
    throw new Error(`invalid-use-dimension:unit:${dimension.id}`);
}

/** Throws `invalid-use-point:<detail>`. */
export function assertUsePoint(point: UsePoint, dimensions?: readonly UseDimension[]): void {
  if (!isRecord(point)) throw new Error('invalid-use-point:shape');
  if (!isName(point.definitionId)) throw new Error('invalid-use-point:definition');
  if (!isRecord(point.coordinates)) throw new Error('invalid-use-point:coordinates');
  const entries = Object.entries(point.coordinates);
  if (entries.length === 0) throw new Error(`invalid-use-point:empty:${point.definitionId}`);
  const byId = new Map((dimensions ?? []).map((dimension) => [dimension.id, dimension]));
  for (const [dimensionId, value] of entries) {
    if (!isName(dimensionId)) throw new Error(`invalid-use-point:dimension:${point.definitionId}`);
    if (!isFinite(value))
      throw new Error(`invalid-use-point:value:${point.definitionId}:${dimensionId}`);
    const declared = byId.get(dimensionId);
    if (declared === undefined) {
      if ((dimensions?.length ?? 0) > 0)
        throw new Error(`invalid-use-point:unknown-dimension:${point.definitionId}:${dimensionId}`);
      continue;
    }
    if (value < declared.min || value > declared.max)
      throw new Error(`invalid-use-point:out-of-bounds:${point.definitionId}:${dimensionId}`);
  }
}

/** Throws `invalid-use-space:<detail>`. */
export function assertUseSpaceTerms(terms: UseSpaceTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-use-space:shape');
  if (terms.version !== ATTRIBUTE_SPACE_V2_VERSION)
    throw new Error(`invalid-use-space:version:${String(terms.version)}`);
  if (!isArray(terms.dimensions) || terms.dimensions.length === 0)
    throw new Error('invalid-use-space:dimensions');
  const dimensions = new Map<string, UseDimension>();
  for (const dimension of terms.dimensions) {
    assertUseDimension(dimension);
    if (dimensions.has(dimension.id))
      throw new Error(`invalid-use-space:duplicate-dimension:${dimension.id}`);
    dimensions.set(dimension.id, dimension);
  }
  if (!isArray(terms.points)) throw new Error('invalid-use-space:points');
  const points = new Set<string>();
  for (const point of terms.points) {
    assertUsePoint(point, terms.dimensions);
    if (points.has(point.definitionId))
      throw new Error(`invalid-use-space:duplicate-point:${point.definitionId}`);
    points.add(point.definitionId);
  }
}

/** Throws `invalid-requirement:<detail>`. */
export function assertRequirement(requirement: unknown): asserts requirement is Requirement {
  if (!isRecordObject(requirement)) throw new Error('invalid-requirement:shape');
  if (!isPositive(requirement.quantity)) throw new Error('invalid-requirement:quantity');
  if (!isUnknownArray(requirement.constraints)) throw new Error('invalid-requirement:constraints');
  if (requirement.preferredDefinitionId !== undefined && !isName(requirement.preferredDefinitionId))
    throw new Error('invalid-requirement:preferred-definition');
  if (requirement.constraints.length === 0 && requirement.preferredDefinitionId === undefined)
    throw new Error('invalid-requirement:empty');
  const seen = new Set<string>();
  for (const constraint of requirement.constraints) {
    if (!isRecordObject(constraint)) throw new Error('invalid-requirement:constraint');
    if (!isName(constraint.dimensionId)) throw new Error('invalid-requirement:dimension');
    if (seen.has(constraint.dimensionId))
      throw new Error(`invalid-requirement:duplicate-dimension:${constraint.dimensionId}`);
    seen.add(constraint.dimensionId);
    const min = constraint.min;
    const max = constraint.max;
    if (!isFinite(min)) throw new Error('invalid-requirement:min');
    if (max !== undefined && !isFinite(max)) throw new Error('invalid-requirement:max');
    if (max !== undefined && max < min)
      throw new Error(`invalid-requirement:range:${constraint.dimensionId}`);
  }
}

/** Throws `invalid-batch-profile:<detail>`. */
export function assertBatchProfile(batch: BatchProfile): void {
  if (!isRecord(batch)) throw new Error('invalid-batch-profile:shape');
  for (const [field, value] of [
    ['batch', batch.batchId],
    ['definition', batch.definitionId],
    ['owner', batch.ownerId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-batch-profile:${field}`);
  if (!isPositive(batch.quantity)) throw new Error('invalid-batch-profile:quantity');
  if (!Number.isSafeInteger(batch.provenanceDepth) || batch.provenanceDepth < 1)
    throw new Error('invalid-batch-profile:provenance-depth');
  if (!isRecord(batch.coordinates)) throw new Error('invalid-batch-profile:coordinates');
  for (const [dimensionId, value] of Object.entries(batch.coordinates)) {
    if (!isName(dimensionId)) throw new Error('invalid-batch-profile:dimension');
    if (!isFinite(value)) throw new Error(`invalid-batch-profile:value:${dimensionId}`);
  }
}

/** Why a batch fails a requirement, one stable code per failed part; empty when it matches. */
export function unmetRequirementReasons(
  requirement: Requirement,
  batch: BatchProfile,
): readonly string[] {
  const reasons: string[] = [];
  if (
    requirement.preferredDefinitionId !== undefined &&
    batch.definitionId !== requirement.preferredDefinitionId
  )
    reasons.push(`definition:${requirement.preferredDefinitionId}`);
  for (const constraint of requirement.constraints) {
    const value = batch.coordinates[constraint.dimensionId];
    const below = constraint.min !== undefined && (value === undefined || value < constraint.min);
    const above = constraint.max !== undefined && (value === undefined || value > constraint.max);
    if (value === undefined || below || above) reasons.push(`dimension:${constraint.dimensionId}`);
  }
  return reasons;
}

/** True when a definition id with the given coordinates satisfies every constraint. */
export function coordinatesMeetRequirement(
  requirement: Requirement,
  definitionId: string,
  coordinates: Readonly<Record<string, number>>,
): boolean {
  if (
    requirement.preferredDefinitionId !== undefined &&
    definitionId !== requirement.preferredDefinitionId
  )
    return false;
  return requirement.constraints.every((constraint) => {
    const value = coordinates[constraint.dimensionId];
    if (value === undefined) return false;
    if (value < constraint.min) return false;
    if (constraint.max !== undefined && value > constraint.max) return false;
    return true;
  });
}

/** True when a batch's actual profile satisfies every constraint of the requirement. */
export function matchesRequirement(requirement: Requirement, batch: BatchProfile): boolean {
  return unmetRequirementReasons(requirement, batch).length === 0;
}

/** A stable alias for callers that prefer a verb about the requirement. */
export function requirementMeets(requirement: Requirement, batch: BatchProfile): boolean {
  return matchesRequirement(requirement, batch);
}

export type RequirementCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reasons: readonly string[] };

/** Pure check used by adapters before they select or consume a batch. */
export function checkRequirement(requirement: Requirement, batch: BatchProfile): RequirementCheck {
  const reasons = unmetRequirementReasons(requirement, batch);
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}
