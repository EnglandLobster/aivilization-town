/**
 * `county-town-2024-g2` use-space coordinates (S1): every seed good in the generation-2 catalog
 * gets one bounded profile (extensive material/energy + coarse intensive use dimensions + tool
 * capability dimensions). The profile table is the single physics/use source; satiety, final
 * consumption, daily needs, recipe inputs and construction materials are matched against it
 * through `Requirement` values instead of good-name lookup tables.
 *
 * Units/calibration:
 * - `mass` is kilograms per display unit (from the county catalog weights);
 * - `nutrition` is satiety points per unit (the old catalog `satiety` value; policy maps 1:1): an
 *   amount, like the kilograms, so no method can bring out more than goes in;
 * - `utility` is fraction of 40 utility points (`consumption.utilityPoints / 40`);
 * - `durability` scales the 3650-day service-life ceiling (`days / 3650`).
 */
import type {
  Requirement,
  UseDimension,
  UseSpaceConfig,
  UseSpacePolicy,
  UseSpaceTerms,
} from '@aivilization/industry';
import { assertUseSpaceTerms } from '@aivilization/industry';
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_G2_EBIKE_LIFETIME_DAYS, COUNTY_G2_EBIKE_UTILITY_POINTS } from './ebike';

const DAYS_PER_LIFETIME = 3_650;
const UTILITY_POINTS_SCALE = 40;
const days = (n: number) => n / DAYS_PER_LIFETIME;

export const COUNTY_G2_USE_SPACE_DIMENSIONS: readonly UseDimension[] = deepFreeze([
  { id: 'mass', kind: 'extensive', category: 'material', min: 0, max: 5_000, unit: '公斤' },
  { id: 'energy', kind: 'extensive', category: 'material', min: 0, max: 100, unit: '可用能' },
  { id: 'nutrition', kind: 'extensive', category: 'use', min: 0, max: 200, unit: '饱腹' },
  { id: 'warmth', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'strength', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'durability', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'purity', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'utility', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'cap.mix', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.heat', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.cut', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.assemble', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.refine', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.grow', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.extract', kind: 'intensive', category: 'capability', min: 0, max: 1 },
]);

/** The factory-line capacity facility (`premises-capacity-v2`): each firm workplace has 8 lanes. */
export const COUNTY_G2_FACTORY_WORKPLACE = deepFreeze({
  kind: 'workplace',
  role: 'production',
  capacity: { semantics: 'time-slot' as const, slots: 8, slotMs: 3_600_000 },
});

export const COUNTY_G2_USE_SPACE_POLICY: UseSpacePolicy = deepFreeze({
  version: 'use-space-policy-v1',
  nutritionToSatiety: 1,
  notEatenAlone: ['食用油', '大豆', '水'],
  utilityPointsPerUnit: UTILITY_POINTS_SCALE,
  maxServiceLifeSeconds: DAYS_PER_LIFETIME * 86_400,
});

type ProfileRow = {
  readonly mass: number;
  readonly energy?: number;
  readonly nutrition?: number;
  readonly warmth?: number;
  readonly strength?: number;
  readonly durability?: number;
  readonly purity?: number;
  readonly utility?: number;
  readonly capabilities?: Partial<
    Readonly<Record<'mix' | 'heat' | 'cut' | 'assemble' | 'refine' | 'grow' | 'extract', number>>
  >;
};

/**
 * Every one of the 57 g2 seed goods. Coordinates absent in a row default to zero. Values for
 * nutrition/utility/durability reproduce the old catalog's satiety, final-consumption utility and
 * g2 service lives so S1 changes how things are recognised, not what they do.
 */
