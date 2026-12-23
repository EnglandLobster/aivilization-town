/**
 * `county-town-2024-g2`: the first generation-2 definition (owner decision 2026-12-12).
 *
 * It is `county-town-2024-v3` for the same size and seed plus the `gen2` part (`gen2.ts`): the
 * agreements, affordance menus, habits and human units contracts, and the experiment substrate's
 * clauses (loan due settlement, the stakes ledger, mood v3). Generation 1 (v0 … v5) is frozen at
 * git tag `society-gen1`; its towns replay and continue there.
 *
 * Size, seed and endowment are founding parameters. The `gen2.opening` clause says all four things an
 * opening follows from (headcount, seed, endowment, id prefix), so any reader draws the same opening
 * from the definition alone, whether the town stands alone or is one of several.
 *
 * - an endowed town (`townOpening.ts`): from 40 to 300 people in the trades of its endowment. A
 *   town alone has the county's; a member of a civilization has its own.
 * - `county-street`, 40 people (`fishbowl.ts`): the same families with their jobs and opening
 *   circumstances written by hand (`circumstances.ts`), public posts paid below the private trades
 *   of the same tier, one public opening, and a public purse that can run out.
 */
import type { PortGoodTerms } from '@aivilization/economy';
import {
  COUNTY_OPENING_VERSION,
  type CountyOpeningTerms,
  type EquipmentTerms,
  type Gen2Terms,
  type TownDefinition,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_DEFAULT_SEED, type CountyOpening } from './base';
import { countyTownV2bDefinitionOf } from './base/w2b';
import { countyTownV3DefinitionOf } from './base/w3';
import { fishbowlCircumstances, fishbowlTenancies } from './circumstances';
import { withShopfronts } from './shopfronts';
import { buildG2OpeningTenancies, withOpeningTenure } from './tenure';
import { calibratedLandRent, fishbowlFirmMonths } from './rentCalibration';
import {
  countyFishbowlOpening,
  FISHBOWL_BANK_RESERVES,
  FISHBOWL_PUBLIC_OCCUPATIONS,
  FISHBOWL_PUBLIC_WAGE_SHARE,
  FISHBOWL_SIZE,
  FISHBOWL_PASSERS_BY,
  g2PassersBy,
  FISHBOWL_PUBLIC_OPENINGS,
  FISHBOWL_TREASURY,
  openingPublicPosts,
} from './fishbowl';
import { G2_LIVING_NEEDS, withDurablesInUse } from './living';
import { COUNTY_ENDOWMENT_ID, townEndowment, type PortAdvantage } from './endowments';
import { g2HomeBeds, isG2TownSize, SINGLE_TOWN_ID_PREFIX } from './households';
import { endowedTownOpening } from './townOpening';
import { assertCountyG2UseSpaceAudit, withG2UseSpace } from './useSpace';
import {
  G2_LABOUR_MINUTES,
  G2_NOT_TRANSPORTABLE,
  G2_PORT_EXPORT_DISCOUNTS,
  G2_RECIPE_INPUTS,
} from './labour';
import { GEN2_CLAUSES, GEN2_SCALE_SCHEDULING } from './gen2';
import { G2_INDUSTRY_TERMS } from './industry';
import { withoutFakeServiceGoods } from './fakeServices';
import { withG2Commons } from './commons';
import { withG2GrowthClock } from './growthClock';
import { COUNTY_G2_OUTWORK } from './outwork';
import { COUNTY_G2_ONLINE_TRADE } from './onlineTrade';
import { COUNTY_G2_MARKET_CALENDAR } from './marketCalendar';
import { COUNTY_G2_TOWN_RULES } from './townRules';
import { withG2StandingCrops } from './standingCrops';
import {
  COUNTY_G2_POWER_ENTERPRISE_ID,
  COUNTY_G2_WATER_ENTERPRISE_ID,
  withG2StateOwned,
  withG2WaterRecipe,
} from './stateOwned';
import { busRideSeconds, countyG2RoadNetworkSpatial } from './map';
import { withG2ValueLevel } from './valueLevel';
import { withG2Transfers } from './transfers';
import { withG2EbikeGoods, COUNTY_G2_EBIKE_TERMS } from './ebike';
import { COUNTY_G2_VENUE_TABLES_TERMS } from './leisure';

