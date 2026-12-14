/**
 * `product-registry-v1`: content-addressed, versioned product definitions and their holdings.
 *
 * Identity is the physics only (`pd:<contentHash>`); the display name and description are mutable
 * labels kept beside the record and never enter the id. The same physics can be registered once;
 * a duplicate attempt is a committed refusal with a stable reason. New physics is a new
 * definition id (or a new version), while old definitions stay frozen for replay.
 */
import {
  PRODUCT_DEFINITION_VERSION,
  assertProductDefinition,
  productDefinitionIdFor,
  type ProductDefinition,
} from './productDefinition';

export const PRODUCT_REGISTRY_VERSION = 'product-registry-v1' as const;
export type ProductRegistryVersion = typeof PRODUCT_REGISTRY_VERSION;

export type ProductDefinitionRecord = {
  readonly version: typeof PRODUCT_DEFINITION_VERSION;
  readonly definitionId: string;
  /** The frozen definition content. Its labels are the registration-time labels. */
  readonly definition: ProductDefinition;
  /** Current labels; changing them never changes the id or the physics. */
  readonly displayName: string;
  readonly description: string;
  readonly registrantId: string;
  readonly registeredAt: number;
  readonly labelUpdatedAt?: number;
  readonly labelUpdatedBy?: string;
};

export type ProductHoldingRecord = {
  readonly holderId: string;
  readonly definitionId: string;
  readonly acquiredVia: 'registration' | 'transfer' | 'grant';
  readonly acquiredAt: number;
  readonly sourceFactId: string;
};

export type ProductRegistrationRefusal = {
  readonly definitionId: string;
  readonly registrantId: string;
  readonly reason: string;
  readonly at: number;
};

export type ProductRegistryState = {
  readonly definitions: Readonly<Record<string, ProductDefinitionRecord>>;
  readonly holdings: Readonly<Record<string, ProductHoldingRecord>>;
  readonly refusals: Readonly<Record<string, ProductRegistrationRefusal>>;
};

export const emptyProductRegistry = (): ProductRegistryState => ({
  definitions: {},
  holdings: {},
  refusals: {},
});

export const productHoldingKey = (holderId: string, definitionId: string): string =>
  `${holderId}/${definitionId}`;

export function productDefinitionRecordOf(
  state: ProductRegistryState,
  definitionId: string,
): ProductDefinitionRecord | undefined {
  return state.definitions[definitionId];
}

export function holdsProductDefinition(
  state: ProductRegistryState,
  holderId: string,
  definitionId: string,
): boolean {
  const record = state.definitions[definitionId];
  if (record === undefined) return false;
  return (
    record.registrantId === holderId ||
    state.holdings[productHoldingKey(holderId, definitionId)] !== undefined
  );
}

export type ProductAuditResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export type ProductRegistrationRequest = {
  readonly definition: ProductDefinition;
  readonly registrantId: string;
  readonly registeredAt: number;
  readonly audit: ProductAuditResult;
};

export type ProductRegistrationDecision =
  | { readonly status: 'registered'; readonly record: ProductDefinitionRecord }
  | {
      readonly status: 'audit-refused';
      readonly definitionId: string;
      readonly reason: string;
    }
  | { readonly status: 'duplicate'; readonly definitionId: string }
  | { readonly status: 'refused'; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

export function decideProductRegistration(
  state: ProductRegistryState,
  request: ProductRegistrationRequest,
): ProductRegistrationDecision {
  const definition = request.definition;
  try {
    assertProductDefinition(definition);
  } catch (error) {
    return {
      status: 'refused',
      reason: error instanceof Error ? error.message : 'product:invalid-definition',
    };
  }
  if (!isName(request.registrantId)) return { status: 'refused', reason: 'product:registrant' };
  if (definition.authorId !== request.registrantId)
    return { status: 'refused', reason: 'product:not-author' };
  const expectedId = productDefinitionIdFor({
    version: definition.version,
    method: definition.method,
    family: definition.family,
    parameters: definition.parameters,
    depth: definition.depth,
    lineage: definition.lineage,
  });
  if (definition.definitionId !== expectedId)
    return { status: 'refused', reason: 'product:id-mismatch' };
  if (state.definitions[definition.definitionId] !== undefined)
    return { status: 'duplicate', definitionId: definition.definitionId };
  if (!request.audit.ok)
    return {
      status: 'audit-refused',
      definitionId: definition.definitionId,
      reason: request.audit.reason,
    };
  const record: ProductDefinitionRecord = {
    version: PRODUCT_DEFINITION_VERSION,
    definitionId: definition.definitionId,
    definition,
    displayName: definition.displayName,
    description: definition.description,
    registrantId: request.registrantId,
    registeredAt: request.registeredAt,
  };
  return { status: 'registered', record };
}

export function withRegisteredProduct(
  state: ProductRegistryState,
  record: ProductDefinitionRecord,
): ProductRegistryState {
  assertProductDefinition(record.definition);
  if (state.definitions[record.definitionId] !== undefined)
    throw new Error(`product-duplicate:${record.definitionId}`);
  return {
    definitions: { ...state.definitions, [record.definitionId]: record },
    holdings: {
      ...state.holdings,
      [productHoldingKey(record.registrantId, record.definitionId)]: {
        holderId: record.registrantId,
        definitionId: record.definitionId,
        acquiredVia: 'registration',
        acquiredAt: record.registeredAt,
        sourceFactId: record.registeredAt.toString(),
      },
    },
    refusals: state.refusals,
  };
}

export function withProductHolding(
  state: ProductRegistryState,
  holding: ProductHoldingRecord,
): ProductRegistryState {
  if (state.definitions[holding.definitionId] === undefined)
    throw new Error(`product-holding-unknown:${holding.definitionId}`);
  const key = productHoldingKey(holding.holderId, holding.definitionId);
  if (state.holdings[key] !== undefined) return state;
  return { ...state, holdings: { ...state.holdings, [key]: holding } };
}

export function withProductRefusal(
  state: ProductRegistryState,
  refusal: ProductRegistrationRefusal,
): ProductRegistryState {
  const key = `${refusal.registrantId}/${refusal.definitionId}/${refusal.at}`;
  if (state.refusals[key] !== undefined) return state;
  return { ...state, refusals: { ...state.refusals, [key]: refusal } };
}

export function withProductLabel(
  state: ProductRegistryState,
  input: {
    readonly definitionId: string;
    readonly displayName: string;
    readonly description?: string;
    readonly by: string;
    readonly at: number;
  },
): ProductRegistryState {
  const record = state.definitions[input.definitionId];
  if (record === undefined) throw new Error(`product-label-unknown:${input.definitionId}`);
  return {
    ...state,
    definitions: {
      ...state.definitions,
      [input.definitionId]: {
        ...record,
        displayName: input.displayName,
        description: input.description ?? record.description,
        labelUpdatedAt: input.at,
        labelUpdatedBy: input.by,
      },
    },
  };
}