const PROFILES: Readonly<Record<string, ProfileRow>> = deepFreeze({
  // Farm-food chain.
  稻谷: { mass: 1, energy: 0.4, purity: 0.45 },
  小麦: { mass: 1, energy: 0.4, purity: 0.45 },
  蔬菜: { mass: 1, energy: 0.1, nutrition: 10, purity: 0.5 },
  大豆: { mass: 1, energy: 0.5, nutrition: 45, purity: 0.5 },
  生猪: { mass: 1, energy: 0.3, purity: 0.3 },
  鸡蛋: { mass: 1, energy: 0.2, nutrition: 15, purity: 0.5 },
  大米: { mass: 1, energy: 0.4, nutrition: 40, purity: 0.55 },
  面粉: { mass: 1, energy: 0.4, nutrition: 40, purity: 0.55 },
  挂面: { mass: 1, energy: 0.4, nutrition: 40, purity: 0.5 },
  食用油: { mass: 1, energy: 0.8, nutrition: 20, purity: 0.6 },
  豆腐: { mass: 1, energy: 0.2, nutrition: 15, purity: 0.55 },
  猪肉: { mass: 1, energy: 0.35, nutrition: 30, purity: 0.45 },
  熟食: { mass: 0.5, energy: 0.4, nutrition: 35, purity: 0.45 },
  一碗面: { mass: 0.6, energy: 0.3, nutrition: 50, purity: 0.45 },
  一桌菜: { mass: 5, energy: 0.4, nutrition: 200, purity: 0.45 },
  // Timber and building materials.
  原木: { mass: 700, energy: 1, warmth: 0.2, strength: 0.65, durability: 0.7, purity: 0.55 },
  砂石: { mass: 1_000, warmth: 0.1, strength: 0.5, durability: 0.8, purity: 0.45 },
  黏土: { mass: 1_000, warmth: 0.05, strength: 0.3, durability: 0.7, purity: 0.4 },
  板材: { mass: 600, warmth: 0.3, strength: 0.6, durability: 0.7, purity: 0.5 },
  砖: { mass: 2_500, warmth: 0.2, strength: 0.85, durability: 0.9, purity: 0.7 },
  水泥: { mass: 1_000, warmth: 0.1, strength: 0.75, durability: 0.85, purity: 0.8 },
  修缮耗材: { mass: 10, warmth: 0.2, strength: 0.5, durability: 0.75, purity: 0.5 },
  // Household goods and final-use durables.
  家具: { mass: 30, warmth: 0.6, strength: 0.5, durability: 1, purity: 0.4, utility: 0.75 },
  日用品: {
    mass: 1,
    warmth: 0.1,
    strength: 0.05,
    durability: days(30),
    purity: 0.9,
    utility: 0.125,
  },
  药品: { mass: 0.2, purity: 0.85, utility: 0.5 },
  工具: {
    mass: 5,
    strength: 0.85,
    durability: 0.8,
    purity: 0.7,
    capabilities: {
      mix: 0.3,
      heat: 0.2,
      cut: 0.5,
      assemble: 0.4,
      refine: 0.3,
      grow: 0.2,
      extract: 0.3,
    },
  },
  化肥: { mass: 50, energy: 0.2, purity: 0.5 },
  种子: { mass: 1, energy: 0.1, purity: 0.6 },
  饲料: { mass: 1, energy: 0.3, purity: 0.4 },
  柴油: { mass: 0.85, energy: 10, purity: 0.8 },
  水: { mass: 1, purity: 0.85 },
  电: { mass: 0, energy: 1, purity: 1 },
  包装耗材: { mass: 0.05, strength: 0.2, durability: 0.2, purity: 0.35 },
  运输服务: { mass: 0.001, energy: 0.05 },
  // Light industry, textiles and machinery.
  棉花: { mass: 1, warmth: 0.4, strength: 0.4, durability: 0.55, purity: 0.7 },
  棉布: { mass: 0.25, warmth: 0.5, strength: 0.5, durability: 0.6, purity: 0.6 },
  成衣: {
    mass: 0.6,
    warmth: 0.9,
    strength: 0.15,
    durability: days(365),
    purity: 0.5,
    utility: 18 / UTILITY_POINTS_SCALE,
  },
  鞋: {
    mass: 0.9,
    warmth: 0.5,
    strength: 0.85,
    durability: days(548),
    purity: 0.5,
    utility: 16 / UTILITY_POINTS_SCALE,
  },
  日化用品: {
    mass: 0.5,
    warmth: 0.1,
    strength: 0.05,
    durability: days(30),
    purity: 0.9,
    utility: 0.125,
  },
  钢材: { mass: 1, strength: 0.95, durability: 0.9, purity: 0.85 },
  五金件: {
    mass: 0.8,
    strength: 0.8,
    durability: 0.9,
    purity: 0.7,
    capabilities: { assemble: 0.5, cut: 0.3, extract: 0.2 },
  },
  家电: {
    mass: 18,
    warmth: 0.2,
    strength: 0.5,
    durability: days(2_920),
    purity: 0.5,
    utility: 32 / UTILITY_POINTS_SCALE,
  },
  电动车: {
    mass: 60,
    energy: 0.3,
    strength: 0.5,
    durability: days(COUNTY_G2_EBIKE_LIFETIME_DAYS),
    purity: 0.5,
    utility: COUNTY_G2_EBIKE_UTILITY_POINTS / UTILITY_POINTS_SCALE,
  },
  // Services (legacy S1 values; S5 replaces them with ServiceOrder effects).
  茶水: { mass: 0.3, nutrition: 4, purity: 0.6 },
  酒水: { mass: 0.3, energy: 0.1, nutrition: 3, purity: 0.5 },
  茶叶: { mass: 1, energy: 0.1, purity: 0.55 },
  白酒: { mass: 1, energy: 0.5, purity: 0.55 },
  外部工业品: {
    mass: 5,
    warmth: 0.3,
    strength: 0.5,
    durability: days(1_095),
    purity: 0.5,
    utility: 20 / UTILITY_POINTS_SCALE,
  },
  外部服务: { mass: 0.001, energy: 0.05, utility: 0 },
  垃圾: { mass: 1, strength: 0.05, durability: 0.1 },
  废料: { mass: 1, strength: 0.2, durability: 0.2 },
} satisfies Record<string, ProfileRow>);

