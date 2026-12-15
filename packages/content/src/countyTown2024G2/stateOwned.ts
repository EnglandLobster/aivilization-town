/**
 * Generation-2 state-owned public-utility enterprises (`state-owned-v1`).
 *
 * Separation of public utilities (state-owned, owned by the town) from private firms:
 * - `power-station` (镇变电所, electricity): state-owned grid distribution utility. Real county
 *   substations buy bulk electricity from the external grid and step it down for the town rather
 *   than running diesel generators continuously (burning 0.27L diesel/kWh at 2.06元/kWh vs 0.75元/kWh
 *   grid power caused massive Day-1 losses and waste piles in live-run-12). Its default opening
 *   production line is therefore cleared (distribution mode); backup diesel generation
 *   (`generate-electricity`) remains available in the `energy` recipe table if the appointed
 *   manager explicitly chooses to switch it on.
 * - `water-works` (镇供水站, water): state-owned water supply utility at `county-water`, staffed
 *   by a town-appointed resident manager so town water supply has a real operating enterprise and
 *   continuous supply backstop alongside electricity.
 * - Public schools (`public-school`, `public-middle`, `public-vocational`), clinic (`public-clinic`),
 *   sanitation (`public-sanitation`), government (`public-office`), and public transit
 *   (`publicTransit`) are already public town institutions outside private ownership.
 * - All remaining 23 commercial, agricultural, manufacturing and catering firms stay `'private'`.
 *
 * Data only; historical v0/v2/v2b/v3 definitions are untouched.
 */
import {
  TOWN_ROAD_NETWORK_VERSION,
  type StateOwnedTerms,
  type TownDefinition,
} from '@aivilization/world';
import {
  countyV2InventoryValue,
  countyV2OccupationWage,
  type CountyV2Enterprise,
  type CountyV2Opening,
  type CountyV2UtilityConnection,
} from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_WATER_LOCATION = 'county-water';
export const COUNTY_G2_WATER_ENTERPRISE_ID = 'water-works';
export const COUNTY_G2_POWER_ENTERPRISE_ID = 'power-station';

const EAST_DISTRICT = 'district-east-industrial-logistics';
const DAY_MS = 86_400_000;

/** Default governed state-owned utility parameters for county-g2 (150/300 bands). */
export const COUNTY_G2_STATE_OWNED_TERMS: StateOwnedTerms = deepFreeze({
  version: 'state-owned-v1',
  enterprises: [
    {
      enterpriseId: COUNTY_G2_POWER_ENTERPRISE_ID,
      commodity: '电',
      minPrice: 60, // 0.60 元/度
      maxPrice: 120, // 1.20 元/度
      defaultPrice: 85, // 0.85 元/度 (covers 0.75 元外地电网批发价 + 运维)
      dailySubsidyCap: 5_000_000, // 50,000 元/天
      cashFloor: 2_000_000, // 20,000 元现金底线
      minShelfTarget: 1_000, // 保底 1,000 度电在架/在库不断供
      openingShelf: 2_000,
      householdUsage: { baseDailyPerSize: 4, perOccupantDaily: 3 },
    },
    {
      enterpriseId: COUNTY_G2_WATER_ENTERPRISE_ID,
      commodity: '水',
      minPrice: 250, // 2.50 元/吨
      maxPrice: 450, // 4.50 元/吨
      defaultPrice: 350, // 3.50 元/吨 (covers 3.20 元外地进价 + 运维)
      dailySubsidyCap: 3_000_000, // 30,000 元/天
      cashFloor: 1_500_000, // 15,000 元现金底线
      minShelfTarget: 500, // 保底 500 吨水在架/在库不断供
      openingShelf: 1_000,
      householdUsage: { baseDailyPerSize: 0.5, perOccupantDaily: 0.5 },
    },
  ],
});

/**
 * Transform a county-g2 (150/300) opening so `power-station` is state-owned in grid-distribution
 * mode (no forced diesel-burning line) and `water-works` is founded as a state-owned utility at
 * `county-water`. Deterministic and balance-sheet-exact.
 */
