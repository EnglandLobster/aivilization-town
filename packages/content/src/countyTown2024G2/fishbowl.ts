/**
 * The 40-resident county fishbowl (`county-town-2024-g2-n40`): a 2024 county street as a complete
 * opening transcript, small enough to watch every life and rich enough in situation to give people
 * reasons to deal with each other.
 *
 * What is written here is its sixteen households, who
 * runs which shop and who works where: ten private firms that compete in pairs, four public posts
 * paid below the private trades of the same tier, three working-age adults without work.
 *
 * Nothing here describes a personality, a want or a plan. The opening circumstances that come with
 * it (debts, bills, rivals, an old quarrel: `circumstances.ts`) are facts about situations.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_ENTERPRISE_TEMPLATES,
  COUNTY_PUBLIC_TEMPLATES,
  countyV2OccupationWage,
  type CountyOpening,
  COUNTY_OPENING_PURSE,
} from './base';
import { withG2EbikeOpening } from './ebike';
import { withoutFakeServiceOpening } from './fakeServices';
import { COUNTY_ENDOWMENT_ID, townEndowment } from './endowments';
import {
  g2Population,
  member,
  SINGLE_TOWN_ID_PREFIX,
  type Member,
  type TownPerson,
} from './households';
import { writeOpening } from './townOpening';
import { withG2ValueLevelOpening } from './valueLevel';

/** The households of the street, written down one by one: its work and circumstances name them. */
const HOUSEHOLDS: readonly (readonly Member[])[] = [
  [
    member('h01.grandfather', 'male', [68, 78]),
    member('h01.father', 'male', [38, 48], ['h01.grandfather']),
    member('h01.mother', 'female', [36, 46]),
    member('h01.daughter', 'female', [16, 17], ['h01.father', 'h01.mother']),
    member('h01.son', 'male', [9, 12], ['h01.father', 'h01.mother']),
  ],
  [
    member('h02.father', 'male', [32, 42]),
    member('h02.mother', 'female', [30, 40]),
    member('h02.child1', 'male', [6, 10], ['h02.father', 'h02.mother']),
    member('h02.child2', 'female', [3, 5], ['h02.father', 'h02.mother']),
  ],
  [
    member('h03.father', 'male', [35, 45]),
    member('h03.mother', 'female', [33, 43]),
    member('h03.child', 'female', [12, 15], ['h03.father', 'h03.mother']),
  ],
  [
    member('h04.father', 'male', [45, 55], ['h04.grandmother']),
    member('h04.mother', 'female', [44, 54]),
    member('h04.grandmother', 'female', [75, 85]),
  ],
  [
    member('h05.husband', 'male', [28, 36]),
    member('h05.wife', 'female', [27, 35]),
    member('h05.baby', 'male', [1, 2], ['h05.husband', 'h05.wife']),
  ],
  [member('h06.husband', 'male', [50, 58]), member('h06.wife', 'female', [48, 57])],
  [member('h07.husband', 'male', [24, 30]), member('h07.wife', 'female', [23, 29])],
  [member('h08.man', 'male', [25, 35])],
  [member('h09.mother', 'female', [40, 50]), member('h09.son', 'male', [14, 17], ['h09.mother'])],
  [member('h10.husband', 'male', [62, 70]), member('h10.wife', 'female', [60, 68])],
  [
    member('h11.father', 'male', [36, 44]),
    member('h11.mother', 'female', [34, 42]),
    member('h11.child1', 'male', [8, 12], ['h11.father', 'h11.mother']),
    member('h11.child2', 'female', [5, 8], ['h11.father', 'h11.mother']),
  ],
  [member('h12.single', 'female', [19, 23])],
  [
    member('h13.father', 'male', [40, 50], ['h13.grandmother']),
    member('h13.mother', 'female', [38, 48]),
    member('h13.child', 'male', [10, 14], ['h13.father', 'h13.mother']),
    member('h13.grandmother', 'female', [70, 80]),
  ],
  [member('h14.widow', 'female', [80, 88])],
  [
    member('h15.elder', 'male', [30, 38], ['h10.husband', 'h10.wife']),
    member('h15.younger', 'male', [26, 34], ['h10.husband', 'h10.wife']),
  ],
  [member('h16.man', 'male', [55, 59])],
];

export const FISHBOWL_SIZE = 40;
const DAY_MS = 86_400_000;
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

const owner = (firm: string): Work => ({ kind: 'owner', firm });
const hand = (firm: string): Work => ({ kind: 'hand', firm });
const post = (employer: string, occupation: string): Work => ({
  kind: 'public',
  employer,
  occupation,
});
const none: Work = { kind: 'none' };