const coordinateRecord = (row: ProfileRow): Record<string, number> => {
  const coordinates: Record<string, number> = { mass: row.mass };
  if (row.energy !== undefined) coordinates['energy'] = row.energy;
  if (row.nutrition !== undefined) coordinates['nutrition'] = row.nutrition;
  if (row.warmth !== undefined) coordinates['warmth'] = row.warmth;
  if (row.strength !== undefined) coordinates['strength'] = row.strength;
  if (row.durability !== undefined) coordinates['durability'] = row.durability;
  if (row.purity !== undefined) coordinates['purity'] = row.purity;
  if (row.utility !== undefined) coordinates['utility'] = row.utility;
  for (const [family, value] of Object.entries(row.capabilities ?? {}))
    coordinates[`cap.${family}`] = value;
  return coordinates;
};

const TERMS: UseSpaceTerms = {
  version: 'attribute-space-v2',
  dimensions: COUNTY_G2_USE_SPACE_DIMENSIONS,
  points: Object.entries(PROFILES).map(([definitionId, row]) => ({
    definitionId,
    coordinates: coordinateRecord(row),
  })),
};
assertUseSpaceTerms(TERMS);
export const COUNTY_G2_USE_SPACE: UseSpaceConfig = deepFreeze({
  terms: TERMS,
  policy: COUNTY_G2_USE_SPACE_POLICY,
});

/** The coordinates of one seed good; throws when the table misses it. */
export function countyG2UseCoordinates(definitionId: string): Readonly<Record<string, number>> {
  const point = COUNTY_G2_USE_SPACE.terms.points.find(
    (candidate) => candidate.definitionId === definitionId,
  );
  if (point === undefined) throw new Error(`unknown-g2-use-good:${definitionId}`);
  return point.coordinates;
}

/** A requirement pinning one seed good by its full positive profile plus the legacy seed pin. */
export function countyG2RequirementFor(definitionId: string, quantity: number): Requirement {
  const coordinates = countyG2UseCoordinates(definitionId);
  const constraints = Object.entries(coordinates)
    .filter(([, value]) => value > 0)
    .map(([dimensionId, value]) => ({ dimensionId, min: value }));
  return {
    quantity,
    constraints,
    preferredDefinitionId: definitionId,
  };
}

/** `living-needs-v2` g2 requirements expressed in the use space. */
export const G2_NEED_REQUIREMENTS = deepFreeze({
  clothing: {
    quantity: 1,
    constraints: [{ dimensionId: 'warmth', min: 0.8 }],
  } satisfies Requirement,
  shoes: {
    quantity: 1,
    constraints: [
      { dimensionId: 'strength', min: 0.8 },
      { dimensionId: 'warmth', min: 0.45 },
    ],
  } satisfies Requirement,
  hygiene: {
    quantity: 1,
    constraints: [
      { dimensionId: 'purity', min: 0.85 },
      { dimensionId: 'utility', min: 0.1 },
      { dimensionId: 'durability', min: 0.001 },
    ],
  } satisfies Requirement,
  furniture: {
    quantity: 1,
    constraints: [
      { dimensionId: 'warmth', min: 0.55 },
      { dimensionId: 'durability', min: 0.5 },
    ],
  } satisfies Requirement,
  appliance: {
    quantity: 1,
    constraints: [
      { dimensionId: 'utility', min: 0.78 },
      { dimensionId: 'durability', min: 0.6 },
      { dimensionId: 'warmth', min: 0, max: 0.35 },
    ],
  } satisfies Requirement,
});

