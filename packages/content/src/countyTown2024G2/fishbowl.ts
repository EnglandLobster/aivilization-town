/**
 * The 40-resident county fishbowl (`county-town-2024-g2-n40`): a 2024 county street as a complete
 * opening transcript, small enough to watch every life and rich enough in situation to give people
 * reasons to deal with each other.
 *
 * The STRUCTURE is data written once (who lives with whom, who runs which shop, who works where):
 * sixteen households, ten private firms that compete in pairs, four public posts paid below the
 * private trades of the same tier, three working-age adults without work. A SEED varies only the
 * draws inside it: names, ages within each role's band, cash, and which id and which house each
 * person gets. Ids are assigned by a seeded permutation, so neither the id order nor the scheduler's
 * id tie-break carries the opening endowment (the audit's id/endowment confound).
 *
 * Nothing here describes a personality, a want or a plan. The opening circumstances that come with
 * it (debts, bills, rivals, an old quarrel: `circumstances.ts`) are facts about situations.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { OpeningBalanceSheet } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { withoutFakeServiceOpening } from './fakeServices';
import { withG2ValueLevelOpening } from './valueLevel';
import { withG2EbikeOpening } from './ebike';
import { g2HomeCapacity } from './opening';
import {
  COUNTY_ENTERPRISE_TEMPLATES,
  COUNTY_PUBLIC_TEMPLATES,
  countyV2BlockOf,
  countyV2InventoryValue,
  countyV2OccupationWage,
  countyV2ResidenceFor,
  type CountyV2Enterprise,
  type CountyV2EmploymentContract,
  type CountyV2FoundingFact,
  type CountyV2Household,
  type CountyV2LandParcel,
  type CountyV2LeaseTerms,
  type CountyOpening,
  type CountyV2PublicEmployer,
  type CountyV2Relationship,
  type CountyV2Resident,
  type CountyV2StandingCrop,
  type CountyV2UtilityConnection,
  type CountyV2Visitor,
} from './base';

export const FISHBOWL_SIZE = 40;
const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const RETIREMENT_AGE_DAYS = 60 * 365;

/** Public posts pay this share of the same tier's private anchor (no public wage premium). */
export const FISHBOWL_PUBLIC_WAGE_SHARE = 0.85;
export const FISHBOWL_PUBLIC_OCCUPATIONS = ['教师', '医生', '公务员', '环卫工', '护士'] as const;

/** Where a person works at the opening: a firm (as owner or hand), a public post, or nowhere. */
type Work =
  | { readonly kind: 'owner'; readonly firm: string }
  | { readonly kind: 'hand'; readonly firm: string }
  | { readonly kind: 'public'; readonly employer: string; readonly occupation: string }
  | { readonly kind: 'none' };

type Member = {
  /** A stable role key inside the household (`h01.father`); circumstances name roles by it. */
  readonly role: string;
  readonly gender: 'female' | 'male';
  readonly age: readonly [number, number];
  readonly work: Work;
  /** Their parents in town, in this household or another (role keys). */
  readonly parents?: readonly string[];
};

const owner = (firm: string): Work => ({ kind: 'owner', firm });
const hand = (firm: string): Work => ({ kind: 'hand', firm });
const post = (employer: string, occupation: string): Work => ({
  kind: 'public',
  employer,
  occupation,
});
const none: Work = { kind: 'none' };
const m = (
  role: string,
  gender: 'female' | 'male',
  age: readonly [number, number],
  work: Work = none,
  parents?: readonly string[],
): Member => ({ role, gender, age, work, ...(parents === undefined ? {} : { parents }) });

