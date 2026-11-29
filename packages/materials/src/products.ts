import type { Inventory } from '@aivilization/economy';
import { materialId, no, type MaterialDecision, type MaterialRecipe } from './model';
import type { MaterialsState } from './model';

export const RESIDENT_PRODUCTS_VERSION = 'resident-products-v1';
/**
 * What the engine does with one unit of a good, besides holding it: satiety restored when eaten
 * (`world eat`) and utility recorded when consumed (`world consume`, consumable goods). Every unit
 * of every good also occupies one storage unit; that needs no field.
 */
export type ResidentProductEffects = { readonly satiety: number; readonly utility: number };
export type ResidentProductsPolicy = {
  readonly version: typeof RESIDENT_PRODUCTS_VERSION;
  readonly maxProducts: number;
  readonly maxProductsPerAuthor: number;
  readonly maxInputKinds: number;
  readonly maxInputQuantity: number;
  readonly maxOutputQuantity: number;
  /** A product made only from seeded goods has depth 1; one using it has depth 2, and so on. */
  readonly maxDepth: number;
  readonly maxNameLength: number;
  readonly maxDescriptionLength: number;
  /** Work floor per batch unit: this many milliseconds for every input unit handled. */
  readonly workMsPerInputUnit: number;
  readonly maxWorkMs: number;
  /** Body effort per minute of work: the rate every seeded processing recipe has. */
  readonly energyPerWorkMinute: number;
  readonly satietyPerWorkMinute: number;
  /** The seeded goods and their effects, fixed when the policy is enabled. */
  readonly seededGoods: Readonly<Record<string, ResidentProductEffects>>;
};
export type ResidentProduct = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly authorId: string;
  readonly definedAt: number;
  readonly depth: number;
  /** Per unit, derived from the inputs by the public rule; never written by the author. */
  readonly effects: ResidentProductEffects;
  readonly recipe: MaterialRecipe;
};
export type ResidentProductsState = {
  readonly policy: ResidentProductsPolicy;
  readonly products: Readonly<Record<string, ResidentProduct>>;
};
export type ResidentProductEvent =
  | { readonly type: 'MaterialProductsEnabled'; readonly policy: ResidentProductsPolicy }
  | { readonly type: 'MaterialProductDefined'; readonly product: ResidentProduct };
export type DefineResidentProduct = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly inputs: Inventory;
  readonly outputQuantity: number;
  /** Absent: the floor. */
  readonly workMs?: number;
};

export function createResidentProductsPolicy(
  seededGoods: Readonly<Record<string, ResidentProductEffects>>,
): ResidentProductsPolicy {
  const policy: ResidentProductsPolicy = {
    version: RESIDENT_PRODUCTS_VERSION,
    maxProducts: 1000,
    maxProductsPerAuthor: 10,
    maxInputKinds: 4,
    maxInputQuantity: 20,
    maxOutputQuantity: 20,
    maxDepth: 4,
    maxNameLength: 60,
    maxDescriptionLength: 300,
    workMsPerInputUnit: 60_000,
    maxWorkMs: 8 * 3_600_000,
    energyPerWorkMinute: 20,
    satietyPerWorkMinute: 5,
    seededGoods: structuredClone(seededGoods),
  };
  assertResidentProductsPolicy(policy);
  return policy;
}
const count = (n: number) => Number.isSafeInteger(n) && n > 0;
const effect = (n: number) => Number.isFinite(n) && n >= 0;
export function assertResidentProductsPolicy(p: ResidentProductsPolicy) {
  if (
    p.version !== RESIDENT_PRODUCTS_VERSION ||
    ![
      p.maxProducts,
      p.maxProductsPerAuthor,
      p.maxInputKinds,
      p.maxInputQuantity,
      p.maxOutputQuantity,
      p.maxDepth,
      p.maxNameLength,
      p.maxDescriptionLength,
      p.workMsPerInputUnit,
      p.maxWorkMs,
    ].every(count) ||
    !effect(p.energyPerWorkMinute) ||
    !effect(p.satietyPerWorkMinute) ||
    !Object.keys(p.seededGoods).length ||
    Object.entries(p.seededGoods).some(
      ([name, e]) => !name.trim() || !effect(e.satiety) || !effect(e.utility),
    )
  )
    throw Error('invalid-resident-products-policy');
}

/** By ID, own keys only. */
export function residentProduct(
  s: MaterialsState | undefined,
  id: string,
): ResidentProduct | undefined {
  const products = s?.products?.products;
  return products && Object.hasOwn(products, id) ? products[id] : undefined;
}
/** Kept to six decimals, rounded down, so a product never carries more than its inputs did. */
const floor6 = (n: number) => Math.floor(n * 1e6 + 1e-9) / 1e6;
const round10 = (n: number) => Math.round(n * 1e10) / 1e10;
const PRODUCT_ID = /^[a-z0-9][a-z0-9-]{1,47}$/;

/**
 * The public rule. A product's effects per unit are the sum of its inputs' effects divided by the
 * units made, rounded down; units out never exceed units in; work is at least one minute per input
 * unit; body effort per minute is that of seeded processing. Name and description change nothing.
 */