const isNutritious = (coordinates: Readonly<Record<string, number>>): boolean =>
  (coordinates['nutrition'] ?? 0) > 0;
const isUtility = (coordinates: Readonly<Record<string, number>>): boolean =>
  (coordinates['utility'] ?? 0) > 0;
const isDurable = (coordinates: Readonly<Record<string, number>>): boolean =>
  (coordinates['durability'] ?? 0) > 0;

/**
 * Convert a g2 definition to the use-space source of truth: attach the industry clause, derive the
 * catalog's satiety/final-consumption fields from the profiles, and attach requirements to every
 * process recipe and structural spec. Existing calibrated numbers (`materialCosts`, recipe input
 * quantities) are preserved and become the quantity side of each requirement line.
 */
export function withG2UseSpace(definition: TownDefinition): TownDefinition {
  const useSpace = COUNTY_G2_USE_SPACE;
  const profileOf = (name: string) =>
    useSpace.terms.points.find((point) => point.definitionId === name)?.coordinates;
  const goods = definition.economy.goods.goods.map((good) => {
    const coordinates = profileOf(good.name);
    if (coordinates === undefined) throw new Error(`unknown-g2-use-good:${good.name}`);
    const { satiety: _oldSatiety, consumption: _oldConsumption, ...rest } = good;
    void _oldSatiety;
    void _oldConsumption;
    return {
      ...rest,
      ...(isNutritious(coordinates) && useSpace.policy.notEatenAlone?.includes(good.name) !== true
        ? {
            satiety:
              Math.round(
                (coordinates['nutrition'] ?? 0) * useSpace.policy.nutritionToSatiety * 1e6,
              ) / 1e6,
          }
        : {}),
      ...(isUtility(coordinates)
        ? (() => {
            const points =
              Math.round(
                (coordinates['utility'] ?? 0) * useSpace.policy.utilityPointsPerUnit * 1e6,
              ) / 1e6;
            return {
              consumption: isDurable(coordinates)
                ? {
                    kind: 'durable' as const,
                    utilityPoints: points,
                    lifetimeSeconds: Math.max(
                      1,
                      Math.round(
                        (coordinates['durability'] ?? 0) * useSpace.policy.maxServiceLifeSeconds,
                      ),
                    ),
                  }
                : { kind: 'consumable' as const, utilityPoints: points },
            };
          })()
        : {}),
    };
  });
  const recipes =
    definition.w1 === undefined
      ? undefined
      : definition.w1.production.recipes.map((recipe) => ({
          ...recipe,
          inputRequirements: Object.entries(recipe.inputs)
            .sort(([left], [right]) => left.localeCompare(right, 'en'))
            .map(([slotId, quantity]) => ({
              slotId,
              requirement: countyG2RequirementFor(slotId, quantity),
            })),
        }));
  const builtStock =
    definition.w2 === undefined
      ? undefined
      : {
          ...definition.w2.builtStock,
          specs: definition.w2.builtStock.specs.map((spec) => ({
            ...spec,
            materialRequirements: Object.entries(spec.materialCosts)
              .sort(([left], [right]) => left.localeCompare(right, 'en'))
              .filter(([, quantity]) => quantity > 0)
              .map(([good, quantity]) => countyG2RequirementFor(good, quantity)),
          })),
        };
  const industry = definition.industry;
  if (industry === undefined) throw new Error('g2-use-space:industry-terms-missing');
  const w1 =
    definition.w1 === undefined || recipes === undefined
      ? undefined
      : {
          ...definition.w1,
          production: { ...definition.w1.production, recipes },
          capacity: {
            ...definition.w1.capacity,
            facilities: definition.w1.capacity.facilities.some(
              (facility) => facility.kind === COUNTY_G2_FACTORY_WORKPLACE.kind,
            )
              ? definition.w1.capacity.facilities
              : [...definition.w1.capacity.facilities, COUNTY_G2_FACTORY_WORKPLACE],
          },
        };
  return {
    ...definition,
    industry: {
      ...industry,
      useSpace: useSpace.terms,
      useSpacePolicy: useSpace.policy,
    },
    economy: { ...definition.economy, goods: { ...definition.economy.goods, goods } },
    ...(w1 === undefined ? {} : { w1 }),
    ...(definition.w2 === undefined || builtStock === undefined
      ? {}
      : { w2: { ...definition.w2, builtStock } }),
  };
}