export const COUNTY_G2_DEFINITION_ID = 'county-town-2024-g2';
/** The forty-person street, whose jobs and circumstances are written by hand. */
export const COUNTY_STREET_ENDOWMENT_ID = 'county-street';

export const COUNTY_G2_CANONICAL_SIZE = 150;
/** The street's default seed; a larger town alone keeps the county default. */
export const COUNTY_G2_FISHBOWL_DEFAULT_SEED = 's0';
const defaultSeed = (n: number) =>
  n === FISHBOWL_SIZE ? COUNTY_G2_FISHBOWL_DEFAULT_SEED : COUNTY_DEFAULT_SEED;

/** The opening of a town that stands alone: at forty the street, else the county's trades. */
const aloneOpening = (size: number, seed: string): CountyOpeningTerms => ({
  version: COUNTY_OPENING_VERSION,
  size,
  seed,
  endowment: size === FISHBOWL_SIZE ? COUNTY_STREET_ENDOWMENT_ID : COUNTY_ENDOWMENT_ID,
  idPrefix: SINGLE_TOWN_ID_PREFIX,
});

/** The track ④ clauses every g2 town carries beside `GEN2_CLAUSES`. */
const SUBSTRATE_CLAUSES = {
  stakes: { version: 'stakes-v1' },
  mood: { version: 'resident-mood-v3' },
  /**
   * 镇上的民意（2026-12-14 主人）：镇长和法官由各户一户一票选出，任满再投；居民联名到全镇三分之一，
   * 就全户表决「换掉某个干部」或「撤回干部的某个决定」。代码只查硬条件、数票，干得好不好由镇上的人
   * 自己判断。开局和去世留下的空缺，县里先临时指定一个人代理到下一次投票（公务员优先）。
   */
  governance: {
    version: 'town-voice-v1',
    appointments: [
      { officeId: 'mayor', occupations: ['公务员'] },
      { officeId: 'judge', occupations: ['公务员'] },
    ],
    petitionShare: 1 / 3,
    ballotWindowMs: 86_400_000,
  },
} as const satisfies Partial<Gen2Terms>;

/**
 * town-clinic-v1: the town clinic's doctor and nurse see patients there; the fee is the clinic's
 * income into the treasury that pays them (before: a fee to the outside, anywhere, staff or not).
 */
const G2_CLINIC = { version: 'town-clinic-v1', staffOccupations: ['医生', '护士'] } as const;

const DAY_MS = 86_400_000;

/**
 * The elected offices of a g2 town (public-offices-v1): a mayor over the town's money and posts,
 * and a judge who rules the cases no agreement named an arbitrator for. Every seat starts vacant;
 * its first election closes at the end of day one; a three-day term. Salaries per day from the
 * treasury, beside a public post's day wage.
 */
const G2_OFFICES = [
  {
    id: 'mayor',
    title: '镇长',
    actions: [
      'set-tax',
      'set-budget',
      'pay',
      'set-employment',
      'set-relief',
      'set-subsidy',
      'set-sector-tax',
      'set-commons-rules',
      'set-town-rule',
      'set-state-owned',
      'set-bank',
    ],
    termMs: 3 * DAY_MS,
    salaryPerDay: 5_000,
  },
  {
    id: 'judge',
    title: '法官',
    actions: ['rule-case'],
    termMs: 3 * DAY_MS,
    salaryPerDay: 4_000,
  },
] as const;

/**
 * The county-appointed mayor decides public matters directly (appointed-governance-v1): a setting
 * he changes is not held to a step of the old one (a zero relief can be switched on); the pay share
 * a day stays a tenth of the treasury.
 */
function g2Scale(base: TownDefinition['scale']): NonNullable<TownDefinition['scale']> {
  return { ...base, officeChecks: { maxDailyPayShare: 0.1, maxParameterStep: 1_000 } };
}

/** Founding parcel-network terms (`town-logistics-v1`) for `county-g2` towns. */
const G2_LOGISTICS: NonNullable<NonNullable<TownDefinition['institutions']>['logistics']> = {
  standard: {
    baseFee: 200,
    feePerMinute: 5,
    feePerUnit: 20,
    speedFactor: 3,
    dailyCapacityUnitsPerSettlement: 200,
  },
  express: {
    baseFee: 500,
    feePerMinute: 15,
    feePerUnit: 50,
    speedFactor: 1,
    dailyCapacityUnitsPerSettlement: 50,
  },
  holdingMs: 3 * 86_400_000,
};

