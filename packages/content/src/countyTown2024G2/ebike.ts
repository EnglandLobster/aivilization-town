/**
 * Generation-2 household electric bike (`ebike-mobility-v1`): one g2-only durable good, one
 * appliance-shop counter that sells it, and the opening defaults for households that already own
 * one. The good follows the ordinary goods/use-space/durable path: its use-space profile has a
 * utility coordinate and a 2190-day (6-year) service life, so using one creates a durable lot that
 * wears out on `DurableGoodExpired`.
 *
 * Everything here is generation-2 content; the v2/v2b/v3 catalogs and definitions stay untouched.
 */
import type { CommodityConfig } from '@aivilization/economy';
import type { EbikeTerms, TownDefinition } from '@aivilization/world';
import {
  COUNTY_V2_WHOLESALE_PRICES,
  countyV2OccupationWage,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2FoundingFact,
  type CountyV2Opening,
} from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

export const COUNTY_G2_EBIKE_GOOD_NAME = '电动车';
/** Reference (wholesale) price of one electric bike: 2,000 yuan. */
export const COUNTY_G2_EBIKE_WHOLESALE_PRICE = 200_000;
/** Service life in days (6 years), read through the use-space durability coordinate. */
export const COUNTY_G2_EBIKE_LIFETIME_DAYS = 2_190;
export const COUNTY_G2_EBIKE_UTILITY_POINTS = 30;

export const COUNTY_G2_EBIKE_TERMS: EbikeTerms = deepFreeze({
  version: 'ebike-mobility-v1',
  commodity: COUNTY_G2_EBIKE_GOOD_NAME,
  speedMPerSecond: 4.5,
  chargeKwhPerDay: 0.5,
  openingHouseholdShare: 0.75,
  shopEnterpriseId: 'retail-appliance',
  shopPlaceId: 'county-appliance',
  openingShopStock: 40,
  openingCounterShelf: 20,
  retailPriceCents: 240_000,
});

export const COUNTY_G2_EBIKE_GOOD: CommodityConfig = deepFreeze({
  name: COUNTY_G2_EBIKE_GOOD_NAME,
  unit: '辆',
  tier: 'TertiaryHighTech',
  minResidentialTier: null,
  role: 'durable',
  source: 'county-town-2024-g2 household durable',
  priceCategory: 'non-food',
  consumption: {
    kind: 'durable',
    utilityPoints: COUNTY_G2_EBIKE_UTILITY_POINTS,
    lifetimeSeconds: COUNTY_G2_EBIKE_LIFETIME_DAYS * DAY_MS,
  },
});

const PORT_GOOD = {
  commodity: COUNTY_G2_EBIKE_GOOD_NAME,
  unitWeightKg: 60,
  path: {
    referencePrice: COUNTY_G2_EBIKE_WHOLESALE_PRICE,
    meanReversion: 0.15,
    volatility: 0.02,
    min: Math.max(1, COUNTY_G2_EBIKE_WHOLESALE_PRICE * 0.5),
    max: COUNTY_G2_EBIKE_WHOLESALE_PRICE * 2,
  },
  importMarkup: 0.12,
  exportDiscount: 0.12,
  dailyImportDepth: 80,
  dailyExportDepth: 10,
};

/** Add the g2-only electric-bike good to the catalog, port, market reserve and material ids. */
export function withG2EbikeGoods(definition: TownDefinition): TownDefinition {
  const hasGood = definition.economy.goods.goods.some(
    (good) => good.name === COUNTY_G2_EBIKE_GOOD_NAME,
  );
  const goods = hasGood
    ? definition.economy.goods.goods
    : [...definition.economy.goods.goods, COUNTY_G2_EBIKE_GOOD];
  const w1 =
    definition.w1 === undefined
      ? undefined
      : {
          ...definition.w1,
          port: {
            ...definition.w1.port,
            goods: definition.w1.port.goods.some(
              (good) => good.commodity === COUNTY_G2_EBIKE_GOOD_NAME,
            )
              ? definition.w1.port.goods
              : [...definition.w1.port.goods, PORT_GOOD],
          },
        };
  const endowment = definition.founding.endowment;
  const reserves = endowment.marketReservesByGood;
  const marketReservesByGood =
    reserves === undefined || Object.hasOwn(reserves, COUNTY_G2_EBIKE_GOOD_NAME)
      ? reserves
      : {
          ...reserves,
          [COUNTY_G2_EBIKE_GOOD_NAME]: {
            commodityReserve: 200,
            currencyReserve: 200 * COUNTY_G2_EBIKE_WHOLESALE_PRICE,
          },
        };
  return {
    ...definition,
    economy: { ...definition.economy, goods: { ...definition.economy.goods, goods } },
    materials: {
      ...definition.materials,
      goodIds: {
        ...definition.materials.goodIds,
        [COUNTY_G2_EBIKE_GOOD_NAME]: 'county-g2-ebike',
      },
    },
    ...(w1 === undefined ? {} : { w1 }),
    founding: {
      ...definition.founding,
      endowment: {
        ...endowment,
        ...(marketReservesByGood === undefined ? {} : { marketReservesByGood }),
      },
    },
  };
}

function fraction(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return ((value >>> 0) % 10_000) / 10_000 + 0.0001;
}

function inventoryValue(
  inventory: Readonly<Record<string, number>>,
  overrides?: Readonly<Record<string, number>>,
): number {
  let total = 0;
  for (const [good, quantity] of Object.entries(inventory)) {
    const price = overrides?.[good] ?? COUNTY_V2_WHOLESALE_PRICES[good];
    if (price === undefined) throw new Error(`unknown-county-v2-good:${good}`);
    total += quantity * price;
  }
  return Math.round(total);
}

