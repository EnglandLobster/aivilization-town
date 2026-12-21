import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  COLLECTIVE_ACTION_POLICY_VERSION,
  SOCIAL_MATTERS_POLICY_VERSION,
  TOWN_BULLETIN_POLICY_VERSION,
  TOWN_CALENDAR_POLICY_VERSION,
  TOWN_CONDITIONS_POLICY_VERSION,
  TOWN_CONFLICT_POLICY_VERSION,
  TOWN_CONSTRUCTION_POLICY_VERSION,
  TOWN_DISCOURSE_POLICY_VERSION,
  TOWN_GOVERNANCE_POLICY_VERSION,
  TOWN_LIFECYCLE_POLICY_VERSION,
  TOWN_MIGRATION_POLICY_VERSION,
  TOWN_SERVICE_QUALITY_POLICY_VERSION,
  TOWN_WEATHER_POLICY_VERSION,
  TOWN_WELLBEING_POLICY_VERSION,
} from '@aivilization/content';
import {
  assertValidRenewableResourcePolicy,
  type RenewableResourcePolicy,
} from '@aivilization/economy';
import {
  assertTownConditionsPolicy,
  assertValidCollectiveActionPolicy,
  assertValidLifecyclePolicy,
  assertValidOutMigrationPolicy,
  assertValidTownCalendarPolicy,
  assertValidTownDiscoursePolicy,
  assertValidWellbeingPolicy,
  assertValidServiceQualityPolicy,
  assertValidTownGovernancePolicy,
  assertValidStarvationHealthDecayPolicy,
  type CollectiveActionPolicy,
  type LifecyclePolicy,
  type OutMigrationPolicy,
  type TownDiscoursePolicy,
  type TownCalendarPolicy,
  type TownConditionsPolicy,
  type WellbeingPolicy,
  type ServiceQualityPolicy,
  type TownGovernancePolicy,
  type StarvationHealthDecayPolicy,
  assertValidHousingConstructionPolicy,
  type HousingConstructionPolicy,
  assertValidResidentialAssignmentPolicy,
  type ResidentialAssignmentPolicy,
} from '@aivilization/society';
import {
  assertTownWeatherPolicy,
  type FeatureKey,
  type FeatureTerms,
  type SocialMattersPolicy,
  type TownBulletinPolicy,
  type TownConflictPolicy,
  type TownDefinition,
  type TownWeatherPolicy,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { lacksTerms } from './townDefinitionTerms';

/** The registry's keys are the town definition's feature keys (`TownDefinition['features']`). */
export type AivilizationExperimentalFeatureKey = FeatureKey;

/**
 * The policy version each feature's mechanism implements: code, never definition data. A town's
 * terms for a feature must name this version.
 */
export const FEATURE_POLICY_VERSIONS = {
  townSurvivalPressure: 'starvation-health-decay-v2',
  townCarryingCapacity: 'renewable-resources-v1',
  townWeather: TOWN_WEATHER_POLICY_VERSION,
  townServiceQuality: TOWN_SERVICE_QUALITY_POLICY_VERSION,
  townGovernance: TOWN_GOVERNANCE_POLICY_VERSION,
  townConditions: TOWN_CONDITIONS_POLICY_VERSION,
  townBulletin: TOWN_BULLETIN_POLICY_VERSION,
  socialMatters: SOCIAL_MATTERS_POLICY_VERSION,
  townConflict: TOWN_CONFLICT_POLICY_VERSION,
  townWellbeing: TOWN_WELLBEING_POLICY_VERSION,
  townCalendar: TOWN_CALENDAR_POLICY_VERSION,
  townLifecycle: TOWN_LIFECYCLE_POLICY_VERSION,
  townDiscourse: TOWN_DISCOURSE_POLICY_VERSION,
  townCollectiveAction: COLLECTIVE_ACTION_POLICY_VERSION,
  townConstruction: TOWN_CONSTRUCTION_POLICY_VERSION,
  townMigration: TOWN_MIGRATION_POLICY_VERSION,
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

/** A spec's manifest parameters: a copy of the town's terms for the feature, plus what it adds. */
function parameters<K extends FeatureKey>(
  key: K,
  copy: (terms: NonNullable<FeatureTerms[K]>, definition: TownDefinition) => object,
): (definition: TownDefinition) => Record<string, unknown> {
  return (definition) =>
    copy(requireFeatureTerms(definition, key), definition) as Record<string, unknown>;
}

/**
 * One registration row per opt-in experimental feature. CLI flag/env parsing,
 * the resolved-run-manifest policy declaration, the provenance registry, and
 * the command-policies factory are all driven from this table — adding a
 * feature means adding one row here (plus its terms in the town definition's
 * `features` part, typed and validated by the owning context; its settlement
 * wiring; and a runtime.env.example comment). The policy version and the
 * mechanism are code; the feature's calibration is the town's definition.
 */
export type AivilizationExperimentalFeatureSpec = {
  /** camelCase key shared by the CLI option, manifest input, switches and definition terms. */
  readonly key: AivilizationExperimentalFeatureKey;
  readonly policyVersion: string;
  readonly cliFlag: string;
  readonly envVar: string;
  /** One-line help label for the flag row. */
  readonly helpTitle: string;
  /** Help paragraph lines, verbatim. */
  readonly helpLines: readonly string[];
  /** Provenance registry source blurb. */
  readonly registrySource: string;
  /** Deep-copied manifest parameters chunk for this feature, from the town's definition. */
  readonly createManifestParameters: (definition: TownDefinition) => Record<string, unknown>;
  /**
   * Adds the feature's policy, from the town's definition, to the world command policies.
   * Undefined for authority-scoped features (town weather settles only on the
   * simulation-wide authority so partition-local advances never run divergent
   * weather chains) — those are injected by the authority instead.
   */
  readonly withCommandPolicy?: (
    policies: WorldCommandPolicies,
    definition: TownDefinition,
  ) => WorldCommandPolicies;
};

export function createAivilizationTownWeatherPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownWeatherPolicy {
  const d = requireFeatureTerms(definition, 'townWeather');
  const policy: TownWeatherPolicy = {
    policyVersion: d.policyVersion,
    initialWeather: d.initialWeather,
    transitionCadenceMs: d.transitionCadenceMs,
    transitions: d.transitions,
  };
  assertTownWeatherPolicy(policy);
  return policy;
}

export function createAivilizationTownServiceQualityPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): ServiceQualityPolicy {
  const d = requireFeatureTerms(definition, 'townServiceQuality');
  const policy: ServiceQualityPolicy = {
    policyVersion: d.policyVersion,
    cadenceMs: d.cadenceMs,
    services: {
      education: { ...d.services.education },
      healthcare: { ...d.services.healthcare },
    },
    landValueWeight: d.landValueWeight,
    wellbeingPenaltyAtZeroQuality: d.wellbeingPenaltyAtZeroQuality,
  };
  assertValidServiceQualityPolicy(policy);
  return policy;
}

export function createAivilizationTownGovernancePolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownGovernancePolicy {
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

export function createAivilizationStarvationHealthDecayPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): StarvationHealthDecayPolicy {
  const d = requireFeatureTerms(definition, 'townSurvivalPressure');
  const policy: StarvationHealthDecayPolicy = {
    ...d,
  };
  assertValidStarvationHealthDecayPolicy(policy);
  return policy;
}

export function createAivilizationRenewableResourcePolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): RenewableResourcePolicy {
  const d = requireFeatureTerms(definition, 'townCarryingCapacity');
  const policy: RenewableResourcePolicy = {
    policyVersion: d.policyVersion,
    regenerationCadenceMs: d.regenerationCadenceMs,
    resources: d.resources.map((resource) => ({
      ...resource,
    })),
    source: d.source,
  };
  assertValidRenewableResourcePolicy(policy);
  return policy;
}

export function createAivilizationTownConditionsPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownConditionsPolicy {
  const d = requireFeatureTerms(definition, 'townConditions');
  const policy: TownConditionsPolicy = {
    policyVersion: d.policyVersion,
    soaked: {
      outdoorSeverityByWeather: {
        ...d.soaked.outdoorSeverityByWeather,
      },
      need: d.soaked.need,
    },
    cold: {
      outdoorSeverityByWeather: {
        ...d.cold.outdoorSeverityByWeather,
      },
      ...(d.cold.shelteredSeverity === undefined
        ? {}
        : { shelteredSeverity: d.cold.shelteredSeverity }),
      ...(d.cold.shelteredMaxResidentialTier === undefined
        ? {}
        : { shelteredMaxResidentialTier: d.cold.shelteredMaxResidentialTier }),
      need: d.cold.need,
    },
    overtired: { ...d.overtired },
    hungry: { ...d.hungry },
    stressed: { ...d.stressed },
  };
  assertTownConditionsPolicy(policy);
  return policy;
}

export function createAivilizationTownBulletinPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownBulletinPolicy {
  const d = requireFeatureTerms(definition, 'townBulletin');
  return {
    policyVersion: d.policyVersion,
    highPriorityIntentionPriority: d.highPriorityIntentionPriority,
    highPriorityReactionWindowMs: d.highPriorityReactionWindowMs,
  };
}

export function createAivilizationSocialMattersPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): SocialMattersPolicy {
  const d = requireFeatureTerms(definition, 'socialMatters');
  return {
    policyVersion: d.policyVersion,
    defaultExpiryMs: d.defaultExpiryMs,
  };
}

export function createAivilizationTownConflictPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownConflictPolicy {
  const d = requireFeatureTerms(definition, 'townConflict');
  return {
    policyVersion: d.policyVersion,
    grievanceRelationThreshold: d.grievanceRelationThreshold,
    baseDamage: d.baseDamage,
    attackerEnergyDamageFactor: d.attackerEnergyDamageFactor,
    targetEnergyDefenseFactor: d.targetEnergyDefenseFactor,
    minDamage: d.minDamage,
    maxDamage: d.maxDamage,
    attackerEnergyCost: d.attackerEnergyCost,
    minHealthAfterAttack: d.minHealthAfterAttack,
    witnessAttitudePenaltyScale: d.witnessAttitudePenaltyScale,
    ...(d.wellbeingGrievanceShift === undefined
      ? {}
      : {
          wellbeingGrievanceShift: {
            ...d.wellbeingGrievanceShift,
          },
        }),
  };
}

export function createAivilizationTownWellbeingPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): WellbeingPolicy {
  const d = requireFeatureTerms(definition, 'townWellbeing');
  const policy: WellbeingPolicy = {
    policyVersion: d.policyVersion,
    initialValue: d.initialValue,
    minValue: d.minValue,
    maxValue: d.maxValue,
    baseline: d.baseline,
    convergencePerHour: d.convergencePerHour,
    coefficients: {
      ...d.coefficients,
      residentialTier: [...d.coefficients.residentialTier],
      lifestyleTier: [...d.coefficients.lifestyleTier],
    },
  };
  assertValidWellbeingPolicy(policy);
  return policy;
}

export function createAivilizationHousingConstructionPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): HousingConstructionPolicy {
  const d = requireFeatureTerms(definition, 'townConstruction');
  const policy: HousingConstructionPolicy = {
    policyVersion: d.policyVersion,
    minimumOccupancyRatio: d.minimumOccupancyRatio,
    capacityPerProject: d.capacityPerProject,
    maximumLocationCapacity: d.maximumLocationCapacity,
    inventoryCosts: { ...d.inventoryCosts },
    builderSelection: d.builderSelection,
    locationSelection: d.locationSelection,
  };
  assertValidHousingConstructionPolicy(policy);
  return policy;
}

export function createAivilizationResidentialAssignmentPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): ResidentialAssignmentPolicy {
  const d = definition.society.housing.assignment;
  const policy: ResidentialAssignmentPolicy = {
    policyVersion: d.policyVersion,
    arrivalSelection: d.arrivalSelection,
  };
  assertValidResidentialAssignmentPolicy(policy);
  return policy;
}

export function createAivilizationTownCalendarPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownCalendarPolicy {
  const d = requireFeatureTerms(definition, 'townCalendar');
  const policy: TownCalendarPolicy = {
    policyVersion: d.policyVersion,
    dayLengthMs: d.dayLengthMs,
    phases: d.phases.map((phase) => ({ ...phase })),
    physiologicalDecay: { ...d.physiologicalDecay },
  };
  assertValidTownCalendarPolicy(policy);
  return policy;
}

export function createAivilizationOutMigrationPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): OutMigrationPolicy {
  const d = requireFeatureTerms(definition, 'townMigration');
  const policy: OutMigrationPolicy = {
    policyVersion: d.policyVersion,
    maxProbabilityPerHour: d.maxProbabilityPerHour,
    fallbackWellbeing: d.fallbackWellbeing,
    settlementCadenceMs: d.settlementCadenceMs,
    ...(d.inMigration === undefined ? {} : { inMigration: { ...d.inMigration } }),
  };
  assertValidOutMigrationPolicy(policy);
  return policy;
}

export function createAivilizationCollectiveActionPolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): CollectiveActionPolicy {
  const d = requireFeatureTerms(definition, 'townCollectiveAction');
  const policy: CollectiveActionPolicy = {
    policyVersion: d.policyVersion,
    petitionSignatureThreshold: d.petitionSignatureThreshold,
    petitionExpiryMs: d.petitionExpiryMs,
  };
  assertValidCollectiveActionPolicy(policy);
  return policy;
}

export function createAivilizationTownDiscoursePolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): TownDiscoursePolicy {
  const d = requireFeatureTerms(definition, 'townDiscourse');
  const policy: TownDiscoursePolicy = {
    policyVersion: d.policyVersion,
    propagationProbabilityPercent: d.propagationProbabilityPercent,
    importanceMultiplierRange: [...d.importanceMultiplierRange] as [number, number],
    maxChainDepth: d.maxChainDepth,
  };
  assertValidTownDiscoursePolicy(policy);
  return policy;
}

export function createAivilizationTownLifecyclePolicy(
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): LifecyclePolicy {
  const d = requireFeatureTerms(definition, 'townLifecycle');
  const policy: LifecyclePolicy = {
    policyVersion: d.policyVersion,
    dayLengthMs: d.dayLengthMs,
    stageThresholdsDays: { ...d.stageThresholdsDays },
    minLifespanDays: d.minLifespanDays,
    maxLifespanDays: d.maxLifespanDays,
    illnessDeathHealthThreshold: d.illnessDeathHealthThreshold,
    illnessDeathProbabilityPerSettlementScale: d.illnessDeathProbabilityPerSettlementScale,
    pensionPerHour: d.pensionPerHour,
    settlementCadenceMs: d.settlementCadenceMs,
  };
  assertValidLifecyclePolicy(policy);
  return policy;
}

