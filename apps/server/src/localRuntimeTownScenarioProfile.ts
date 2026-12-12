import {
  aivilizationAblationScenarioPreset,
  aivilizationEducationSystemPolicyDefaults,
  townLocations,
  type ScenarioPreset,
} from '@aivilization/content';
import {
  allocateScenarioLocationIds,
  allocateScenarioResidenceLocationIds,
  createAivilizationPopulationScenarioPreset,
  createCommodityMarketPoolSeeds,
} from '@aivilization/worker';
import type { PartitionKey } from '@aivilization/sim-core';
import type { LocalSimulationRuntimeManifest } from '@aivilization/worker';
import { resolveRegionId, type WorldCommandPolicies } from '@aivilization/world';
import type {
  LocalRuntimeTownRecoveryInput,
  LocalRuntimeTownRunQueueWorkerInput,
  LocalRuntimeTownSchedulerInput,
} from './localRuntimeTownOrchestration';

export type LocalRuntimeTownDaemonScenarioProfileId =
  | 'smoke-25'
  | 'default-100'
  | 'survival-town-100'
  | 'headless-stress-1000'
  | 'recovery-drill-25'
  | 'ablation-80';

export type LocalRuntimeTownDaemonScenarioProfile = {
  readonly profileId: LocalRuntimeTownDaemonScenarioProfileId;
  readonly name: string;
  readonly description: string;
  readonly agentCount: number;
  readonly headless: boolean;
  readonly manifest: LocalSimulationRuntimeManifest;
  readonly scenarioPresets: readonly ScenarioPreset[];
  readonly runtimeRunQueue: LocalRuntimeTownRunQueueWorkerInput;
  readonly runtimeScheduler: LocalRuntimeTownSchedulerInput;
  readonly runtimeRecovery: LocalRuntimeTownRecoveryInput;
};

export const LOCAL_RUNTIME_TOWN_REGIONAL_MARKET_SEEDING_POLICY_VERSION =
  'regional-market-seeding-v1';

export type LocalRuntimeTownDaemonScenarioProfileOptions = {
  /**
   * Seed one independent AMM pool set for every region that contains an
   * actual market venue. Reserves are split evenly so enabling the mechanism
   * changes market topology without silently multiplying external liquidity.
   */
  readonly regionalMarkets?: boolean;
};

type ProfilePartitionConfig = {
  readonly partitionKey: PartitionKey;
  readonly agentCount: number;
  readonly label: string;
};

type LocalRuntimeTownDaemonScenarioProfileConfig = {
  readonly profileId: LocalRuntimeTownDaemonScenarioProfileId;
  readonly manifestId: string;
  readonly name: string;
  readonly description: string;
  readonly headless: boolean;
  readonly commandConsumerIdPrefix: string;
  readonly tickBatchSize: number;
  readonly tickIntervalMs: number;
  readonly maxJobsPerPoll: number;
  readonly scheduleIntervalMs: number;
  readonly recoveryIntervalMs: number;
  readonly commodityReserve: number;
  readonly currencyReserve: number;
  /**
   * Initial public treasury seeded into the partition projection. The treasury
   * is a circulating account, so the seed moneySupply includes it. Omitted
   * keeps the partition on the legacy mint-funded wage regime.
   */
  readonly initialTreasury?: number;
  /**
   * Initial town-bank cash reserves seeded into the partition projection. The
   * bank cash account circulates, so the seed moneySupply includes it. Omitted
   * leaves the partition bank-free until the first deposit bootstraps it.
   */
  readonly initialBankReserves?: number;
  readonly partitions: readonly ProfilePartitionConfig[];
};