/**
 * Add the g2 appliance shop (`retail-appliance` at `county-appliance`) with electric bikes on its
 * opening stock, staffed by one adult the opening left without work. Idempotent.
 */
export function withG2EbikeOpening(opening: CountyV2Opening, seed: string): CountyV2Opening {
  const terms = COUNTY_G2_EBIKE_TERMS;
  if (opening.enterprises.some((enterprise) => enterprise.id === terms.shopEnterpriseId))
    return opening;
  const owners = new Set(opening.enterprises.map((enterprise) => enterprise.ownerId));
  const candidate = opening.residents
    .filter(
      (resident) =>
        resident.lifeStage === 'adult' &&
        !resident.retired &&
        resident.job === null &&
        resident.employerId === null &&
        !owners.has(resident.id),
    )
    .sort(
      (left, right) =>
        fraction(`${seed}:appliance-owner:${right.id}`) -
          fraction(`${seed}:appliance-owner:${left.id}`) || left.id.localeCompare(right.id, 'en'),
    )[0];
  if (candidate === undefined) return opening;
  const shopId = terms.shopEnterpriseId;
  const ownerId = candidate.id;
  const wage = countyV2OccupationWage('店主') || 15_000;
  const inventory = { [terms.commodity]: terms.openingShopStock, 家电: 8 };
  const overrides = {
    ...(opening.referencePriceOverrides ?? {}),
    [terms.commodity]: COUNTY_G2_EBIKE_WHOLESALE_PRICE,
  };
  const shop: CountyV2Enterprise = {
    id: shopId,
    name: '家电行',
    chain: 'light-industry',
    industryTag: 'retail',
    form: 'sole',
    ownerId,
    partnerIds: [],
    placeId: terms.shopPlaceId,
    employeeIds: [],
    cash: 6_000_000,
    fixedCapitalValue: 3_000_000,
    monthlyRent: 90_000,
    inventory,
    buildings: [],
    note: '家电行（卖家电和电动车）',
  };
  const contract: CountyV2EmploymentContract = {
    contractId: `ctv2-c-${shopId}-${ownerId}`,
    employeeId: ownerId,
    employerId: shopId,
    employerKind: 'private',
    occupationName: '店主',
    industryTag: 'retail',
    workplaceId: terms.shopPlaceId,
    dailyWage: wage,
    weeklyHours: 40,
    shift: 'day',
    termMs: 2 * YEAR_MS,
  };
  const residents = opening.residents.map((resident) =>
    resident.id === ownerId
      ? {
          ...resident,
          job: '店主',
          employerId: shopId,
          employerKind: 'private' as const,
          background: 'private wage or own account',
          locationId: resident.residenceLocationId,
        }
      : resident,
  );
  const enterprises = [...opening.enterprises, shop];
  const employmentContracts = [...opening.employmentContracts, contract];
  const parcels = [
    ...opening.parcels,
    {
      version: 'land-tenure-v1' as const,
      parcelId: `parcel-e-${shopId}`,
      owner: 'public' as const,
      areaSqm: 2_400,
      use: 'production',
    },
  ];
  const leases = [
    ...opening.leases,
    {
      version: 'land-tenure-v1' as const,
      leaseId: `lease-e-${shopId}`,
      parcelId: `parcel-e-${shopId}`,
      lessorId: 'public',
      lesseeId: shopId,
      use: 'production' as const,
      from: 0,
      to: 10 * YEAR_MS,
      rentPerPeriod: shop.monthlyRent,
      due: {
        version: 'due-schedule-v1' as const,
        cadence: 'monthly' as const,
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: true,
    },
  ];
  const inventoryValueOfShop = inventoryValue(inventory, overrides);
  const foundingFacts: CountyV2FoundingFact[] = [
    ...opening.foundingFacts.map((fact) => {
      if (fact.kind !== 'resident-founded' || fact.subject !== ownerId) return fact;
      return {
        ...fact,
        detail: {
          ...fact.detail,
          job: '店主',
          employerId: shopId,
        },
      };
    }),
    {
      id: `ctv2-fact-enterprise-${shopId}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: shopId,
      detail: {
        name: shop.name,
        chain: shop.chain,
        ownerId: ownerId,
        employeeIds: shop.employeeIds,
        cash: shop.cash,
        inventoryValue: inventoryValueOfShop,
        placeId: shop.placeId,
      },
    },
    {
      id: `ctv2-fact-contract-${contract.contractId}`,
      kind: 'employment-started',
      at: 0,
      subject: ownerId,
      detail: {
        employerId: shopId,
        employerKind: 'private',
        occupationName: '店主',
        dailyWage: wage,
      },
    },
    {
      id: `ctv2-fact-lease-lease-e-${shopId}`,
      kind: 'lease-signed',
      at: 0,
      subject: shopId,
      detail: { parcelId: `parcel-e-${shopId}`, rentPerPeriod: shop.monthlyRent },
    },
  ];
  const openingBalanceSheet = {
    ...opening.openingBalanceSheet,
    accounts: opening.openingBalanceSheet.accounts.map((account) => {
      if (account.sector !== 'enterprise') return account;
      const cash = account.cash + shop.cash;
      return {
        ...account,
        cash,
        deposits: account.deposits === 0 ? 0 : Math.round(cash * 0.2),
        inventoryValue: account.inventoryValue + inventoryValueOfShop,
        fixedCapitalValue: account.fixedCapitalValue + shop.fixedCapitalValue,
      };
    }),
  };
  return deepFreeze({
    ...opening,
    residents,
    enterprises,
    employmentContracts,
    parcels,
    leases,
    foundingFacts,
    openingBalanceSheet,
    referencePriceOverrides: overrides,
  });
}
