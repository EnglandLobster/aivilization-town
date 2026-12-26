/**
 * Who lives in a generation-2 town: its people, their families and the home each family opens in.
 * The kinds of household are written once, below; which of them a town has, and how many, is drawn
 * for each town from its headcount, its seed and what its trades bring there (`TownEndowment.people`):
 * a mining town has more single men, a water town more old couples and shops with three generations.
 * The draw keeps the working people of a town in proportion to its posts.
 *
 * The seed also draws ages within each role's band, names (`peopleNames.ts`), and which id and which
 * house everyone gets, so the order of ids says nothing about who anyone is.
 *
 * Homes are filled largest household first, each into the home with the most room, and are built
 * with the beds that takes (`g2HomeBeds`): a town always has room for the people it opens with.
 */
import { givenNames, surnamesOf, type Gender, type NameShare } from './peopleNames';
import { TOWN_HOME_IDS } from './townMap/places';

export type { Gender } from './peopleNames';
type Random = { nextFloat(): number };

export type Member = {
  /** A stable key (`h01.father`); after the dot, what they are in the household. */
  readonly role: string;
  readonly gender: Gender;
  readonly age: readonly [number, number];
  /** Their parents in town, in this household or another (role keys). */
  readonly parents?: readonly string[];
};
export const member = (
  role: string,
  gender: Gender,
  age: readonly [number, number],
  parents?: readonly string[],
): Member => ({ role, gender, age, ...(parents === undefined ? {} : { parents }) });

/** A kind of household: who is in it, given its key and the chance of the draw. */
const KINDS = {
  /** Two parents with one to three children. */
  family: (key: string, rng: Random) => {
    const base = 28 + Math.floor(rng.nextFloat() * 14);
    return [...couple(key, base), ...children(key, base, 1 + Math.floor(rng.nextFloat() * 2.4))];
  },
  /** The same with the father's mother, his father, or both. */
  generations: (key: string, rng: Random) => {
    const base = 32 + Math.floor(rng.nextFloat() * 10);
    const old = (['grandfather', 'grandmother'] as const).filter(
      (_, i) => i === 1 || rng.nextFloat() < 0.5,
    );
    const elders = old.map((role) =>
      member(`${key}.${role}`, role === 'grandfather' ? 'male' : 'female', [base + 27, base + 33]),
    );
    const [father, mother] = couple(key, base);
    return [
      { ...father!, parents: elders.map(({ role }) => role) },
      mother!,
      ...children(key, base, 1 + Math.floor(rng.nextFloat() * 2)),
      ...elders,
    ];
  },
  /** Two at the beginning, some with a small child. */
  young: (key: string, rng: Random) => [
    member(`${key}.husband`, 'male', [24, 31]),
    member(`${key}.wife`, 'female', [23, 30]),
    ...(rng.nextFloat() < 0.4
      ? [
          member(
            `${key}.baby`,
            rng.nextFloat() < 0.5 ? 'male' : 'female',
            [1, 2],
            [`${key}.husband`, `${key}.wife`],
          ),
        ]
      : []),
  ],
  /** Two whose children have left home. */
  settled: (key: string) => [
    member(`${key}.husband`, 'male', [48, 58]),
    member(`${key}.wife`, 'female', [46, 57]),
  ],
  oldCouple: (key: string) => [
    member(`${key}.husband`, 'male', [62, 74]),
    member(`${key}.wife`, 'female', [60, 72]),
  ],
  widowed: (key: string, rng: Random) => [
    rng.nextFloat() < 0.7
      ? member(`${key}.widow`, 'female', [66, 86])
      : member(`${key}.widower`, 'male', [66, 82]),
  ],
  /** Old people whose son or daughter works far away and has left a child with them. */
  leftBehind: (key: string, rng: Random) => [
    member(`${key}.grandfather`, 'male', [61, 70]),
    member(`${key}.grandmother`, 'female', [60, 69]),
    member(`${key}.grandchild`, rng.nextFloat() < 0.5 ? 'male' : 'female', [5, 14]),
  ],
  loneParent: (key: string, rng: Random) => {
    const mother = rng.nextFloat() < 0.7;
    const role = `${key}.${mother ? 'mother' : 'father'}`;
    return [
      member(role, mother ? 'female' : 'male', [34, 48]),
      member(`${key}.child1`, rng.nextFloat() < 0.5 ? 'male' : 'female', [7, 16], [role]),
    ];
  },
  bachelor: (key: string) => [member(`${key}.man`, 'male', [22, 40])],
  /** A man past fifty who lives by himself. */
  loner: (key: string) => [member(`${key}.man`, 'male', [50, 59])],
  singleWoman: (key: string) => [member(`${key}.single`, 'female', [19, 32])],
  brothers: (key: string) => [
    member(`${key}.elder`, 'male', [27, 38]),
    member(`${key}.younger`, 'male', [20, 26]),
  ],
  sisters: (key: string) => [
    member(`${key}.elder`, 'female', [25, 35]),
    member(`${key}.younger`, 'female', [19, 24]),
  ],
} satisfies Readonly<Record<string, (key: string, rng: Random) => readonly Member[]>>;
export type HouseholdKind = keyof typeof KINDS;

