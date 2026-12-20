/**
 * `county-town-2024-g2`: the first generation-2 definition (owner decision 2026-12-12).
 *
 * It is `county-town-2024-v3` for the same size and seed plus the `gen2` part (`gen2.ts`): the
 * agreements, affordance menus, habits and human units contracts, and the experiment substrate's
 * clauses (loan due settlement, the stakes ledger, mood v3). Generation 1 (v0 … v5) is frozen at
 * git tag `society-gen1`; its towns replay and continue there.
 *
 * Size and seed are founding parameters: the id stays `county-town-2024-g2` and the content digest
 * in the town's `<id>@<digest>` reference tells the bands apart; the `gen2.opening` clause names
 * the opening transcript, its size and seed, so a reader finds the opening without guessing.
 *
 * - 150 (canonical) and 300: the county-v3 opening.
 * - 40: the fishbowl (`fishbowl.ts`): sixteen households with their opening circumstances
 *   (`circumstances.ts`), public posts paid below the private trades of the same tier, one public
 *   opening, and a public purse that can run out.
 */
import type {
  EquipmentTerms,
  Gen2Terms,
  OpeningTenancy,
  TownDefinition,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2Opening,
  type CountyV2AgeTable,
  type CountyV2Opening,
  type CountyV2Size,
} from '../countyTown2024V2';
import { countyTownV2bDefinitionOf } from '../countyTown2024V2b';
import { countyTownV3DefinitionOf } from '../countyTown2024V3';
import { fishbowlCircumstances, fishbowlTenancies } from './circumstances';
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
import { FISHBOWL_LIVING_NEEDS, G2_LIVING_NEEDS, withDurablesInUse } from './living';
import { assertCountyG2UseSpaceAudit, withG2UseSpace } from './useSpace';
import {
  G2_LABOUR_MINUTES,
  G2_NOT_TRANSPORTABLE,
  G2_PORT_EXPORT_DISCOUNTS,
  G2_RECIPE_INPUTS,
} from './labour';
import { GEN2_CLAUSES, GEN2_SCALE_SCHEDULING } from './gen2';
import { G2_INDUSTRY_TERMS } from './industry';
import { withoutFakeServiceGoods, withoutFakeServiceOpening } from './fakeServices';
import { withG2Commons } from './commons';
import { withG2GrowthClock } from './growthClock';
import { COUNTY_G2_OUTWORK } from './outwork';
import { COUNTY_G2_ONLINE_TRADE } from './onlineTrade';
import { COUNTY_G2_MARKET_CALENDAR } from './marketCalendar';
import { COUNTY_G2_TOWN_RULES } from './townRules';
import { withG2StandingCrops } from './standingCrops';
import {
  COUNTY_G2_WATER_ENTERPRISE_ID,
  withG2StateOwned,
  withG2StateOwnedOpening,
  withG2WaterRecipe,
} from './stateOwned';
import { busRideSeconds, countyG2RoadNetworkSpatial, withStreetRentDefaults } from './map';
import { applyG2OpeningTierCash, g2HomeCapacity, withG2OpeningTune } from './opening';
import { V0_RESIDENT_POPULATION } from '../residentInitialization';
import { withG2ValueLevel, withG2ValueLevelOpening } from './valueLevel';
import { withG2Transfers } from './transfers';
import { withG2TimberOpening } from './timber';
import { withG2EbikeGoods, withG2EbikeOpening, COUNTY_G2_EBIKE_TERMS } from './ebike';
import { COUNTY_G2_VENUE_TABLES_TERMS } from './leisure';

export const COUNTY_G2_DEFINITION_ID = 'county-town-2024-g2';
export const COUNTY_G2_CANONICAL_SIZE = 150;
export const COUNTY_G2_SIZES = [FISHBOWL_SIZE, 150, 300] as const;

export type CountyG2Size = typeof FISHBOWL_SIZE | CountyV2Size;

export const isCountyG2Size = (value: unknown): value is CountyG2Size =>
  (COUNTY_G2_SIZES as readonly unknown[]).includes(value);

