import { expect, test } from 'vitest';
import { applyMaterialEvent } from './events';
import { createMaterialsPolicy } from './policy';
import { emptyMaterialsState, type MaterialsState } from './model';
import {
  createResidentProductsPolicy,
  decideResidentProduct,
  type DefineResidentProduct,
  type ResidentProductsPolicy,
} from './products';

const SEEDED = {
  Wheat: { satiety: 25, utility: 0 },
  Apple: { satiety: 25, utility: 0 },
  Book: { satiety: 0, utility: 5 },
  Wood: { satiety: 0, utility: 0 },
};
function town(overrides: Partial<ResidentProductsPolicy> = {}): MaterialsState {
  const s = emptyMaterialsState(
    createMaterialsPolicy([
      {
        id: 'bread',
        version: 'resident-processing-v1',
        inputs: { Flour: 1 },
        outputs: { Bread: 1 },
        workMs: 108_000,
        energyCost: 36,
        satietyCost: 9,
        minResidentialTier: 1,
      },
    ]),
  );
  return applyMaterialEvent(s, {
    type: 'MaterialProductsEnabled',
    policy: { ...createResidentProductsPolicy(SEEDED), ...overrides },
  });
}
const exists = () => true;
function define(s: MaterialsState, c: Partial<DefineResidentProduct> & { id: string }, by = 'r1') {
  const d = decideResidentProduct(
    s,
    by,
    1000,
    { name: c.id, description: '', inputs: { Wheat: 1 }, outputQuantity: 1, ...c },
    exists,
  );
  if (!d.accepted) return { s, reason: d.reason };
  return { s: d.events.reduce(applyMaterialEvent, s), reason: undefined };
}

test('effects per unit are the inputs divided by the units made, rounded down; work has a floor', () => {
  const { s, reason } = define(town(), {
    id: 'trail-mix',
    name: '神奇大补丸',
    description: '吃了长生不老',
    inputs: { Wheat: 2, Apple: 1, Book: 1 },
    outputQuantity: 3,
  });
  expect(reason).toBeUndefined();
  const p = s.products!.products['trail-mix']!;
  expect(p.effects).toEqual({ satiety: 25, utility: 1.666666 });
  expect(p.depth).toBe(1);
  expect(p.recipe).toEqual({
    id: 'trail-mix',
    version: 'resident-products-v1',
    inputs: { Wheat: 2, Apple: 1, Book: 1 },
    outputs: { 'trail-mix': 3 },
    workMs: 240_000,
    energyCost: 80,
    satietyCost: 20,
    minResidentialTier: 1,
  });
  // The text was kept verbatim and changed nothing.
  expect(p.name).toBe('神奇大补丸');
  // A product of products: depth 2, effects still only from what went in.
  const second = define(s, { id: 'box', inputs: { 'trail-mix': 3, Wood: 1 }, outputQuantity: 2 });
  expect(second.reason).toBeUndefined();
  expect(second.s.products!.products.box!.effects).toEqual({ satiety: 37.5, utility: 2.499999 });
  expect(second.s.products!.products.box!.depth).toBe(2);
});

test('refusals: more out than in, unknown goods, under-declared work, ids, caps and depth', () => {
  const s = town();
  const reason = (c: Partial<DefineResidentProduct> & { id: string }, state = s) =>
    define(state, c).reason;
  expect(reason({ id: 'x2', inputs: { Wheat: 1 }, outputQuantity: 2 })).toMatch(
    /^product-output-exceeds-inputs/,
  );
  expect(reason({ id: 'x2', inputs: { Gold: 1 } })).toBe('unknown-product-input:Gold');
  expect(reason({ id: 'x2', inputs: { Wheat: 2 }, workMs: 119_999 })).toMatch(
    /^product-work-below-floor: at least 120000/,
  );
  expect(reason({ id: 'x2', inputs: { Wheat: 1.5 } })).toMatch(/^invalid-product-input-quantity/);
  expect(reason({ id: 'Wheat' })).toMatch(/^invalid-product-id/);
  expect(reason({ id: 'bread' })).toMatch(/^invalid-product-id/);
  expect(reason({ id: 'x2', name: 'n'.repeat(61) })).toMatch(/^invalid-product-name/);
  expect(reason({ id: 'x2', inputs: { Wheat: 1, Apple: 1, Book: 1, Wood: 1, x1: 1 } })).toMatch(
    /^invalid-product-inputs/,
  );
  const once = define(s, { id: 'x1' }).s;
  expect(reason({ id: 'x1' }, once)).toBe('product-id-already-defined');

  // Depth: x1 is depth 1; chain to the policy maximum of 4, the fifth is refused.
  let chain = once;
  for (const [id, from] of [
    ['x2', 'x1'],
    ['x3', 'x2'],
    ['x4', 'x3'],
  ] as const)
    chain = define(chain, { id, inputs: { [from]: 1 } }).s;
  expect(chain.products!.products.x4!.depth).toBe(4);
  expect(reason({ id: 'x5', inputs: { x4: 1 } }, chain)).toMatch(/^product-depth-exceeded/);

  const small = town({ maxProducts: 2, maxProductsPerAuthor: 1 });
  const one = define(small, { id: 'a1' }).s;
  expect(define(one, { id: 'a2' }).reason).toMatch(/^resident-product-limit/);
  const two = define(one, { id: 'b1' }, 'r2').s;
  expect(define(two, { id: 'c1' }, 'r3').reason).toMatch(/^town-product-limit/);
});

test('replay re-derives a definition; a forged effect or recipe is refused', () => {
  const s = town();
  const d = decideResidentProduct(
    s,
    'r1',
    5,
    { id: 'mix', name: 'mix', description: '', inputs: { Wheat: 2 }, outputQuantity: 1 },
    exists,
  );
  if (!d.accepted) throw Error(d.reason);
  const event = d.events[0]!;
  if (event.type !== 'MaterialProductDefined') throw Error('unexpected');
  expect(applyMaterialEvent(s, event).products!.products.mix!.effects.satiety).toBe(50);
  for (const forged of [
    { ...event.product, effects: { satiety: 500, utility: 0 } },
    { ...event.product, recipe: { ...event.product.recipe, energyCost: 0 } },
    { ...event.product, recipe: { ...event.product.recipe, outputs: { mix: 2 } } },
  ])
    expect(() => applyMaterialEvent(s, { ...event, product: forged })).toThrow(
      'invalid-resident-product-definition',
    );
});
