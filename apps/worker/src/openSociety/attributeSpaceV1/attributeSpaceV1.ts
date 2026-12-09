/**
 * `attribute-space-v1` / `definition-audit-v3` wiring (W2a Track K).
 *
 * The feature is one strategy key, one definition directory (`w2.*`) and one registration row
 * (AGENTS.md §6). This module supplies the worker-side entry points and the removal drill: when the
 * switch is off, a commodity normalizes to the legacy attribute-free point (the *same* value as a
 * definition that never declared the space), the catalog fragment stays empty, and no producer runs.
 */
import type { HedonicPricing, NamedPoint } from '@aivilization/economy';
import type { AttributeAuditV3Report } from '@aivilization/world';
import { auditAttributeSpaceV3 } from '@aivilization/world';
import { featureRegistration, type FeatureRegistration } from '../featureRegistry';
import {
  enabledFeatureCatalogFragments,
  type FeatureCatalogFragment,
} from '../featureCatalogFragments';
import { normalizeNamedPoint, type AttributeSpaceTerms } from '@aivilization/economy';
import {
  countyV2AttributeAuditInput,
  countyV2AttributeDefinition,
  type CountyV2AttributeDefinition,
} from './countyV2AttributeDefinition';

export const ATTRIBUTE_SPACE_V1_FEATURE = 'attribute-space-v1' as const;
export const DEFINITION_AUDIT_V3_FEATURE = 'definition-audit-v3' as const;

/** True only when the town explicitly enabled the key. Every W2a row is off by default. */
export function attributeSpaceV1Enabled(enabled: readonly string[]): boolean {
  return enabled.includes(ATTRIBUTE_SPACE_V1_FEATURE);
}

/** The registry row, so a removal drill can compare the key, policy and dependencies. */
export function attributeSpaceV1Registration(): FeatureRegistration {
  return featureRegistration(ATTRIBUTE_SPACE_V1_FEATURE);
}

/** The catalog fragment a town adds; Wave 0 reserved it empty and Track K adds no tool. */
export function attributeSpaceV1Fragment(): FeatureCatalogFragment | undefined {
  return enabledFeatureCatalogFragments([ATTRIBUTE_SPACE_V1_FEATURE])[0];
}

/**
 * Normalize a commodity for a town. With the switch off this returns `undefined`, which is the
 * legacy "plain named point, no attribute consequences" value; with it on it reads the definition's
 * point and clamps it to its bounds.
 */
export function normalizeCommodityForFeature(input: {
  readonly enabled: boolean;
  readonly terms: AttributeSpaceTerms | undefined;
  readonly commodity: string;
}): NamedPoint | undefined {
  if (!input.enabled) return undefined;
  return normalizeNamedPoint(input.terms, input.commodity);
}

/** Run the v3 proof on the golden definition (used by the test and the init gate). */
export function auditGoldenDefinitionV3(
  definition: CountyV2AttributeDefinition = countyV2AttributeDefinition(),
): AttributeAuditV3Report {
  return auditAttributeSpaceV3(countyV2AttributeAuditInput(definition));
}

/** Re-export the definition and pricing types a caller needs to assemble the audit. */
export type { CountyV2AttributeDefinition, AttributeSpaceTerms, HedonicPricing };