export function withG2StateOwnedOpening(opening: CountyV2Opening): CountyV2Opening {
  const hasPower = opening.enterprises.some((e) => e.id === COUNTY_G2_POWER_ENTERPRISE_ID);
  if (!hasPower) return opening;

  const updatedEnterprises: CountyV2Enterprise[] = opening.enterprises.map((enterprise) => {
    if (enterprise.id !== COUNTY_G2_POWER_ENTERPRISE_ID) return enterprise;
    const { productionRecipeId: _dieselLine, ...rest } = enterprise;
    void _dieselLine;
    return {
      ...rest,
      ownership: 'state-owned',
      note: '国营镇变电所（归镇所有，默认购外地电网降压转供，也可启用备用柴油发电；管事人不得注销，亏空由镇财政按规兜底）',
    };
  });

  // Pick a deterministic unassigned working-age adult to manage `water-works`.
  const waterManager = opening.residents.find(
    (resident) =>
      resident.lifeStage === 'adult' &&
      !resident.retired &&
      resident.employerId === null &&
      resident.job === null,
  );
  const householdIds = new Set(opening.households.map((h) => h.householdId));
  // Every household in county-g2 receives metered power and water supplied by the state-owned
  // stations (replacing v2's partial 18% flat-rate electric connections).
  const utilityConnections: CountyV2UtilityConnection[] = [
    ...opening.utilityConnections.filter((conn) => !householdIds.has(conn.accountId)),
    ...opening.households.flatMap((household) => [
      {
        connectionId: `conn-g2-electric-${household.householdId}`,
        accountId: household.householdId,
        carrier: '电',
        mode: 'metered' as const,
        meterId: `meter-g2-electric-${household.householdId}`,
      },
      {
        connectionId: `conn-g2-water-${household.householdId}`,
        accountId: household.householdId,
        carrier: '水',
        mode: 'metered' as const,
        meterId: `meter-g2-water-${household.householdId}`,
      },
    ]),
  ];

  if (waterManager === undefined) {
    return deepFreeze({ ...opening, enterprises: updatedEnterprises, utilityConnections });
  }

  const waterCash = 4_000_000;
  const waterFixedCapital = 16_000_000;
  const waterInventory: Readonly<Record<string, number>> = { 水: 1_500, 电: 200, 工具: 6 };
  const waterInventoryValue = countyV2InventoryValue(waterInventory);
  const waterEnterprise: CountyV2Enterprise = {
    id: COUNTY_G2_WATER_ENTERPRISE_ID,
    name: '镇供水站',
    chain: 'energy-machinery',
    industryTag: 'public-service',
    form: 'cooperative',
    ownerId: waterManager.id,
    partnerIds: [],
    placeId: COUNTY_G2_WATER_LOCATION,
    employeeIds: [],
    cash: waterCash,
    fixedCapitalValue: waterFixedCapital,
    monthlyRent: 0,
    inventory: waterInventory,
    buildings: [],
    ownership: 'state-owned',
    note: '国营镇供水站（归镇所有，保障全镇不断水；管事人不得注销，亏空由镇财政按规兜底）',
  };

  const enterprises = [...updatedEnterprises, waterEnterprise];
  const residents = opening.residents.map((resident) =>
    resident.id === waterManager.id
      ? {
          ...resident,
          job: '五金工',
          employerId: COUNTY_G2_WATER_ENTERPRISE_ID,
          employerKind: 'self' as const,
          locationId: resident.residenceLocationId,
        }
      : resident,
  );
  const waterWage = countyV2OccupationWage('五金工');
  const employmentContracts = [
    ...opening.employmentContracts,
    {
      contractId: `ctv2-emp-${COUNTY_G2_WATER_ENTERPRISE_ID}-${waterManager.id}`,
      employerId: COUNTY_G2_WATER_ENTERPRISE_ID,
      employerKind: 'private' as const,
      industryTag: 'public-service',
      workplaceId: COUNTY_G2_WATER_LOCATION,
      employeeId: waterManager.id,
      occupationName: '五金工',
      dailyWage: waterWage,
      weeklyHours: 40,
      shift: 'day' as const,
      termMs: 365 * DAY_MS,
    },
  ];
  const foundingFacts = [
    ...opening.foundingFacts,
    {
      id: `ctv2-fact-enterprise-${COUNTY_G2_WATER_ENTERPRISE_ID}`,
      kind: 'enterprise-founded' as const,
      at: 0,
      subject: COUNTY_G2_WATER_ENTERPRISE_ID,
      detail: {
        name: waterEnterprise.name,
        chain: waterEnterprise.chain,
        ownerId: waterEnterprise.ownerId,
        employeeIds: waterEnterprise.employeeIds,
        cash: waterEnterprise.cash,
        inventoryValue: waterInventoryValue,
        placeId: waterEnterprise.placeId,
        ownership: 'state-owned',
      },
    },
  ];
  const openingBalanceSheet = {
    ...opening.openingBalanceSheet,
    accounts: opening.openingBalanceSheet.accounts.map((account) =>
      account.sector === 'enterprise'
        ? {
            ...account,
            cash: account.cash + waterCash,
            deposits: Math.round((account.cash + waterCash) * 0.2),
            inventoryValue: account.inventoryValue + waterInventoryValue,
            fixedCapitalValue: account.fixedCapitalValue + waterFixedCapital,
          }
        : account,
    ),
  };

  return deepFreeze({
    ...opening,
    residents,
    enterprises,
    employmentContracts,
    utilityConnections,
    foundingFacts,
    openingBalanceSheet,
  });
}