export const AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS: readonly AivilizationExperimentalFeatureSpec[] =
  [
    {
      key: 'townSurvivalPressure',
      policyVersion: FEATURE_POLICY_VERSIONS.townSurvivalPressure,
      cliFlag: '--town-survival-pressure',
      envVar: 'AIVILIZATION_TOWN_SURVIVAL_PRESSURE',
      helpTitle: 'Satiety-driven starvation health pressure and death',
      helpLines: [
        'Survival pressure is a repository-specific extension: pass',
        '--town-survival-pressure or AIVILIZATION_TOWN_SURVIVAL_PRESSURE=1 to make sustained',
        'satiety deficits reduce health on a deterministic cadence and eventually cause an',
        'auditable starvation death with normal estate liquidation. Disabled by default.',
      ],
      registrySource:
        'Starvation health pressure is repository-defined to close the food-access → physiology → mortality survival loop; cadence, threshold, and damage rate are versioned.',
      createManifestParameters: parameters('townSurvivalPressure', (d) => ({
        ...d,
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        starvation: createAivilizationStarvationHealthDecayPolicy(definition),
      }),
    },
    {
      key: 'townCarryingCapacity',
      policyVersion: FEATURE_POLICY_VERSIONS.townCarryingCapacity,
      cliFlag: '--town-carrying-capacity',
      envVar: 'AIVILIZATION_TOWN_CARRYING_CAPACITY',
      helpTitle: 'Finite renewable stocks for zero-input primary production',
      helpLines: [
        'Town carrying capacity is a repository-specific survival experiment: pass',
        '--town-carrying-capacity or AIVILIZATION_TOWN_CARRYING_CAPACITY=1 to constrain',
        'primary production by finite regional stocks with deterministic regeneration.',
        'The feature disables inventory-creating physiological grants until welfare can',
        'procure real goods. It currently requires a single-partition profile.',
      ],
      registrySource:
        'Renewable stocks close the natural resource → production → food access loop; direct inventory grants are removed so every food unit has a replayable source.',
      createManifestParameters: parameters('townCarryingCapacity', (d) => ({
        ...d,
        resources: d.resources.map((resource) => ({
          ...resource,
        })),
        welfareInventoryRule: 'no-unfunded-inventory-grants',
        partitionScope: 'single-partition-v1',
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        renewableResources: createAivilizationRenewableResourcePolicy(definition),
      }),
    },
    {
      key: 'townWeather',
      policyVersion: FEATURE_POLICY_VERSIONS.townWeather,
      cliFlag: '--town-weather',
      envVar: 'AIVILIZATION_TOWN_WEATHER',
      helpTitle: 'Authoritative town weather Markov chain',
      helpLines: [
        'Town weather is a repository-specific extension (not a paper mechanism): pass',
        '--town-weather on or AIVILIZATION_TOWN_WEATHER=1 to let the simulation-wide authority',
        'settle the town-weather-v2 boundary-replayable Markov chain during time advancement. Disabled by default.',
      ],
      registrySource:
        'Authoritative town weather is not a paper mechanism; states, matrix, and cadence are repository-defined.',
      createManifestParameters: parameters('townWeather', (d) => ({
        ...d,
        transitions: Object.fromEntries(
          Object.entries(d.transitions).map(([from, row]) => [from, { ...row }]),
        ),
      })),
      // Authority-scoped (no withCommandPolicy): injected by the
      // simulation-wide authority, never by the shared policies factory
      // (per-partition weather chains would diverge).
    },
    {
      key: 'townServiceQuality',
      policyVersion: FEATURE_POLICY_VERSIONS.townServiceQuality,
      cliFlag: '--town-service-quality',
      envVar: 'AIVILIZATION_TOWN_SERVICE_QUALITY',
      helpTitle: 'Budget- and occupancy-driven public service quality',
      helpLines: [
        'Public service quality is a repository-specific extension: pass',
        '--town-service-quality or AIVILIZATION_TOWN_SERVICE_QUALITY=1 to settle regional',
        'education/healthcare quality from actual public funding and facility occupancy.',
        'The quality affects study, treatment, wellbeing, and land value. Disabled by default.',
      ],
      registrySource:
        'Service quality is repository-defined from the CS2 budget-to-efficiency benchmark; cadence, pressure threshold, quality floor, and feedback weights are versioned.',
      createManifestParameters: parameters('townServiceQuality', (d) => ({
        ...d,
        services: {
          education: { ...d.services.education },
          healthcare: { ...d.services.healthcare },
        },
      })),
      // Authority-scoped: partition-local occupancy is incomplete.
    },
    {
      key: 'townGovernance',
      policyVersion: FEATURE_POLICY_VERSIONS.townGovernance,
      cliFlag: '--town-governance',
      envVar: 'AIVILIZATION_TOWN_GOVERNANCE',
      helpTitle: 'Town tax, public-budget, and subsidy governance commands',
      helpLines: [
        'Town governance is a repository-specific extension: pass --town-governance or',
        'AIVILIZATION_TOWN_GOVERNANCE=1 to let operators enact town policies directly and',
        'residents enact one policy through a matching threshold-reaching petition.',
        'Every change is revisioned, replayable, and bounded. Disabled by default.',
      ],
      registrySource:
        'Town governance authorization, petition consumption, revisioning, and policy bounds are repository-defined (CS2 fiscal-control benchmark).',
      createManifestParameters: parameters('townGovernance', (d) => ({
        ...d,
        allowedBudgetServices: [...d.allowedBudgetServices],
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        governance: createAivilizationTownGovernancePolicy(definition),
      }),
    },
    {
      key: 'townConditions',
      policyVersion: FEATURE_POLICY_VERSIONS.townConditions,
      cliFlag: '--town-conditions',
      envVar: 'AIVILIZATION_TOWN_CONDITIONS',
      helpTitle: 'Derived agent condition catalog',
      helpLines: [
        'Town conditions are a repository-specific extension (not a paper mechanism): pass',
        '--town-conditions on or AIVILIZATION_TOWN_CONDITIONS=1 to derive the town-conditions-v1',
        'catalog into planning contexts and the society projection. Disabled by default.',
      ],
      registrySource:
        'The town condition catalog is not a paper mechanism; conditions, thresholds, and implied needs are repository-defined.',
      createManifestParameters: parameters('townConditions', (d) => ({
        ...d,
        soaked: {
          ...d.soaked,
          outdoorSeverityByWeather: {
            ...d.soaked.outdoorSeverityByWeather,
          },
        },
        cold: {
          ...d.cold,
          outdoorSeverityByWeather: {
            ...d.cold.outdoorSeverityByWeather,
          },
        },
        overtired: { ...d.overtired },
        hungry: { ...d.hungry },
        stressed: { ...d.stressed },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        conditions: createAivilizationTownConditionsPolicy(definition),
      }),
    },
    {
      key: 'townBulletin',
      policyVersion: FEATURE_POLICY_VERSIONS.townBulletin,
      cliFlag: '--town-bulletin',
      envVar: 'AIVILIZATION_TOWN_BULLETIN',
      helpTitle: 'Authoritative town bulletin board',
      helpLines: [
        'The town bulletin board is a repository-specific extension (not a paper mechanism): pass',
        '--town-bulletin on or AIVILIZATION_TOWN_BULLETIN=1 to let agents post and operators issue',
        'town bulletins against the authoritative board. Disabled by default.',
      ],
      registrySource:
        'The town bulletin board is not a paper mechanism; priority and preemption parameters are repository-defined.',
      createManifestParameters: parameters('townBulletin', (d) => ({ ...d })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        bulletin: createAivilizationTownBulletinPolicy(definition),
      }),
    },
    {
      key: 'socialMatters',
      policyVersion: FEATURE_POLICY_VERSIONS.socialMatters,
      cliFlag: '--social-matters',
      envVar: 'AIVILIZATION_SOCIAL_MATTERS',
      helpTitle: 'Social matters state machine',
      helpLines: [
        'Social matters are a repository-specific extension (not a paper mechanism): pass',
        '--social-matters on or AIVILIZATION_SOCIAL_MATTERS=1 to escalate commitments into the',
        'town-matter state machine with world-verified fulfillment. Disabled by default.',
      ],
      registrySource:
        'The social matters state machine is not a paper mechanism; lifecycle and expiry parameters are repository-defined.',
      createManifestParameters: parameters('socialMatters', (d) => ({ ...d })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        socialMatters: createAivilizationSocialMattersPolicy(definition),
      }),
    },
    {
      key: 'townConflict',
      policyVersion: FEATURE_POLICY_VERSIONS.townConflict,
      cliFlag: '--town-conflict',
      envVar: 'AIVILIZATION_TOWN_CONFLICT',
      helpTitle: 'Conflict system (confront/attack/intervene)',
      helpLines: [
        'The conflict system is a repository-specific extension (not a paper mechanism): pass',
        '--town-conflict on or AIVILIZATION_TOWN_CONFLICT=1 to enable confront/attack/intervene',
        'with world-issued grievances and deterministic damage. Disabled by default.',
      ],
      registrySource:
        'The conflict system is not a paper mechanism; grievance and damage parameters are repository-defined.',
      createManifestParameters: parameters('townConflict', (d) => ({ ...d })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        conflict: createAivilizationTownConflictPolicy(definition),
      }),
    },
    {
      key: 'townWellbeing',
      policyVersion: FEATURE_POLICY_VERSIONS.townWellbeing,
      cliFlag: '--town-wellbeing',
      envVar: 'AIVILIZATION_TOWN_WELLBEING',
      helpTitle: 'Authoritative agent wellbeing state variable',
      helpLines: [
        'Agent wellbeing is a repository-specific extension (not a paper mechanism): pass',
        '--town-wellbeing on or AIVILIZATION_TOWN_WELLBEING=1 to settle the durable per-agent',
        'town-wellbeing-v2 scalar during time advancement, including authoritative homelessness, and expose it in planning contexts.',
        'Disabled by default.',
      ],
      registrySource:
        'The agent wellbeing state variable is not a paper mechanism; baseline, convergence, and factor coefficients are repository-defined (CS2 Happiness benchmark).',
      createManifestParameters: parameters('townWellbeing', (d) => ({
        ...d,
        coefficients: {
          ...d.coefficients,
          residentialTier: [...d.coefficients.residentialTier],
          lifestyleTier: [...d.coefficients.lifestyleTier],
        },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        wellbeing: createAivilizationTownWellbeingPolicy(definition),
      }),
    },
    {
      key: 'townCalendar',
      policyVersion: FEATURE_POLICY_VERSIONS.townCalendar,
      cliFlag: '--town-calendar',
      envVar: 'AIVILIZATION_TOWN_CALENDAR',
      helpTitle: 'Town day/night calendar and passive physiological decay',
      helpLines: [
        'The town calendar is a repository-specific extension (not a paper mechanism): pass',
        '--town-calendar on or AIVILIZATION_TOWN_CALENDAR=1 to settle the town-calendar-v1',
        'day/night phase events and the passive energy/satiety decay during time advancement.',
        'Phases are a pure function of the simulation clock and policy, so every partition',
        'derives identical results. Disabled by default.',
      ],
      registrySource:
        'The town calendar is not a paper mechanism; day length, phase boundaries, and decay rates are repository-defined (CS2 daily-cycle benchmark).',
      createManifestParameters: parameters('townCalendar', (d) => ({
        ...d,
        phases: d.phases.map((phase) => ({ ...phase })),
        physiologicalDecay: { ...d.physiologicalDecay },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        calendar: createAivilizationTownCalendarPolicy(definition),
      }),
    },
    {
      key: 'townLifecycle',
      policyVersion: FEATURE_POLICY_VERSIONS.townLifecycle,
      cliFlag: '--town-lifecycle',
      envVar: 'AIVILIZATION_TOWN_LIFECYCLE',
      helpTitle: 'Population lifecycle: aging, retirement, death, and pension',
      helpLines: [
        'The town lifecycle is a repository-specific extension (not a paper mechanism): pass',
        '--town-lifecycle on or AIVILIZATION_TOWN_LIFECYCLE=1 to settle the town-lifecycle-v2',
        'stage transitions, forced retirement with a treasury-funded pension, and pre-rolled',
        'lifespan or illness deaths during time advancement. Deaths liquidate the estate:',
        'enterprise jobs released, loans written off, deposits forfeited, and the circulating',
        'balance burned out of the money supply. Disabled by default.',
      ],
      registrySource:
        'The town lifecycle is not a paper mechanism; stage thresholds, lifespan window, illness-death risk, and pension rate are repository-defined (CS2 citizen-lifecycle benchmark).',
      createManifestParameters: parameters('townLifecycle', (d) => ({
        ...d,
        stageThresholdsDays: { ...d.stageThresholdsDays },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        lifecycle: createAivilizationTownLifecyclePolicy(definition),
      }),
    },
    {
      key: 'townDiscourse',
      policyVersion: FEATURE_POLICY_VERSIONS.townDiscourse,
      cliFlag: '--town-discourse',
      envVar: 'AIVILIZATION_TOWN_DISCOURSE',
      helpTitle: 'Hearsay memory propagation over conversations',
      helpLines: [
        'The town discourse propagation is a repository-specific extension (not a paper',
        'mechanism): pass --town-discourse on or AIVILIZATION_TOWN_DISCOURSE=1 so each',
        "conversation direction can carry one of the speaker's recent memories to the",
        'listener as a hearsay copy with a deterministically distorted importance and a',
        'bounded re-share chain depth. Rolls are seeded per command and direction, so',
        'replays derive identical copies. Disabled by default.',
      ],
      registrySource:
        'The town discourse propagation is not a paper mechanism; propagation probability, distortion range, and chain depth are repository-defined (AI-native mechanism with no CS2 counterpart).',
      createManifestParameters: parameters('townDiscourse', (d) => ({
        ...d,
        importanceMultiplierRange: [...d.importanceMultiplierRange] as [number, number],
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        discourse: createAivilizationTownDiscoursePolicy(definition),
      }),
    },
    {
      key: 'townCollectiveAction',
      policyVersion: FEATURE_POLICY_VERSIONS.townCollectiveAction,
      cliFlag: '--town-collective-action',
      envVar: 'AIVILIZATION_TOWN_COLLECTIVE_ACTION',
      helpTitle: 'Petition collective action: raise, sign, threshold',
      helpLines: [
        'The petition collective action is a repository-specific extension (not a paper',
        'mechanism): pass --town-collective-action on or',
        'AIVILIZATION_TOWN_COLLECTIVE_ACTION=1 to let agents raise and sign town',
        'petitions. Signatures aggregate on the simulation-wide authority; crossing the',
        'threshold (default 3, raiser included) fires a town-wide',
        'PetitionThresholdReached for observability and future governance inputs.',
        'Open petitions expire after 3 simulation days. Disabled by default.',
      ],
      registrySource:
        'The petition collective action is not a paper mechanism; threshold and expiry are repository-defined (AI-native mechanism with no CS2 counterpart).',
      createManifestParameters: parameters('townCollectiveAction', (d) => ({
        ...d,
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        collectiveAction: createAivilizationCollectiveActionPolicy(definition),
      }),
    },
    {
      key: 'townConstruction',
      policyVersion: FEATURE_POLICY_VERSIONS.townConstruction,
      cliFlag: '--town-construction',
      envVar: 'AIVILIZATION_TOWN_CONSTRUCTION',
      helpTitle: 'Material-backed residential construction',
      helpLines: [
        'Housing construction is a repository-specific extension: pass',
        '--town-construction on or AIVILIZATION_TOWN_CONSTRUCTION=1 to let one',
        'eligible resident consume real construction inventory and expand finite',
        'residential capacity when town-wide occupancy reaches the policy threshold.',
        'Construction settles on the simulation-wide authority and is disabled by default.',
      ],
      registrySource:
        'Housing construction is not a paper mechanism; material cost, demand threshold, project size, and capacity ceiling are repository-defined (CS2 zone/building supply-loop benchmark).',
      createManifestParameters: parameters('townConstruction', (d, definition) => ({
        ...d,
        inventoryCosts: { ...d.inventoryCosts },
        residentialAssignment: { ...definition.society.housing.assignment },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        housingConstruction: createAivilizationHousingConstructionPolicy(definition),
        residentialAssignment: createAivilizationResidentialAssignmentPolicy(definition),
      }),
    },
    {
      key: 'townMigration',
      policyVersion: FEATURE_POLICY_VERSIONS.townMigration,
      cliFlag: '--town-migration',
      envVar: 'AIVILIZATION_TOWN_MIGRATION',
      helpTitle: 'Two-way migration: wellbeing departures and demand-driven arrivals',
      helpLines: [
        'Population flow is a repository-specific extension (not a paper mechanism): pass',
        '--town-migration on or AIVILIZATION_TOWN_MIGRATION=1 to roll the CS2 NotHappy',
        'departure rule per agent and cadence — persistently unhappy agents leave town',
        'with the full estate liquidation (jobs released, loans written off, deposits',
        'forfeited, currency burned out of the town economy). The probability follows',
        'the CS2 polynomial of happiness, zero near wellbeing 48, capped at 1%/h.',
        'Runs without --town-wellbeing keep out-migration off (fallback wellbeing 50).',
        'The authority evaluates housing vacancy, open jobs, and average wellbeing once',
        'per simulation day and admits at most two residents into real housing capacity.',
        'Disabled by default.',
      ],
      registrySource:
        'Migration is not a paper mechanism; departure shape, demand weights, housing cap, and cadence are repository-defined (CS2 population-flow benchmark).',
      createManifestParameters: parameters('townMigration', (d, definition) => ({
        ...d,
        ...(d.inMigration === undefined ? {} : { inMigration: { ...d.inMigration } }),
        residentialAssignment: { ...definition.society.housing.assignment },
      })),
      withCommandPolicy: (policies, definition) => ({
        ...policies,
        migration: createAivilizationOutMigrationPolicy(definition),
        residentialAssignment: createAivilizationResidentialAssignmentPolicy(definition),
      }),
    },
  ];