/** The households, by role. Sixteen households, forty people. */
export const FISHBOWL_HOUSEHOLDS: readonly (readonly Member[])[] = [
  [
    m('h01.grandfather', 'male', [68, 78]),
    m('h01.father', 'male', [38, 48], owner('mill'), ['h01.grandfather']),
    m('h01.mother', 'female', [36, 46], hand('farm-coop')),
    m('h01.daughter', 'female', [16, 17], none, ['h01.father', 'h01.mother']),
    m('h01.son', 'male', [9, 12], none, ['h01.father', 'h01.mother']),
  ],
  [
    m('h02.father', 'male', [32, 42], owner('carpentry')),
    m('h02.mother', 'female', [30, 40], hand('carpentry')),
    m('h02.child1', 'male', [6, 10], none, ['h02.father', 'h02.mother']),
    m('h02.child2', 'female', [3, 5], none, ['h02.father', 'h02.mother']),
  ],
  [
    m('h03.father', 'male', [35, 45], owner('supermarket')),
    m('h03.mother', 'female', [33, 43], post('public-school', '教师')),
    m('h03.child', 'female', [12, 15], none, ['h03.father', 'h03.mother']),
  ],
  [
    m('h04.father', 'male', [45, 55], owner('tofu'), ['h04.grandmother']),
    m('h04.mother', 'female', [44, 54], hand('supermarket')),
    m('h04.grandmother', 'female', [75, 85]),
  ],
  [
    m('h05.husband', 'male', [28, 36], post('public-clinic', '医生')),
    m('h05.wife', 'female', [27, 35], hand('mill')),
    m('h05.baby', 'male', [1, 2], none, ['h05.husband', 'h05.wife']),
  ],
  [
    m('h06.husband', 'male', [50, 58], owner('farm-coop')),
    m('h06.wife', 'female', [48, 57], hand('farm-coop')),
  ],
  [m('h07.husband', 'male', [24, 30], hand('restaurant')), m('h07.wife', 'female', [23, 29])],
  [m('h08.man', 'male', [25, 35], owner('repair-shop'))],
  [
    m('h09.mother', 'female', [40, 50], owner('grocery')),
    m('h09.son', 'male', [14, 17], none, ['h09.mother']),
  ],
  [m('h10.husband', 'male', [62, 70]), m('h10.wife', 'female', [60, 68])],
  [
    m('h11.father', 'male', [36, 44], post('public-office', '公务员')),
    m('h11.mother', 'female', [34, 42], owner('restaurant')),
    m('h11.child1', 'male', [8, 12], none, ['h11.father', 'h11.mother']),
    m('h11.child2', 'female', [5, 8], none, ['h11.father', 'h11.mother']),
  ],
  [m('h12.single', 'female', [19, 23])],
  [
    m('h13.father', 'male', [40, 50], owner('noodle-shop'), ['h13.grandmother']),
    m('h13.mother', 'female', [38, 48], post('public-sanitation', '环卫工')),
    m('h13.child', 'male', [10, 14], none, ['h13.father', 'h13.mother']),
    m('h13.grandmother', 'female', [70, 80]),
  ],
  [m('h14.widow', 'female', [80, 88])],
  [
    m('h15.elder', 'male', [30, 38], hand('noodle-shop'), ['h10.husband', 'h10.wife']),
    m('h15.younger', 'male', [26, 34], none, ['h10.husband', 'h10.wife']),
  ],
  [m('h16.man', 'male', [55, 59], owner('vocational'))],
];

/** The ten firms, in founding order; the noodle shop is a partnership with its first hand. */
const FIRMS = [
  'farm-coop',
  'mill',
  'noodle-shop',
  'restaurant',
  'grocery',
  'supermarket',
  'tofu',
  'carpentry',
  'repair-shop',
  'vocational',
] as const;
const PUBLIC_EMPLOYERS = [
  'public-school',
  'public-clinic',
  'public-office',
  'public-sanitation',
] as const;

/** A small county street's firm holds a fifth of the county template's stock and a third of its cash. */
const STOCK_SHARE = 0.2;
const CASH_SHARE = 0.3;

