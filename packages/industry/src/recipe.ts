/**
 * A recipe of a resident's own: chosen goods in chosen amounts, worked by one of the town's methods.
 *
 * `composeRecipe` puts the ingredients into the method's one material slot, each as a slot of its
 * own with its own amount. The result is an ordinary `MethodSpec`: the evaluator, the registry (the
 * amounts are part of the content id) and a firm's production need nothing else to work it.
 *
 * - It makes whole portions, never more than the units that went in; from less than one unit, that
 *   much of a portion. What a portion holds of an extensive dimension (kilograms, energy, satiety)
 *   is its share of the total, so dividing the same food into fewer or more portions neither makes
 *   nor loses any.
 * - What is no material of the method (its power, a wrapper, a cart) does not go into it: it is left
 *   out, and said so.
 * - Food takes only food and what goes into food, like water: anything else among it refuses the whole.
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
  | {
      readonly ok: true;
      readonly method: MethodSpec;
      /** Named among the ingredients, and no part of what is made. */
      readonly leftOut: readonly string[];
    }
  | { readonly ok: false; readonly reason: RefusalReason };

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
  /** What there is to burn, the preferred first; used only by a method that burns something. */
  readonly fuels: readonly Omit<RecipeIngredient, 'quantity'>[];
  readonly dimensions: readonly UseDimension[];
  /** Goods that go into food and are no meal by themselves (`UseSpacePolicy.notEatenAlone`). */
  readonly goIntoFood: readonly string[];
}): ComposedRecipe {
  const { method } = input;
  const no = (reason: RefusalReason): ComposedRecipe => ({ ok: false, reason });
  const bulk = materialSlotOf(method);
  if (bulk === undefined)
    return no(refusal('recipe:method-takes-no-mixture', { method: method.family }));
  const named = [...input.ingredients].sort((a, b) =>
    a.commodity < b.commodity ? -1 : a.commodity > b.commodity ? 1 : 0,
  );
  const twice = named.find((one, at) => named[at - 1]?.commodity === one.commodity);
  if (twice !== undefined)
    return no(refusal('recipe:ingredient-twice', { commodity: twice.commodity }));
  const constraints = bulk.requirement.constraints;
  const isMaterial = ({ commodity, coordinates }: RecipeIngredient) =>
    coordinatesMeetRequirement({ quantity: 1, constraints }, commodity, coordinates);
  const ingredients = named.filter(isMaterial);
  if (ingredients.length === 0)
    return no(refusal('recipe:ingredient-unfit', { commodity: named[0]?.commodity ?? '' }));
  const spoiling = ingredients.filter(
    (one) => !isEdible(one.coordinates) && !input.goIntoFood.includes(one.commodity),
  );
  if (spoiling.length > 0 && ingredients.some((one) => isEdible(one.coordinates)))
    return no(refusal('recipe:inedible', { commodities: spoiling.map((one) => one.commodity) }));
  const units = round(ingredients.reduce((sum, one) => sum + one.quantity, 0));

  const fuelSlot = method.inputs.find((slot) => slot.role === 'fuel');
  const fuel =
    fuelSlot === undefined
      ? undefined
      : input.fuels.find(
          (one) =>
            // Food is not burnt, nor what is being worked.
            !isEdible(one.coordinates) &&
            !ingredients.some(({ commodity }) => commodity === one.commodity) &&
            coordinatesMeetRequirement(fuelSlot.requirement, one.commodity, one.coordinates),
        );
  if (fuelSlot !== undefined && fuel === undefined)
    return no(refusal('recipe:fuel-needed', { method: method.family }));

  // How many times over the method's own batch this is, and the portions it comes to.
  const times = units / bulk.requirement.quantity;
  const made = method.outputQuantity.unitsPerBatch * times;
  const portions =
    units < 1 ? round(made) : Math.max(1, Math.min(Math.round(made), Math.floor(units)));
  const extensive = new Set(
    input.dimensions.filter((one) => one.kind === 'extensive').map((one) => one.id),
  );
  const slotIdOfFuel = fuel?.commodity ?? '';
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
    leftOut: named.filter((one) => !isMaterial(one)).map((one) => one.commodity),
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