/** The g2 institutions on top of a base: the appointed offices and the parcel network. */
function g2Institutions(base: TownDefinition['institutions']): TownDefinition['institutions'] {
  return { ...base, offices: G2_OFFICES, logistics: base.logistics ?? G2_LOGISTICS };
}

/**
 * The g2 homes, with the beds the town's own families take (`households.ts`).
 * The g2 town uses the road-network county map (`map.ts`); generation-1 explicit layouts keep
 * their old places untouched.
 */
function g2Spatial(
  base: TownDefinition['spatial'],
  opening: CountyOpening,
): TownDefinition['spatial'] {
  if (base.layout !== 'explicit-areas') return base;
  const includeWater = opening.enterprises.some(
    (enterprise) => enterprise.id === COUNTY_G2_WATER_ENTERPRISE_ID,
  );
  return countyG2RoadNetworkSpatial({
    opening,
    homeCapacity: g2HomeBeds(opening.residents),
    includeWater,
  });
}

/** The two bus lines' in-vehicle time comes from the map's road distance. */
function g2Transit(
  w3: NonNullable<TownDefinition['w3']>,
  spatial: TownDefinition['spatial'],
): NonNullable<TownDefinition['w3']> {
  if (w3.transit === undefined) return w3;
  if (spatial.layout !== 'explicit-areas' || spatial.version === 'town-explicit-areas-v1')
    return w3;
  return {
    ...w3,
    transit: {
      ...w3.transit,
      lines: spatial.transitLines.map((line) => ({
        version: 'cross-district-transit-v1' as const,
        lineId: line.lineId,
        fromAreaId: line.fromAreaId,
        toAreaId: line.toAreaId,
        headwayMs: line.headwayMs,
        seatCapacity: line.seatCapacity,
        farePerSegment: line.farePerSegment,
        rideSeconds: busRideSeconds(spatial, line.stops),
        ...(line.waitForNextSeat === true ? { waitForNextSeat: true as const } : {}),
      })),
    },
  };
}

/**
 * The g2 society terms on top of a base: the staffed public clinic, and no exogenous v0 housing
 * upkeep. Generation-2 homes are held by real titles or domestic tenancies (`opening-tenure-v1`);
 * county-v2 set tier-1 upkeep to 0 but spread v0's `landValueCoefficientPerHour: 100` on top of
 * `amm-pools` land value, silently draining 11–49 yuan/resident/hour into
 * `external:housing-maintenance`. Land value also reads domestic cash rather than outside AMM pools.
 */
function g2Society(society: TownDefinition['society']): TownDefinition['society'] {
  return {
    ...society,
    healthcare: { ...society.healthcare, clinic: G2_CLINIC },
    survival: {
      ...society.survival,
      residentialUpkeep: {
        ...society.survival.residentialUpkeep,
        landValueCoefficientPerHour: 0,
      },
      landValue: {
        ...society.survival.landValue,
        liquiditySource: 'domestic-cash',
      },
    },
  };
}

/** Public occupations paid at the public share of their tier's anchor; one nurse post open. */
function fishbowlSociety(base: TownDefinition): TownDefinition['society'] {
  const occupations = base.society.occupations.occupations.map((occupation) =>
    (FISHBOWL_PUBLIC_OCCUPATIONS as readonly string[]).includes(occupation.name)
      ? { ...occupation, baseWage: Math.round(occupation.baseWage * FISHBOWL_PUBLIC_WAGE_SHARE) }
      : occupation,
  );
  // Every public post is filled at opening; the clinic's nurse post is the only public opening
  // (one admission per recruitment cycle, into its one vacant seat), the post three people
  // without work are after.
  const recruitment = base.society.jobApplication.recruitmentCycle;
  const occupationCapacityOverrides = {
    ...recruitment.occupationCapacityOverrides,
    ...Object.fromEntries(
      ['教师', '医生', '公务员', '环卫工', '职教教师'].map((name) => [name, 0] as const),
    ),
    护士: 1,
  };
  return {
    ...base.society,
    occupations: { ...base.society.occupations, occupations },
    jobApplication: {
      ...base.society.jobApplication,
      recruitmentCycle: { ...recruitment, occupationCapacityOverrides },
    },
  };
}