/**
 * Audit g2 use-space coverage and consistency. Throws with all issues joined when anything is
 * missing or inconsistent; returns void on a clean definition. Called by the definition builder
 * and by the S1 fixture test.
 */
export function assertCountyG2UseSpaceAudit(definition: TownDefinition): void {
  const issues: string[] = [];
  const industry = definition.industry;
  if (industry?.useSpace === undefined || industry.useSpacePolicy === undefined) {
    throw new Error('g2-use-space:missing-clause');
  }
  const useSpace: UseSpaceConfig = {
    terms: industry.useSpace,
    policy: industry.useSpacePolicy,
  };
  try {
    assertUseSpaceTerms(useSpace.terms);
  } catch (error) {
    issues.push(`terms:${error instanceof Error ? error.message : String(error)}`);
  }
  const dims = new Set(useSpace.terms.dimensions.map((dimension) => dimension.id));
  const pointMap = new Map(
    useSpace.terms.points.map((point) => [point.definitionId, point.coordinates]),
  );
  const goods = definition.economy.goods.goods;
  const goodNames = new Set(goods.map((good) => good.name));
  for (const good of goods)
    if (!pointMap.has(good.name)) issues.push(`missing-profile:${good.name}`);
  for (const name of pointMap.keys())
    if (!goodNames.has(name)) issues.push(`unknown-profile:${name}`);
  const processGoods = new Set<string>(
    (definition.w1?.production.recipes ?? []).flatMap((recipe) => [
      ...Object.keys(recipe.inputs),
      ...Object.keys(recipe.outputs),
      ...Object.keys(recipe.byproducts ?? {}),
    ]),
  );
  for (const [name, coordinates] of pointMap) {
    if (Object.values(coordinates).every((value) => value === 0))
      issues.push(`all-zero-profile:${name}`);
    if (
      !Object.entries(coordinates).some(
        ([dimensionId, value]) => dimensionId !== 'mass' && value > 0,
      ) &&
      !processGoods.has(name)
    )
      issues.push(`profile-without-use:${name}`);
    for (const dimensionId of Object.keys(coordinates))
      if (!dims.has(dimensionId)) issues.push(`unknown-dimension:${name}:${dimensionId}`);
  }
  for (const good of goods) {
    const coordinates = pointMap.get(good.name);
    if (coordinates === undefined) continue;
    const expectedSatiety =
      isNutritious(coordinates) && useSpace.policy.notEatenAlone?.includes(good.name) !== true
        ? Math.round((coordinates['nutrition'] ?? 0) * useSpace.policy.nutritionToSatiety * 1e6) /
          1e6
        : undefined;
    if (good.satiety !== expectedSatiety)
      issues.push(
        `satiety-mismatch:${good.name}:${String(good.satiety)}!=${String(expectedSatiety)}`,
      );
    const expectedRule = isUtility(coordinates)
      ? (() => {
          const points =
            Math.round((coordinates['utility'] ?? 0) * useSpace.policy.utilityPointsPerUnit * 1e6) /
            1e6;
          return isDurable(coordinates)
            ? {
                kind: 'durable',
                utilityPoints: points,
                lifetimeSeconds: Math.max(
                  1,
                  Math.round(
                    (coordinates['durability'] ?? 0) * useSpace.policy.maxServiceLifeSeconds,
                  ),
                ),
              }
            : { kind: 'consumable', utilityPoints: points };
        })()
      : undefined;
    if (JSON.stringify(good.consumption) !== JSON.stringify(expectedRule))
      issues.push(`consumption-mismatch:${good.name}`);
    if (good.consumption?.kind === 'durable' && good.consumption.lifetimeSeconds <= 0)
      issues.push(`durable-life:${good.name}`);
  }
  const checkRequirement = (where: string, requirement: Requirement, mustMatchDurable = false) => {
    for (const constraint of requirement.constraints)
      if (!dims.has(constraint.dimensionId))
        issues.push(`requirement-unknown-dimension:${where}:${constraint.dimensionId}`);
    const matches = [...pointMap.entries()].filter(([definitionId, coordinates]) => {
      if (
        requirement.preferredDefinitionId !== undefined &&
        requirement.preferredDefinitionId !== definitionId
      )
        return false;
      return requirement.constraints.every((constraint) => {
        const value = coordinates[constraint.dimensionId];
        if (value === undefined) return false;
        if (constraint.min !== undefined && value < constraint.min) return false;
        if (constraint.max !== undefined && value > constraint.max) return false;
        return true;
      });
    });
    if (matches.length === 0) issues.push(`requirement-unsatisfied:${where}`);
    if (mustMatchDurable && !matches.some(([, coordinates]) => isDurable(coordinates)))
      issues.push(`requirement-not-durable:${where}`);
  };
  if (definition.gen2?.needs !== undefined) {
    for (const category of definition.gen2.needs.categories) {
      checkRequirement(`need:${category.id}`, category.requirement, true);
      if (category.requirement.preferredDefinitionId !== undefined)
        issues.push(`need-names-commodity:${category.id}`);
    }
  }
  if (definition.w1 !== undefined) {
    for (const recipe of definition.w1.production.recipes) {
      const inputs = Object.entries(recipe.inputs);
      const requirements = recipe.inputRequirements;
      if (requirements === undefined && inputs.length > 0) {
        issues.push(`recipe-missing-requirements:${recipe.id}`);
        continue;
      }
      if (requirements === undefined) continue;
      const slots = new Set(requirements.map((entry) => entry.slotId));
      if (slots.size !== requirements.length) issues.push(`recipe-duplicate-slot:${recipe.id}`);
      if (slots.size !== inputs.length) issues.push(`recipe-slot-coverage:${recipe.id}`);
      for (const [slotId, quantity] of inputs) {
        const entry = requirements.find((candidate) => candidate.slotId === slotId);
        if (entry === undefined) {
          issues.push(`recipe-slot-missing:${recipe.id}:${slotId}`);
          continue;
        }
        if (entry.requirement.preferredDefinitionId !== slotId)
          issues.push(`recipe-slot-pin:${recipe.id}:${slotId}`);
        if (Math.abs(entry.requirement.quantity - quantity) > 1e-9)
          issues.push(`recipe-slot-quantity:${recipe.id}:${slotId}`);
        checkRequirement(`recipe:${recipe.id}:${slotId}`, entry.requirement);
      }
      for (const entry of requirements)
        if (!Object.hasOwn(recipe.inputs, entry.slotId))
          issues.push(`recipe-extra-slot:${recipe.id}:${entry.slotId}`);
    }
  }
  if (definition.w2 !== undefined) {
    for (const spec of definition.w2.builtStock.specs) {
      const requirementList = spec.materialRequirements;
      if (requirementList === undefined) {
        issues.push(`built-stock-missing-requirements:${spec.specId}`);
        continue;
      }
      const pinned = new Set<string>();
      for (const requirement of requirementList) {
        const good = requirement.preferredDefinitionId;
        if (good === undefined) {
          issues.push(`built-stock-unpinned:${spec.specId}`);
          continue;
        }
        const calibrated = spec.materialCosts[good];
        if (calibrated === undefined) {
          issues.push(`built-stock-extra-requirement:${spec.specId}:${good}`);
          continue;
        }
        if (pinned.has(good)) issues.push(`built-stock-duplicate:${spec.specId}:${good}`);
        pinned.add(good);
        if (Math.abs(requirement.quantity - calibrated) > 1e-9)
          issues.push(`built-stock-quantity:${spec.specId}:${good}`);
        checkRequirement(`built-stock:${spec.specId}:${good}`, requirement);
      }
      for (const [good, quantity] of Object.entries(spec.materialCosts))
        if (quantity > 0 && !pinned.has(good))
          issues.push(`built-stock-missing-line:${spec.specId}:${good}`);
    }
  }
  if (issues.length > 0)
    throw new Error(`g2-use-space-audit:${[...new Set(issues)].sort().join('|')}`);
}