const SURNAMES = [
  '王',
  '李',
  '张',
  '刘',
  '陈',
  '杨',
  '赵',
  '黄',
  '周',
  '吴',
  '徐',
  '孙',
  '胡',
  '朱',
  '高',
  '林',
  '何',
  '郭',
  '马',
  '罗',
  '梁',
  '宋',
  '郑',
  '谢',
  '韩',
  '唐',
  '冯',
  '于',
  '董',
  '萧',
];
const MALE_NAMES = [
  '建国',
  '志强',
  '国庆',
  '德福',
  '永强',
  '明辉',
  '大勇',
  '志刚',
  '振华',
  '海涛',
  '卫东',
  '建军',
  '春生',
  '保平',
  '新民',
  '俊杰',
  '浩然',
  '子轩',
  '宇航',
  '博文',
  '金宝',
  '树林',
  '长江',
  '红兵',
  '立新',
];
const FEMALE_NAMES = [
  '秀兰',
  '桂英',
  '海燕',
  '玉梅',
  '春霞',
  '秀英',
  '丽娟',
  '淑珍',
  '红梅',
  '雪梅',
  '月兰',
  '慧芳',
  '美玲',
  '晓燕',
  '翠花',
  '凤琴',
  '欣怡',
  '雨涵',
  '梓萱',
  '思琪',
  '佳慧',
  '素芬',
  '巧云',
  '爱华',
  '冬梅',
];

const pad = (value: number, width: number) => String(value).padStart(width, '0');

type Person = {
  readonly role: string;
  readonly household: number;
  readonly gender: 'female' | 'male';
  readonly ageDays: number;
  readonly work: Work;
  readonly parents: readonly string[];
};

/** Fisher–Yates with the seeded generator. */
function shuffled<T>(items: readonly T[], rng: { nextFloat(): number }): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.nextFloat() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function lifeStageOf(ageDays: number): CountyV2Resident['lifeStage'] {
  if (ageDays < 3 * 365) return 'infant';
  if (ageDays < 12 * 365) return 'child';
  if (ageDays < 18 * 365) return 'adolescent';
  if (ageDays < RETIREMENT_AGE_DAYS) return 'adult';
  return 'elder';
}

const template = (id: string) => {
  const found = COUNTY_ENTERPRISE_TEMPLATES.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`fishbowl-unknown-firm:${id}`);
  return found;
};
const publicTemplate = (id: string) => {
  const found = COUNTY_PUBLIC_TEMPLATES.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`fishbowl-unknown-public-employer:${id}`);
  return found;
};

/**
 * A g2 opening's public posts (the public employment terms' `posts`): each public employer's
 * occupations at its place, and its establishment (编制): the people the opening employs in it plus
 * the openings the definition leaves (`openings`, by occupation). Only these occupations are paid
 * from public money, only where they are, and recruitment admits only into a vacant seat. An
 * occupation with no seat is no public post.
 */
export function openingPublicPosts(
  opening: CountyOpening,
  openings: Readonly<Record<string, number>> = {},
  /** When given, the seats are the employers' template posts at this scale (their 编制). */
  establishmentScale?: number,
): readonly {
  readonly occupation: string;
  readonly placeIds: readonly string[];
  readonly seats: number;
}[] {
  const places = new Map<string, Set<string>>();
  for (const employer of opening.publicEmployers)
    for (const post of publicTemplate(employer.id).posts) {
      const at = places.get(post.occupationName) ?? new Set<string>();
      at.add(employer.placeId);
      places.set(post.occupationName, at);
    }
  const staff = new Map<string, number>();
  for (const contract of opening.employmentContracts)
    if (contract.employerKind === 'public')
      staff.set(contract.occupationName, (staff.get(contract.occupationName) ?? 0) + 1);
  if (establishmentScale !== undefined) {
    const seats = new Map<string, number>();
    for (const employer of opening.publicEmployers)
      for (const post of publicTemplate(employer.id).posts)
        seats.set(
          post.occupationName,
          (seats.get(post.occupationName) ?? 0) +
            Math.max(1, Math.round(post.count * establishmentScale)),
        );
    for (const [occupation, n] of seats)
      staff.set(occupation, Math.max(n, staff.get(occupation) ?? 0));
  }
  return [...places]
    .map(([occupation, at]) => ({
      occupation,
      placeIds: [...at].sort(),
      seats: (staff.get(occupation) ?? 0) + (openings[occupation] ?? 0),
    }))
    .filter((post) => post.seats > 0)
    .sort((a, b) => (a.occupation < b.occupation ? -1 : a.occupation > b.occupation ? 1 : 0));
}