const profileConfigs = {
  'smoke-25': {
    profileId: 'smoke-25',
    manifestId: 'aivilization-smoke-25',
    name: 'AIvilization Smoke 25',
    description: 'Single-partition 25-agent smoke profile for daemon boot verification.',
    headless: false,
    commandConsumerIdPrefix: 'smoke-worker',
    tickBatchSize: 1,
    tickIntervalMs: 100,
    maxJobsPerPoll: 1,
    scheduleIntervalMs: 1_000,
    recoveryIntervalMs: 1_000,
    commodityReserve: 100,
    currencyReserve: 100_000,
    initialTreasury: 5_000_000,
    initialBankReserves: 20_000_000,
    partitions: [{ partitionKey: 'world-main', agentCount: 25, label: 'Main' }],
  },
  'default-100': {
    profileId: 'default-100',
    manifestId: 'aivilization-default-100',
    name: 'AIvilization Default 100',
    description: 'Two-partition 100-agent default backend profile for local development.',
    headless: false,
    commandConsumerIdPrefix: 'default-worker',
    tickBatchSize: 2,
    tickIntervalMs: 100,
    maxJobsPerPoll: 2,
    scheduleIntervalMs: 1_000,
    recoveryIntervalMs: 1_000,
    commodityReserve: 500,
    currencyReserve: 500_000,
    initialTreasury: 5_000_000,
    initialBankReserves: 20_000_000,
    partitions: [
      { partitionKey: 'world-main', agentCount: 50, label: 'Main' },
      { partitionKey: 'world-east', agentCount: 50, label: 'East' },
    ],
  },
  'survival-town-100': {
    profileId: 'survival-town-100',
    manifestId: 'aivilization-survival-town-100',
    name: 'AIvilization Survival Town 100',
    description:
      'Single-partition 100-agent carrying-capacity experiment for food scarcity, adaptation, inequality, migration, and mortality emergence.',
    headless: false,
    commandConsumerIdPrefix: 'survival-town-worker',
    tickBatchSize: 2,
    tickIntervalMs: 100,
    maxJobsPerPoll: 2,
    scheduleIntervalMs: 1_000,
    recoveryIntervalMs: 1_000,
    commodityReserve: 100,
    currencyReserve: 100_000,
    initialTreasury: 5_000_000,
    initialBankReserves: 20_000_000,
    partitions: [{ partitionKey: 'world-main', agentCount: 100, label: 'Survival Town' }],
  },
  'headless-stress-1000': {
    profileId: 'headless-stress-1000',
    manifestId: 'aivilization-headless-stress-1000',
    name: 'AIvilization Headless Stress 1000',
    description: 'Ten-partition 1000-agent headless stress profile for backend soak runs.',
    headless: true,
    commandConsumerIdPrefix: 'stress-worker',
    tickBatchSize: 10,
    tickIntervalMs: 0,
    maxJobsPerPoll: 10,
    scheduleIntervalMs: 100,
    recoveryIntervalMs: 1_000,
    commodityReserve: 1_000,
    currencyReserve: 1_000_000,
    initialTreasury: 5_000_000,
    initialBankReserves: 20_000_000,
    partitions: [
      { partitionKey: 'world-main', agentCount: 100, label: 'Main' },
      { partitionKey: 'world-east', agentCount: 100, label: 'East' },
      { partitionKey: 'world-west', agentCount: 100, label: 'West' },
      { partitionKey: 'world-north', agentCount: 100, label: 'North' },
      { partitionKey: 'world-south', agentCount: 100, label: 'South' },
      { partitionKey: 'world-market', agentCount: 100, label: 'Market' },
      { partitionKey: 'world-residential', agentCount: 100, label: 'Residential' },
      { partitionKey: 'world-industrial', agentCount: 100, label: 'Industrial' },
      { partitionKey: 'world-campus', agentCount: 100, label: 'Campus' },
      { partitionKey: 'world-rural', agentCount: 100, label: 'Rural' },
    ],
  },
  'recovery-drill-25': {
    profileId: 'recovery-drill-25',
    manifestId: 'aivilization-recovery-drill-25',
    name: 'AIvilization Recovery Drill 25',
    description:
      'Single-partition 25-agent headless recovery drill profile for adaptive full-replan verification.',
    headless: true,
    commandConsumerIdPrefix: 'recovery-drill-worker',
    tickBatchSize: 1,
    tickIntervalMs: 0,
    maxJobsPerPoll: 1,
    scheduleIntervalMs: 100,
    recoveryIntervalMs: 1_000,
    commodityReserve: 100,
    currencyReserve: 100_000,
    initialTreasury: 5_000_000,
    initialBankReserves: 20_000_000,
    partitions: [{ partitionKey: 'world-main', agentCount: 25, label: 'Main' }],
  },
  'ablation-80': {
    profileId: 'ablation-80',
    manifestId: 'aivilization-ablation-80',
    name: 'AIvilization Paper Ablation 80',
    description:
      'Section 5.1 controlled 80-agent cohort with five agents per MBTI type and otherwise empty profiles.',
    headless: true,
    commandConsumerIdPrefix: 'ablation-worker',
    tickBatchSize: 1,
    tickIntervalMs: 0,
    maxJobsPerPoll: 1,
    scheduleIntervalMs: 100,
    recoveryIntervalMs: 1_000,
    commodityReserve: 1_000,
    currencyReserve: 1_000_000,
    partitions: [{ partitionKey: 'world-main', agentCount: 80, label: 'Main' }],
  },
} as const satisfies Record<
  LocalRuntimeTownDaemonScenarioProfileId,
  LocalRuntimeTownDaemonScenarioProfileConfig
