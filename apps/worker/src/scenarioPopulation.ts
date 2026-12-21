import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
/**
 * Scenario generators of the canonical runtime (server scenario profiles, worker tests): agent
 * seeds, scenario presets and market pool seeds made from the v0 content's data. Logic that used
 * to live in `@aivilization/content` (town-definition refactor, step 6a); content keeps the data.
 * Open towns found from their definition instead (`openSociety/townFounding.ts`).
 */
import {
  aivilizationScenarioDefaults,
  aivilizationScenarioSources,
  townLocations,
  type ScenarioAgentSeed,
  type ScenarioMarketPoolSeed,
  type ScenarioPreset,
  type TownLocationConfig,
} from '@aivilization/content';
import type { GoodsCatalog } from '@aivilization/economy';
import { asAgentId, type LocationId, type SimulationClock } from '@aivilization/sim-core';
import { allocateInitialLocationIds, allocateResidenceLocationIds } from '@aivilization/world';

export type CreateAivilizationPopulationAgentSeedsInput = {
  readonly agentCount: number;
  readonly idPrefix?: string;
  readonly displayNamePrefix?: string;
  readonly startingIndex?: number;
  readonly locationIds?: readonly (LocationId | null)[];
  readonly residenceLocationId?: LocationId | null;
  /** Optional per-agent durable homes, used by scenario capacity allocation. */
  readonly residenceLocationIds?: readonly (LocationId | null)[];
  readonly residentialTier?: number;
  /** Zero-padded width of the serial in IDs and display names; defaults to 3. */
  readonly serialDigits?: number;
  readonly source?: string;
};

export type CreateAivilizationPopulationScenarioPresetInput = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly agentCount: number;
  readonly idPrefix?: string;
  readonly displayNamePrefix?: string;
  readonly startingIndex?: number;
  readonly residentialTier?: number;
  readonly timeScale?: number;
  readonly clock?: SimulationClock;
  readonly locations?: readonly TownLocationConfig[];
  /** Optional town-wide capacity allocation for each Agent's initial position. */
  readonly initialLocationIds?: readonly (LocationId | null)[];
  /**
   * Optional pre-allocated home assignments. Multi-partition composition must
   * allocate these once across the whole town rather than independently per
   * partition, otherwise every shard can consume the same finite slots.
   */
  readonly residenceLocationIds?: readonly (LocationId | null)[];
  /** Zero-padded width of the serial in IDs and display names; defaults to 3. */
  readonly serialDigits?: number;
  readonly source?: string;
};

export type CreateCommodityMarketPoolSeedsInput = {
  readonly commodityReserve: number;
  readonly currencyReserve: number;
  readonly source?: string;
  /**
   * Optional region to tag every produced seed with. Omitted keeps the legacy
   * single-region seed shape. Used only when the regional-markets switch is on.
   */
  readonly regionId?: string;
  /** The goods whose pools to seed; absent is the v0 town's. */
  readonly goods?: GoodsCatalog;
};

export function createCommodityMarketPoolSeeds(
  input: CreateCommodityMarketPoolSeedsInput,
): ScenarioMarketPoolSeed[] {
  assertPositiveFinite(input.commodityReserve, 'commodityReserve');
  assertPositiveFinite(input.currencyReserve, 'currencyReserve');
  const source = input.source ?? aivilizationScenarioSources.activityTrade;
  assertNonEmptyString(source, 'source');

  return (input.goods ?? COUNTY_TOWN_2024_G2_DEFINITION.economy.goods).goods
    .filter((commodity) => commodity.marketed !== false)
    .map((commodity) => ({
      commodity: commodity.name,
      commodityReserve: input.commodityReserve,
      currencyReserve: input.currencyReserve,
      source,
      ...(input.regionId === undefined ? {} : { regionId: input.regionId }),
    }));
}

