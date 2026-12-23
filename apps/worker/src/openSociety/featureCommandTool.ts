import { FIRM_DECISION } from './enterprise/firmDecision';
import { W3_FEATURE_OPERATIONS } from './w3OperationCatalog';
import { INDUSTRY_FEATURE_OPERATIONS } from './industryOperationCatalog';
import { SERVICE_FEATURE_OPERATIONS } from './serviceOperationCatalog';
import { INTER_TOWN_FEATURE_OPERATIONS } from './featureOperations/catalog';

export type FeatureOperation = {
  readonly name: string;
  /** The W1–W4 feature key (or commercial-freedom key) that enables this operation. */
  readonly feature: string;
  readonly description: string;
  /** The payload fields, as a resident writes them (W2b operations; absent: see the mechanism). */
  readonly payload?: string;
};

const w2bOperation = (
  name: string,
  feature: string,
  description: string,
  payload: string,
): FeatureOperation => ({ name, feature, description, payload });

/**
 * Every operation the shared entry knows, with the mechanism that enables it. The runtime uses
 * this both for dispatch and for the per-town `features.operations` context the resident CLI
 * reads, so a town sees exactly what it enabled and a v0 town sees nothing.
 */
export const FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  { name: 'couple.marry', feature: 'life-course-v2', description: 'Become a couple.' },
  { name: 'couple.child', feature: 'life-course-v2', description: 'Have a child together.' },
  { name: 'couple.part', feature: 'life-course-v2', description: 'End being a couple.' },
  {
    name: 'utility.connect',
    feature: 'utility-network-v1',
    description: 'Open or read a utility network connection.',
  },
  {
    name: FIRM_DECISION,
    feature: 'shared-firms-v1',
    description: 'What the holders of a firm decide together, or its one holder alone.',
  },
  w2bOperation(
    'market.stall',
    'market-calendar-v1',
    'Take a temporary stall at a market place on a market day; the stall fee goes to the town treasury and the pass lasts until the next town midnight.',
    '{"placeId"?: text}',
  ),
  w2bOperation(
    'contacts.exchange',
    'contact-book-v1',
    'Give the person in front of you your contact; they give theirs by their own call. With noticeId instead: take down the contact a notice where you are gives.',
    '{"otherId": text} | {"noticeId": text}',
  ),
  w2bOperation(
    'notice.post',
    'place-notices-v1',
    'Post a notice at the place you are in; only people present can read it.',
    '{"body": text, "durationHours"?: number, "withContact"?: true}',
  ),
  w2bOperation(
    'notice.withdraw',
    'place-notices-v1',
    'Withdraw a notice at a place you control (or your own at a place nobody controls).',
    '{"noticeId": text}',
  ),
  // W3 (W3.F): the three block tables, listed only where the manifest enabled their keys.
  ...W3_FEATURE_OPERATIONS,
  ...INDUSTRY_FEATURE_OPERATIONS,
  ...SERVICE_FEATURE_OPERATIONS,
  // W5 (Wave 0 seam): the 13 domain-registry names, listed only where the manifest enabled their keys.
  ...INTER_TOWN_FEATURE_OPERATIONS,
];

/** The operations a manifest's enabled W1/W2a keys expose, in registry order. */
export function enabledFeatureOperations(enabled: readonly string[]): readonly FeatureOperation[] {
  const set = new Set(enabled);
  return FEATURE_OPERATIONS.filter((operation) => set.has(operation.feature));
}

import { W2B_INFORMATION_CLAUSE_KEYS, type TownDefinition } from '@aivilization/world';

type FeatureKeySource = {
  readonly townDefinition?: TownDefinition | undefined;
  readonly policy?: {
    readonly bankDistribution?: unknown;
    readonly scaleEngine?: unknown;
    readonly body?: { readonly inputTolerance?: unknown } | object | undefined;
    readonly appointments?: unknown;
  };
};

