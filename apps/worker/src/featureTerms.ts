import {
  COLLECTIVE_ACTION_POLICY_VERSION,
  SOCIAL_MATTERS_POLICY_VERSION,
  TOWN_BULLETIN_POLICY_VERSION,
  TOWN_GOVERNANCE_POLICY_VERSION,
} from '@aivilization/content';
import {
  assertValidCollectiveActionPolicy,
  assertValidTownGovernancePolicy,
  type TownGovernancePolicy,
} from '@aivilization/society';
import type {
  FeatureKey,
  FeatureTerms,
  TownDefinition,
  WorldCommandPolicies,
} from '@aivilization/world';
import { lacksTerms } from './townDefinitionTerms';

/**
 * The policy version each feature's mechanism implements: code, never definition data. A town's
 * terms for a feature must name this version.
 */
const FEATURE_POLICY_VERSIONS = {
  townGovernance: TOWN_GOVERNANCE_POLICY_VERSION,
  townBulletin: TOWN_BULLETIN_POLICY_VERSION,
  socialMatters: SOCIAL_MATTERS_POLICY_VERSION,
  townCollectiveAction: COLLECTIVE_ACTION_POLICY_VERSION,
} as const satisfies Record<FeatureKey, string>;

/**
 * A feature's terms in the town's definition. Absent terms mean a town of this definition cannot
 * enable the feature (`town-definition-lacks-terms:features.<key>`); terms naming another version
 * than the code runs are refused (`town-definition-feature-version-unsupported:<key>:<version>`).
 */
export function requireFeatureTerms<K extends FeatureKey>(
  definition: Pick<TownDefinition, 'features'>,
  key: K,
): NonNullable<FeatureTerms[K]> {
  const terms: FeatureTerms[K] = definition.features[key];
  if (terms === undefined) return lacksTerms(`features.${key}`);
  if (terms.policyVersion !== FEATURE_POLICY_VERSIONS[key])
    throw new Error(`town-definition-feature-version-unsupported:${key}:${terms.policyVersion}`);
  return terms;
}

/** The bounds of the public authority's fiscal settings. */
export function townGovernancePolicy(definition: TownDefinition): TownGovernancePolicy {
  const d = requireFeatureTerms(definition, 'townGovernance');
  const policy: TownGovernancePolicy = {
    policyVersion: d.policyVersion,
    allowedBudgetServices: [...d.allowedBudgetServices],
    maximumAllocationPerCadence: d.maximumAllocationPerCadence,
    maximumTreasuryReserve: d.maximumTreasuryReserve,
    maximumSubsidyBalanceFloor: d.maximumSubsidyBalanceFloor,
    maximumSubsidyPerCadence: d.maximumSubsidyPerCadence,
    source: d.source,
  };
  assertValidTownGovernancePolicy(policy);
  return policy;
}

/** What a town where residents trade holds to besides: matters between people, petitions, notices. */
export function commercePolicies(
  definition: TownDefinition,
): Pick<WorldCommandPolicies, 'bulletin' | 'socialMatters' | 'collectiveAction'> {
  const bulletin = requireFeatureTerms(definition, 'townBulletin');
  const matters = requireFeatureTerms(definition, 'socialMatters');
  const petitions = requireFeatureTerms(definition, 'townCollectiveAction');
  const collectiveAction = {
    policyVersion: petitions.policyVersion,
    petitionSignatureThreshold: petitions.petitionSignatureThreshold,
    petitionExpiryMs: petitions.petitionExpiryMs,
  };
  assertValidCollectiveActionPolicy(collectiveAction);
  return {
    bulletin: {
      policyVersion: bulletin.policyVersion,
      highPriorityIntentionPriority: bulletin.highPriorityIntentionPriority,
      highPriorityReactionWindowMs: bulletin.highPriorityReactionWindowMs,
    },
    socialMatters: {
      policyVersion: matters.policyVersion,
      defaultExpiryMs: matters.defaultExpiryMs,
    },
    collectiveAction,
  };
}