>;

export function createLocalRuntimeTownDaemonScenarioProfile(
  profileId: LocalRuntimeTownDaemonScenarioProfileId,
  options: LocalRuntimeTownDaemonScenarioProfileOptions = {},
): LocalRuntimeTownDaemonScenarioProfile {
  const config = profileConfigs[profileId];
  const scenarioPresets = createScenarioPresets(config);
  const manifest = createManifest(config, scenarioPresets, options);

  return {
    profileId: config.profileId,
    name: config.name,
    description: config.description,
    agentCount: config.partitions.reduce((total, partition) => total + partition.agentCount, 0),
    headless: config.headless,
    manifest,
    scenarioPresets,
    runtimeRunQueue: {
      workerId: `${config.manifestId}:run-queue-worker`,
      pollIntervalMs: config.headless ? 100 : 1_000,
      leaseDurationMs: 30_000,
      maxJobsPerPoll: config.maxJobsPerPoll,
    },
    runtimeScheduler: {
      schedulerId: `${config.manifestId}:scheduler`,
      cycleCount: 1,
      cycleIntervalMs: config.tickIntervalMs,
      scheduleIntervalMs: config.scheduleIntervalMs,
      // Cycles mutate ordered partition streams. A newly scheduled cycle must
      // never overtake an older unexpired lease after a worker crash.
      maxPendingJobs: 1,
      allowWhenDeadLettered: false,
    },
    runtimeRecovery: {
      recoveryIntervalMs: config.recoveryIntervalMs,
      maxDrainJobsPerRun: config.maxJobsPerPoll,
      maxDeadLetterReplaysPerRun: config.maxJobsPerPoll,
      maxReplayCountPerJob: 2,
      deadLetterReplayMaxAttempts: 3,
    },
  };
}

/**
 * The paper-ablation cohort pins the education system off so the Section 5.1
 * baseline keeps the legacy continuous-score education semantics. The runtime
 * command policies and the resolved-run manifest must share this override so
 * runtime policy, manifest parameters and the policy registry stay in sync.
 */
export function createLocalRuntimeTownEducationSystemPolicyOverride(
  profileId: LocalRuntimeTownDaemonScenarioProfileId,
): NonNullable<WorldCommandPolicies['educationSystem']> | undefined {
  if (profileId !== 'ablation-80') {
    return undefined;
  }
  return {
    ...aivilizationEducationSystemPolicyDefaults,
    enabled: false,
    levelScoreThresholds: [...aivilizationEducationSystemPolicyDefaults.levelScoreThresholds] as [
      number,
      number,
      number,
      number,
      number,
    ],
    compulsoryLevels: [...aivilizationEducationSystemPolicyDefaults.compulsoryLevels],
    levelTuitionPerHour: {
      ...aivilizationEducationSystemPolicyDefaults.levelTuitionPerHour,
    },
  };
}