/** The fishbowl's default seed; the 150/300 bands keep the county default. */
export const COUNTY_G2_FISHBOWL_DEFAULT_SEED = 's0';
const defaultSeed = (n: CountyG2Size) =>
  n === FISHBOWL_SIZE ? COUNTY_G2_FISHBOWL_DEFAULT_SEED : COUNTY_V2_DEFAULT_SEED;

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
 * The g2 homes' beds per house: near full at opening (`opening.ts`, housing check 2026-12-14).
 * The g2 town uses the road-network county map (`map.ts`); generation-1 explicit layouts keep
 * their old places untouched.
 */
function g2Spatial(
  base: TownDefinition['spatial'],
  n: number,
  opening: CountyV2Opening,
): TownDefinition['spatial'] {
  if (base.layout !== 'explicit-areas') return base;
  const includeWater = opening.enterprises.some(
    (enterprise) => enterprise.id === COUNTY_G2_WATER_ENTERPRISE_ID,
  );
  return countyG2RoadNetworkSpatial({
    opening,
    homeCapacity: g2HomeCapacity(n),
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
 * The 150 and 300 bands' public employment: the opening's public posts (each employer's
 * occupations at its place, and its establishment: the people the opening employs in it), and a
 * recruitment that opens only those posts (live run 4: every occupation was a public one anywhere,
 * so a firm's owner drew public pay and recruitment opened posts no public money paid). A post
 * admits into a seat its holder leaves (retirement, death, a public job given up).
 */
function countyBandPublicEmployment(
  v3: TownDefinition,
  opening: CountyV2Opening,
): Pick<TownDefinition, 'society' | 'institutions'> {
  // The establishment (编制) is the public employers' own: their template posts at this size. Who
  // fills a vacant seat, and how fast, is the town's recruitment (its terms, the mayor's to set).
  const posts = openingPublicPosts(opening, {}, opening.n / 150);
  const publicOccupations = new Set(posts.map((post) => post.occupation));
  const recruitment = v3.society.jobApplication.recruitmentCycle;
  const occupationCapacityOverrides = Object.fromEntries(
    v3.society.occupations.occupations
      .filter((occupation) => !publicOccupations.has(occupation.name))
      .map((occupation) => [occupation.name, 0] as const),
  );
  return {
    society: {
      ...v3.society,
      jobApplication: {
        ...v3.society.jobApplication,
        recruitmentCycle: { ...recruitment, occupationCapacityOverrides },
      },
    },
    institutions: {
      ...v3.institutions,
      publicEmployment: {
        recruitmentCapacity:
          v3.institutions.publicEmployment?.recruitmentCapacity ?? 'per-settlement',
        posts,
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
  return withoutDeferredByRoi(
    withG2WaterRecipe(
      withG2ValueLevel(
        withTransportableTrade(withLabourTimes(withoutRentInRecipes(withG2EbikeGoods(definition)))),
      ),
    ),
  );
}

/**
 * The owner's ROI rule (2026-12-13): mechanisms that change no meaningful decision of a resident
 * are off in a generation-2 town, not left on unreached. Paid columns (`w3.subscriptions`) are
 * off; appointments and following are left out of the g2 founding (`runProfile.ts`). Registered
 * as deferred in the wiring gate.
 */
function withoutDeferredByRoi(definition: TownDefinition): TownDefinition {
  if (definition.w3?.subscriptions === undefined) return definition;
  const { subscriptions: _subscriptions, ...w3 } = definition.w3;
  void _subscriptions;
  return { ...definition, w3 };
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

/**
 * The opening a size and seed found with. `ageTable` selects the 85+ age bucket: new g2
 * definitions (`g2-adjusted`) use the county current-share table; definitions founded before
 * `gen2.aging` existed (`original`) recompute the exact ages their archives recorded.
 */
export function countyG2Opening(
  n: CountyG2Size,
  seed: string,
  ageTable: CountyV2AgeTable = 'g2-adjusted',
): CountyV2Opening {
  // The 150/300 bands open as a working small town: each private firm opens with the few hands its
  // trade needs, working capital for their first weeks, and households with purses that match
  // their station (`opening.ts`, owner request 2026-12-14). The 40 fishbowl is assembled by hand.
  if (n === FISHBOWL_SIZE)
    return withG2ValueLevelOpening(withoutFakeServiceOpening(countyFishbowlOpening(seed).opening));
  const opening = countyTownV2Opening(n, seed, 'owners-only', 'within-capacity', ageTable);
  // Preschool children (under 6, without a simulated mind) start at home with their household
  // rather than stranded at primary school, matching `fishbowl.ts`. Without this, all nine infants
  // in live-run-12 remained at `county-school` and `guardian-household-routine-v1` saw every
  // guardian as away until the children starved.
  const stateOwned = withG2StateOwnedOpening({
    ...opening,
    residents: opening.residents.map((resident) =>
      resident.ageDays < 6 * 365 && resident.locationId === 'county-school'
        ? { ...resident, locationId: resident.residenceLocationId }
        : resident,
    ),
  });
  const withTimber = withG2TimberOpening(stateOwned);
  return withG2ValueLevelOpening(
    withoutFakeServiceOpening(
      withStreetRentDefaults(
        applyG2OpeningTierCash(withG2EbikeOpening(withG2OpeningTune(withTimber, seed), seed), seed),
      ),
    ),
  );
}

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
    delete information['introductions-v1'];
    return { ...definition, w2b: { ...definition.w2b!, information } };
  }
  if (variant === 'traits') {
    const population = definition.founding.population;
    if (population.kind !== 'explicit') return definition;
    const tables = V0_RESIDENT_POPULATION.background.traits;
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
 * Omit `condition-sources-v2` from county-g2: generation-2 residents use agreements and habits,
 * not gen-1 `programs.*` / `resident-program-conditions-v1`, so keeping that switch enabled in
 * county-g2 would be a dead switch. Historical county-v2b/v3 definitions keep it unchanged.
 */
function g2W2b(w2b: TownDefinition['w2b']): TownDefinition['w2b'] {
  if (w2b === undefined) return w2b;
  // By ROI (owner decision 2026-12-13): craft mastery is not part of a g2 town; skill is one
  // proficiency scale (gen2.proficiency, work-proficiency-v1).
  // S2 replaces the old research/invention triad with transformation-laws-v1 +
  // product-registry-v1 in generation 2; generation-1 definitions keep their own clauses.
  const { craftMastery: _mastery, researchTrials: _researchTrials, ...rest } = w2b;
  void _mastery;
  void _researchTrials;
  const { customVenue: _customVenue, bundles: _bundles, ...commerceRest } = rest.commerce ?? {};
  void _customVenue;
  void _bundles;
  const commerce =
    rest.commerce === undefined
      ? undefined
      : { ...commerceRest, venueTables: COUNTY_G2_VENUE_TABLES_TERMS };
  const merged = commerce === undefined ? rest : { ...rest, commerce };
  if (w2b.information === undefined) return merged;
  if (
    !Object.hasOwn(w2b.information, 'condition-sources-v2') &&
    !Object.hasOwn(w2b.information, 'invention-registry-v1')
  )
    return merged;
  const information = { ...w2b.information };
  delete information['condition-sources-v2'];
  delete information['invention-registry-v1'];
  return { ...merged, information };
}

/** Generation 2 replaces cross-family composite invention with product definitions (S2). */
function g2W3(w3: TownDefinition['w3']): TownDefinition['w3'] {
  if (w3 === undefined) return w3;
  // Franchise signs and royalties read custom-venue outlets/bookings, which county-g2 no longer
  // opens (custom-venue-v1 is off; hourly venue service is composed from service-orders-v1).
  // By ROI (2026-12-19): public-debt-v1, constitution-grammar-v1, and patents-v1 are also off by
  // default in county-g2 and civilization-2024-g2-v2 (town-voice-v1 handles local elections/recall
  // and product-registry-v1 covers product definitions). Historical V3 definitions keep them.
  const {
    composite: _composite,
    subscriptions: _subscriptions,
    franchise: _franchise,
    constitution: _constitution,
    publicDebt: _publicDebt,
    patents: _patents,
    ...rest
  } = w3;
  void _composite;
  void _subscriptions;
  void _franchise;
  void _constitution;
  void _publicDebt;
  void _patents;
  return rest;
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
  const v2Items = definition.w2.sectorTax.items.map((item) => {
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
  const v1Items = v2Items.map((item) => ({
    industryTag: item.industryTag,
    rateBps: item.rate > 0 ? Math.round(item.rate * 10_000) : 0,
    threshold: item.rate > 0 ? item.threshold : 0,
  }));
  const subsidyAccounts = v2Items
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
  return {
    ...definition,
    ...(nextTownGovernance === undefined
      ? {}
      : { features: { ...definition.features, townGovernance: nextTownGovernance } }),
    w1: {
      ...definition.w1,
      sectorTax: {
        version: 'sector-tax-v1' as const,
        currency: definition.w1.sectorTax.currency,
        items: v1Items,
      },
    },
    w2: {
      ...definition.w2,
      sectorTax: {
        version: 'sector-tax-v2' as const,
        items: v2Items,
      },
    },
  };
}

/**
 * equipment-depreciation-v1: each opening firm's equipment is its fixed capital in the county
 * table, worn straight-line over ten years (small-plant machinery and shop fittings: 8–12 years in
 * the enterprise income tax rules' minimum lives and common practice), carrying a 5% return (about
 * a one-year bank loan rate), over one 8-hour shift on 300 days a year.
 */
function g2Equipment(opening: CountyV2Opening): EquipmentTerms {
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

/** The g2 definition for one opening: v3 plus the generation-2 part. */
export function countyTownG2DefinitionFor(
  n: CountyG2Size,
  seed: string = defaultSeed(n),
  variant?: CountyG2Variant | readonly CountyG2Variant[],
): TownDefinition {
  if (!isCountyG2Size(n)) throw new Error(`county-g2-unsupported-size:${String(n)}`);
  if (variant !== undefined) {
    const variants: readonly CountyG2Variant[] = typeof variant === 'string' ? [variant] : variant;
    if (n !== FISHBOWL_SIZE || !variants.every((entry) => COUNTY_G2_VARIANTS.includes(entry)))
      throw new Error(`county-g2-variant-unsupported:${variants.join(',')}`);
    return deepFreeze(variants.reduce(withVariant, countyTownG2DefinitionFor(n, seed)));
  }
  if (n !== FISHBOWL_SIZE) {
    const opening = countyG2Opening(n, seed);
    const id = COUNTY_G2_DEFINITION_ID;
    const v3 = withG2Transfers(
      withoutFakeServiceGoods(
        countyTownV3DefinitionOf(countyTownV2bDefinitionOf(opening, seed, id), opening, id),
      ),
      opening,
    );
    const band = countyBandPublicEmployment(v3, opening);
    const spatial = g2Spatial(v3.spatial, n, opening);
    const w3 = v3.w3 === undefined ? undefined : g2W3(v3.w3)!;
    const withUseSpace = withG2UseSpace(
      withG2Commons({
        ...g2SectorTax(g2Economy(v3)),
        ...(w3 === undefined ? {} : { w3: g2Transit(w3, spatial) }),
        ...(g2W2b(v3.w2b) === undefined ? {} : { w2b: g2W2b(v3.w2b)! }),
        spatial,
        industry: G2_INDUSTRY_TERMS,
        society: g2Society(band.society),
        institutions: g2Institutions(band.institutions),
        scale: g2Scale(v3.scale),
        id: COUNTY_G2_DEFINITION_ID,
        gen2: {
          ...GEN2_CLAUSES,
          ebikes: COUNTY_G2_EBIKE_TERMS,
          scheduling: GEN2_SCALE_SCHEDULING,
          opening: {
            version: 'county-opening-v1',
            generator: 'county-v2',
            size: n,
            seed,
          },
          // The season's visitors eat and sleep in town (the 150/300 bands have no road share).
          passersBy: g2PassersBy({ noon: 0, dusk: 0 }),
          marketCalendar: COUNTY_G2_MARKET_CALENDAR,
          townRules: COUNTY_G2_TOWN_RULES,
          needs: G2_LIVING_NEEDS,
          equipment: g2Equipment(opening),
          outwork: COUNTY_G2_OUTWORK,
          onlineTrade: COUNTY_G2_ONLINE_TRADE,
          ...SUBSTRATE_CLAUSES,
        },
      }),
    );
    const clean = withoutFakeServiceGoods(withUseSpace);
    assertCountyG2UseSpaceAudit(clean);
    return deepFreeze(
      withG2StateOwned(
        withG2GrowthClock(
          withG2StandingCrops(
            withOpeningTenure(
              withDurablesInUse(clean, opening),
              opening,
              buildG2OpeningTenancies(opening, seed),
            ),
            opening,
          ),
        ),
        opening,
      ),
    );
  }
  const rawFishbowl = countyFishbowlOpening(seed);
  const opening = withG2ValueLevelOpening(withoutFakeServiceOpening(rawFishbowl.opening));
  const idOfRole = rawFishbowl.idOfRole;
  const id = COUNTY_G2_DEFINITION_ID;
  const v3 = withG2Transfers(
    withoutFakeServiceGoods(
      countyTownV3DefinitionOf(countyTownV2bDefinitionOf(opening, seed, id), opening, id),
    ),
    opening,
  );
  const circumstances = fishbowlCircumstances(opening, idOfRole, seed);
  const base = g2SectorTax(g2Economy(v3));
  // The rent of a firm's land is paid out of its trade: a quarter of an ordinary month's margin
  // at most (`rentCalibration.ts`), the opening cash only a buffer.
  const landRents = new Map(
    fishbowlFirmMonths(base, opening, FISHBOWL_PASSERS_BY).map((month) => [
      month.firmId,
      calibratedLandRent(month),
    ]),
  );
  const spatial = g2Spatial(base.spatial, n, opening);
  const w3 = base.w3 === undefined ? undefined : g2W3(base.w3)!;
  const withUseSpace = withG2UseSpace(
    withG2Commons({
      ...base,
      ...(w3 === undefined ? {} : { w3: g2Transit(w3, spatial) }),
      ...(g2W2b(base.w2b) === undefined ? {} : { w2b: g2W2b(base.w2b)! }),
      spatial,
      industry: G2_INDUSTRY_TERMS,
      society: g2Society(fishbowlSociety(v3)),
      scale: g2Scale(v3.scale),
      institutions: {
        ...g2Institutions(v3.institutions),
        publicEmployment: {
          recruitmentCapacity:
            v3.institutions.publicEmployment?.recruitmentCapacity ?? 'per-settlement',
          posts: openingPublicPosts(opening, FISHBOWL_PUBLIC_OPENINGS),
        },
      },
      founding: {
        ...base.founding,
        endowment: {
          ...base.founding.endowment,
          treasury: FISHBOWL_TREASURY,
          bankReserves: FISHBOWL_BANK_RESERVES,
        },
      },
      gen2: {
        ...GEN2_CLAUSES,
        ebikes: COUNTY_G2_EBIKE_TERMS,
        opening: {
          version: 'county-opening-v1',
          generator: 'county-fishbowl-v1',
          size: n,
          seed,
        },
        passersBy: FISHBOWL_PASSERS_BY,
        marketCalendar: COUNTY_G2_MARKET_CALENDAR,
        townRules: COUNTY_G2_TOWN_RULES,
        needs: FISHBOWL_LIVING_NEEDS,
        equipment: g2Equipment(opening),
        outwork: COUNTY_G2_OUTWORK,
        onlineTrade: COUNTY_G2_ONLINE_TRADE,
        circumstances,
        ...SUBSTRATE_CLAUSES,
      },
    }),
  );
  const clean = withoutFakeServiceGoods(withUseSpace);
  assertCountyG2UseSpaceAudit(clean);
  return deepFreeze(
    withG2GrowthClock(
      withG2StandingCrops(
        withOpeningTenure(
          withDurablesInUse(clean, opening),
          opening,
          fishbowlTenancies(opening, idOfRole, circumstances),
          landRents,
        ),
        opening,
      ),
    ),
  );
}

/**
 * A generation-2 definition built on an arbitrary opening transcript (a free-standing member
 * town, not one of the single-town bands). It runs the same g2 wiring as the 150/300 branch,
 * with the public establishment read from the opening's own contracts, without adding opening
 * circumstances or calibrated fishbowl rents. Existing single-town definitions are untouched.
 */
export function countyTownG2DefinitionForOpening(
  opening: CountyV2Opening,
  options: {
    readonly id: string;
    readonly seed: string;
    readonly generator: NonNullable<Gen2Terms['opening']>['generator'];
    readonly publicOpenings?: Readonly<Record<string, number>>;
    readonly passersBy?: ReturnType<typeof g2PassersBy>;
    readonly treasury?: number;
    readonly bankReserves?: number;
    readonly tenancies?: readonly OpeningTenancy[];
    readonly landRents?: ReadonlyMap<string, number>;
  },
): TownDefinition {
  const n = opening.n;
  const seed = options.seed;
  const id = options.id;
  const v3 = withoutFakeServiceGoods(
    countyTownV3DefinitionOf(countyTownV2bDefinitionOf(opening, seed, id), opening, id),
  );
  const posts = openingPublicPosts(opening, options.publicOpenings ?? {});
  const publicOccupations = new Set(posts.map((post) => post.occupation));
  const recruitment = v3.society.jobApplication.recruitmentCycle;
  const occupationCapacityOverrides = Object.fromEntries(
    v3.society.occupations.occupations
      .filter((occupation) => !publicOccupations.has(occupation.name))
      .map((occupation) => [occupation.name, 0] as const),
  );
  const social = {
    ...v3.society,
    jobApplication: {
      ...v3.society.jobApplication,
      recruitmentCycle: { ...recruitment, occupationCapacityOverrides },
    },
  };
  const institutions = {
    ...g2Institutions(v3.institutions),
    publicEmployment: {
      recruitmentCapacity:
        v3.institutions.publicEmployment?.recruitmentCapacity ?? 'per-settlement',
      posts,
    },
  };
  const base = g2SectorTax(g2Economy(v3));
  const spatial = g2Spatial(base.spatial, n, opening);
  const w3 = base.w3 === undefined ? undefined : g2W3(base.w3)!;
  const withUseSpace = withG2UseSpace(
    withG2Commons({
      ...base,
      ...(w3 === undefined ? {} : { w3: g2Transit(w3, spatial) }),
      ...(g2W2b(base.w2b) === undefined ? {} : { w2b: g2W2b(base.w2b)! }),
      spatial,
      industry: G2_INDUSTRY_TERMS,
      society: g2Society(social),
      institutions,
      scale: g2Scale(base.scale),
      ...(options.treasury === undefined && options.bankReserves === undefined
        ? {}
        : {
            founding: {
              ...base.founding,
              endowment: {
                ...base.founding.endowment,
                ...(options.treasury === undefined ? {} : { treasury: options.treasury }),
                ...(options.bankReserves === undefined
                  ? {}
                  : { bankReserves: options.bankReserves }),
              },
            },
          }),
      gen2: {
        ...GEN2_CLAUSES,
        ebikes: COUNTY_G2_EBIKE_TERMS,
        scheduling: GEN2_SCALE_SCHEDULING,
        opening: {
          version: 'county-opening-v1',
          generator: options.generator,
          size: n,
          seed,
        },
        passersBy: options.passersBy ?? g2PassersBy({ noon: 0, dusk: 0 }),
        marketCalendar: COUNTY_G2_MARKET_CALENDAR,
        townRules: COUNTY_G2_TOWN_RULES,
        needs: G2_LIVING_NEEDS,
        equipment: g2Equipment(opening),
        outwork: COUNTY_G2_OUTWORK,
        onlineTrade: COUNTY_G2_ONLINE_TRADE,
        ...SUBSTRATE_CLAUSES,
      },
    }),
  );
  const clean = withoutFakeServiceGoods(withUseSpace);
  assertCountyG2UseSpaceAudit(clean);
  return deepFreeze(
    withG2StateOwned(
      withG2GrowthClock(
        withG2StandingCrops(
          withOpeningTenure(
            withDurablesInUse(clean, opening),
            opening,
            options.tenancies ?? [],
            options.landRents ?? new Map(),
          ),
          opening,
        ),
      ),
      opening,
    ),
  );
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_G2_DEFINITION: TownDefinition = countyTownG2DefinitionFor(
  COUNTY_G2_CANONICAL_SIZE,
  COUNTY_V2_DEFAULT_SEED,
);

/** The opening a g2 definition was founded on (any other definition: undefined). */
export function countyG2OpeningOfDefinition(
  definition: TownDefinition,
): CountyV2Opening | undefined {
  const opening = definition.gen2?.opening;
  if (definition.id !== COUNTY_G2_DEFINITION_ID || opening === undefined) return undefined;
  const population = definition.founding.population;
  if (
    !isCountyG2Size(opening.size) ||
    population.kind !== 'explicit' ||
    population.residents.length !== opening.size
  )
    throw new Error(`county-g2-definition-mismatch:${definition.id}`);
  return countyG2Opening(
    opening.size,
    opening.seed,
    definition.gen2?.aging === undefined ? 'original' : 'g2-adjusted',
  );
}
