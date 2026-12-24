/**
 * Who lives in a generation-2 town: its people, their families and the home each family opens in.
 * One place for every town, alone or one of several: the headcount says how many of the households
 * below there are, the seed says who they are, and the prefix keeps ids apart between towns.
 *
 * The households are data written once: sixteen of them, forty people, of whom twenty-four are of
 * working age. A larger town has the same list again and again, and its last round takes, in order,
 * the households that still fit. The seed draws ages within each role's band, names, and which id
 * and which house everyone gets, so the order of ids says nothing about who anyone is.
 *
 * Homes are filled largest household first, each into the home with the most room, and are built
 * with the beds that takes (`g2HomeBeds`): a town always has room for the people it opens with.
 */
import { COUNTY_RESIDENCE_LOCATIONS } from './base/spatial';

type Random = { nextFloat(): number };
type Gender = 'female' | 'male';

type Member = {
  /** A stable key (`h01.father`); the forty-person street's work and circumstances name it. */
  readonly role: string;
  readonly gender: Gender;
  readonly age: readonly [number, number];
  /** Their parents in town, in this household or another (role keys). */
  readonly parents?: readonly string[];
};
const m = (
  role: string,
  gender: Gender,
  age: readonly [number, number],
  parents?: readonly string[],
): Member => ({ role, gender, age, ...(parents === undefined ? {} : { parents }) });

const HOUSEHOLDS: readonly (readonly Member[])[] = [
  [
    m('h01.grandfather', 'male', [68, 78]),
    m('h01.father', 'male', [38, 48], ['h01.grandfather']),
    m('h01.mother', 'female', [36, 46]),
    m('h01.daughter', 'female', [16, 17], ['h01.father', 'h01.mother']),
    m('h01.son', 'male', [9, 12], ['h01.father', 'h01.mother']),
  ],
  [
    m('h02.father', 'male', [32, 42]),
    m('h02.mother', 'female', [30, 40]),
    m('h02.child1', 'male', [6, 10], ['h02.father', 'h02.mother']),
    m('h02.child2', 'female', [3, 5], ['h02.father', 'h02.mother']),
  ],
  [
    m('h03.father', 'male', [35, 45]),
    m('h03.mother', 'female', [33, 43]),
    m('h03.child', 'female', [12, 15], ['h03.father', 'h03.mother']),
  ],
  [
    m('h04.father', 'male', [45, 55], ['h04.grandmother']),
    m('h04.mother', 'female', [44, 54]),
    m('h04.grandmother', 'female', [75, 85]),
  ],
  [
    m('h05.husband', 'male', [28, 36]),
    m('h05.wife', 'female', [27, 35]),
    m('h05.baby', 'male', [1, 2], ['h05.husband', 'h05.wife']),
  ],
  [m('h06.husband', 'male', [50, 58]), m('h06.wife', 'female', [48, 57])],
  [m('h07.husband', 'male', [24, 30]), m('h07.wife', 'female', [23, 29])],
  [m('h08.man', 'male', [25, 35])],
  [m('h09.mother', 'female', [40, 50]), m('h09.son', 'male', [14, 17], ['h09.mother'])],
  [m('h10.husband', 'male', [62, 70]), m('h10.wife', 'female', [60, 68])],
  [
    m('h11.father', 'male', [36, 44]),
    m('h11.mother', 'female', [34, 42]),
    m('h11.child1', 'male', [8, 12], ['h11.father', 'h11.mother']),
    m('h11.child2', 'female', [5, 8], ['h11.father', 'h11.mother']),
  ],
  [m('h12.single', 'female', [19, 23])],
  [
    m('h13.father', 'male', [40, 50], ['h13.grandmother']),
    m('h13.mother', 'female', [38, 48]),
    m('h13.child', 'male', [10, 14], ['h13.father', 'h13.mother']),
    m('h13.grandmother', 'female', [70, 80]),
  ],
  [m('h14.widow', 'female', [80, 88])],
  [
    m('h15.elder', 'male', [30, 38], ['h10.husband', 'h10.wife']),
    m('h15.younger', 'male', [26, 34], ['h10.husband', 'h10.wife']),
  ],
  [m('h16.man', 'male', [55, 59])],
];
/** The people of one round of the list: the smallest town there is. */
export const G2_SMALLEST_TOWN = HOUSEHOLDS.reduce((sum, members) => sum + members.length, 0);
/** The town of one district the definitions are written for (`scale.capacity`). */
export const G2_LARGEST_TOWN = 300;

