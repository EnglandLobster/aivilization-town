/**
 * A recipe of a resident's own: chosen goods in chosen amounts, worked by one of the town's methods.
 *
 * `composeRecipe` puts the ingredients into the method's one material slot, each as a slot of its
 * own with its own amount. The result is an ordinary `MethodSpec`: the evaluator, the registry (the
 * amounts are part of the content id) and a firm's production need nothing else to work it.
 *
 * - It makes whole portions, never more than the units that went in. What a portion holds of an
 *   extensive dimension (kilograms, energy, satiety) is its share of the total, so dividing the
 *   same food into fewer or more portions neither makes nor loses any.
 * - Food takes only food: one inedible ingredient among edible ones refuses the whole.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import type { DimensionRule, MethodInputSlot, MethodPrimitive, MethodSpec } from './transformation';
import { coordinatesMeetRequirement, type UseDimension } from './useSpace';

export type RecipeIngredient = {
  readonly commodity: string;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
};

export type ComposedRecipe =
  | { readonly ok: true; readonly method: MethodSpec }
  | { readonly ok: false; readonly reason: RefusalReason };

/** The least a portion is made from, in units of its ingredients together. */
const LEAST_UNITS = 1;
const round = (value: number): number => Math.round(value * 1e9) / 1e9;

export const isEdible = (coordinates: Readonly<Record<string, number>>): boolean =>
  (coordinates['nutrition'] ?? 0) > 0;

const materialSlotOf = (method: MethodSpec): MethodInputSlot | undefined => {
  const materials = method.inputs.filter((slot) => slot.role === 'material');
  return materials.length === 1 &&
    method.inputs.every((slot) => slot.role !== 'auxiliary') &&
    method.capacityRequirement.semantics === 'time-slot'
    ? materials[0]
    : undefined;
};