/**
 * The public employment of a town by its size: each public employer's occupations at its place and
 * the seats it has there (编制, its template's at this size), and a recruitment that opens only
 * those posts (live run 4: every occupation was a public one anywhere, so a firm's owner drew public
 * pay). A post admits into a vacant seat; who fills it, and how fast, is the town's recruitment.
 */
function publicEmploymentAtSize(base: TownDefinition, opening: CountyOpening) {
  const posts = openingPublicPosts(opening, {}, opening.n / 150);
  const occupations = new Set(posts.map(({ occupation }) => occupation));
  const application = base.society.jobApplication;
  return {
    posts,
    society: {
      ...base.society,
      jobApplication: {
        ...application,
        recruitmentCycle: {
          ...application.recruitmentCycle,
          occupationCapacityOverrides: Object.fromEntries(
            base.society.occupations.occupations
              .filter(({ name }) => !occupations.has(name))
              .map(({ name }) => [name, 0] as const),
          ),
        },
      },
    },
  };
}

/**
 * Shop rent is a period cost of holding premises, not an input consumed per unit made: the county
 * table carried it as a good (店铺租金) in every recipe, which no one holds, so nothing could ever
 * be made (live run 2). A g2 recipe lists only what physically goes into the product.
 */
const SHOP_RENT = '店铺租金';
function withoutRentInRecipes(definition: TownDefinition): TownDefinition {
  const strip = <T extends { readonly inputs: Readonly<Record<string, number>> }>(recipe: T): T => {
    if (!Object.hasOwn(recipe.inputs, SHOP_RENT)) return recipe;
    const { [SHOP_RENT]: _rent, ...inputs } = recipe.inputs;
    void _rent;
    return { ...recipe, inputs };
  };
  return {
    ...definition,
    economy: {
      ...definition.economy,
      goods: { ...definition.economy.goods, recipes: definition.economy.goods.recipes.map(strip) },
    },
    ...(definition.w1 === undefined
      ? {}
      : {
          w1: {
            ...definition.w1,
            production: {
              ...definition.w1.production,
              recipes: definition.w1.production.recipes.map(strip),
            },
          },
        }),
  };
}

/**
 * The g2 production table and outside market on a county base: recipes without shop rent, each at
 * its real labour time (`labour.ts`), and an outside market that trades only what can be carried.
 */
function g2Economy(definition: TownDefinition): TownDefinition {
  return withG2WaterRecipe(
    withG2ValueLevel(
      withTransportableTrade(withLabourTimes(withoutRentInRecipes(withG2EbikeGoods(definition)))),
    ),
  );
}

/**
 * Every recipe's session takes its real labour time (`G2_LABOUR_MINUTES`); a recipe the table
 * does not list keeps the county table's time. The port's export prices are calibrated per good
 * (`G2_PORT_EXPORT_DISCOUNTS`) so no recipe at its real time clears a profit against the port.
 */
function withLabourTimes(definition: TownDefinition): TownDefinition {
  if (definition.w1 === undefined) return definition;
  const workMsOf = (id: string, solved: number) => {
    const minutes = G2_LABOUR_MINUTES[id];
    return minutes === undefined ? solved : Math.round(minutes * 60_000);
  };
  const recipes = definition.w1.production.recipes.map((recipe) => {
    const workMs = workMsOf(recipe.id, recipe.skillRequirements[0]?.workMs ?? 1);
    const inputs = G2_RECIPE_INPUTS[recipe.id];
    return {
      ...recipe,
      ...(inputs === undefined ? {} : { inputs: { ...recipe.inputs, ...inputs } }),
      skillRequirements: recipe.skillRequirements.map((requirement) => ({
        ...requirement,
        workMs,
      })),
      siteCapacity: { ...recipe.siteCapacity, msPerSlot: Math.max(60_000, workMs) },
    };
  });
  // The legacy goods recipes mirror the process table one for one (those with an output).
  const made = recipes.filter((recipe) => Object.keys(recipe.outputs).length > 0);
  const legacy = definition.economy.goods.recipes.map((recipe, index) => {
    const source = made[index];
    return source !== undefined && Object.hasOwn(source.outputs, recipe.output)
      ? {
          ...recipe,
          timeCostSeconds: Math.max(1, Math.ceil(source.skillRequirements[0]!.workMs / 1_000)),
        }
      : recipe;
  });
  return {
    ...definition,
    economy: {
      ...definition.economy,
      goods: { ...definition.economy.goods, recipes: legacy },
    },
    w1: { ...definition.w1, production: { ...definition.w1.production, recipes } },
  };
}