const couple = (key: string, base: number) => [
  member(`${key}.father`, 'male', [base, base + 5]),
  member(`${key}.mother`, 'female', [base - 2, base + 3]),
];
function children(key: string, base: number, count: number): Member[] {
  const parents = [`${key}.father`, `${key}.mother`];
  // The eldest came when their mother was twenty-three or more.
  const eldest = Math.min(17, base - 25);
  return Array.from({ length: count }, (_, i) => {
    const age = Math.max(1, eldest - i * 3);
    return member(
      `${key}.child${i + 1}`,
      // A seed of its own is not needed: the band and the names differ already.
      (base + i) % 2 === 0 ? 'male' : 'female',
      [Math.max(1, age - 2), age],
      parents,
    );
  });
}

/** How often each kind is met where nothing in particular brings people. */
const ORDINARY: Readonly<Record<HouseholdKind, number>> = {
  family: 5,
  generations: 3,
  young: 2,
  settled: 2,
  oldCouple: 1.5,
  widowed: 1,
  leftBehind: 0.7,
  loneParent: 1,
  bachelor: 1.5,
  loner: 0.6,
  singleWoman: 1,
  brothers: 0.7,
  sisters: 0.5,
};
/** What a town is like to live in: how much more often than elsewhere, and its families' names. */
export type TownPeople = {
  readonly surnames: string;
  readonly kinds?: Partial<Readonly<Record<HouseholdKind, number>>>;
};
/** The part of a town that is of working age, as its posts and shops need. */
const WORKING: readonly [number, number] = [0.59, 0.66];
const worksAge = ({ age: [from, to] }: Member) => from >= 18 && to < 60;

/** The households of `n` people, drawn for one town. */
function drawnHouseholds(
  n: number,
  { kinds = {} }: Pick<TownPeople, 'kinds'>,
  rng: Random,
): (readonly Member[])[] {
  const list = (Object.keys(ORDINARY) as HouseholdKind[]).map((kind) => ({
    kind,
    weight: ORDINARY[kind] * (kinds[kind] ?? 1),
  }));
  const total = list.reduce((sum, { weight }) => sum + weight, 0);
  const pick = (): HouseholdKind => {
    let at = rng.nextFloat() * total;
    for (const { kind, weight } of list) if ((at -= weight) < 0) return kind;
    return 'family';
  };
  let best: { readonly drawn: (readonly Member[])[]; readonly off: number } | undefined;
  for (let tries = 0; tries < 400; tries += 1) {
    const drawn: (readonly Member[])[] = [];
    let left = n;
    for (let guard = 0; left > 0 && guard < n * 20; guard += 1) {
      const key = `h${String(drawn.length + 1).padStart(2, '0')}`;
      const one: readonly Member[] = KINDS[pick()](key, rng);
      if (one.length > left) continue;
      drawn.push(one);
      left -= one.length;
    }
    if (left > 0) continue;
    const people = drawn.flat();
    const share = people.filter(worksAge).length / n;
    const [low, high] = WORKING;
    // Couples who may have a child, and children for the school, are in every town.
    const lacks =
      Number(!people.some(({ role }) => /\.wife$/u.test(role))) +
      Number(people.filter(({ age }) => age[1] >= 7 && age[1] < 17).length < 2) +
      // Old people by themselves, some with a child in another town.
      Math.max(0, 2 - drawn.filter((one) => one.every(({ age }) => age[0] >= 60)).length) +
      // Homes enough for each to have somebody.
      Number(drawn.length < 11);
    const off = Math.max(0, low - share, share - high) + lacks;
    if (best === undefined || off < best.off) best = { drawn, off };
    if (off === 0) break;
  }
  return withKin(best!.drawn, rng);
}

