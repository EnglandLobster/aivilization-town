/**
 * What ground goes for in each spot of the town (`land-price-v1`), for living, for a shop and for a
 * workshop. It comes out of how things are there: how long one walks to the market, the shops, work,
 * the school and the clinic, how far goods come from the town's gate, how many people pass the door
 * in a day, what stands empty round about, and whether a kiln or a pit is near. A home wants to be
 * near and quiet, a shop wants people, a workshop wants its lorries.
 *
 * A price is a factor: 1 is what the terms call the usual spot. Every few days it goes part of the
 * way to what the facts say, so that a new shop or road is felt over weeks and not overnight. The
 * same parts that make it up say why it is dear or cheap.
 *
 * Pure: facts and terms in, prices and reasons out. It says what ground goes for; what the town asks
 * for its own is that, and what a resident asks for theirs is their own affair.
 */
export const LAND_PRICE_VERSION = 'land-price-v1' as const;

export const LAND_USES = ['home', 'shop', 'work'] as const;
export type LandUse = (typeof LAND_USES)[number];
export const REACHED = ['market', 'shop', 'work', 'school', 'clinic', 'gate'] as const;
export type Reached = (typeof REACHED)[number];

/** How things are at a spot. */
export type SpotFacts = {
  /** Minutes on foot to the nearest of each. */
  readonly minutes: Readonly<Record<Reached, number>>;
  /** People and vehicles past it in a day. */
  readonly passers: number;
  /** Of the homes, shops and workplaces round about, the share that stands empty. */
  readonly empty: Readonly<Record<LandUse, number>>;
  /** 1 beside a kiln or a pit, 0 out of reach of its dust. */
  readonly dust: number;
  /** How wide the street is. */
  readonly widthM: number;
};

export type PriceFactor = Reached | 'passers' | 'noise' | 'empty' | 'dust' | 'narrow';

type UseTerms = {
  /** What the usual spot costs a square metre: the ground to have, and a place on it by the month. */
  readonly saleCentsPerSqm: number;
  readonly rentCentsPerSqm: number;
  /** Being beside something is worth `worth`, and a third of that so many minutes away. */
  readonly near: Readonly<
    Partial<Record<Reached, { readonly worth: number; readonly minutes: number }>>
  >;
  /** Twice as many people past the door are worth so much more; or less, to who wants it quiet. */
  readonly passers: number;
  readonly emptiness: number;
  readonly dust: number;
  /** Off a street too narrow for a lorry. */
  readonly narrow: number;
  /** What all of that comes to in the usual spot. */
  readonly usual: number;
};
export type LandPriceTerms = {
  readonly version: typeof LAND_PRICE_VERSION;
  /** So many days from one reckoning to the next, and how far it goes toward what the facts say. */
  readonly everyDays: number;
  readonly step: number;
  /** People a day past the usual door, and the share that usually stands empty. */
  readonly usualPassers: number;
  readonly usualEmpty: number;
  readonly dustM: number;
  readonly emptyWithinM: number;
  readonly lorryWidthM: number;
  readonly least: number;
  readonly most: number;
  readonly uses: Readonly<Record<LandUse, UseTerms>>;
  /** Of what a home costs a month, how much goes by the spot; the rest is the house. */
  readonly homeSpotShare: number;
};

/** What each thing about a spot does to its price, as a share of it (of its logarithm). */
export function priceParts(
  terms: LandPriceTerms,
  use: LandUse,
  facts: SpotFacts,
): Readonly<Partial<Record<PriceFactor, number>>> {
  const { near, passers, emptiness, dust, narrow } = terms.uses[use];
  const people = Math.log2((facts.passers + 20) / (terms.usualPassers + 20));
  const parts: Partial<Record<PriceFactor, number>> = {};
  for (const [to, { worth, minutes }] of Object.entries(near) as [
    Reached,
    { worth: number; minutes: number },
  ][])
    parts[to] = worth * Math.exp(-facts.minutes[to] / minutes);
  parts[passers < 0 ? 'noise' : 'passers'] = passers * Math.max(-3, Math.min(2, people));
  parts.empty =
    -emptiness * Math.max(-terms.usualEmpty, Math.min(1, facts.empty[use] - terms.usualEmpty));
  parts.dust = -dust * facts.dust;
  parts.narrow = facts.widthM < terms.lorryWidthM ? -narrow : 0;
  return parts;
}

/** What the facts say a spot is worth, against the usual one. */
export function priceFactor(terms: LandPriceTerms, use: LandUse, facts: SpotFacts): number {
  const sum = Object.values(priceParts(terms, use, facts)).reduce((all, one) => all + one, 0);
  return Math.max(terms.least, Math.min(terms.most, Math.exp(sum - terms.uses[use].usual)));
}

/** From what it was, part of the way to what the facts say now, to the thousandth. */
export function nextPrice(before: number | undefined, now: number, step: number): number {
  const next = before === undefined ? now : before * Math.exp(step * Math.log(now / before));
  return Math.round(next * 1000) / 1000;
}

/** What sets a spot apart from the town's others, the weightiest first. */
export function priceReasons(
  terms: LandPriceTerms,
  use: LandUse,
  facts: SpotFacts,
  /** The parts of the town's usual spot (`usualParts`). */
  usual: Readonly<Partial<Record<PriceFactor, number>>>,
): readonly { readonly factor: PriceFactor; readonly by: number }[] {
  return (Object.entries(priceParts(terms, use, facts)) as [PriceFactor, number][])
    .map(([factor, part]) => ({ factor, by: part - (usual[factor] ?? 0) }))
    .filter(({ by }) => Math.abs(by) >= 0.05)
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by) || (a.factor < b.factor ? -1 : 1));
}

const middle = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Each part as it is in the middle of all these spots. */
export function usualParts(
  terms: LandPriceTerms,
  use: LandUse,
  spots: readonly SpotFacts[],
): Readonly<Partial<Record<PriceFactor, number>>> {
  const all = spots.map((one) => priceParts(terms, use, one));
  const factors = new Set(all.flatMap((parts) => Object.keys(parts) as PriceFactor[]));
  return Object.fromEntries(
    [...factors].map((factor) => [factor, middle(all.map((parts) => parts[factor] ?? 0))]),
  );
}

/** Throws `invalid-land-price:<detail>`. */
export function assertLandPriceTerms(terms: LandPriceTerms): void {
  const fail = (what: string): never => {
    throw new Error(`invalid-land-price:${what}`);
  };
  if (terms.version !== LAND_PRICE_VERSION) fail('version');
  if (!(Number.isSafeInteger(terms.everyDays) && terms.everyDays >= 1)) fail('every-days');
  if (!(terms.step > 0 && terms.step <= 1)) fail('step');
  if (!(terms.least > 0 && terms.least < 1 && terms.most > 1)) fail('bounds');
  if (!(terms.usualPassers > 0 && terms.usualEmpty >= 0 && terms.usualEmpty < 1)) fail('usual');
  if (!(terms.homeSpotShare >= 0 && terms.homeSpotShare <= 1)) fail('home-spot-share');
  for (const use of LAND_USES) {
    const { saleCentsPerSqm, rentCentsPerSqm, near } = terms.uses[use];
    if (!(saleCentsPerSqm > 0 && rentCentsPerSqm > 0)) fail(`base:${use}`);
    if (Object.values(near).some(({ minutes }) => !(minutes > 0))) fail(`near:${use}`);
  }
}