/** Made-to-order meals and on-the-spot services are not marketed outside and have no port price. */
function withTransportableTrade(definition: TownDefinition): TownDefinition {
  const local = new Set(G2_NOT_TRANSPORTABLE);
  const endowment = definition.founding.endowment;
  return {
    ...definition,
    economy: {
      ...definition.economy,
      goods: {
        ...definition.economy.goods,
        goods: definition.economy.goods.goods.map((good) =>
          local.has(good.name) ? { ...good, marketed: false } : good,
        ),
      },
    },
    founding: {
      ...definition.founding,
      endowment: {
        ...endowment,
        ...(endowment.marketReservesByGood === undefined
          ? {}
          : {
              marketReservesByGood: Object.fromEntries(
                Object.entries(endowment.marketReservesByGood).filter(([good]) => !local.has(good)),
              ),
            }),
      },
    },
    ...(definition.w1 === undefined
      ? {}
      : {
          w1: {
            ...definition.w1,
            port: {
              ...definition.w1.port,
              goods: definition.w1.port.goods
                .filter((good) => !local.has(good.commodity))
                .map((good) => {
                  const discount = G2_PORT_EXPORT_DISCOUNTS[good.commodity];
                  return discount === undefined ? good : { ...good, exportDiscount: discount };
                }),
            },
          },
        }),
  };
}

/** The opening its terms describe: the same terms always give the same bytes. */
function openingOf(terms: CountyOpeningTerms): CountyOpening {
  return terms.endowment === COUNTY_STREET_ENDOWMENT_ID
    ? countyFishbowlOpening(terms.seed).opening
    : endowedTownOpening(terms);
}

/** The opening of a town that stands alone. */
export const countyG2Opening = (n: number, seed: string): CountyOpening =>
  openingOf(aloneOpening(n, seed));

/**
 * Experiment variants of the fishbowl (the registration's arms; each a different content digest
 * under the same id). `no-circumstances`: the opening without its debts, rivals and old quarrel
 * (E2 A=off). `traits`: every adult's opening background also carries three personality
 * adjectives from the v0 generator's tables (E2 B=strong). `public-premium-K`: public posts pay K
 * times the same private tier (E3 dose; the default fishbowl pays 0.85). `no-contact-book`: anyone
 * may message anyone (E6 information ablation).
 */
export type CountyG2Variant =
  | 'no-circumstances'
  | 'traits'
  | 'no-contact-book'
  | `public-premium-${'0.5' | '1' | '2' | '5'}`;
export const COUNTY_G2_VARIANTS: readonly CountyG2Variant[] = [
  'no-circumstances',
  'traits',
  'no-contact-book',
  'public-premium-0.5',
  'public-premium-1',
  'public-premium-2',
  'public-premium-5',
];

function withVariant(definition: TownDefinition, variant: CountyG2Variant): TownDefinition {
  if (variant === 'no-circumstances') {
    const { circumstances: _dropped, ...gen2 } = definition.gen2!;
    void _dropped;
    return { ...definition, gen2 };
  }
  if (variant === 'no-contact-book') {
    const information = { ...definition.w2b?.information };
    delete information['contact-book-v1'];
    return { ...definition, w2b: { ...definition.w2b!, information } };
  }
  if (variant === 'traits') {
    const population = definition.founding.population;
    if (population.kind !== 'explicit') return definition;
    const tables = [
      [
        '喜欢安静地阅读',
        '喜欢做饭与分享食物',
        '对手工和修理有兴趣',
        '爱逛街看新鲜事',
        '偏爱运动与户外活动',
        '喜欢音乐和创作',
        '喜欢研究生意与价格',
        '珍惜独处时间',
      ],
      [
        '遇到新事通常先观望',
        '有时会先尝试再考虑',
        '花钱时倾向谨慎',
        '愿为自己喜欢的体验多花一点',
        '比较在意自己的边界',
        '在意别人如何看待自己',
      ],
      [
        '不急于扩大交际圈',
        '有时愿意主动认识人',
        '更喜欢少数熟人的往来',
        '是否交往取决于当时的心情和经历',
      ],
    ] as const;
    const residents = population.residents.map((resident, index) =>
      resident.background === 'dependent'
        ? resident
        : {
            ...resident,
            background: `${resident.background}；${tables
              .map((table, column) => table[(index * (column + 3) + column) % table.length]!)
              .join('，')}`,
          },
    );
    return {
      ...definition,
      founding: { ...definition.founding, population: { ...population, residents } },
    };
  }
  const factor = Number(variant.slice('public-premium-'.length));
  const occupations = definition.society.occupations.occupations.map((occupation) =>
    (FISHBOWL_PUBLIC_OCCUPATIONS as readonly string[]).includes(occupation.name)
      ? {
          ...occupation,
          baseWage: Math.round((occupation.baseWage / FISHBOWL_PUBLIC_WAGE_SHARE) * factor),
        }
      : occupation,
  );
  return {
    ...definition,
    society: {
      ...definition.society,
      occupations: { ...definition.society.occupations, occupations },
    },
  };
}

