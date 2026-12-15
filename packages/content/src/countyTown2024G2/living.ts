/**
 * county-town-2024-g2 everyday life beyond food and a bed (owner request 2026-12-13): what wears out
 * and how long a thing lasts, the categories of goods in use a grown resident needs
 * (`living-needs-v2`, matched by use-space requirements), and the durables each household already
 * has in use when the town opens.
 *
 * - Service lives are read from each good's `durability` use coordinate and the use-space policy
 *   (no per-good lifetime table): clothes 365 days, shoes 548, furniture 3,650, appliances 2,920,
 *   outside industrial goods 1,095; daily sundries and detergent 30 days.
 * - Opening. Every person three or older wears four pieces of clothing and two pairs of shoes, every
 *   grown resident has a month's sundries and detergent, every home four pieces of furniture and two
 *   appliances. Each item is somewhere in its life: its remaining days are drawn
 *   from the person and the item, the same for the same opening, so things wear out one at a time
 *   over the months, not all at once.
 * Data only; what to buy, when and from whom stays the resident's.
 */
import { consumptionRuleFromProfile } from '@aivilization/industry';
import type { CountyV2Opening } from '../countyTown2024V2';
import {
  industryUseSpaceConfigOf,
  type DurableInUse,
  type LivingNeedsTerms,
  type TownDefinition,
} from '@aivilization/world';
import { G2_NEED_REQUIREMENTS } from './useSpace';

const DAY_MS = 86_400_000;

/** living-needs-v2 for g2 towns: categories are use-space requirements, not good-name lists. */
export const G2_LIVING_NEEDS: LivingNeedsTerms = {
  version: 'living-needs-v2',
  categories: [
    { id: 'clothing', label: '衣服', requirement: G2_NEED_REQUIREMENTS.clothing, scope: 'person' },
    { id: 'shoes', label: '鞋', requirement: G2_NEED_REQUIREMENTS.shoes, scope: 'person' },
    {
      id: 'hygiene',
      label: '日用洗护',
      requirement: G2_NEED_REQUIREMENTS.hygiene,
      scope: 'person',
    },
    {
      id: 'furniture',
      label: '家具',
      requirement: G2_NEED_REQUIREMENTS.furniture,
      scope: 'household',
    },
    {
      id: 'appliance',
      label: '家电',
      requirement: G2_NEED_REQUIREMENTS.appliance,
      scope: 'household',
    },
  ],
};

/** The fishbowl shares the generation-2 living needs (the fake service goods are gone in S5). */
export const FISHBOWL_LIVING_NEEDS: LivingNeedsTerms = {
  ...G2_LIVING_NEEDS,
  categories: G2_LIVING_NEEDS.categories,
};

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
  const useSpace = industryUseSpaceConfigOf(definition.industry);
  if (useSpace === undefined) throw new Error('g2-durables-need-use-space');
  const ruleOf = (good: string) => {
    const rule = consumptionRuleFromProfile(useSpace, good);
    if (rule?.kind !== 'durable') throw new Error(`g2-durable-rule-missing:${good}`);
    return rule;
  };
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
    const rule = ruleOf(good);
    return {
      commodity: good,
      quantity: 1,
      utilityPoints: rule.utilityPoints,
      expiresAt: Math.max(
        DAY_MS / 4,
        Math.round(rule.lifetimeSeconds * 1_000 * fraction(`${id}:${good}:${index}`)),
      ),
    };
  };
  // ebike-mobility-v1: most households start with one bike in use. The definition clause sets the
  // share; each chosen household's rider is a working-age adult (preferring someone who commutes),
  // and the bike starts somewhere in the last three quarters of its six-year life.
  const ebikeTerms = definition.gen2?.ebikes;
  const ebikeHolders = new Map<string, number>();
  if (ebikeTerms !== undefined) {
    const residentsById = new Map(opening.residents.map((resident) => [resident.id, resident]));
    const households = [...opening.households].sort(
      (left, right) =>
        fraction(`${left.householdId}:ebike`) - fraction(`${right.householdId}:ebike`) ||
        left.householdId.localeCompare(right.householdId, 'en'),
    );
    const selected = households.slice(
      0,
      Math.min(
        households.length,
        Math.max(0, Math.round(ebikeTerms.openingHouseholdShare * households.length)),
      ),
    );
    for (const household of selected) {
      const adults = household.memberIds
        .filter((id) => {
          const info = residentsById.get(id);
          return info !== undefined && info.ageDays >= 18 * 365;
        })
        .sort((left, right) => {
          const leftInfo = residentsById.get(left)!;
          const rightInfo = residentsById.get(right)!;
          const leftCommuter = !leftInfo.retired && leftInfo.job !== null ? 0 : 1;
          const rightCommuter = !rightInfo.retired && rightInfo.job !== null ? 0 : 1;
          return (
            leftCommuter - rightCommuter ||
            fraction(`${household.householdId}:ebike:${left}`) -
              fraction(`${household.householdId}:ebike:${right}`) ||
            left.localeCompare(right, 'en')
          );
        });
      const rider = adults[0];
      if (rider !== undefined) ebikeHolders.set(rider, 1);
    }
  }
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
    if (ebikeTerms !== undefined && ebikeHolders.has(resident.id)) {
      const ebikeRule = ruleOf(ebikeTerms.commodity);
      lots.push({
        commodity: ebikeTerms.commodity,
        quantity: 1,
        utilityPoints: ebikeRule.utilityPoints,
        expiresAt: Math.max(
          DAY_MS,
          Math.round(
            ebikeRule.lifetimeSeconds *
              1_000 *
              (0.25 + 0.7 * fraction(`${resident.id}:${ebikeTerms.commodity}:0`)),
          ),
        ),
      });
    }
    return lots.length === 0 ? resident : { ...resident, durablesInUse: lots };
  });
  return {
    ...definition,
    founding: { ...definition.founding, population: { ...population, residents } },
  };
}