/** Whose ids carry it: the people and homes of a town that stands alone. */
export const SINGLE_TOWN_ID_PREFIX = 'g2-';

export const isG2TownSize = (n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= G2_SMALLEST_TOWN && (n as number) <= G2_LARGEST_TOWN;

const SURNAMES =
  '王 李 张 刘 陈 杨 赵 黄 周 吴 徐 孙 胡 朱 高 林 何 郭 马 罗 梁 宋 郑 谢 韩 唐 冯 于 董 萧'.split(
    ' ',
  );
const GIVEN_NAMES: Readonly<Record<Gender, readonly string[]>> = {
  male: '建国 志强 国庆 德福 永强 明辉 大勇 志刚 振华 海涛 卫东 建军 春生 保平 新民 俊杰 浩然 子轩 宇航 博文 金宝 树林 长江 红兵 立新'.split(
    ' ',
  ),
  female:
    '秀兰 桂英 海燕 玉梅 春霞 秀英 丽娟 淑珍 红梅 雪梅 月兰 慧芳 美玲 晓燕 翠花 凤琴 欣怡 雨涵 梓萱 思琪 佳慧 素芬 巧云 爱华 冬梅'.split(
      ' ',
    ),
};

/** Fisher–Yates with the seeded generator. */
export function shuffled<T>(items: readonly T[], rng: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.nextFloat() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export type TownPerson = {
  readonly role: string;
  readonly id: string;
  readonly displayName: string;
  readonly gender: Gender;
  readonly ageDays: number;
  readonly householdId: string;
  readonly home: string;
  /** Their parents in town. */
  readonly parentIds: readonly string[];
};
export type TownHousehold = {
  readonly householdId: string;
  /** The surname the household goes by. */
  readonly surname: string;
  readonly home: string;
  readonly headId: string;
  readonly memberIds: readonly string[];
  /** The couple the household register opens with. */
  readonly partnerIds?: readonly [string, string];
  /** Which of the four rents its house pays, cheapest first. */
  readonly rentStep: number;
};
export type TownPopulation = {
  readonly people: readonly TownPerson[];
  readonly households: readonly TownHousehold[];
};

/** The households of `n` people: the list again and again, then what still fits. */
function householdsOf(n: number): (readonly Member[])[] {
  const out: (readonly Member[])[] = [];
  let left = n;
  for (let round = 0; left > 0; round += 1) {
    const again = (role: string) => (round === 0 ? role : `${role}#${round + 1}`);
    for (const members of HOUSEHOLDS) {
      if (members.length > left) continue;
      left -= members.length;
      out.push(
        members.map((member) => ({
          ...member,
          role: again(member.role),
          ...(member.parents === undefined ? {} : { parents: member.parents.map(again) }),
        })),
      );
    }
  }
  return out;
}

/** The people and families of a town of `n`, each family in its home. */
export function g2Population(
  n: number,
  {
    idPrefix,
    rng,
    surnames: inherited = {},
  }: {
    readonly idPrefix: string;
    readonly rng: Random;
    /** Surnames that come from parents elsewhere, by role. */
    readonly surnames?: Readonly<Record<string, string>>;
  },
): TownPopulation {
  if (!isG2TownSize(n)) throw new Error(`county-g2-unsupported-size:${String(n)}`);
  const households = householdsOf(n);
  const people = households.flatMap((members, household) =>
    members.map((member) => {
      const years =
        member.age[0] + Math.floor(rng.nextFloat() * (member.age[1] - member.age[0] + 1));
      return {
        ...member,
        household,
        ageDays: years * 365 + Math.floor(rng.nextFloat() * 365),
      };
    }),
  );

  // Ids and houses by seeded permutation: the order of ids says nothing about who anyone is.
  const numbered = (letter: string, count: number) => (index: number) =>
    `${idPrefix}${letter}${String(index + 1).padStart(Math.max(2, String(count).length), '0')}`;
  const personId = numbered('r', people.length);
  const ids = shuffled([...people.keys()], rng);
  const idOf = new Map(people.map(({ role }, index) => [role, personId(ids[index]!)]));
  const houses = shuffled([...households.keys()], rng);
  const houseId = numbered('h', households.length);

  // The largest household first, each into the home with the most room left.
  const homes = [...new Set(houses.map((house) => house % COUNTY_RESIDENCE_LOCATIONS.length))].map(
    (index) => COUNTY_RESIDENCE_LOCATIONS[index]!,
  );
  const living = new Map(homes.map((home) => [home, 0]));
  const homeOf = new Map<number, string>();
  const largestFirst = [...households.keys()].sort(
    (a, b) => households[b]!.length - households[a]!.length || a - b,
  );
  for (const household of largestFirst) {
    const home = homes.reduce((best, each) =>
      living.get(each)! < living.get(best)! ? each : best,
    );
    living.set(home, living.get(home)! + households[household]!.length);
    homeOf.set(household, home);
  }

  // One surname per household: a wife or a grandmother keeps her own, a grown son carries his
  // father's into a home of his own. Nobody in town has another's full name.
  const surnames = shuffled(SURNAMES, rng);
  const given = {
    male: shuffled(GIVEN_NAMES.male, rng),
    female: shuffled(GIVEN_NAMES.female, rng),
  };
  const taken = new Set<string>();
  let own = households.length;
  const nameOf = new Map<string, string>();
  for (const person of people) {
    const family = people.find(({ role }) => person.parents?.includes(role)) ?? person;
    const drawn = /\.(mother|wife|grandmother)(#|$)/u.test(person.role)
      ? surnames[own++ % surnames.length]!
      : surnames[family.household % surnames.length]!;
    let surname = inherited[person.role] ?? drawn;
    const pool = given[person.gender];
    let next = pool.findIndex((name) => !taken.has(surname + name));
    if (next < 0) {
      pool.push(...shuffled(GIVEN_NAMES[person.gender], rng));
      next = pool.findIndex((name) => !taken.has(surname + name));
    }
    if (next < 0) throw new Error(`county-g2-names-exhausted:${surname}`);
    surname += pool.splice(next, 1)[0]!;
    taken.add(surname);
    nameOf.set(person.role, surname);
  }

  return {
    people: people.map(({ role, gender, ageDays, household, parents }) => ({
      role,
      id: idOf.get(role)!,
      displayName: nameOf.get(role)!,
      gender,
      ageDays,
      householdId: houseId(houses[household]!),
      home: homeOf.get(household)!,
      parentIds: (parents ?? []).flatMap((parent) => idOf.get(parent) ?? []),
    })),
    households: households.map((members, household) => {
      const couple = members
        .filter(({ role }) => /\.(father|mother|husband|wife)(#|$)/u.test(role))
        .map(({ role }) => idOf.get(role)!);
      const head = members.find(({ role }) => !/\.(grandfather|grandmother)(#|$)/u.test(role));
      return {
        householdId: houseId(houses[household]!),
        surname: nameOf.get(members[0]!.role)!.slice(0, 1),
        home: homeOf.get(household)!,
        headId: idOf.get((head ?? members[0]!).role)!,
        memberIds: members.map(({ role }) => idOf.get(role)!),
        ...(couple.length === 2 ? { partnerIds: [couple[0]!, couple[1]!] as const } : {}),
        rentStep: houses[household]! % 4,
      };
    }),
  };
}

/**
 * The beds of each home: twenty for a town of 150 and in that proportion for any other, so a lodger
 * finds a bed while a new household has reason to build; never fewer than the fullest home needs
 * with one to spare.
 */
export function g2HomeBeds(residents: readonly { readonly residenceLocationId: string }[]): number {
  const living = new Map<string, number>();
  for (const { residenceLocationId: home } of residents)
    living.set(home, (living.get(home) ?? 0) + 1);
  return Math.max(Math.ceil((residents.length * 20) / 150), Math.max(...living.values()) + 1);
}