/**
 * The county's W2b terms without the custom venues and bundles.
 */
function g2W2b(w2b: TownDefinition['w2b']): TownDefinition['w2b'] {
  if (w2b === undefined) return w2b;
  const rest = w2b;
  const { customVenue: _customVenue, bundles: _bundles, ...commerceRest } = rest.commerce ?? {};
  void _customVenue;
  void _bundles;
  const commerce =
    rest.commerce === undefined
      ? undefined
      : { ...commerceRest, venueTables: COUNTY_G2_VENUE_TABLES_TERMS };
  return commerce === undefined ? rest : { ...rest, commerce };
}

/**
 * Initial monthly sector-tax and sector-subsidy schedule for county-g2:
 * - agriculture receives a 5% monthly production subsidy paid from the `agriculture` budget account
 *   (when funded by the town's public budget), and pays 0% sector tax;
 * - commercial, catering, retail, food-processing and craft sectors pay their defined 2%–3% monthly
 *   sector tax above a 500-yuan monthly small-business exemption (`50_000` cents);
 * - public-service, health and education remain tax-exempt.
 * These are initial definition values only; the town or mayor may amend them via `set-sector-tax`.
 */
function g2SectorTax(definition: TownDefinition): TownDefinition {
  if (definition.w1 === undefined || definition.w2 === undefined) return definition;
  const items = definition.w2.sectorTax.items.map((item) => {
    if (item.industryTag === 'agriculture')
      return {
        industryTag: 'agriculture',
        rate: -0.05,
        threshold: 0,
        budgetAccountId: 'agriculture',
      };
    if (item.rate === 0) return { ...item };
    return {
      industryTag: item.industryTag,
      rate: item.rate,
      threshold: 50_000,
    };
  });
  const subsidyAccounts = items
    .map((item) => item.budgetAccountId)
    .filter((id): id is string => id !== undefined && id !== '');
  const townGovernance = definition.features.townGovernance;
  const nextTownGovernance =
    townGovernance === undefined
      ? undefined
      : {
          ...townGovernance,
          allowedBudgetServices: [
            ...new Set([...townGovernance.allowedBudgetServices, ...subsidyAccounts]),
          ],
        };
  const schedule = {
    version: 'sector-tax' as const,
    items,
  };
  return {
    ...definition,
    ...(nextTownGovernance === undefined
      ? {}
      : { features: { ...definition.features, townGovernance: nextTownGovernance } }),
    w1: {
      ...definition.w1,
      sectorTax: schedule,
    },
    w2: {
      ...definition.w2,
      sectorTax: schedule,
    },
  };
}

/**
 * equipment-depreciation-v1: each opening firm's equipment is its fixed capital in the county
 * table, worn straight-line over ten years (small-plant machinery and shop fittings: 8–12 years in
 * the enterprise income tax rules' minimum lives and common practice), carrying a 5% return (about
 * a one-year bank loan rate), over one 8-hour shift on 300 days a year.
 */
function g2Equipment(opening: CountyOpening): EquipmentTerms {
  return {
    version: 'equipment-depreciation-v1',
    annualDepreciation: 0.1,
    annualReturn: 0.05,
    operatingHoursPerYear: 2_400,
    firms: Object.fromEntries(
      opening.enterprises.map((firm) => [
        firm.id,
        {
          value: firm.fixedCapitalValue,
          ...(firm.productionRecipeId === undefined ? {} : { recipeId: firm.productionRecipeId }),
        },
      ]),
    ),
  };
}

