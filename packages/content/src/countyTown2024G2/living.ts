/**
 * county-town-2024-g2 everyday life beyond food and a bed (owner request 2026-12-13): what wears out
 * and how long a thing lasts, the categories of goods in use a grown resident needs
 * (`living-needs-v1`), and the durables each household already has in use when the town opens.
 *
 * - Service lives. The county catalog wrote clothing's, shoes', appliances' and outside goods'
 *   lives in milliseconds where it means seconds (365 × 86,400,000 "seconds": a shirt for a thousand
 *   years), so nothing a resident put into use ever wore out. A g2 town reads them in seconds. A
 *   haircut, a month's detergent and daily sundries, and an evening at the court, last as long as
 *   their use does: they go into use like a durable and lapse on their date.
 * - Lives (days): 成衣 365, 鞋 548, 家具 3,650, 家电 2,920, 外部工业品 1,095 (the catalog's own
 *   figures, read as days); 日用品 and 日化用品 30 (a month's supply), 理发 45 (a cut grows out in
 *   six weeks or so), 球馆时段 7 (an evening's play carries the week).
 * - Opening. Every person three or older wears four pieces of clothing and two pairs of shoes, every
 *   grown resident has a month's sundries and detergent and a haircut, every home four pieces of
 *   furniture and two appliances. Each item is somewhere in its life: its remaining days are drawn
 *   from the person and the item, the same for the same opening, so things wear out one at a time
 *   over the months, not all at once.
 * Data only; what to buy, when and from whom stays the resident's.
 */
import type { CountyV2Opening } from '../countyTown2024V2';
import type { DurableInUse, LivingNeedsTerms, TownDefinition } from '@aivilization/world';

const DAY_SECONDS = 86_400;
const DAY_MS = 86_400_000;

/** How long a good lasts once in use, in days (g2). */
export const G2_SERVICE_LIFE_DAYS: Readonly<Record<string, number>> = {
  成衣: 365,
  鞋: 548,
  家具: 3_650,
  家电: 2_920,
  外部工业品: 1_095,
  日用品: 30,
  日化用品: 30,
  理发: 45,
  球馆时段: 7,
};

/** living-needs-v1 for g2 towns. */
export const G2_LIVING_NEEDS: LivingNeedsTerms = {
  version: 'living-needs-v1',
  categories: [
    { id: 'clothing', label: '衣服', goods: ['成衣'], scope: 'person' },
    { id: 'shoes', label: '鞋', goods: ['鞋'], scope: 'person' },
    { id: 'hygiene', label: '日用洗护', goods: ['日用品', '日化用品'], scope: 'person' },
    { id: 'haircut', label: '理发', goods: ['理发'], scope: 'person' },
    { id: 'furniture', label: '家具', goods: ['家具'], scope: 'household' },
    { id: 'appliance', label: '家电', goods: ['家电'], scope: 'household' },
  ],
};

/**
 * The fishbowl's needs: a hamlet has no barber; its people cut hair at home or when they go to the
 * county seat, so a haircut is not a need its own trade can answer.
 */
export const FISHBOWL_LIVING_NEEDS: LivingNeedsTerms = {
  ...G2_LIVING_NEEDS,
  categories: G2_LIVING_NEEDS.categories.filter((category) => category.id !== 'haircut'),
};

/** The goods catalog with g2 service lives: durables in seconds, use-lasting goods as durables. */
export function withServiceLives(definition: TownDefinition): TownDefinition {
  return {
    ...definition,
    economy: {
      ...definition.economy,
      goods: {
        ...definition.economy.goods,
        goods: definition.economy.goods.goods.map((good) => {
          const days = G2_SERVICE_LIFE_DAYS[good.name];
          if (days === undefined || good.consumption === undefined) return good;
          return {
            ...good,
            consumption: {
              kind: 'durable' as const,
              utilityPoints: good.consumption.utilityPoints,
              lifetimeSeconds: days * DAY_SECONDS,
            },
          };
        }),
      },
    },
  };
}

/** FNV-1a: a stable fraction in (0, 1] from text (no runtime randomness). */
function fraction(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return ((value >>> 0) % 10_000) / 10_000 + 0.0001;
}

const PERSONAL: readonly {
  readonly good: string;
  readonly count: number;
  readonly fromAgeDays: number;
}[] = [
  { good: '成衣', count: 4, fromAgeDays: 3 * 365 },
  { good: '鞋', count: 2, fromAgeDays: 3 * 365 },
  { good: '日用品', count: 1, fromAgeDays: 18 * 365 },
  { good: '日化用品', count: 1, fromAgeDays: 18 * 365 },
  { good: '理发', count: 1, fromAgeDays: 18 * 365 },
];
const HOUSEHOLD: readonly { readonly good: string; readonly count: number }[] = [
  { good: '家具', count: 4 },
  { good: '家电', count: 2 },
];

/** Every founding resident with the durables they already have in use (see the module note). */
export function withDurablesInUse(
  definition: TownDefinition,
  opening: CountyV2Opening,
): TownDefinition {
  const population = definition.founding.population;
  if (population.kind !== 'explicit') return definition;
  const utility = new Map(
    definition.economy.goods.goods.map((good) => [good.name, good.consumption?.utilityPoints ?? 0]),
  );
  const ageOf = new Map(opening.residents.map((r) => [r.id, r.ageDays]));
  // The household's things are kept by its eldest grown member.
  const keeper = new Map<string, string>();
  for (const household of opening.households) {
    const grown = household.memberIds
      .filter((id) => (ageOf.get(id) ?? 0) >= 18 * 365)
      .sort((a, b) => (ageOf.get(b) ?? 0) - (ageOf.get(a) ?? 0) || a.localeCompare(b, 'en'));
    if (grown[0] !== undefined) keeper.set(grown[0], household.householdId);
  }
  const lot = (id: string, good: string, index: number): DurableInUse => {
    const life = (G2_SERVICE_LIFE_DAYS[good] ?? 365) * DAY_MS;
    return {
      commodity: good,
      quantity: 1,
      utilityPoints: utility.get(good) ?? 0,
      expiresAt: Math.max(DAY_MS / 4, Math.round(life * fraction(`${id}:${good}:${index}`))),
    };
  };
  const residents = population.residents.map((resident) => {
    const age = ageOf.get(resident.id) ?? 0;
    const lots: DurableInUse[] = [];
    for (const item of PERSONAL)
      if (age >= item.fromAgeDays)
        for (let index = 0; index < item.count; index += 1)
          lots.push(lot(resident.id, item.good, index));
    if (keeper.has(resident.id))
      for (const item of HOUSEHOLD)
        for (let index = 0; index < item.count; index += 1)
          lots.push(lot(resident.id, item.good, index));
    return lots.length === 0 ? resident : { ...resident, durablesInUse: lots };
  });
  return {
    ...definition,
    founding: { ...definition.founding, population: { ...population, residents } },
  };
}