/** Feature keys derived directly from a town's structured definition (no stored flag arrays). */
export function manifestEnabledFeatures(manifest: FeatureKeySource): readonly string[] {
  const def = manifest.townDefinition;
  // Every town has firms, and whoever holds them decides for them.
  const keys: string[] = ['shared-firms-v1'];
  if (def?.w1 !== undefined) {
    keys.push(
      'production-process',
      'premises-capacity-v2',
      'land-tenure-v1',
      'outside-port',
      'sector-tax',
    );
    if (def.w1.openingBalanceSheet !== undefined)
      keys.push('enterprise-pnl-v1', 'household-ledger-v1');
  }
  if (def?.w2 !== undefined) {
    keys.push(
      'charter-kernel-v1',
      'built-stock-v1',
      'life-course-v2',
      'visitors-v1',
      'utility-network-v1',
      'waste-stock-v1',
      'environment-field-v1',
      'interrupt-filter-v1',
    );
  }
  const w2b = def?.w2b;
  if (w2b !== undefined) {
    if (w2b.statistics !== undefined) keys.push('public-statistics-v1');
    if (w2b.hazard !== undefined) keys.push('hazard-physics-v1');
    if (w2b.loss !== undefined) keys.push('loss-facts-v1');
    if (w2b.insurance !== undefined) keys.push('outside-insurance-v1');
    if (w2b.regeneratingStock !== undefined && w2b.naturalStock !== undefined)
      keys.push('regenerating-stock-v1');
    if (w2b.meteredAccess !== undefined) keys.push('metered-access-v1');
    for (const key of W2B_INFORMATION_CLAUSE_KEYS)
      if (w2b.information?.[key] !== undefined) keys.push(key);
    if (w2b.commerce?.customVenue !== undefined) keys.push('custom-venue-v1');
    if (w2b.commerce?.bundles !== undefined) keys.push('bundles-v1');
  }
  const w3 = def?.w3;
  if (w3 !== undefined) {
    if (w3.custody !== undefined) keys.push('court-custody-v1');
    if (w3.insolvency !== undefined) keys.push('insolvency-procedure-v2');
    if (w3.claims !== undefined) keys.push('transferable-claims-v1');
    if (w3.permits !== undefined) keys.push('development-permit-v1');
    if (w3.property !== undefined) keys.push('property-transfer-v1');
    if (w3.districts !== undefined) keys.push('functional-districts-v1');
    if (w3.transit !== undefined) keys.push('cross-district-transit-v1');
    if (w3.diffusion !== undefined) keys.push('field-diffusion-v1');
    if (w3.outsideCandidates !== undefined) keys.push('outside-candidates-v1');
    if (Object.keys(w3).length > 0) keys.push('live-cadences-v1');
  }
  const civ = def?.civ;
  if (civ?.trade?.federation !== undefined) keys.push('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined) keys.push('inter-town-trade-v2');
  if (civ?.migration?.migration !== undefined) keys.push('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) keys.push('town-gazette-v1');
  if (manifest.policy?.bankDistribution !== undefined) keys.push('bank-capital-distribution-v1');
  if (manifest.policy?.scaleEngine !== undefined) keys.push('scale-engine-v3');
  if (def?.gen2 !== undefined) {
    const gen2 = def.gen2;
    if (gen2.agreements !== undefined) keys.push('agreements-v1');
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
    if (gen2.experienceGraph !== undefined) keys.push('resident-experience-graph');
    if (gen2.spontaneousRecall !== undefined) keys.push('resident-spontaneous-recall');
    if (gen2.perception !== undefined) keys.push('resident-perception-v1');
    if (gen2.scheduling !== undefined) keys.push('wake-window-v1', 'life-scheduler-v1');
    if (gen2.temperament !== undefined) keys.push('resident-temperament-v1');
    if (gen2.intentions !== undefined) keys.push('resident-intentions-v1');
    if (gen2.governance !== undefined) keys.push('town-voice-v1');
    if (gen2.activities !== undefined) keys.push('gathering-v1');
    keys.push('human-units-v1');
  }
  if (def?.industry !== undefined) {
    keys.push(
      'use-space-v1',
      'transformation-laws-v1',
      'product-registry-v1',
      'factory-lines-v1',
      'demand-calls-v1',
      'service-orders-v1',
    );
  }
  return keys;
}
