/**
 * Single source of truth for wave/gen2 feature keys derived directly from a town's definition and
 * founding-time policy (`manifest.townDefinition` + `manifest.policy`). No redundant
 * `enabled*Features` arrays are stored on `OpenSocietyManifest`.
 */
import { W2B_INFORMATION_CLAUSE_KEYS, type TownDefinition } from '@aivilization/world';

export type ManifestFeatureSource = {
  readonly townDefinition?: TownDefinition | undefined;
  readonly policy?: {
    readonly bankDistribution?: unknown;
    readonly scaleEngine?: unknown;
    readonly body?: { readonly inputTolerance?: unknown } | object | undefined;
    readonly appointments?: unknown;
    readonly temperament?: unknown;
    readonly intentions?: unknown;
  };
};

export function enabledW1FeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const w1 = definition?.w1;
  if (w1 === undefined) return [];
  const keys: string[] = [
    'production-process-v2',
    'premises-capacity-v2',
    'land-tenure-v1',
    'outside-port-v3',
    'sector-tax-v1',
  ];
  if (w1.openingBalanceSheet !== undefined) keys.push('enterprise-pnl-v1', 'household-ledger-v1');
  return keys;
}

export function enabledW2aFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const w2 = definition?.w2;
  if (w2 === undefined) return [];
  return [
    'charter-kernel-v1',
    'built-stock-v1',
    'life-course-v2',
    'partnership-v1',
    'visitors-v1',
    'utility-network-v1',
    'waste-stock-v1',
    'environment-field-v1',
    'sector-tax-v2',
    'interrupt-filter-v1',
  ];
}

export function enabledW2bFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const w2b = definition?.w2b;
  if (w2b === undefined) return [];
  const keys: string[] = [];
  if (w2b.statistics !== undefined) keys.push('public-statistics-v1');
  if (w2b.hazard !== undefined) keys.push('hazard-physics-v1');
  if (w2b.loss !== undefined) keys.push('loss-facts-v1');
  if (w2b.insurance !== undefined) keys.push('outside-insurance-v1');
  if (w2b.knowledgeTransfer !== undefined) keys.push('knowledge-transfer-v1');
  if (w2b.regeneratingStock !== undefined && w2b.naturalStock !== undefined)
    keys.push('regenerating-stock-v1');
  if (w2b.meteredAccess !== undefined) keys.push('metered-access-v1');
  for (const key of W2B_INFORMATION_CLAUSE_KEYS)
    if (w2b.information?.[key] !== undefined) keys.push(key);
  if (w2b.commerce?.customVenue !== undefined) keys.push('custom-venue-v1');
  if (w2b.commerce?.bundles !== undefined) keys.push('bundles-v1');
  return keys;
}

export function enabledW3FeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const w3 = definition?.w3;
  if (w3 === undefined) return [];
  const keys: string[] = [];
  if (w3.custody !== undefined) keys.push('court-custody-v1');
  if (w3.insolvency !== undefined) keys.push('insolvency-procedure-v2');
  if (w3.claims !== undefined) keys.push('transferable-claims-v1');
  if (w3.permits !== undefined) keys.push('development-permit-v1');
  if (w3.property !== undefined) keys.push('property-transfer-v1');
  if (w3.districts !== undefined) keys.push('functional-districts-v1');
  if (w3.transit !== undefined) keys.push('cross-district-transit-v1');
  if (w3.diffusion !== undefined) keys.push('field-diffusion-v1');
  if (w3.carriage !== undefined) keys.push('private-carriage-v1');
  if (w3.migrantLabor !== undefined) keys.push('migrant-labor-v1');
  if (w3.naturalization !== undefined) keys.push('naturalization-v1');
  if (Object.keys(w3).length > 0) keys.push('live-cadences-v1');
  return keys;
}

export function enabledW4FeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const w4 = definition?.w4;
  if (w4 === undefined) return [];
  const keys: string[] = [];
  if (w4.banking !== undefined)
    keys.push(
      'local-commercial-bank-v1',
      'bank-liquidity-v1',
      'deposit-insurance-v1',
      'bank-resolution-v1',
    );
  if (w4.metro !== undefined)
    keys.push(
      'tax-collection-v1',
      'tiered-public-services-v1',
      'multi-branch-enterprise-v1',
      'district-administration-v1',
    );
  if (w4.brain !== undefined) keys.push('heterogeneous-brain-v1', 'scale-engine-v2');
  return keys;
}

