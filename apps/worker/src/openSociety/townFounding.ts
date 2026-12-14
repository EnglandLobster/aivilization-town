import {
  allocateFoundingResidents,
  createBankState,
  createWorldProjection,
  explicitPopulation,
  generatePopulation,
  newcomerGenerator,
  type FoundedTownLayout,
  type FoundingResident,
  type Physiology,
  type TownDefinition,
  type WorldAgentState,
  type WorldEnterpriseState,
  type WorldProjection,
} from '@aivilization/world';

/** Provenance of a town founded with the explicit residents its definition lists. */
export const EXPLICIT_RESIDENTS_VERSION = 'town-definition-explicit-residents-v1';

/**
 * Every founding resident's body: full at the rhythm's maximum in towns with continuity, else the
 * definition's physiology maximum.
 */
function foundingBody(
  definition: TownDefinition,
  physiologyMaximum: number | undefined,
): Physiology {
  return physiologyMaximum === undefined
    ? definition.society.physiology.maximum
    : { energy: physiologyMaximum, satiety: physiologyMaximum, health: physiologyMaximum };
}

/**
 * Who the town starts with: its definition's explicit residents, or `count` residents from its
 * generator, placed settlement by settlement. `initialization` absent is a town without continuity.
 */
export function foundingResidents(
  definition: TownDefinition,
  layout: FoundedTownLayout,
  input: {
    readonly seed: string;
    readonly count: number;
    /** Where founders start: spread over their settlement's places, or at its gateway. */
    readonly placement: 'settled' | 'newcomers';
    /** The generator's mode; absent in a town without continuity. */
    readonly initialization: 'settled' | 'newcomers' | undefined;
    readonly physiologyMaximum: number | undefined;
  },
): FoundingResident[] {
  const population = definition.founding.population;
  const body = foundingBody(definition, input.physiologyMaximum);
  if (population.kind === 'explicit') {
    const places = new Set(layout.locations.map((location) => location.locationId));
    const founders = explicitPopulation(population, body);
    for (const founder of founders)
      for (const at of [founder.locationId, founder.residenceLocationId])
        if (at !== null && !places.has(at)) throw new Error(`unknown-founding-place:${at}`);
    return founders;
  }
  const places = allocateFoundingResidents(layout, input.count, input.placement);
  return generatePopulation(population, {
    seed: input.seed,
    first: 0,
    count: input.count,
    body,
    ...(input.initialization === undefined ? {} : { initialization: input.initialization }),
    ...places,
  });
}

/**
 * Arrivals at creation positions `first`..`first + count - 1` from the town's newcomer generator,
 * with no place yet (immigration places them).
 */
export function generatedArrivals(
  definition: TownDefinition,
  input: {
    readonly seed: string;
    readonly first: number;
    readonly count: number;
    readonly physiologyMaximum: number | undefined;
  },
): FoundingResident[] {
  const { first, count } = input;
  if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(count) || count < 0)
    throw Error('invalid-newcomer-range');
  if (count === 0) return [];
  const generator = newcomerGenerator(definition.founding.population);
  if (generator === undefined) throw Error('town-population-has-no-newcomer-generator');
  return generatePopulation(generator, {
    seed: input.seed,
    first,
    count,
    body: foundingBody(definition, input.physiologyMaximum),
    ...(input.physiologyMaximum === undefined ? {} : { initialization: 'newcomers' as const }),
  });
}

/** The founding world: the layout's places and areas, the founders, the accounts and pools. */
export function foundingWorld(input: {
  readonly layout: FoundedTownLayout;
  readonly founders: readonly FoundingResident[];
  readonly treasury: number;
  readonly bankReserves: number;
  readonly marketPools: readonly {
    readonly commodity: string;
    readonly commodityReserve: number;
    readonly currencyReserve: number;
  }[];
  /** A definition's opening private firms (county-town-2024-v2); absent is a town without them. */
  readonly enterprises?: readonly WorldEnterpriseState[];
  /** Enterprise cash the opening holds; it is part of circulating money. */
  readonly enterpriseCash?: number;
  /** Founding life stage per resident (from county opening); absent on definitions without ages. */
  readonly lifeStageByResident?: ReadonlyMap<string, NonNullable<WorldAgentState['lifeStage']>>;
}): WorldProjection {
  const { layout, founders, treasury, bankReserves } = input;
  return createWorldProjection({
    clock: { now: 0, tickDurationMs: 1000 },
    locations: layout.locations.map((location) => ({
      locationId: location.locationId,
      name: location.name,
      kind: location.kind,
      activityAffinities: location.activityAffinities,
      capacity: location.capacity,
      source: location.source,
      ...(location.mapPosition === undefined ? {} : { mapPosition: location.mapPosition }),
      ...(location.connections === undefined ? {} : { connections: location.connections }),
      ...(location.regionId === undefined ? {} : { regionId: location.regionId }),
      ...(location.areaId === undefined ? {} : { areaId: location.areaId }),
    })),
    ...(layout.areas === undefined ? {} : { areas: layout.areas }),
    agents: founders.map((founder) => {
      const lifeStage = input.lifeStageByResident?.get(founder.id);
      return {
        agentId: founder.id,
        locationId: founder.locationId,
        residenceLocationId: founder.residenceLocationId,
        physiology: founder.physiology,
        educationScore: founder.educationScore,
        balance: founder.balance,
        residentialTier: founder.residentialTier,
        job: founder.job,
        inventory: founder.inventory,
        ...(lifeStage === undefined ? {} : { lifeStage }),
        // Durables already in use at the opening, each wearing out on its own date.
        ...(founder.durablesInUse === undefined
          ? {}
          : {
              durableGoods: founder.durablesInUse.map((lot, index) => ({
                lotId: `opening:${founder.id}:durable:${index}`,
                commodityName: lot.commodity,
                quantity: lot.quantity,
                utilityPoints: lot.utilityPoints,
                acquiredAt: 0,
                expiresAt: lot.expiresAt,
              })),
            }),
      };
    }),
    marketPools: input.marketPools.map((pool) => ({
      commodity: pool.commodity,
      commodityReserve: pool.commodityReserve,
      currencyReserve: pool.currencyReserve,
    })),
    ...(input.enterprises === undefined || input.enterprises.length === 0
      ? {}
      : { enterprises: input.enterprises }),
    moneySupply:
      treasury +
      bankReserves +
      founders.reduce((sum, f) => sum + f.balance, 0) +
      (input.enterpriseCash ?? 0),
    treasury,
    bank: createBankState({ reserves: bankReserves }),
  });
}
