/**
 * The two operations of a resident's own recipes: make something (try it out, or make a registered
 * recipe again) and register it. Both go through the world handlers; goods and time move only
 * through the facts those return.
 */
import {
  composeRecipe,
  methodParameterDefaults,
  type ComposedRecipe,
  type RecipeIngredient,
} from '@aivilization/industry';
import {
  reasonOfError,
  refusal,
  type RefusalReason,
  type StatedRefusal,
} from '@aivilization/sim-core';
import { takenAtHome } from './household/homeTable';
import { kitchenOf } from './household/family';
import { legalCapacityOf } from './lifeCourse/legalCapacity';
import { applyOpenSocietyEffects } from './state';
import {
  goodCoordinates,
  handleRecipeMaking,
  handleRecipeMakingStop,
  handleRecipeRegistration,
  proficiencyOf,
  type IndustryHandlerResult,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { manifestEnabledFeatures } from './featureCommandTool';
import {
  INDUSTRY_FEATURE_OPERATION_KEYS,
  type IndustryFeatureOperation,
} from './industryOperationCatalog';
import {
  envelopes,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function isIndustryFeatureOperation(name: string): name is IndustryFeatureOperation {
  return Object.hasOwn(INDUSTRY_FEATURE_OPERATION_KEYS, name);
}

const committed = (
  context: FeatureOperationContext,
  capability: string,
  handled: IndustryHandlerResult,
  told: Readonly<Record<string, unknown>> = {},
): FeatureOperationOutcome =>
  handled.status === 'rejected'
    ? refuse(handled.reason)
    : {
        kind: 'commit',
        capability,
        effects: { worldEvents: sequenced(context, handled.events) },
        data: { ...handled.data, ...told },
      };

/** The method the payload asks for with its ingredients put in, or why it cannot be. */
function composed(
  context: FeatureOperationContext,
  terms: NonNullable<FeatureOperationContext['definition']['industry']>,
): ComposedRecipe {
  const { method: wanted, ingredients, enterpriseId } = context.payload;
  const method = terms.methods.find((one) => one.methodId === wanted || one.family === wanted);
  if (method === undefined)
    return {
      ok: false,
      reason: refusal('recipe:method-takes-no-mixture', { method: String(wanted) }),
    };
  if (!Array.isArray(ingredients) || ingredients.length === 0)
    return { ok: false, reason: 'industry:ingredients' };
  const known = (commodity: string) =>
    goodCoordinates(context.state.world, terms.useSpace, commodity);
  const chosen: RecipeIngredient[] = [];
  for (const one of ingredients as readonly unknown[]) {
    if (!isRecord(one) || !isName(one['commodity']) || !isAmount(one['quantity']))
      return { ok: false, reason: 'industry:ingredient' };
    const { commodity, quantity } = one as { commodity: string; quantity: number };
    const coordinates = known(commodity);
    if (coordinates === undefined)
      return { ok: false, reason: refusal('recipe:ingredient-unfit', { commodity }) };
    chosen.push({ commodity, quantity: Math.round(quantity * 1e6) / 1e6, coordinates });
  }
  // Nobody is asked what to burn: a home has its mains, a firm what is in its store.
  const mains = enterpriseId === undefined ? (terms.policy.home?.mains ?? []) : [];
  const store = isName(enterpriseId)
    ? Object.keys(context.state.world.enterprises[enterpriseId]?.inventory ?? {})
    : Object.keys(context.state.world.agents[context.actorId]?.inventory ?? {});
  const burning = (one: { readonly coordinates: Readonly<Record<string, number>> }) =>
    one.coordinates['energy'] ?? 0;
  const fuels = [...mains, ...store]
    .flatMap((commodity) => {
      const coordinates = known(commodity);
      return coordinates === undefined ? [] : [{ commodity, coordinates }];
    })
    .sort(
      (a, b) =>
        Number(mains.includes(b.commodity)) - Number(mains.includes(a.commodity)) ||
        burning(b) - burning(a) ||
        a.commodity.localeCompare(b.commodity, 'en'),
    );
  return composeRecipe({
    method,
    ingredients: chosen,
    dimensions: terms.useSpace.dimensions,
    fuels,
    goIntoFood: terms.useSpacePolicy?.notEatenAlone ?? [],
  });
}

const commandOf = <P>(context: FeatureOperationContext, payload: P) => ({
  id: context.requestId,
  simulationId: context.manifest.simulationId,
  actorId: context.actorId,
  issuedAt: context.state.world.clock.now,
  payload,
});

function make(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.industry;
  if (terms === undefined) return refuse('feature-not-defined');
  const { payload } = context;
  const { world } = context.state;
  const { recipeId, label, enterpriseId } = payload;
  if (enterpriseId !== undefined && !isName(enterpriseId)) return refuse('industry:enterprise-id');
  const times = payload['times'] ?? 1;
  if (!isAmount(times) || !Number.isSafeInteger(times)) return refuse('industry:times');
  let what: Parameters<typeof handleRecipeMaking>[0]['command']['payload']['what'];
  let leftOut: readonly string[] = [];
  if (recipeId !== undefined) {
    if (!isName(recipeId)) return refuse(refusal('recipe:unknown'));
    what = { recipeId };
  } else {
    if (!isName(label)) return refuse(refusal('recipe:name'));
    const recipe = composed(context, terms);
    if (!recipe.ok) return refuse(recipe.reason);
    leftOut = recipe.leftOut;
    what = { label, method: recipe.method, parameters: methodParameterDefaults(recipe.method) };
  }
  // The firm's trade; at home, the trade the town counts household cooking and the like under.
  const trade =
    enterpriseId === undefined
      ? terms.policy.home?.trade
      : world.enterprises[enterpriseId]?.industryTag;
  const step = proficiencyOf(
    world,
    {
      ...(context.definition.gen2?.proficiency
        ? { proficiency: context.definition.gen2.proficiency }
        : {}),
    },
    context.actorId,
    trade,
  );
  const making = (projection: WorldProjection) =>
    handleRecipeMaking({
      command: commandOf(context, {
        what,
        times,
        ...(enterpriseId === undefined ? {} : { enterpriseId }),
      }),
      projection,
      space: terms.useSpace,
      maxDepth: terms.policy.maxDepth,
      seed: context.manifest.seed,
      ...(trade === undefined ? {} : { trade }),
      ...(terms.policy.home === undefined ? {} : { home: terms.policy.home }),
      family: kitchenOf(context.state, context.actorId),
      proficiency: Math.min(1, Math.max(0, step?.output ?? 0.5)),
      nextSequence: context.state.worldSequence + 1,
    });
  let handled = making(world);
  if (enterpriseId !== undefined)
    return committed(context, 'feature.recipe-make', handled, { leftOut });
  // At one's own stove the family's goods at home are at hand: what is short is taken from them.
  const taken: WorldEvent[] = [];
  let state = context.state;
  while (handled.status === 'rejected') {
    const { reason } = handled;
    if (typeof reason === 'string' || reason.code !== 'goods-short') break;
    const { commodity, required } = (reason as StatedRefusal<'goods-short'>).facts;
    const short = takenAtHome(
      { state, policies: context.policies },
      context.actorId,
      commodity,
      required,
      'cook',
    );
    if (short.length === 0) break;
    const events = envelopes(
      { ...context, state, requestId: `${context.requestId}:home:${taken.length}` },
      short,
    );
    taken.push(...events);
    state = applyOpenSocietyEffects(state, { worldEvents: events });
    handled = making(state.world);
  }
  return committed(
    context,
    'feature.recipe-make',
    handled.status === 'rejected' ? handled : { ...handled, events: [...taken, ...handled.events] },
    { leftOut },
  );
}

const stop = (context: FeatureOperationContext): FeatureOperationOutcome =>
  committed(
    context,
    'feature.recipe-stop',
    handleRecipeMakingStop({
      command: commandOf(context, {}),
      projection: context.state.world,
      nextSequence: context.state.worldSequence + 1,
    }),
  );

function register(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.industry;
  if (terms === undefined) return refuse('feature-not-defined');
  const { recipeId, label, isPublic } = context.payload;
  if (!isName(recipeId)) return refuse(refusal('recipe:not-tried'));
  if (label !== undefined && !isName(label)) return refuse(refusal('recipe:name'));
  if (isPublic !== undefined && typeof isPublic !== 'boolean') return refuse('industry:is-public');
  return committed(
    context,
    'feature.recipe-register',
    handleRecipeRegistration({
      command: commandOf(context, {
        recipeId,
        ...(label === undefined ? {} : { label }),
        ...(isPublic === undefined ? {} : { isPublic }),
      }),
      projection: context.state.world,
      space: terms.useSpace,
      maxDepth: terms.policy.maxDepth,
      children: kitchenOf(context.state, context.actorId).filter(
        (id) => legalCapacityOf(context.state, id) !== 'full',
      ),
      nextSequence: context.state.worldSequence + 1,
    }),
  );
}

const OPERATIONS: Readonly<
  Record<IndustryFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = { 'industry.make': make, 'industry.stop': stop, 'industry.register': register };

export function runIndustryFeatureOperation(
  operation: IndustryFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  if (
    !manifestEnabledFeatures(context.manifest).includes(INDUSTRY_FEATURE_OPERATION_KEYS[operation])
  )
    return refuse(refusal('feature-not-enabled'));
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(reasonOfError(error));
  }
}