export function createAivilizationPopulationAgentSeeds(
  input: CreateAivilizationPopulationAgentSeedsInput,
): ScenarioAgentSeed[] {
  const idPrefix = input.idPrefix ?? 'agent';
  const displayNamePrefix = input.displayNamePrefix ?? 'Agent';
  const startingIndex = input.startingIndex ?? 1;
  const residentialTier = input.residentialTier ?? 1;
  const source = input.source ?? aivilizationScenarioSources.runtimeScaleProfile;
  const locationIds = input.locationIds ?? townLocations.map((location) => location.locationId);
  const residenceLocationId =
    input.residenceLocationId === undefined ? null : input.residenceLocationId;
  const serialDigits = input.serialDigits ?? 3;

  assertPositiveInteger(input.agentCount, 'agentCount');
  assertPositiveInteger(serialDigits, 'serialDigits');
  assertNonEmptyString(idPrefix, 'idPrefix');
  assertNonEmptyString(displayNamePrefix, 'displayNamePrefix');
  assertPositiveInteger(startingIndex, 'startingIndex');
  assertPositiveInteger(residentialTier, 'residentialTier');
  assertNonEmptyString(source, 'source');
  assertNonEmptyArray(locationIds, 'locationIds');

  return Array.from({ length: input.agentCount }, (_, index) => {
    const serial = startingIndex + index;
    const serialLabel = formatAgentSerial(serial, serialDigits);
    const mbti =
      aivilizationScenarioDefaults.mbtiTypes[
        index % aivilizationScenarioDefaults.mbtiTypes.length
      ] ?? 'INTJ';
    const locationId = locationIds[index % locationIds.length];
    if (locationId === undefined) {
      throw new Error('locationIds must not be empty');
    }

    return {
      agentId: asAgentId(`${idPrefix}-${serialLabel}`),
      displayName: `${displayNamePrefix} ${serialLabel}`,
      profile: {
        personality: { mbti },
        source: aivilizationScenarioSources.profileExample,
      },
      physiology: { ...aivilizationScenarioDefaults.maxPhysiology },
      educationScore: (index % 6) * 80,
      balance: 10_000 + (index % 20) * 2_500,
      residentialTier,
      job: null,
      inventory: {},
      locationId,
      residenceLocationId:
        input.residenceLocationIds === undefined
          ? residenceLocationId
          : (input.residenceLocationIds[index] ?? null),
      source,
      tags: ['runtime-scale', 'profile-seeded'],
    };
  });
}

export function createAivilizationPopulationScenarioPreset(
  input: CreateAivilizationPopulationScenarioPresetInput,
): ScenarioPreset {
  const source = input.source ?? aivilizationScenarioSources.runtimeScaleProfile;
  const locations = input.locations ?? townLocations;
  const timeScale = input.timeScale ?? aivilizationScenarioDefaults.publicTimeScale;

  assertNonEmptyString(input.id, 'id');
  assertNonEmptyString(input.name, 'name');
  assertNonEmptyString(input.description, 'description');
  assertNonEmptyString(source, 'source');
  assertPositiveFinite(timeScale, 'timeScale');
  assertNonEmptyArray(locations, 'locations');
  const initialLocationIds =
    input.initialLocationIds ?? allocateScenarioLocationIds(input.agentCount, locations);
  if (initialLocationIds.length !== input.agentCount) {
    throw new Error('initialLocationIds length must equal agentCount');
  }
  const residenceLocationIds =
    input.residenceLocationIds ?? allocateScenarioResidenceLocationIds(input.agentCount, locations);
  if (residenceLocationIds.length !== input.agentCount) {
    throw new Error('residenceLocationIds length must equal agentCount');
  }

  return {
    id: input.id,
    name: input.name,
    description: input.description,
    clock: input.clock ?? { now: 0, tickDurationMs: 1000 },
    timeScale,
    locations,
    agentSeeds: createAivilizationPopulationAgentSeeds({
      agentCount: input.agentCount,
      ...(input.idPrefix === undefined ? {} : { idPrefix: input.idPrefix }),
      ...(input.displayNamePrefix === undefined
        ? {}
        : { displayNamePrefix: input.displayNamePrefix }),
      ...(input.startingIndex === undefined ? {} : { startingIndex: input.startingIndex }),
      ...(input.residentialTier === undefined ? {} : { residentialTier: input.residentialTier }),
      ...(input.serialDigits === undefined ? {} : { serialDigits: input.serialDigits }),
      locationIds: initialLocationIds,
      residenceLocationIds,
      source,
    }),
    source,
  };
}

/** Initial positions over `locations` by capacity, round robin (world founding allocation). */
export function allocateScenarioLocationIds(
  agentCount: number,
  locations: readonly TownLocationConfig[],
): readonly (LocationId | null)[] {
  assertPositiveInteger(agentCount, 'agentCount');
  assertNonEmptyArray(locations, 'locations');
  return allocateInitialLocationIds(agentCount, locations);
}

/** Homes over the residences of `locations`, sorted by ID (world founding allocation). */
export function allocateScenarioResidenceLocationIds(
  agentCount: number,
  locations: readonly TownLocationConfig[],
): readonly (LocationId | null)[] {
  assertPositiveInteger(agentCount, 'agentCount');
  assertNonEmptyArray(locations, 'locations');
  return allocateResidenceLocationIds(agentCount, locations);
}

function formatAgentSerial(value: number, width = 3): string {
  return String(value).padStart(width, '0');
}

function assertNonEmptyString(value: string, name: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}

function assertNonEmptyArray<TValue>(values: readonly TValue[], name: string): void {
  if (values.length === 0) {
    throw new Error(`${name} must not be empty`);
  }
}