export function composeRecipe(input: {
  readonly method: MethodSpec;
  readonly ingredients: readonly RecipeIngredient[];
  readonly fuel?: Omit<RecipeIngredient, 'quantity'>;
  readonly dimensions: readonly UseDimension[];
}): ComposedRecipe {
  const { method, fuel } = input;
  const no = (reason: RefusalReason): ComposedRecipe => ({ ok: false, reason });
  const bulk = materialSlotOf(method);
  if (bulk === undefined)
    return no(refusal('recipe:method-takes-no-mixture', { method: method.family }));
  const ingredients = [...input.ingredients].sort((a, b) =>
    a.commodity < b.commodity ? -1 : a.commodity > b.commodity ? 1 : 0,
  );
  const twice = ingredients.find((one, at) => ingredients[at - 1]?.commodity === one.commodity);
  if (twice !== undefined)
    return no(refusal('recipe:ingredient-twice', { commodity: twice.commodity }));
  const inedible = ingredients.filter((one) => !isEdible(one.coordinates));
  if (inedible.length > 0 && inedible.length < ingredients.length)
    return no(refusal('recipe:inedible', { commodities: inedible.map((one) => one.commodity) }));
  const constraints = bulk.requirement.constraints;
  const unfit = ingredients.find(
    (one) =>
      !coordinatesMeetRequirement({ quantity: 1, constraints }, one.commodity, one.coordinates),
  );
  if (unfit !== undefined)
    return no(refusal('recipe:ingredient-unfit', { commodity: unfit.commodity }));
  const units = round(ingredients.reduce((sum, one) => sum + one.quantity, 0));
  if (units < LEAST_UNITS)
    return no(refusal('recipe:too-little', { given: units, required: LEAST_UNITS }));

  const fuelSlot = method.inputs.find((slot) => slot.role === 'fuel');
  if (fuelSlot !== undefined && fuel === undefined)
    return no(refusal('recipe:fuel-needed', { method: method.family }));
  if (fuelSlot === undefined && fuel !== undefined)
    return no(refusal('recipe:no-fuel-needed', { method: method.family }));
  if (
    fuelSlot !== undefined &&
    fuel !== undefined &&
    !coordinatesMeetRequirement(fuelSlot.requirement, fuel.commodity, fuel.coordinates)
  )
    return no(refusal('recipe:not-a-fuel', { commodity: fuel.commodity }));

  // How many times over the method's own batch this is, and the portions it comes to.
  const times = units / bulk.requirement.quantity;
  const made = method.outputQuantity.unitsPerBatch * times;
  const portions = Math.max(1, Math.min(Math.round(made), Math.floor(units)));
  const extensive = new Set(
    input.dimensions.filter((one) => one.kind === 'extensive').map((one) => one.id),
  );
  const slotIdOfFuel =
    fuel === undefined || ingredients.some((one) => one.commodity === fuel.commodity)
      ? `${fuel?.commodity ?? ''}（燃料）`
      : fuel.commodity;
  const spread = (primitive: MethodPrimitive, share: number): MethodPrimitive => {
    if (primitive.kind !== 'weighted' && primitive.kind !== 'min') return primitive;
    const slots = primitive.slotIds.flatMap((slotId, at) => {
      const weight = primitive.kind === 'weighted' ? primitive.weights[at]! : 1;
      return slotId === bulk.slotId
        ? ingredients.map((one) => ({
            slotId: one.commodity,
            weight: weight * share * (one.quantity / units),
          }))
        : [{ slotId: slotIdOfFuel, weight: weight * share }];
    });
    const slotIds = slots.map((one) => one.slotId);
    return primitive.kind === 'min'
      ? { kind: 'min', slotIds }
      : { kind: 'weighted', slotIds, weights: slots.map((one) => one.weight) };
  };
  const rulesOf = (rules: readonly DimensionRule[], share: (dimensionId: string) => number) =>
    rules.map((rule) => ({
      ...rule,
      primitives: rule.primitives.map((one) => spread(one, share(rule.dimensionId))),
    }));
  return {
    ok: true,
    method: {
      ...method,
      inputs: [
        ...ingredients.map((one) => ({
          slotId: one.commodity,
          role: 'material' as const,
          requirement: {
            quantity: one.quantity,
            constraints,
            preferredDefinitionId: one.commodity,
          },
        })),
        ...(fuelSlot === undefined || fuel === undefined
          ? []
          : [
              {
                slotId: slotIdOfFuel,
                role: 'fuel' as const,
                requirement: {
                  ...fuelSlot.requirement,
                  quantity: round(fuelSlot.requirement.quantity * times),
                  preferredDefinitionId: fuel.commodity,
                },
              },
            ]),
      ],
      outputQuantity: { unitsPerBatch: portions },
      profileRules: rulesOf(method.profileRules, (id) => (extensive.has(id) ? made / portions : 1)),
      workRule: { ...method.workRule, baseMsPerBatch: method.workRule.baseMsPerBatch * times },
      ...(method.energyRule === undefined
        ? {}
        : {
            energyRule: {
              ...method.energyRule,
              requiredPerBatch: method.energyRule.requiredPerBatch * times,
            },
          }),
      ...(method.durationRule === undefined
        ? {}
        : {
            durationRule: {
              durationMsPerBatch: Math.round(method.durationRule.durationMsPerBatch * times),
            },
          }),
      byproducts: method.byproducts.map((rule) => ({
        ...rule,
        quantityPerBatch: rule.quantityPerBatch * times,
        profileRules: rulesOf(rule.profileRules, () => 1),
      })),
      toolRules: method.toolRules.map((rule) => ({
        ...rule,
        wearPerBatch: rule.wearPerBatch * times,
      })),
    },
  };
}

/** What goes into a recipe, by good: one time over. */
export const ingredientsOf = (
  method: MethodSpec,
): readonly {
  readonly commodity: string;
  readonly quantity: number;
  readonly fuel: boolean;
}[] =>
  method.inputs.map((slot) => ({
    commodity: slot.requirement.preferredDefinitionId ?? slot.slotId,
    quantity: slot.requirement.quantity,
    fuel: slot.role === 'fuel',
  }));