/** Grown children of the town's old people, living in homes of their own. */
function withKin(households: readonly (readonly Member[])[], rng: Random): (readonly Member[])[] {
  const old = households.filter(
    (one) =>
      one.some(({ role }) => /\.(husband|widow|widower)$/u.test(role)) &&
      one.every(({ age }) => age[0] >= 60),
  );
  let out = [...households];
  for (const elders of old) {
    if (rng.nextFloat() < 0.35) continue;
    const youngest = Math.min(...elders.map(({ age }) => age[0]));
    const oldest = Math.max(...elders.map(({ age }) => age[1]));
    const fits = ({ role, age, parents }: Member) =>
      parents === undefined &&
      /\.(father|husband|man|elder)$/u.test(role) &&
      age[1] <= youngest - 20 &&
      age[0] >= oldest - 48;
    const at = out.findIndex((one) => one.some(fits));
    if (at < 0) continue;
    const parents = elders.map(({ role }) => role);
    const [child] = out[at]!.filter(fits);
    out = out.map((one, i) =>
      i !== at
        ? one
        : one.map((each) =>
            // Brothers and sisters under one roof have the same parents.
            each === child || (child!.role.endsWith('.elder') && each.role.endsWith('.younger'))
              ? { ...each, parents }
              : each,
          ),
    );
  }
  return out;
}

/** The smallest town there is. */
export const G2_SMALLEST_TOWN = 40;
/** The town of one district the definitions are written for (`scale.capacity`). */
export const G2_LARGEST_TOWN = 300;

/** Whose ids carry it: the people and homes of a town that stands alone. */
export const SINGLE_TOWN_ID_PREFIX = 'g2-';

export const isG2TownSize = (n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= G2_SMALLEST_TOWN && (n as number) <= G2_LARGEST_TOWN;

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

/** The people and families of a town of `n`, each family in its home. */
export function g2Population(
  n: number,
  {
    idPrefix,
    rng,
    people: { surnames: common, kinds },
    households: written,
    names = { share: 0, of: 1 },
    surnames: inherited = {},
  }: {
    readonly idPrefix: string;
    readonly rng: Random;
    readonly people: TownPeople;
    /** The households where somebody has written them down; absent: drawn. */
    readonly households?: readonly (readonly Member[])[];
    /** Its share of the county's given names. */
    readonly names?: NameShare;
    /** Surnames that come from parents elsewhere, by role. */
    readonly surnames?: Readonly<Record<string, string>>;
  },
): TownPopulation {
  if (!isG2TownSize(n)) throw new Error(`county-g2-unsupported-size:${String(n)}`);
  const households = written ?? drawnHouseholds(n, kinds === undefined ? {} : { kinds }, rng);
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
  const homes = [...new Set(houses.map((house) => house % TOWN_HOME_IDS.length))].map(
    (index) => TOWN_HOME_IDS[index]!,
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
  // father's into a home of his own. Nobody in town has another's full name, and no other town of
  // the county gives the same names.
  const list = surnamesOf(common);
  const surnames: string[] = [];
  while (surnames.length < people.length * 2) surnames.push(...shuffled(list, rng));
  const given = {
    male: shuffled(givenNames('male', names), rng),
    female: shuffled(givenNames('female', names), rng),
  };
  const taken = new Set<string>();
  const uses = new Map<string, number>();
  let own = households.length;
  const nameOf = new Map<string, string>();
  const surnameOf = (person: (typeof people)[number]): string => {
    const known = inherited[person.role];
    if (known !== undefined) return known;
    if (/\.(mother|wife|grandmother|widow)$/u.test(person.role))
      return surnames[own++ % surnames.length]!;
    const father = people.find(
      ({ role, gender }) => gender === 'male' && person.parents?.includes(role),
    );
    return father === undefined || father === person
      ? surnames[person.household % surnames.length]!
      : (nameOf.get(father.role)?.slice(0, 1) ?? surnameOf(father));
  };
  // Parents first: their children go by their names.
  const inOrder = [...people].sort((a, b) => b.ageDays - a.ageDays);
  for (const person of inOrder) {
    const surname = surnameOf(person);
    const free = given[person.gender].filter((name) => !taken.has(surname + name));
    const next = free.sort((a, b) => (uses.get(a) ?? 0) - (uses.get(b) ?? 0))[0];
    if (next === undefined) throw new Error(`county-g2-names-exhausted:${surname}`);
    uses.set(next, (uses.get(next) ?? 0) + 1);
    taken.add(surname + next);
    nameOf.set(person.role, surname + next);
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
        .filter(({ role }) => /\.(father|mother|husband|wife)$/u.test(role))
        .map(({ role }) => idOf.get(role)!);
      const head = members.find(({ role }) => !/\.(grandfather|grandmother)$/u.test(role));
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