/** Who works where on the street, by role (`households.ts`); three of working age do not. */
const WORK: Readonly<Record<string, Work>> = {
  'h01.father': owner('mill'),
  'h01.mother': hand('farm-coop'),
  'h02.father': owner('carpentry'),
  'h02.mother': hand('carpentry'),
  'h03.father': owner('supermarket'),
  'h03.mother': post('public-school', '教师'),
  'h04.father': owner('tofu'),
  'h04.mother': hand('supermarket'),
  'h05.husband': post('public-clinic', '医生'),
  'h05.wife': hand('mill'),
  'h06.husband': owner('farm-coop'),
  'h06.wife': hand('farm-coop'),
  'h07.husband': hand('restaurant'),
  'h08.man': owner('repair-shop'),
  'h09.mother': owner('grocery'),
  'h11.father': post('public-office', '公务员'),
  'h11.mother': owner('restaurant'),
  'h13.father': owner('noodle-shop'),
  'h13.mother': post('public-sanitation', '环卫工'),
  'h15.elder': hand('noodle-shop'),
  'h16.man': owner('vocational'),
};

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
 * The street's opening for a seed. The same seed always gives the same bytes; a different seed
 * changes names, ages, cash and the id/house assignment, never the roles.
 */
export function countyFishbowlOpening(seed: string): FishbowlOpening {
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('fishbowl-seed-required');
  const rng = createSeededRandom(`county-town-2024-g2-n40:${seed}`);
  const population = g2Population(FISHBOWL_SIZE, {
    idPrefix: SINGLE_TOWN_ID_PREFIX,
    rng,
    people: townEndowment(COUNTY_ENDOWMENT_ID).people,
    households: HOUSEHOLDS,
  });
  const workOf = ({ role }: { readonly role: string }): Work => WORK[role] ?? none;
  const staffOf = (at: (work: Work) => boolean) =>
    population.people.filter((person) => at(workOf(person)));

  const firms = FIRMS.map((firm) => {
    const base = template(firm);
    const [boss] = staffOf((work) => work.kind === 'owner' && work.firm === firm);
    if (boss === undefined) throw new Error(`fishbowl-firm-without-owner:${firm}`);
    return {
      template: {
        ...base,
        cash: Math.round((base.cash * CASH_SHARE) / 10_000) * 10_000,
        fixedCapitalValue: Math.round(base.fixedCapitalValue * STOCK_SHARE),
        monthlyRent: Math.round(base.monthlyRent * 0.5),
        inventory: scaledStock(base.inventory),
      },
      ownerId: boss.id,
      handIds: staffOf((work) => work.kind === 'hand' && work.firm === firm).map(({ id }) => id),
    };
  });
  const employers = PUBLIC_EMPLOYERS.map((id) => ({
    id,
    staff: population.people.flatMap((person) => {
      const work = workOf(person);
      return work.kind === 'public' && work.employer === id
        ? [{ id: person.id, occupation: work.occupation }]
        : [];
    }),
  }));

  // Cash by situation, never by id: a firm owner's own purse is thin (the firm holds the till),
  // a wage earner's a few weeks of pay, a person without work little, an elder their savings.
  const cashOf = (person: TownPerson): number => {
    const draw = (low: number, high: number) =>
      Math.round((low + rng.nextFloat() * (high - low)) / 1_000) * 1_000;
    if (person.ageDays < 18 * 365) return draw(0, 20_000);
    if (person.ageDays >= RETIREMENT_AGE_DAYS) return draw(300_000, 1_600_000);
    const { kind } = workOf(person);
    if (kind === 'owner') return draw(150_000, 600_000);
    if (kind === 'none') return draw(20_000, 120_000);
    return draw(120_000, 450_000);
  };

  const opening = writeOpening({
    n: FISHBOWL_SIZE,
    seed,
    population,
    rng,
    firms,
    employers,
    publicWage: (occupation) => fishbowlDailyWage(occupation, 'public'),
    cashOf,
    monthlyRemittance: () => 0,
    standingCrops: [
      {
        // Mid-season opening: a standing vegetable plot is two days from harvest (spoils after 7
        // days if left unharvested), while paddy is still months away.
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
    ],
    pregnancies: [],
    visitors: [5, 12].map((day, index) => ({
      visitorId: `g2-v${String(index + 1).padStart(2, '0')}`,
      reason: 'passerby',
      walletId: `wallet-outside-g2-${index + 1}`,
      arrivesAt: day * DAY_MS,
      leavesAt: (day + 2) * DAY_MS,
      scheduleId: index === 0 ? 'spring-fair' : 'summer-market',
    })),
    wasteStops: [
      'county-market',
      'county-noodle-shop',
      'county-restaurant',
      'county-supermarket',
      'county-grocery',
    ],
    treasury: FISHBOWL_SIZE * COUNTY_OPENING_PURSE.treasury,
    bankReserves: FISHBOWL_SIZE * COUNTY_OPENING_PURSE.bankReserves,
  });
  return deepFreeze({
    opening: withG2ValueLevelOpening(withoutFakeServiceOpening(withG2EbikeOpening(opening, seed))),
    idOfRole: Object.fromEntries(population.people.map(({ role, id }) => [role, id])),
  });
}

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