/** Attach `county-water` place, district membership, and `gen2.stateOwned` terms to county-g2. */
export function withG2StateOwned(
  definition: TownDefinition,
  opening: CountyV2Opening,
): TownDefinition {
  const hasWater = opening.enterprises.some((e) => e.id === COUNTY_G2_WATER_ENTERPRISE_ID);
  const hasPower = opening.enterprises.some((e) => e.id === COUNTY_G2_POWER_ENTERPRISE_ID);
  if (!hasPower && !hasWater) return definition;

  const spatial = definition.spatial;
  const roadNetwork =
    spatial.layout === 'explicit-areas' && spatial.version === TOWN_ROAD_NETWORK_VERSION;
  const hasWaterPlace =
    spatial.layout === 'explicit-areas' &&
    spatial.places.some((p) => p.locationId === COUNTY_G2_WATER_LOCATION);
  const nextSpatial =
    !hasWater || spatial.layout !== 'explicit-areas'
      ? spatial
      : {
          ...spatial,
          placeTypes: {
            ...spatial.placeTypes,
            供水站: {
              role: 'production' as const,
              activityAffinities: ['work', 'produce', 'trade'] as const,
            },
          },
          ...(hasWaterPlace
            ? {}
            : {
                places: [
                  ...spatial.places,
                  {
                    locationId: COUNTY_G2_WATER_LOCATION,
                    name: '镇供水站',
                    type: '供水站',
                    capacity: 16,
                    areaId: 'county-seat',
                  },
                ],
              }),
          ...(roadNetwork || hasWaterPlace
            ? {}
            : {
                links: [
                  ...spatial.links,
                  { from: 'county-gate', to: COUNTY_G2_WATER_LOCATION, travelDurationSeconds: 300 },
                ],
              }),
        };

  const activeEntries = COUNTY_G2_STATE_OWNED_TERMS.enterprises.filter((entry) =>
    opening.enterprises.some((firm) => firm.id === entry.enterpriseId),
  );
  const priceByCarrier = new Map(
    activeEntries.map((entry) => [entry.commodity, entry.defaultPrice]),
  );

  const w3 = definition.w3;
  const nextW3 =
    w3?.districts === undefined
      ? w3
      : {
          ...w3,
          districts: {
            ...w3.districts,
            districts: hasWater
              ? w3.districts.districts.map((district) =>
                  district.districtId === EAST_DISTRICT
                    ? {
                        ...district,
                        placeIds: district.placeIds.includes(COUNTY_G2_WATER_LOCATION)
                          ? district.placeIds
                          : [...district.placeIds, COUNTY_G2_WATER_LOCATION],
                      }
                    : district,
                )
              : w3.districts.districts,
            ...(w3.districts.utilityLaw === undefined
              ? {}
              : {
                  utilityLaw: {
                    ...w3.districts.utilityLaw,
                    tariffs: w3.districts.utilityLaw.tariffs.map((tariff) => {
                      const defaultPrice = priceByCarrier.get(tariff.carrier);
                      return defaultPrice === undefined
                        ? tariff
                        : { ...tariff, meteredUnitPrice: defaultPrice };
                    }),
                  },
                }),
          },
        };

  return {
    ...definition,
    spatial: nextSpatial,
    ...(nextW3 === undefined ? {} : { w3: nextW3 }),
    gen2: {
      ...definition.gen2!,
      ...(activeEntries.length === 0
        ? {}
        : {
            stateOwned: {
              version: 'state-owned-v1',
              enterprises: activeEntries,
            },
          }),
    },
  };
}
