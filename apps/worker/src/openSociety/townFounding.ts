import {
  createBankState,
  createWorldProjection,
  explicitPopulation,
  type FoundedTownLayout,
  type FoundingResident,
  type TownDefinition,
  type WorldAgentState,
  type WorldEnterpriseState,
  type WorldProjection,
} from '@aivilization/world';

/** Provenance of a town founded with the explicit residents its definition lists. */
export const EXPLICIT_RESIDENTS_VERSION = 'town-definition-explicit-residents-v1';

/** Who the town starts with: the residents its definition lists, each where it says. */
export function foundingResidents(
  definition: TownDefinition,
  layout: FoundedTownLayout,
  physiologyMaximum: number,
): FoundingResident[] {
  const places = new Set(layout.locations.map((location) => location.locationId));
  const founders = explicitPopulation(definition.founding.population, {
    energy: physiologyMaximum,
    satiety: physiologyMaximum,
    health: physiologyMaximum,
  });
  for (const founder of founders)
    for (const at of [founder.locationId, founder.residenceLocationId])
      if (at !== null && !places.has(at)) throw new Error(`unknown-founding-place:${at}`);
  return founders;
}

/** The founding world: the layout's places and areas, the founders, the accounts and pools. */
export function foundingWorld(input: {
  readonly layout: FoundedTownLayout;
  readonly founders: readonly FoundingResident[];
  /** The hour of the first day the town opens at (ms). */
  readonly opensAt?: number;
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
    clock: { now: input.opensAt ?? 0, tickDurationMs: 1000 },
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
