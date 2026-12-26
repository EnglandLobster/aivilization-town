/**
 * The opening of a generation-2 town: who works where, what each firm starts with, the homes, land,
 * meters and books that go with it. The people and families come from `households.ts`, the trades
 * from `endowments.ts`; every town, alone or one of several, opens through here. The forty-person
 * street (`fishbowl.ts`) brings its own hands and purses and is written up by the same function.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { CountyOpeningTerms, OpeningBalanceSheet } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { openingEducationScore } from './base/schooling';
import {
  COUNTY_ENTERPRISE_TEMPLATES,
  COUNTY_PUBLIC_TEMPLATES,
  countyV2InventoryValue,
  countyV2OccupationWage,
  openingPartners,
  type CountyOpening,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2EnterpriseTemplate,
  type CountyV2FoundingFact,
  type CountyV2Household,
  type CountyV2LandParcel,
  type CountyV2Pregnancy,
  type CountyV2PublicEmployer,
  type CountyV2Relationship,
  type CountyV2Resident,
  type CountyV2StandingCrop,
  type CountyV2Visitor,
  COUNTY_OPENING_PURSE,
} from './base';
import { withG2EbikeOpening } from './ebike';
import {
  COUNTY_ENDOWMENT_ID,
  townEndowment,
  type FirmPlan,
  type TownEndowment,
} from './endowments';
import { withoutFakeServiceOpening } from './fakeServices';
import {
  g2Population,
  shuffled,
  type TownHousehold,
  type TownPerson,
  type TownPopulation,
} from './households';
import { givenNames, type NameShare } from './peopleNames';
import { firmGroundSqm, geographyOf, STREET_TOWN, type TownId } from './townMap';
import { applyG2OpeningTierCash } from './opening';
import { shopNames } from './shopNames';
import {
  COUNTY_G2_POWER_ENTERPRISE_ID,
  COUNTY_G2_WATER_ENTERPRISE_ID,
  withG2StateOwnedOpening,
} from './stateOwned';
import { withG2ValueLevelOpening } from './valueLevel';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const ADULT_DAYS = 18 * 365;
const RETIREMENT_AGE_DAYS = 60 * 365;
const SCHOOL_AGE_DAYS = 6 * 365;
/** The people of one street corner who know each other when the town opens. */
const NEIGHBOURS = 15;

const isOfWorkingAge = ({ ageDays }: TownPerson) =>
  ageDays >= ADULT_DAYS && ageDays < RETIREMENT_AGE_DAYS;

function lifeStageOf(ageDays: number): CountyV2Resident['lifeStage'] {
  if (ageDays < 3 * 365) return 'infant';
  if (ageDays < 12 * 365) return 'child';
  if (ageDays < ADULT_DAYS) return 'adolescent';
  if (ageDays < RETIREMENT_AGE_DAYS) return 'adult';
  return 'elder';
}

/** A firm with its people, its owner's trade and what it starts with. */
export type StaffedFirm = {
  readonly template: Omit<CountyV2EnterpriseTemplate, 'employees'>;
  readonly ownerId: string;
  readonly handIds: readonly string[];
};
export type StaffedEmployer = {
  readonly id: string;
  readonly staff: readonly { readonly id: string; readonly occupation: string }[];
};

/** Who of a family works far away and sends money home, by the household they send it to. */
function familyAway({
  seed,
  town,
  population,
  monthlyRemittance,
  names = { share: 0, of: 1 },
}: Parameters<typeof writeOpening>[0]) {
  const rng = createSeededRandom(`family-away:${town?.idPrefix ?? ''}:${seed}`);
  const taken = new Set(population.people.map(({ displayName }) => displayName.slice(1)));
  const free = {
    male: shuffled(givenNames('male', names), rng).filter((name) => !taken.has(name)),
    female: shuffled(givenNames('female', names), rng).filter((name) => !taken.has(name)),
  };
  return ({ headId, surname, memberIds }: TownHousehold): Pick<CountyV2Household, 'away'> => {
    const monthlyCents = monthlyRemittance(memberIds.length);
    if (monthlyCents <= 0) return {};
    const head = population.people.find(({ id }) => id === headId)!;
    const gender = rng.nextFloat() < 0.6 ? 'male' : 'female';
    const isParent = head.ageDays >= 45 * 365;
    const kin = isParent
      ? { male: '儿子', female: '女儿' }[gender]
      : { male: '哥哥', female: '姐姐' }[gender];
    const name = `${isParent ? surname : head.displayName.slice(0, 1)}${free[gender].pop()!}`;
    return { away: { name, kin, toId: headId, monthlyCents } };
  };
}