export function deriveResidentProduct(
  s: MaterialsState,
  authorId: string,
  at: number,
  c: DefineResidentProduct,
): { readonly product: ResidentProduct } | { readonly reason: string } {
  const products = s.products;
  if (!products) return { reason: 'resident-products-not-enabled' };
  const p = products.policy;
  if (
    !PRODUCT_ID.test(c.id) ||
    Object.hasOwn(p.seededGoods, c.id) ||
    s.policy.recipes.some((r) => r.id === c.id)
  )
    return { reason: 'invalid-product-id: 2-48 lowercase letters, digits or -; not a seeded name' };
  if (residentProduct(s, c.id)) return { reason: 'product-id-already-defined' };
  if (!c.name.trim() || c.name.length > p.maxNameLength)
    return { reason: `invalid-product-name: 1-${p.maxNameLength} characters` };
  if (c.description.length > p.maxDescriptionLength)
    return { reason: `product-description-too-long: at most ${p.maxDescriptionLength}` };
  const inputs = Object.entries(c.inputs);
  if (!inputs.length || inputs.length > p.maxInputKinds)
    return { reason: `invalid-product-inputs: 1-${p.maxInputKinds} kinds of existing goods` };
  let units = 0,
    depth = 1,
    satiety = 0,
    utility = 0;
  for (const [good, q] of inputs) {
    if (!Number.isSafeInteger(q) || q < 1 || q > p.maxInputQuantity)
      return { reason: `invalid-product-input-quantity: whole units 1-${p.maxInputQuantity}` };
    const seeded = Object.hasOwn(p.seededGoods, good) ? p.seededGoods[good] : undefined;
    const earlier = seeded ? undefined : residentProduct(s, good);
    const e = seeded ?? earlier?.effects;
    if (!e) return { reason: `unknown-product-input:${good}` };
    if (earlier) depth = Math.max(depth, earlier.depth + 1);
    units += q;
    satiety += q * e.satiety;
    utility += q * e.utility;
  }
  if (depth > p.maxDepth) return { reason: `product-depth-exceeded: at most ${p.maxDepth}` };
  if (
    !Number.isSafeInteger(c.outputQuantity) ||
    c.outputQuantity < 1 ||
    c.outputQuantity > p.maxOutputQuantity
  )
    return { reason: `invalid-product-output-quantity: whole units 1-${p.maxOutputQuantity}` };
  if (c.outputQuantity > units)
    return { reason: `product-output-exceeds-inputs: at most ${units} units from ${units} in` };
  const floor = units * p.workMsPerInputUnit,
    workMs = c.workMs ?? floor;
  if (!Number.isSafeInteger(workMs) || workMs < floor)
    return { reason: `product-work-below-floor: at least ${floor} ms (${units} input units)` };
  if (workMs > p.maxWorkMs) return { reason: `product-work-too-long: at most ${p.maxWorkMs} ms` };
  return {
    product: {
      id: c.id,
      name: c.name,
      description: c.description,
      authorId,
      definedAt: at,
      depth,
      effects: {
        satiety: floor6(satiety / c.outputQuantity),
        utility: floor6(utility / c.outputQuantity),
      },
      recipe: {
        id: c.id,
        version: RESIDENT_PRODUCTS_VERSION,
        inputs: Object.fromEntries(inputs),
        outputs: { [c.id]: c.outputQuantity },
        workMs,
        energyCost: round10((workMs / 60_000) * p.energyPerWorkMinute),
        satietyCost: round10((workMs / 60_000) * p.satietyPerWorkMinute),
        minResidentialTier: 1,
      },
    },
  };
}

export function decideResidentProduct(
  s: MaterialsState,
  actorId: string,
  at: number,
  c: DefineResidentProduct,
  exists: (actorId: string) => boolean,
): MaterialDecision {
  if (!exists(actorId) || !materialId(actorId) || !Number.isSafeInteger(at) || at < 0)
    return no('invalid-material-actor-or-time');
  const d = deriveResidentProduct(s, actorId, at, c);
  if ('reason' in d) return no(d.reason);
  // Caps are checked here only; a define is rare, so one pass over definitions is fine.
  const all = Object.values(s.products!.products),
    policy = s.products!.policy;
  if (all.length >= policy.maxProducts)
    return no(`town-product-limit: ${policy.maxProducts} products`);
  if (all.filter((v) => v.authorId === actorId).length >= policy.maxProductsPerAuthor)
    return no(`resident-product-limit: ${policy.maxProductsPerAuthor} products per resident`);
  return { accepted: true, events: [{ type: 'MaterialProductDefined', product: d.product }] };
}

/** Replay re-derives each definition from its recorded inputs; a mismatch is corruption. */
export function applyResidentProductEvent(
  s: MaterialsState,
  e: ResidentProductEvent,
): MaterialsState {
  if (e.type === 'MaterialProductsEnabled') {
    if (s.products) throw Error('resident-products-already-enabled');
    assertResidentProductsPolicy(e.policy);
    return { ...s, products: { policy: structuredClone(e.policy), products: {} } };
  }
  const v = e.product;
  const d = deriveResidentProduct(s, v.authorId, v.definedAt, {
    id: v.id,
    name: v.name,
    description: v.description,
    inputs: v.recipe.inputs,
    outputQuantity: v.recipe.outputs[v.id] ?? 0,
    workMs: v.recipe.workMs,
  });
  if ('reason' in d || JSON.stringify(sorted(d.product)) !== JSON.stringify(sorted(v)))
    throw Error('invalid-resident-product-definition');
  return {
    ...s,
    products: { ...s.products!, products: { ...s.products!.products, [v.id]: d.product } },
  };
}
const sorted = (value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, sorted(x)]),
      )
    : value;