function createScenarioPresets(
  config: LocalRuntimeTownDaemonScenarioProfileConfig,
): readonly ScenarioPreset[] {
  if (config.profileId === 'ablation-80') {
    return [aivilizationAblationScenarioPreset];
  }

  let startingIndex = 1;
  const initialLocationIds = allocateScenarioLocationIds(
    config.partitions.reduce((total, partition) => total + partition.agentCount, 0),
    townLocations,
  );
  const residenceLocationIds = allocateScenarioResidenceLocationIds(
    config.partitions.reduce((total, partition) => total + partition.agentCount, 0),
    townLocations,
  );
  return config.partitions.map((partition) => {
    const residenceAllocationStart = startingIndex - 1;
    const preset = createAivilizationPopulationScenarioPreset({
      id: `${config.manifestId}-${partition.partitionKey}`,
      name: `${config.name} ${partition.label}`,
      description: `${partition.agentCount}-agent ${partition.partitionKey} slice for ${config.name}.`,
      agentCount: partition.agentCount,
      idPrefix: `${config.profileId}-${partition.partitionKey}-agent`,
      displayNamePrefix: `${config.name} ${partition.label} Agent`,
      startingIndex,
      initialLocationIds: initialLocationIds.slice(
        residenceAllocationStart,
        residenceAllocationStart + partition.agentCount,
      ),
      residenceLocationIds: residenceLocationIds.slice(
        residenceAllocationStart,
        residenceAllocationStart + partition.agentCount,
      ),
    });
    startingIndex += partition.agentCount;
    return preset;
  });
}

function createManifest(
  config: LocalRuntimeTownDaemonScenarioProfileConfig,
  scenarioPresets: readonly ScenarioPreset[],
  options: LocalRuntimeTownDaemonScenarioProfileOptions,
): LocalSimulationRuntimeManifest {
  const presetsByPartition = new Map(
    scenarioPresets.map((preset, index) => [config.partitions[index]?.partitionKey, preset]),
  );

  const marketRegionIds =
    options.regionalMarkets === true ? resolveMarketRegionIds(scenarioPresets) : undefined;

  return {
    id: config.manifestId,
    defaults: {
      tickBatchSize: config.tickBatchSize,
      tickIntervalMs: config.tickIntervalMs,
      commandConsumerIdPrefix: config.commandConsumerIdPrefix,
    },
    partitions: config.partitions.map((partition) => {
      const marketPools =
        marketRegionIds === undefined
          ? createCommodityMarketPoolSeeds({
              commodityReserve: config.commodityReserve,
              currencyReserve: config.currencyReserve,
            })
          : marketRegionIds.flatMap((regionId) =>
              createCommodityMarketPoolSeeds({
                commodityReserve: config.commodityReserve / marketRegionIds.length,
                // Whole cents per region (money-cents-v1); the split's remainder stays outside.
                currencyReserve: Math.floor(config.currencyReserve / marketRegionIds.length),
                source: `AIvilization Town ${LOCAL_RUNTIME_TOWN_REGIONAL_MARKET_SEEDING_POLICY_VERSION}: equal reserve split across declared market-location regions`,
                regionId,
              }),
            );
      const preset = presetsByPartition.get(partition.partitionKey);
      if (preset === undefined) {
        throw new Error(`scenario preset missing for partition ${partition.partitionKey}`);
      }

      return {
        simulationId: config.manifestId,
        partitionKey: partition.partitionKey,
        scenarioPresetId: preset.id,
        marketPools,
        // The treasury and town-bank cash are circulating accounts alongside
        // agents. AMM market reserves are explicit external counterpart
        // accounts and therefore must NOT inflate the domestic money supply.
        moneySupply:
          preset.agentSeeds.reduce((total, agent) => total + agent.balance, 0) +
          (config.initialTreasury ?? 0) +
          (config.initialBankReserves ?? 0),
        ...(config.initialTreasury === undefined
          ? {}
          : { initialTreasury: config.initialTreasury }),
        ...(config.initialBankReserves === undefined
          ? {}
          : { initialBankReserves: config.initialBankReserves }),
      };
    }),
  };
}

function resolveMarketRegionIds(scenarioPresets: readonly ScenarioPreset[]): readonly string[] {
  const regionIds = new Set<string>();
  for (const preset of scenarioPresets) {
    for (const location of preset.locations) {
      if (location.kind === 'market') {
        regionIds.add(resolveRegionId(location.regionId));
      }
    }
  }
  const resolved = [...regionIds].sort((left, right) => left.localeCompare(right));
  if (resolved.length === 0) {
    throw new Error('regional markets require at least one market location');
  }
  return resolved;
}