export function enabledW5FeaturesOfSource(input: {
  readonly definition?: Pick<TownDefinition, 'civ'> | undefined;
  readonly policy?:
    | {
        readonly bankDistribution?: unknown;
        readonly scaleEngine?: unknown;
        readonly body?: { readonly inputTolerance?: unknown } | object | undefined;
      }
    | undefined;
}): readonly string[] {
  const keys: string[] = [];
  const civ = input.definition?.civ;
  if (civ?.trade?.federation !== undefined) keys.push('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined) keys.push('inter-town-trade-v2');
  if (civ?.migration?.migration !== undefined) keys.push('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) keys.push('town-gazette-v1');
  if (input.policy?.bankDistribution !== undefined) keys.push('bank-capital-distribution-v1');
  if (input.policy?.scaleEngine !== undefined) keys.push('scale-engine-v3');
  if (
    input.policy?.body !== undefined &&
    'inputTolerance' in input.policy.body &&
    input.policy.body.inputTolerance !== undefined
  )
    keys.push('body-input-v2');
  return keys;
}

export function enabledG2FeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const gen2 = definition?.gen2;
  if (gen2 === undefined) return [];
  const keys: string[] = [];
  if (gen2.agreements !== undefined) keys.push('agreements-v1');
  if (gen2.recurringPayments !== undefined) keys.push('recurring-payments-v1');
  if (gen2.marketCalendar !== undefined) keys.push('market-calendar-v1');
  if (gen2.townRules !== undefined) keys.push('town-rules-v1');
  if (gen2.habits !== undefined) keys.push('habit-v3');
  if (gen2.overhearing !== undefined) keys.push('overhearing-v1');
  if (gen2.stakesFeed !== undefined) keys.push('stakes-feed-v1');
  if (gen2.opening !== undefined) keys.push('opening-circumstances-v1');
  if (gen2.stakes !== undefined) keys.push('stakes-v1');
  if (gen2.mood !== undefined) keys.push('resident-mood-v3');
  if (gen2.childhood !== undefined) keys.push('childhood-v1');
  if (gen2.aging !== undefined) keys.push('life-course-aging-v2');
  if (gen2.memory !== undefined) keys.push('resident-memory-v2');
  if (gen2.associativeRecall !== undefined) keys.push('resident-associative-recall');
  if (gen2.experienceGraph !== undefined) keys.push('resident-experience-graph');
  if (gen2.spontaneousRecall !== undefined) keys.push('resident-spontaneous-recall');
  if (gen2.perception !== undefined) keys.push('resident-perception-v1');
  if (gen2.scheduling !== undefined) keys.push('wake-window-v1', 'life-scheduler-v1');
  if (gen2.temperament !== undefined) keys.push('resident-temperament-v1');
  if (gen2.intentions !== undefined) keys.push('resident-intentions-v1');
  if (gen2.governance !== undefined) keys.push('town-voice-v1');
  if (gen2.activities !== undefined) keys.push('gathering-v1');
  keys.push('human-units-v1');
  return keys;
}

export function enabledIndustryFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const ind = definition?.industry;
  if (ind === undefined) return [];
  return [
    'use-space-v1',
    'transformation-laws-v1',
    'product-registry-v1',
    'factory-lines-v1',
    'demand-calls-v1',
    'service-orders-v1',
  ];
}

export const enabledW1FeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW1FeaturesOfDefinition(manifest.townDefinition);
export const enabledW2aFeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW2aFeaturesOfDefinition(manifest.townDefinition);
export const enabledW2bFeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW2bFeaturesOfDefinition(manifest.townDefinition);
export const enabledW3FeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW3FeaturesOfDefinition(manifest.townDefinition);
export const enabledW4FeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW4FeaturesOfDefinition(manifest.townDefinition);
export const enabledW5FeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledW5FeaturesOfSource({ definition: manifest.townDefinition, policy: manifest.policy });
export const enabledG2FeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledG2FeaturesOfDefinition(manifest.townDefinition);
export const enabledIndustryFeaturesOf = (manifest: ManifestFeatureSource): readonly string[] =>
  enabledIndustryFeaturesOfDefinition(manifest.townDefinition);

export function allEnabledFeaturesOf(manifest: ManifestFeatureSource): readonly string[] {
  return [
    ...enabledW1FeaturesOf(manifest),
    ...enabledW2aFeaturesOf(manifest),
    ...enabledW2bFeaturesOf(manifest),
    ...enabledW3FeaturesOf(manifest),
    ...enabledW4FeaturesOf(manifest),
    ...enabledW5FeaturesOf(manifest),
    ...enabledG2FeaturesOf(manifest),
    ...enabledIndustryFeaturesOf(manifest),
    ...(manifest.policy?.appointments === undefined ? [] : ['appointments-v1']),
  ];
}