/** The fishbowl's one public opening: the clinic's nurse (three people without work are after it). */
export const FISHBOWL_PUBLIC_OPENINGS: Readonly<Record<string, number>> = { 护士: 1 };

/** The daily wage a role is contracted at: the catalog anchor, public posts at the public share. */
export function fishbowlDailyWage(occupation: string, kind: 'private' | 'public'): number {
  const anchor = countyV2OccupationWage(occupation);
  return kind === 'public' ? Math.round(anchor * FISHBOWL_PUBLIC_WAGE_SHARE) : anchor;
}

const scaledStock = (inventory: Readonly<Record<string, number>>) =>
  Object.fromEntries(
    Object.entries(inventory)
      .map(([good, quantity]) => [good, Math.max(1, Math.round(quantity * STOCK_SHARE))] as const)
      .filter(([, quantity]) => quantity > 0),
  );

/** Everything the circumstances need to name roles: role key → resident id, and the opening. */
export type FishbowlOpening = {
  readonly opening: CountyOpening;
  readonly idOfRole: Readonly<Record<string, string>>;
};

/**
 * The fishbowl opening for a seed. The same seed always gives the same bytes; a different seed
 * changes names, ages, cash and the id/house assignment, never the roles.
 */
export function countyFishbowlOpening(seed: string): FishbowlOpening {
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('fishbowl-seed-required');
  const rng = createSeededRandom(`county-town-2024-g2-n40:${seed}`);
  const people: Person[] = [];
  FISHBOWL_HOUSEHOLDS.forEach((members, household) => {
    for (const member of members) {
      const years =
        member.age[0] + Math.floor(rng.nextFloat() * (member.age[1] - member.age[0] + 1));
      people.push({
        role: member.role,
        household,
        gender: member.gender,
        ageDays: years * 365 + Math.floor(rng.nextFloat() * 365),
        work: member.work,
        parents: member.parents ?? [],
      });
    }
  });
  if (people.length !== FISHBOWL_SIZE) throw new Error('fishbowl-size');

  // Ids and houses by seeded permutation: the order of ids says nothing about who anyone is.
  const ids = shuffled(
    people.map((_, index) => index),
    rng,
  );
  const idOfRole: Record<string, string> = {};
  people.forEach((person, index) => (idOfRole[person.role] = `g2-r${pad(ids[index]! + 1, 2)}`));
  const houseOrder = shuffled(
    FISHBOWL_HOUSEHOLDS.map((_, index) => index),
    rng,
  );
  const householdId = (household: number) => `g2-h${pad(houseOrder[household]! + 1, 2)}`;
  // Homes are packed near capacity (6 beds each, 48 for 40 residents) leaving a spare bed per
  // home: a lodger fits, a new household looks for land. Seeded home order breaks ties.
  const homeOrder = [...new Set(houseOrder.map((index) => index % 8))].map((index) =>
    countyV2ResidenceFor(index),
  );
  const homeCapacity = g2HomeCapacity(FISHBOWL_SIZE);
  const occupied = new Map<string, number>();
  const homeByHousehold = new Map<number, string>();
  const bySize = FISHBOWL_HOUSEHOLDS.map((members, household) => ({
    household,
    size: members.length,
  })).sort((left, right) => right.size - left.size || left.household - right.household);
  for (const { household, size } of bySize) {
    let best: string | undefined;
    let bestRoom = -1;
    for (const home of homeOrder) {
      const room = homeCapacity - (occupied.get(home) ?? 0);
      if (room < size) continue;
      if (room > bestRoom) {
        bestRoom = room;
        best = home;
      }
    }
    if (best === undefined) throw new Error(`fishbowl-homes-full:${household}`);
    occupied.set(best, (occupied.get(best) ?? 0) + size);
    homeByHousehold.set(household, best);
  }
  const homeOf = (household: number) => homeByHousehold.get(household)!;

  // Names: one surname per household (a wife keeps her own; grown sons carry their father's into
  // a home of their own), given names drawn without repeat.
  const surnames = shuffled(SURNAMES, rng);
  const male = shuffled(MALE_NAMES, rng);
  const female = shuffled(FEMALE_NAMES, rng);
  let spare = FISHBOWL_HOUSEHOLDS.length;
  const nameOf = new Map<string, string>();
  for (const person of people) {
    const spouse = /\.(mother|wife|grandmother)$/u.test(person.role);
    const family = people.find((other) => person.parents.includes(other.role)) ?? person;
    const surname = spouse ? surnames[spare++ % surnames.length]! : surnames[family.household]!;
    const given = (person.gender === 'male' ? male : female).shift()!;
    nameOf.set(person.role, `${surname}${given}`);
  }

  const roleOf = new Map(people.map((person) => [idOfRole[person.role]!, person]));
  const employers = new Map<string, { owner?: string; hands: string[] }>();
  for (const firm of FIRMS) employers.set(firm, { hands: [] });
  const publicStaff = new Map<string, { id: string; occupation: string }[]>();
  for (const employer of PUBLIC_EMPLOYERS) publicStaff.set(employer, []);
  for (const person of people) {
    const id = idOfRole[person.role]!;
    if (person.work.kind === 'owner') employers.get(person.work.firm)!.owner = id;
    if (person.work.kind === 'hand') employers.get(person.work.firm)!.hands.push(id);
    if (person.work.kind === 'public')
      publicStaff.get(person.work.employer)!.push({ id, occupation: person.work.occupation });
  }

  const enterprises: CountyV2Enterprise[] = FIRMS.map((firm) => {
    const base = template(firm);
    const staff = employers.get(firm)!;
    if (staff.owner === undefined) throw new Error(`fishbowl-firm-without-owner:${firm}`);
    return {
      id: base.id,
      name: base.name,
      chain: base.chain,
      industryTag: base.industryTag,
      form: base.form,
      ownerId: staff.owner,
      partnerIds: base.form === 'partnership' ? [staff.owner, ...staff.hands.slice(0, 1)] : [],
      placeId: base.placeId,
      employeeIds: staff.hands,
      cash: Math.round((base.cash * CASH_SHARE) / 10_000) * 10_000,
      fixedCapitalValue: Math.round(base.fixedCapitalValue * STOCK_SHARE),
      monthlyRent: Math.round(base.monthlyRent * 0.5),
      inventory: scaledStock(base.inventory),
      buildings: base.buildings,
      ...(base.line === undefined ? {} : { productionRecipeId: base.line }),
      note: base.name,
    };
  });
  const publicEmployers: CountyV2PublicEmployer[] = PUBLIC_EMPLOYERS.map((id) => {
    const base = publicTemplate(id);
    return {
      id: base.id,
      name: base.name,
      industryTag: base.industryTag,
      placeId: base.placeId,
      employeeIds: publicStaff.get(id)!.map((entry) => entry.id),
      budgetAccount: base.budgetAccount,
    };
  });

  const contracts: CountyV2EmploymentContract[] = [];
  for (const enterprise of enterprises) {
    const base = template(enterprise.id);
    const add = (employeeId: string, occupationName: string) =>
      contracts.push({
        contractId: `g2-c-${enterprise.id}-${employeeId}`,
        employeeId,
        employerId: enterprise.id,
        employerKind: 'private',
        occupationName,
        industryTag: enterprise.industryTag,
        workplaceId: enterprise.placeId,
        dailyWage: fishbowlDailyWage(occupationName, 'private'),
        weeklyHours: 40,
        shift: enterprise.id === 'noodle-shop' ? 'split' : 'day',
        termMs: 2 * YEAR_MS,
      });
    add(enterprise.ownerId, base.ownerJob);
    enterprise.employeeIds.forEach((employeeId, index) =>
      add(employeeId, base.workerJobs[index % base.workerJobs.length]!),
    );
  }
  for (const employer of publicEmployers)
    for (const { id, occupation } of publicStaff.get(employer.id)!)
      contracts.push({
        contractId: `g2-c-${employer.id}-${id}`,
        employeeId: id,
        employerId: employer.id,
        employerKind: 'public',
        occupationName: occupation,
        industryTag: employer.industryTag,
        workplaceId: employer.placeId,
        dailyWage: fishbowlDailyWage(occupation, 'public'),
        weeklyHours: 40,
        shift: 'day',
        termMs: 3 * YEAR_MS,
      });
  const contractOf = new Map(contracts.map((contract) => [contract.employeeId, contract]));

  // Cash by situation, never by id: a firm owner's own purse is thin (the firm holds the till),
  // a wage earner's a few weeks of pay, a person without work little, an elder their savings.
  const cashFor = (person: Person): number => {
    const draw = (low: number, high: number) =>
      Math.round((low + rng.nextFloat() * (high - low)) / 1_000) * 1_000;
    if (person.ageDays < 18 * 365) return draw(0, 20_000);
    if (person.ageDays >= RETIREMENT_AGE_DAYS) return draw(300_000, 1_600_000);
    if (person.work.kind === 'owner') return draw(150_000, 600_000);
    if (person.work.kind === 'none') return draw(20_000, 120_000);
    return draw(120_000, 450_000);
  };

  const residents: CountyV2Resident[] = people
    .map((person): CountyV2Resident => {
      const id = idOfRole[person.role]!;
      const contract = contractOf.get(id);
      const retired = person.ageDays >= RETIREMENT_AGE_DAYS;
      const adult = person.ageDays >= 18 * 365;
      const employerKind: CountyV2Resident['employerKind'] =
        contract === undefined ? (adult && !retired ? 'self' : 'none') : contract.employerKind;
      const members = people.filter((other) => other.household === person.household);
      return {
        id,
        displayName: nameOf.get(person.role)!,
        householdId: householdId(person.household),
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
            : !adult && person.ageDays >= 6 * 365
              ? 'county-school'
              : homeOf(person.household),
        residenceLocationId: homeOf(person.household),
        educationScore: Math.min(
          500,
          Math.round(person.ageDays / 365) * 7 + Math.floor(rng.nextFloat() * 80),
        ),
        balance: cashFor(person),
        residentialTier: 1,
        job: contract?.occupationName ?? null,
        employerId: contract?.employerId ?? null,
        employerKind,
        retired,
        pregnant: false,
        inventory: adult && rng.nextFloat() < 0.5 ? { 大米: 3, 蔬菜: 2, 食用油: 0.5 } : {},
        relatedIds: [
          ...members.filter((other) => other !== person).map((other) => idOfRole[other.role]!),
          ...people
            .filter(
              (other) =>
                other.household !== person.household &&
                (person.parents.includes(other.role) || other.parents.includes(person.role)),
            )
            .map((other) => idOfRole[other.role]!),
        ],
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  // Family edges: everyone in a household with its head (the first adult); and who is whose parent.
  const relationships: CountyV2Relationship[] = [];
  const households: CountyV2Household[] = FISHBOWL_HOUSEHOLDS.map((members, index) => {
    const memberIds = members.map((member) => idOfRole[member.role]!);
    const adults = members.filter(
      (member) =>
        people.find((person) => person.role === member.role)!.ageDays >= 18 * 365 &&
        /\.(father|mother|husband|wife|man|single|elder|younger|widow)$/u.test(member.role),
    );
    const head = idOfRole[(adults[0] ?? members[0]!).role]!;
    const own: CountyV2Relationship[] = memberIds
      .filter((id) => id !== head)
      .map((id) => ({ fromId: head, toId: id, kind: 'family' }));
    for (const relation of own) relationships.push(relation);
    const couple = members.filter((member) => /\.(father|mother|husband|wife)$/u.test(member.role));
    const partnerIds =
      couple.length === 2
        ? ([idOfRole[couple[0]!.role]!, idOfRole[couple[1]!.role]!] as const)
        : undefined;
    return {
      householdId: householdId(index),
      displayName: `${nameOf.get(members[0]!.role)!.slice(0, 1)}家`,
      residenceLocationId: homeOf(index),
      memberIds,
      relationships: own,
      ...(partnerIds === undefined ? {} : { partnerIds }),
      monthlyRemittance: 0,
      monthlyRent: 50_000 + (houseOrder[index]! % 4) * 10_000,
    };
  }).sort((a, b) => a.householdId.localeCompare(b.householdId));
  for (const person of people)
    for (const role of person.parents)
      relationships.push({
        fromId: idOfRole[role]!,
        toId: idOfRole[person.role]!,
        kind: 'parent',
      });
  for (const enterprise of enterprises) {
    const staff = [enterprise.ownerId, ...enterprise.employeeIds];
    for (const a of staff)
      for (const b of staff)
        if (a < b) relationships.push({ fromId: a, toId: b, kind: 'colleague' });
  }
  const byBlock = new Map<string, string[]>();
  for (const household of households) {
    const block = countyV2BlockOf(household.residenceLocationId);
    byBlock.set(block, [...(byBlock.get(block) ?? []), ...household.memberIds]);
  }
  for (const members of byBlock.values())
    for (let a = 0; a < members.length; a += 1)
      for (let b = a + 1; b < members.length; b += 1)
        if (roleOf.get(members[a]!)!.household !== roleOf.get(members[b]!)!.household)
          relationships.push({ fromId: members[a]!, toId: members[b]!, kind: 'neighbour' });

  // Land: one production parcel per firm, one residence parcel per household, all public leases.
  const parcels: CountyV2LandParcel[] = [];
  const leases: CountyV2LeaseTerms[] = [];
  const lease = (
    parcelId: string,
    lesseeId: string,
    rent: number,
    use: 'production' | 'residence',
  ) =>
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-${use === 'production' ? 'e' : 'h'}-${lesseeId}`,
      parcelId,
      lessorId: 'public',
      lesseeId,
      use,
      from: 0,
      to: 10 * YEAR_MS,
      rentPerPeriod: rent,
      due: {
        version: 'due-schedule-v1',
        cadence: 'monthly',
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: use === 'production',
    });
  for (const enterprise of enterprises) {
    const parcelId = `parcel-e-${enterprise.id}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 600,
      use: 'production',
    });
    lease(parcelId, enterprise.id, enterprise.monthlyRent, 'production');
  }
  for (const household of households) {
    const parcelId = `parcel-h-${household.householdId}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 120,
      use: 'residence',
    });
    lease(parcelId, household.householdId, household.monthlyRent, 'residence');
  }

  const standingCrops: CountyV2StandingCrop[] = [
    {
      // Mid-season opening: a standing vegetable plot is two days from harvest (spoils after 7 days
      // if left unharvested), while paddy is still months away.
      parcelId: 'parcel-e-farm-coop',
      crop: '蔬菜',
      areaSqm: 3_000,
      plantedOnDay: 0,
      expectedHarvestDay: 2,
      expectedQuantity: 2_600,
    },
    {
      parcelId: 'parcel-e-farm-coop',
      crop: '稻谷',
      areaSqm: 9_000,
      plantedOnDay: 0,
      expectedHarvestDay: 150,
      expectedQuantity: 8_000,
    },
  ];
  const utilityConnections: CountyV2UtilityConnection[] = [
    ...enterprises.flatMap((enterprise) => [
      {
        connectionId: `conn-g2-electric-${enterprise.id}`,
        accountId: enterprise.id,
        carrier: '电',
        mode: 'metered' as const,
        meterId: `meter-g2-electric-${enterprise.id}`,
      },
      {
        connectionId: `conn-g2-water-${enterprise.id}`,
        accountId: enterprise.id,
        carrier: '水',
        mode: 'metered' as const,
        meterId: `meter-g2-water-${enterprise.id}`,
      },
    ]),
    ...households.flatMap((household) => [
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
  const visitors: CountyV2Visitor[] = [5, 12].map((day, index) => ({
    visitorId: `g2-v${pad(index + 1, 2)}`,
    reason: 'passerby',
    walletId: `wallet-outside-g2-${index + 1}`,
    arrivesAt: day * DAY_MS,
    leavesAt: (day + 2) * DAY_MS,
    scheduleId: index === 0 ? 'spring-fair' : 'summer-market',
  }));
  const wasteStops = [
    'county-market',
    'county-noodle-shop',
    'county-restaurant',
    'county-supermarket',
    'county-grocery',
  ];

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
    ...leases.map((entry) => ({
      id: `g2-fact-lease-${entry.leaseId}`,
      kind: 'lease-signed',
      at: 0,
      subject: entry.lesseeId,
      detail: { parcelId: entry.parcelId, rentPerPeriod: entry.rentPerPeriod },
    })),
  ];

  const householdCash = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const enterpriseCash = enterprises.reduce((sum, enterprise) => sum + enterprise.cash, 0);
  const openingBalanceSheet: OpeningBalanceSheet = {
    version: 'opening-balance-sheet-v1',
    currency: 'CNY',
    accounts: [
      {
        sector: 'household',
        cash: householdCash,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'enterprise',
        cash: enterpriseCash,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: enterprises.reduce(
          (sum, enterprise) => sum + countyV2InventoryValue(enterprise.inventory),
          0,
        ),
        fixedCapitalValue: enterprises.reduce(
          (sum, enterprise) => sum + enterprise.fixedCapitalValue,
          0,
        ),
      },
      {
        sector: 'treasury',
        cash: FISHBOWL_TREASURY,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'bank',
        cash: FISHBOWL_BANK_RESERVES,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
    ],
  };

  return deepFreeze({
    opening: withG2ValueLevelOpening(
      withoutFakeServiceOpening(
        withG2EbikeOpening(
          {
            n: FISHBOWL_SIZE,
            seed,
            households,
            residents,
            enterprises,
            publicEmployers,
            employmentContracts: contracts,
            parcels,
            leases,
            standingCrops,
            pregnancies: [],
            relationships,
            visitors,
            utilityConnections,
            wasteStops,
            foundingFacts,
            openingBalanceSheet,
          },
          seed,
        ),
      ),
    ),
    idOfRole,
  });
}

/**
 * The public purse: a month of the four posts' wages and the town's running costs, so public pay
 * is a budget that can run out, not a bottomless pump (the audit's public-post dominance).
 */
export const FISHBOWL_TREASURY = 6_000_000;
export const FISHBOWL_BANK_RESERVES = 40 * 240_000;

/**
 * passers-by-v1: who eats and sleeps in town without living here.
 * - The road (the fishbowl only): a county-road street sees drivers, carters and market-goers stop to
 *   eat. Twenty a day (twelve at noon, eight at dusk) is what one or two small roadside eateries in
 *   a hamlet live on beyond their own street (a small county noodle shop serves some 40–80 bowls a
 *   day; a hamlet of forty people eats out a handful of times a day).
 * - The season's visitors (every band, `w2.visitors`, visitors-v1's schedule): while one stays they
 *   eat at noon and at dusk.
 * They pay at most a quarter over the county's monitored retail price (一碗面 12 元, 熟食 24 元).
 * An eatery that keeps its counter stocked at a fair price gets them; one that does not loses them
 * to the other: nobody is promised a share.
 */
export function g2PassersBy(road: { readonly noon: number; readonly dusk: number }) {
  const meal = [
    { commodity: '一碗面', maxUnitPrice: 1_500 },
    { commodity: '熟食', maxUnitPrice: 3_000 },
  ];
  return deepFreeze({
    version: 'passers-by-v1' as const,
    meals: [
      { at: '12:00', diners: road.noon, visitors: true as const, menu: meal },
      { at: '18:00', diners: road.dusk, visitors: true as const, menu: meal },
    ],
  });
}

/** The fishbowl: its road and its season's visitors. */
export const FISHBOWL_PASSERS_BY = g2PassersBy({ noon: 12, dusk: 8 });