/** A town opens at seven in the morning, when people are up and its shops are ready. */
const G2_OPENS_AT_MS = 7 * 3_600_000;

/**
 * The town's port as its endowment makes it: what it has in plenty is cheaper there and leaves in
 * larger lots, what it lacks is dearer and comes in larger ones. A price's band moves with its
 * reference and the port keeps its own margins, so no good clears a profit in one port.
 */
function withPortAdvantage(
  definition: TownDefinition,
  advantage: PortAdvantage | undefined,
): TownDefinition {
  const w1 = definition.w1;
  if (w1 === undefined || advantage === undefined) return definition;
  const cents = (value: number) => Math.max(1, Math.round(value * 100) / 100);
  const goods = w1.port.goods.map((good): PortGoodTerms => {
    const abundant = advantage.abundant.includes(good.commodity);
    if (!abundant && !advantage.scarce.includes(good.commodity)) return good;
    const price = abundant ? advantage.abundantPrice : advantage.scarcePrice;
    const referencePrice = cents(good.path.referencePrice * price);
    return {
      ...good,
      path: {
        ...good.path,
        referencePrice,
        min: Math.min(referencePrice, cents(good.path.min * price)),
        max: Math.max(referencePrice, cents(good.path.max * price)),
      },
      ...(abundant
        ? {
            dailyExportDepth: Math.max(
              1,
              Math.round(good.dailyExportDepth * advantage.exportDepth),
            ),
          }
        : {
            dailyImportDepth: Math.max(
              1,
              Math.round(good.dailyImportDepth * advantage.importDepth),
            ),
          }),
    };
  });
  return { ...definition, w1: { ...w1, port: { ...w1.port, goods } } };
}

/** Whoever moves in from outside is this town's own newcomer, with an id no other town gives. */
function withOwnNewcomers(definition: TownDefinition, idPrefix: string): TownDefinition {
  const candidates = definition.w3?.outsideCandidates;
  if (candidates === undefined || idPrefix === SINGLE_TOWN_ID_PREFIX) return definition;
  return {
    ...definition,
    w3: {
      ...definition.w3!,
      outsideCandidates: {
        ...candidates,
        idPrefix: `${idPrefix}${candidates.idPrefix}`,
        seed: `${idPrefix}${candidates.seed}`,
      },
    },
  };
}

/** What only the street has: its circumstances, its one tenancy, its road and its thin purse. */
function streetOf(seed: string) {
  const { opening, idOfRole } = countyFishbowlOpening(seed);
  const circumstances = fishbowlCircumstances(opening, idOfRole, seed);
  return {
    opening,
    tenancies: fishbowlTenancies(opening, idOfRole, circumstances),
    employment: (base: TownDefinition) => ({
      society: fishbowlSociety(base),
      posts: openingPublicPosts(opening, FISHBOWL_PUBLIC_OPENINGS),
    }),
    passersBy: FISHBOWL_PASSERS_BY,
    purse: { treasury: FISHBOWL_TREASURY, bankReserves: FISHBOWL_BANK_RESERVES },
    gen2: { circumstances },
  };
}

/** What a town of any other size or endowment has in their place. */
function endowedOf(terms: CountyOpeningTerms) {
  const opening = endowedTownOpening(terms);
  return {
    opening,
    tenancies: buildG2OpeningTenancies(opening, `${terms.idPrefix}${terms.seed}`),
    employment: (base: TownDefinition) => publicEmploymentAtSize(base, opening),
    // The season's visitors eat and sleep in town; no road brings others.
    passersBy: g2PassersBy({ noon: 0, dusk: 0 }),
    purse: {},
    gen2: { scheduling: GEN2_SCALE_SCHEDULING },
  };
}

