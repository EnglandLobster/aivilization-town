/**
 * Goods concept owned by the economy context. A town supplies its own catalog (which goods
 * exist and how they are made); economy functions receive it as an argument and never read a
 * module-global table.
 */
export const COMMODITY_TIERS = [
  'Primary',
  'SecondaryProcessedFood',
  'SecondaryRefiningMaterial',
  'TertiaryHighTech',
  'SpecialReward',
] as const;
export type CommodityTier = (typeof COMMODITY_TIERS)[number];

/** The price-index basket a good counts in. */
export type CommodityPriceCategory = 'food' | 'non-food';

/**
 * What final consumption of one unit yields: a consumable's utility is had once, a durable's lasts
 * `lifetimeSeconds`.
 */
export type GoodConsumption =
  | {
      readonly kind: 'consumable';
      readonly utilityPoints: number;
    }
  | {
      readonly kind: 'durable';
      readonly utilityPoints: number;
      readonly lifetimeSeconds: number;
    };

export type CommodityConfig = {
  readonly name: string;
  readonly tier: CommodityTier;
  /** Lowest residential tier allowed to produce the good; `null` means no production gate. */
  readonly minResidentialTier: number | null;
  readonly role: string;
  readonly source: string;
  /** Descriptive unit of measure (for example `kg`); quantities stay unit-free numbers. */
  readonly unit?: string;
  /** The price-index basket it counts in; omitted counts as non-food. */
  readonly priceCategory?: CommodityPriceCategory;
  /** Satiety one unit restores when eaten; omitted means it cannot be eaten. */
  readonly satiety?: number;
  /** What final consumption of one unit yields; omitted means it is not a final consumption good. */
  readonly consumption?: GoodConsumption;
  /** `false`: the outside market neither stocks nor trades it. Omitted means it does. */
  readonly marketed?: boolean;
};

export type ProductionRecipe = {
  readonly output: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly energyCost: number;
  readonly satietyCost: number;
  readonly timeCostSeconds: number;
  /** Per-unit chance, in percent, that producing one unit also yields one `rewardGood`. */
  readonly rewardProbabilityPercent: number;
  readonly source: string;
};

/** One town's goods and the recipes that make them. */
export type GoodsCatalog = {
  readonly goods: readonly CommodityConfig[];
  readonly recipes: readonly ProductionRecipe[];
  /**
   * Good granted by a recipe's reward roll. Required when any recipe has a positive
   * `rewardProbabilityPercent`; omitted means production never yields a reward.
   */
  readonly rewardGood?: string;
};

/** Structural and referential check of a goods catalog; throws `invalid-goods-catalog:<detail>`. */
export function assertGoodsCatalog(catalog: GoodsCatalog): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-goods-catalog:${detail}`);
  };
  if (!Array.isArray(catalog.goods) || !Array.isArray(catalog.recipes)) fail('shape');
  const names = new Set<string>();
  for (const good of catalog.goods) {
    if (typeof good.name !== 'string' || good.name.trim() === '') fail('good-name');
    if (names.has(good.name)) fail(`duplicate-good:${good.name}`);
    names.add(good.name);
    if (!COMMODITY_TIERS.includes(good.tier)) fail(`good-tier:${good.name}`);
    if (
      good.minResidentialTier !== null &&
      (!Number.isSafeInteger(good.minResidentialTier) || good.minResidentialTier < 1)
    )
      fail(`good-min-residential-tier:${good.name}`);
    if (typeof good.role !== 'string' || typeof good.source !== 'string')
      fail(`good-text:${good.name}`);
    if (good.unit !== undefined && (typeof good.unit !== 'string' || good.unit.trim() === ''))
      fail(`good-unit:${good.name}`);
    if (good.priceCategory !== undefined && !['food', 'non-food'].includes(good.priceCategory))
      fail(`good-price-category:${good.name}`);
    if (good.satiety !== undefined && !(Number.isFinite(good.satiety) && good.satiety > 0))
      fail(`good-satiety:${good.name}`);
    if (good.consumption !== undefined && !validConsumption(good.consumption))
      fail(`good-consumption:${good.name}`);
    if (good.marketed !== undefined && typeof good.marketed !== 'boolean')
      fail(`good-marketed:${good.name}`);
  }
  const outputs = new Set<string>();
  let rewarding = false;
  for (const recipe of catalog.recipes) {
    if (!names.has(recipe.output)) fail(`recipe-output-unknown:${recipe.output}`);
    if (outputs.has(recipe.output)) fail(`duplicate-recipe:${recipe.output}`);
    outputs.add(recipe.output);
    for (const [input, quantity] of Object.entries(recipe.inputs)) {
      if (!names.has(input)) fail(`recipe-input-unknown:${recipe.output}:${input}`);
      if (!Number.isFinite(quantity) || quantity <= 0)
        fail(`recipe-input-quantity:${recipe.output}:${input}`);
    }
    for (const cost of [recipe.energyCost, recipe.satietyCost, recipe.timeCostSeconds])
      if (!Number.isFinite(cost) || cost < 0) fail(`recipe-cost:${recipe.output}`);
    const reward = recipe.rewardProbabilityPercent;
    if (!Number.isFinite(reward) || reward < 0 || reward > 100)
      fail(`recipe-reward-probability:${recipe.output}`);
    if (reward > 0) rewarding = true;
    if (typeof recipe.source !== 'string') fail(`recipe-source:${recipe.output}`);
  }
  if (catalog.rewardGood !== undefined && !names.has(catalog.rewardGood))
    fail(`reward-good-unknown:${catalog.rewardGood}`);
  if (rewarding && catalog.rewardGood === undefined) fail('reward-good-missing');
}

function validConsumption(consumption: GoodConsumption): boolean {
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  if (!positive(consumption.utilityPoints)) return false;
  if (consumption.kind === 'consumable') return true;
  return consumption.kind === 'durable' && positive(consumption.lifetimeSeconds);
}

/** Goods some recipe makes from other goods (the rest are raw or not produced at all). */
export function processedGoods(catalog: Pick<GoodsCatalog, 'recipes'>): ReadonlySet<string> {
  return new Set(
    catalog.recipes.filter((r) => Object.keys(r.inputs).length > 0).map((r) => r.output),
  );
}