/** Writes the opening transcript of a town whose people have their places. */
export function writeOpening(town: {
  readonly n: number;
  readonly seed: string;
  /** Whose map it opens on; absent: the street's. */
  readonly town?: TownId;
  readonly population: TownPopulation;
  readonly rng: { nextFloat(): number };
  readonly firms: readonly StaffedFirm[];
  readonly employers: readonly StaffedEmployer[];
  readonly publicWage: (occupation: string) => number;
  readonly cashOf: (person: TownPerson) => number;
  readonly monthlyRemittance: (members: number) => number;
  /** Which names are the town's own; absent: all of them. */
  readonly names?: NameShare;
  readonly standingCrops: readonly CountyV2StandingCrop[];
  readonly pregnancies: readonly CountyV2Pregnancy[];
  readonly visitors: readonly CountyV2Visitor[];
  readonly wasteStops: readonly string[];
  readonly treasury: number;
  readonly bankReserves: number;
}): CountyOpening {
  const { population, rng } = town;
  const enterprises = town.firms.map(
    ({ template, ownerId, handIds }): CountyV2Enterprise => ({
      id: template.id,
      name: template.name,
      chain: template.chain,
      industryTag: template.industryTag,
      ownerId,
      ...openingPartners(template, handIds),
      placeId: template.placeId,
      employeeIds: handIds,
      cash: template.cash,
      fixedCapitalValue: template.fixedCapitalValue,
      inventory: template.inventory,
      buildings: template.buildings,
      ...(template.line === undefined ? {} : { productionRecipeId: template.line }),
      note: template.name,
    }),
  );
  const publicEmployers = town.employers.map(({ id, staff }): CountyV2PublicEmployer => {
    const base = COUNTY_PUBLIC_TEMPLATES.find((entry) => entry.id === id);
    if (base === undefined) throw new Error(`county-g2-unknown-public-employer:${id}`);
    return {
      id,
      name: base.name,
      industryTag: base.industryTag,
      placeId: base.placeId,
      employeeIds: staff.map((entry) => entry.id),
      budgetAccount: base.budgetAccount,
    };
  });

  const contracts: CountyV2EmploymentContract[] = [];
  town.firms.forEach(({ template, ownerId, handIds }) => {
    [ownerId, ...handIds].forEach((employeeId, index) => {
      const occupationName =
        index === 0
          ? template.ownerJob
          : template.workerJobs[(index - 1) % template.workerJobs.length]!;
      contracts.push({
        contractId: `g2-c-${template.id}-${employeeId}`,
        employeeId,
        employerId: template.id,
        employerKind: 'private',
        occupationName,
        industryTag: template.industryTag,
        workplaceId: template.placeId,
        dailyWage: countyV2OccupationWage(occupationName),
        weeklyHours: 40,
        shift: template.id === 'noodle-shop' ? 'split' : 'day',
        termMs: 2 * YEAR_MS,
      });
    });
  });
  publicEmployers.forEach((employer, index) => {
    for (const { id, occupation } of town.employers[index]!.staff)
      contracts.push({
        contractId: `g2-c-${employer.id}-${id}`,
        employeeId: id,
        employerId: employer.id,
        employerKind: 'public',
        occupationName: occupation,
        industryTag: employer.industryTag,
        workplaceId: employer.placeId,
        dailyWage: town.publicWage(occupation),
        weeklyHours: 40,
        shift: 'day',
        termMs: 3 * YEAR_MS,
      });
  });
  const contractOf = new Map(contracts.map((contract) => [contract.employeeId, contract]));
  const expecting = new Set(town.pregnancies.map(({ motherId }) => motherId));

  const residents = population.people
    .map((person): CountyV2Resident => {
      const contract = contractOf.get(person.id);
      const retired = person.ageDays >= RETIREMENT_AGE_DAYS;
      const adult = person.ageDays >= ADULT_DAYS;
      const employerKind: CountyV2Resident['employerKind'] =
        contract === undefined ? (adult && !retired ? 'self' : 'none') : contract.employerKind;
      return {
        id: person.id,
        displayName: person.displayName,
        householdId: person.householdId,
        ageDays: person.ageDays,
        lifeStage: lifeStageOf(person.ageDays),
        gender: person.gender,
        // What the opening record says about where they stand, in the v2 vocabulary.
        background:
          employerKind === 'public'
            ? '在公家单位上班'
            : employerKind === 'private'
              ? '受雇于人或自己做买卖'
              : !adult
                ? '由家里照料'
                : retired
                  ? '已经退休'
                  : '操持家务，也做点自己的营生',
        locationId:
          contract !== undefined
            ? contract.workplaceId
            : !adult && person.ageDays >= SCHOOL_AGE_DAYS
              ? 'county-school'
              : person.home,
        residenceLocationId: person.home,
        educationScore: openingEducationScore(person.ageDays, rng.nextFloat()),
        balance: town.cashOf(person),
        residentialTier: 1,
        job: contract?.occupationName ?? null,
        employerId: contract?.employerId ?? null,
        employerKind,
        retired,
        pregnant: expecting.has(person.id),
        inventory: adult && rng.nextFloat() < 0.5 ? { 大米: 3, 蔬菜: 2, 食用油: 0.5 } : {},
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const awayOf = familyAway(town);
  // Family edges: everyone in a household with its head; and who is whose parent.
  const relationships: CountyV2Relationship[] = [];
  const households = population.households
    .map((household): CountyV2Household => {
      const own = household.memberIds
        .filter((id) => id !== household.headId)
        .map((id) => ({ fromId: household.headId, toId: id, kind: 'family' as const }));
      relationships.push(...own);
      return {
        householdId: household.householdId,
        displayName: `${household.surname}家`,
        residenceLocationId: household.home,
        memberIds: household.memberIds,
        relationships: own,
        ...(household.partnerIds === undefined ? {} : { partnerIds: household.partnerIds }),
        ...awayOf(household),
      };
    })
    .sort((a, b) => a.householdId.localeCompare(b.householdId));
  for (const { id, parentIds } of population.people)
    for (const parentId of parentIds)
      relationships.push({ fromId: parentId, toId: id, kind: 'parent' });
  for (const { ownerId, employeeIds } of enterprises) {
    const staff = [ownerId, ...employeeIds];
    for (const a of staff)
      for (const b of staff)
        if (a < b) relationships.push({ fromId: a, toId: b, kind: 'colleague' });
  }
  const householdOf = new Map(population.people.map((person) => [person.id, person.householdId]));
  const { sites } = geographyOf(town.town ?? STREET_TOWN);
  const byBlock = new Map<string, string[]>();
  for (const household of households) {
    const { block } = sites.get(household.residenceLocationId)!;
    byBlock.set(
      block,
      [...(byBlock.get(block) ?? []), ...household.memberIds].slice(0, NEIGHBOURS),
    );
  }
  for (const members of byBlock.values())
    for (let a = 0; a < members.length; a += 1)
      for (let b = a + 1; b < members.length; b += 1)
        if (householdOf.get(members[a]!) !== householdOf.get(members[b]!))
          relationships.push({ fromId: members[a]!, toId: members[b]!, kind: 'neighbour' });

  // Land: one production parcel per firm, one residence parcel per household.
  const parcelOf = (
    key: string,
    use: 'production' | 'residence',
    areaSqm: number,
  ): CountyV2LandParcel => ({
    version: 'land-tenure-v1',
    parcelId: `parcel-${key}`,
    owner: 'public',
    areaSqm,
    use,
  });
  const parcels = [
    ...enterprises.map(({ id, placeId }) =>
      parcelOf(`e-${id}`, 'production', firmGroundSqm(placeId)),
    ),
    ...households.map(({ householdId }) => parcelOf(`h-${householdId}`, 'residence', 120)),
  ];

  const utilityConnections = [
    ...enterprises.map(({ id }) => id),
    ...households.map(({ householdId }) => householdId),
  ].flatMap((accountId) =>
    (
      [
        ['电', 'electric'],
        ['水', 'water'],
      ] as const
    ).map(([carrier, kind]) => ({
      connectionId: `conn-g2-${kind}-${accountId}`,
      accountId,
      carrier,
      mode: 'metered' as const,
      meterId: `meter-g2-${kind}-${accountId}`,
    })),
  );

  const foundingFacts: CountyV2FoundingFact[] = [
    ...residents.map((resident) => ({
      id: `g2-fact-resident-${resident.id}`,
      kind: 'resident-founded',
      at: 0,
      subject: resident.id,
      detail: {
        displayName: resident.displayName,
        householdId: resident.householdId,
        ageDays: resident.ageDays,
        lifeStage: resident.lifeStage,
        job: resident.job,
        employerId: resident.employerId,
        balance: resident.balance,
      },
    })),
    ...households.map((household) => ({
      id: `g2-fact-household-${household.householdId}`,
      kind: 'household-registered',
      at: 0,
      subject: household.householdId,
      detail: {
        memberIds: household.memberIds,
        residenceLocationId: household.residenceLocationId,
      },
    })),
    ...enterprises.map((enterprise) => ({
      id: `g2-fact-enterprise-${enterprise.id}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: enterprise.id,
      detail: {
        name: enterprise.name,
        chain: enterprise.chain,
        ownerId: enterprise.ownerId,
        employeeIds: enterprise.employeeIds,
        cash: enterprise.cash,
        inventoryValue: countyV2InventoryValue(enterprise.inventory),
        placeId: enterprise.placeId,
      },
    })),
    ...contracts.map((contract) => ({
      id: `g2-fact-contract-${contract.contractId}`,
      kind: 'employment-started',
      at: 0,
      subject: contract.employeeId,
      detail: {
        employerId: contract.employerId,
        employerKind: contract.employerKind,
        occupationName: contract.occupationName,
        dailyWage: contract.dailyWage,
      },
    })),
  ];

  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const account = (
    sector: OpeningBalanceSheet['accounts'][number]['sector'],
    cash: number,
    inventoryValue = 0,
    fixedCapitalValue = 0,
  ) => ({
    sector,
    cash,
    deposits: 0,
    loansReceivable: 0,
    loansPayable: 0,
    inventoryValue,
    fixedCapitalValue,
  });
  return {
    n: town.n,
    seed: town.seed,
    households,
    residents,
    enterprises,
    publicEmployers,
    employmentContracts: contracts,
    parcels,
    standingCrops: town.standingCrops,
    pregnancies: town.pregnancies,
    relationships,
    visitors: town.visitors,
    utilityConnections,
    wasteStops: town.wasteStops,
    foundingFacts,
    openingBalanceSheet: {
      version: 'opening-balance-sheet-v1',
      currency: 'CNY',
      accounts: [
        account('household', sum(residents.map(({ balance }) => balance))),
        account(
          'enterprise',
          sum(enterprises.map(({ cash }) => cash)),
          sum(enterprises.map(({ inventory }) => countyV2InventoryValue(inventory))),
          sum(enterprises.map(({ fixedCapitalValue }) => fixedCapitalValue)),
        ),
        account('treasury', town.treasury),
        account('bank', town.bankReserves),
      ],
    },
  };
}

/** Two to three weeks of a county hand's wage, held by the firm for each hand it opens with. */
const HIRING_BUFFER_CENTS = 300_000;
/** Of the people of working age, those the opening leaves looking for work. */
const WITHOUT_WORK = 0.12;

/** Its template at the town's size: cash with its hands' first wages, stock and plant. */
function firmAt(plan: FirmPlan, n: number, hands: number): StaffedFirm['template'] {
  const base = plan.trade ?? COUNTY_ENTERPRISE_TEMPLATES.find(({ id }) => id === plan.id);
  if (base === undefined) throw new Error(`county-g2-unknown-firm:${plan.id}`);
  const scale = plan.scale ?? n / 150;
  return {
    ...base,
    id: plan.id,
    // Named once everybody has their place (`named`).
    name: plan.id,
    cash: Math.round(base.cash * scale) + hands * HIRING_BUFFER_CENTS,
    fixedCapitalValue: Math.round(base.fixedCapitalValue * scale),
    inventory: Object.fromEntries(
      Object.entries(base.inventory).map(([good, quantity]) => [
        good,
        Math.max(1, Math.round(quantity * scale)),
      ]),
    ),
  };
}

/** The public posts filled at the opening: each employer in turn, up to a tenth of the town. */
function postsAt(endowment: TownEndowment, n: number) {
  const queues = new Map<string, string[]>();
  for (const { employer, occupation, count } of endowment.posts)
    queues.set(employer, [
      ...(queues.get(employer) ?? []),
      ...Array.from(
        { length: Math.max(1, Math.round((count * n) / endowment.headcount)) },
        () => occupation,
      ),
    ]);
  const filled = new Map<string, string[]>();
  let left = Math.round(n * 0.1);
  for (let round = 0; left > 0 && [...queues.values()].some((q) => q.length > round); round += 1)
    for (const [employer, queue] of queues) {
      const occupation = queue[round];
      if (left === 0 || occupation === undefined) continue;
      filled.set(employer, [...(filled.get(employer) ?? []), occupation]);
      left -= 1;
    }
  return filled;
}

/**
 * Who works where. A town has one firm to every four people, the first of its endowment's list;
 * each firm has its owner, the public posts are filled, and the hands that are left go round the
 * firms until each has what its trade needs. The appliance shop and the water works found
 * themselves afterwards (`ebike.ts`, `stateOwned.ts`): their people are left free here.
 */
function staffTown(endowment: TownEndowment, n: number, adults: readonly string[]) {
  const plans = endowment.firms.filter(({ from }) => n >= (from ?? 0)).slice(0, Math.round(n / 4));
  const posts = postsAt(endowment, n);
  const free = [...adults];
  const take = () => {
    const id = free.shift();
    if (id === undefined) throw new Error(`county-g2-short-of-adults:${n}`);
    return id;
  };
  const owners = plans.map(take);
  const employers = [...posts].map(([id, occupations]) => ({
    id,
    staff: occupations.map((occupation) => ({ id: take(), occupation })),
  }));
  const later = 1 + (plans.some(({ id }) => id === COUNTY_G2_POWER_ENTERPRISE_ID) ? 2 : 0);
  let hires = free.length - later - Math.round(adults.length * WITHOUT_WORK);
  const wanted = plans.map(({ hands }) => Math.round((hands * n) / endowment.headcount));
  const handIds: string[][] = plans.map(() => []);
  for (let round = 0; hires > 0 && wanted.some((hands) => hands > round); round += 1)
    wanted.forEach((hands, index) => {
      if (hands <= round || hires <= 0) return;
      handIds[index]!.push(take());
      hires -= 1;
    });
  return {
    employers,
    firms: plans.map((plan, index) => ({
      template: firmAt(plan, n, handIds[index]!.length),
      ownerId: owners[index]!,
      handIds: handIds[index]!,
    })),
  };
}

/** The cooperative's fields as the season stands when the town opens, by the size of the town. */
function cropsAt(n: number, { fields = {} }: TownEndowment): CountyV2StandingCrop[] {
  return (
    [
      ['稻谷', 48_000, 210, 42_000],
      ['小麦', 30_000, 200, 24_000],
      // Vegetables are sown bed after bed, so that there is something to cut every week.
      ...[2, 9, 16, 23, 30, 37].map(
        (day) => ['蔬菜', 16_000 / 6, day, 14_000 / 6] as [string, number, number, number],
      ),
      ['大豆', 10_000, 190, 3_600],
    ] as [string, number, number, number][]
  ).map(([crop, areaSqm, expectedHarvestDay, expectedQuantity]) => {
    const share = (n / 150) * (fields[crop as keyof typeof fields] ?? 1);
    return {
      parcelId: 'parcel-e-farm-coop',
      crop,
      areaSqm: Math.round(areaSqm * share),
      plantedOnDay: 0,
      expectedHarvestDay,
      expectedQuantity: Math.round(expectedQuantity * share),
    };
  });
}

/** The year's outside guests: fourteen for a town of 150. */
function visitorsAt(n: number, rng: { nextFloat(): number }): CountyV2Visitor[] {
  const count = Math.max(2, Math.round((14 * n) / 150));
  const seasons = ['spring-fair', 'summer-market', 'autumn-harvest', 'winter-visit'] as const;
  return Array.from({ length: count }, (_, index) => {
    const day = 8 + Math.floor((index / count) * 340) + Math.floor(rng.nextFloat() * 3);
    const nights = 2 + Math.floor(rng.nextFloat() * 3);
    return {
      visitorId: `g2-v${String(index + 1).padStart(2, '0')}`,
      reason: 'passerby',
      walletId: `wallet-outside-g2-${index + 1}`,
      arrivesAt: day * DAY_MS,
      leavesAt: (day + nights) * DAY_MS,
      scheduleId: seasons[index % seasons.length]!,
    };
  });
}

/** Couples already expecting: two in a town of 150, never anyone but a registered couple. */
function pregnanciesAt(n: number, { people, households }: TownPopulation): CountyV2Pregnancy[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  return households
    .flatMap(({ householdId, partnerIds }) => {
      const couple = (partnerIds ?? []).map((id) => byId.get(id)!);
      const mother = couple.find(({ gender }) => gender === 'female');
      const father = couple.find(({ gender }) => gender === 'male');
      if (mother === undefined || father === undefined) return [];
      return mother.ageDays < 40 * 365 && father.ageDays < 45 * 365
        ? [{ householdId, motherId: mother.id, partnerId: father.id }]
        : [];
    })
    .slice(0, Math.round((2 * n) / 150))
    .map((couple, index) => ({
      ...couple,
      elapsedDays: 200 + index * 7,
      registrationId: `g2-register-${couple.householdId}-1`,
    }));
}

type EndowedTown = Pick<CountyOpeningTerms, 'namesShare' | 'shopNamesTaken'> & {
  readonly size: number;
  readonly seed: string;
  readonly endowment?: string;
  readonly idPrefix: string;
  readonly surnames?: Readonly<Record<string, string>>;
};

function peopled({
  size,
  seed,
  endowment = COUNTY_ENDOWMENT_ID,
  idPrefix,
  surnames,
  namesShare,
}: EndowedTown) {
  if (seed.trim() === '') throw new Error('county-g2-seed-required');
  const rng = createSeededRandom(`county-town-2024-g2:${endowment}:${idPrefix}:n${size}:${seed}`);
  const population = g2Population(size, {
    idPrefix,
    rng,
    people: townEndowment(endowment).people,
    ...(namesShare === undefined ? {} : { names: namesShare }),
    ...(surnames === undefined ? {} : { surnames }),
  });
  return { population, rng };
}

/** The town's own works, called after it. */
const UTILITIES: Readonly<Record<string, string>> = {
  [COUNTY_G2_POWER_ENTERPRISE_ID]: '变电所',
  [COUNTY_G2_WATER_ENTERPRISE_ID]: '供水站',
};

/** Who lives in the town `endowedTownOpening` opens. */
export const endowedTownPeople = (terms: EndowedTown): readonly TownPerson[] =>
  peopled(terms).population.people;

/**
 * The opening of a town of `size` with an endowment. The same arguments always give the same
 * bytes; another seed gives other people in the same trades.
 */
export function endowedTownOpening(terms: EndowedTown): CountyOpening {
  const { size: n, seed, endowment: endowmentId = COUNTY_ENDOWMENT_ID, idPrefix } = terms;
  const { population, rng } = peopled(terms);
  const adults = shuffled(
    population.people.filter(isOfWorkingAge).map(({ id }) => id),
    rng,
  );
  const { firms, employers } = staffTown(townEndowment(endowmentId), n, adults);
  const town: TownId = { endowment: endowmentId, idPrefix };
  const opening = writeOpening({
    n,
    seed,
    town,
    population,
    rng,
    firms,
    employers,
    publicWage: countyV2OccupationWage,
    cashOf: () => 0, // set by station below, once everybody has their place
    monthlyRemittance: (members) => (members > 3 ? 60_000 : 0),
    ...(terms.namesShare === undefined ? {} : { names: terms.namesShare }),
    standingCrops: firms.some(({ template }) => template.id === 'farm-coop')
      ? cropsAt(n, townEndowment(endowmentId))
      : [],
    pregnancies: pregnanciesAt(n, population),
    visitors: visitorsAt(n, rng),
    // The market, and wherever people eat, shop or stay.
    wasteStops: [
      'county-market',
      ...firms
        .map(({ template }) => template.placeId)
        .filter((id) => /noodle|restaurant|supermarket|grocery|teahouse|inn$/u.test(id)),
    ],
    treasury: n * COUNTY_OPENING_PURSE.treasury,
    bankReserves: n * COUNTY_OPENING_PURSE.bankReserves,
  });
  /** Every firm by the name its town knows it by. */
  const named = (open: CountyOpening): CountyOpening => {
    const { land, firms: plans } = townEndowment(endowmentId);
    const { sites } = geographyOf(town);
    const who = new Map(open.residents.map(({ id, displayName }) => [id, displayName]));
    const words = new Map(plans.map(({ id, word }) => [id, word]));
    const names = new Map([
      ...shopNames(
        open.enterprises
          .filter(({ id }) => !(id in UTILITIES))
          .map(({ id, ownerId, placeId }) => {
            const word = words.get(id);
            return {
              id,
              ownerName: who.get(ownerId)!,
              street: sites.get(placeId)!.street,
              ...(word === undefined ? {} : { word }),
            };
          }),
        land,
        terms.shopNamesTaken ?? [],
        createSeededRandom(`shop-names:${own}`),
      ),
      ...Object.entries(UTILITIES).map(([id, what]) => [id, `${land.name}${what}`] as const),
    ]);
    return {
      ...open,
      enterprises: open.enterprises.map((firm) => ({
        ...firm,
        name: names.get(firm.id)!,
        note: firm.note === firm.name ? names.get(firm.id)! : firm.note,
      })),
      publicEmployers: open.publicEmployers.map((employer) => ({
        ...employer,
        name: `${land.name}${employer.name.replace(/^[镇县](?!人民政府)/u, '')}`,
      })),
      foundingFacts: open.foundingFacts.map((fact) =>
        fact.kind === 'enterprise-founded'
          ? { ...fact, detail: { ...fact.detail, name: names.get(fact.subject)! } }
          : fact,
      ),
    };
  };
  // Each town's own draws: the seed is shared by the towns that open together.
  const own = `${idPrefix}${seed}`;
  return deepFreeze(
    withG2ValueLevelOpening(
      withoutFakeServiceOpening(
        named(
          applyG2OpeningTierCash(withG2EbikeOpening(withG2StateOwnedOpening(opening), own), own),
        ),
      ),
    ),
  );
}