/** The g2 definition of a town: v3 plus the generation-2 part, on the opening its terms describe. */
export function g2TownDefinition(id: string, terms: CountyOpeningTerms): TownDefinition {
  const street = terms.endowment === COUNTY_STREET_ENDOWMENT_ID;
  const { opening, tenancies, employment, passersBy, purse, gen2 } = street
    ? streetOf(terms.seed)
    : endowedOf(terms);
  const v3 = withG2Transfers(
    withoutFakeServiceGoods(
      countyTownV3DefinitionOf(countyTownV2bDefinitionOf(opening, terms.seed, id), opening, id),
    ),
    opening,
  );
  const base = withOwnNewcomers(
    withPortAdvantage(
      g2SectorTax(g2Economy(v3)),
      street ? undefined : townEndowment(terms.endowment).trade,
    ),
    terms.idPrefix,
  );
  // The rent of a firm's land is paid out of its trade: a quarter of an ordinary month's margin
  // at most (`rentCalibration.ts`), the opening cash only a buffer.
  const landRents = new Map(
    fishbowlFirmMonths(base, opening, passersBy).map((month) => [
      month.firmId,
      calibratedLandRent(month),
    ]),
  );
  const { society, posts } = employment(v3);
  const spatial = g2Spatial(base.spatial, opening);
  const { w3 } = base;
  const w2b = g2W2b(base.w2b);
  const clean = withoutFakeServiceGoods(
    withG2UseSpace(
      withG2Commons({
        ...base,
        ...(w3 === undefined ? {} : { w3: g2Transit(w3, spatial) }),
        ...(w2b === undefined ? {} : { w2b }),
        spatial,
        industry: G2_INDUSTRY_TERMS,
        society: g2Society(society),
        institutions: {
          ...g2Institutions(v3.institutions),
          publicEmployment: {
            recruitmentCapacity:
              v3.institutions.publicEmployment?.recruitmentCapacity ?? 'per-settlement',
            posts,
          },
        },
        scale: g2Scale(v3.scale),
        founding: {
          ...base.founding,
          opensAt: G2_OPENS_AT_MS,
          endowment: { ...base.founding.endowment, ...purse },
        },
        gen2: {
          ...GEN2_CLAUSES,
          ebikes: COUNTY_G2_EBIKE_TERMS,
          opening: terms,
          passersBy,
          marketCalendar: COUNTY_G2_MARKET_CALENDAR,
          townRules: COUNTY_G2_TOWN_RULES,
          needs: G2_LIVING_NEEDS,
          equipment: g2Equipment(opening),
          outwork: COUNTY_G2_OUTWORK,
          onlineTrade: COUNTY_G2_ONLINE_TRADE,
          ...gen2,
          ...SUBSTRATE_CLAUSES,
        },
      }),
    ),
  );
  assertCountyG2UseSpaceAudit(clean);
  const town = withG2GrowthClock(
    withG2StandingCrops(
      withShopfronts(
        withOpeningTenure(withDurablesInUse(clean, opening), opening, tenancies, landRents),
        opening,
      ),
      opening,
    ),
  );
  const hasUtilities = opening.enterprises.some(({ id }) => id === COUNTY_G2_POWER_ENTERPRISE_ID);
  return deepFreeze(hasUtilities ? withG2StateOwned(town, opening) : town);
}

/** The g2 definition of a town that stands alone. */
export function countyTownG2DefinitionFor(
  n: number,
  seed: string = defaultSeed(n),
  variant?: CountyG2Variant | readonly CountyG2Variant[],
): TownDefinition {
  if (!isG2TownSize(n)) throw new Error(`county-g2-unsupported-size:${String(n)}`);
  const definition = g2TownDefinition(COUNTY_G2_DEFINITION_ID, aloneOpening(n, seed));
  if (variant === undefined) return definition;
  const variants: readonly CountyG2Variant[] = typeof variant === 'string' ? [variant] : variant;
  if (n !== FISHBOWL_SIZE || !variants.every((entry) => COUNTY_G2_VARIANTS.includes(entry)))
    throw new Error(`county-g2-variant-unsupported:${variants.join(',')}`);
  return deepFreeze(variants.reduce(withVariant, definition));
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_G2_DEFINITION: TownDefinition =
  countyTownG2DefinitionFor(COUNTY_G2_CANONICAL_SIZE);

const openings = new WeakMap<TownDefinition, CountyOpening | undefined>();
/** The opening a g2 definition was founded on (any other definition: undefined). */
export function countyOpeningOfDefinition(definition: TownDefinition): CountyOpening | undefined {
  // Every brief asks for it several times; it follows from the definition alone.
  if (!openings.has(definition)) {
    const terms = definition.gen2?.opening;
    openings.set(definition, terms === undefined ? undefined : openingOf(terms));
  }
  return openings.get(definition);
}
