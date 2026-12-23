/**
 * What residents read about things made in town by recipes of their own. What a good is made of is
 * there for anybody to see; how it is made is the registrant's to open. Facts only: the town says
 * nothing about whether a thing is good, worth its price or worth copying.
 */
import { ingredientsOf, satietyOf, type MethodSpec } from '@aivilization/industry';
import {
  industryStateOf,
  mayMakeRecipe,
  type MadeGood,
  type RecipeMakingEndedPayload,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';

export type OwnRecipeRow = {
  readonly recipeId: string;
  readonly name: string;
  readonly registered: boolean;
  readonly isPublic: boolean;
  readonly registrantId: string;
  readonly method: string;
  /** What goes in, one time over. */
  readonly materials: Readonly<Record<string, number>>;
  readonly fuel?: Readonly<Record<string, number>>;
  /** Portions it makes, one time over. */
  readonly makes: number;
};

const amounts = (method: MethodSpec, fuel: boolean) =>
  Object.fromEntries(
    ingredientsOf(method)
      .filter((one) => one.fuel === fuel)
      .map((one) => [one.commodity, one.quantity]),
  );

const howItIsMade = (method: MethodSpec) => {
  const fuel = amounts(method, true);
  return {
    method: method.family,
    materials: amounts(method, false),
    ...(Object.keys(fuel).length === 0 ? {} : { fuel }),
    makes: method.outputQuantity.unitsPerBatch,
  };
};

/** The recipes a resident may make, and those they got right but have not registered. */
export function recipesKnownTo(
  world: WorldProjection,
  residentId: string,
): readonly OwnRecipeRow[] {
  const { products, trials } = industryStateOf(world);
  const registered = Object.values(products.definitions)
    .filter((record) => mayMakeRecipe(world, residentId, record.definitionId))
    .map((record) => ({
      recipeId: record.definitionId,
      name: record.displayName,
      registered: true,
      isPublic: record.isPublic,
      registrantId: record.registrantId,
      ...howItIsMade(record.definition.method),
    }));
  const tried = new Map(
    Object.values(trials)
      .filter(
        (trial) =>
          trial.actorId === residentId &&
          trial.evaluation.outcome !== 'failed' &&
          products.definitions[trial.definitionId] === undefined,
      )
      .map((trial) => [
        trial.definitionId,
        {
          recipeId: trial.definitionId,
          name: trial.displayName,
          registered: false,
          isPublic: false,
          registrantId: residentId,
          ...howItIsMade(trial.method),
        },
      ]),
  );
  return [...registered, ...tried.values()].sort(
    (a, b) => a.name.localeCompare(b.name, 'zh') || a.recipeId.localeCompare(b.recipeId, 'en'),
  );
}

const nameOf = (world: WorldProjection, commodity: string): string =>
  industryStateOf(world).goods[commodity]?.label ?? commodity;

/** What anybody can see of a good somebody made; nothing for a good of the town's own table. */
export function madeGoodFacts(
  world: WorldProjection,
  policies: Pick<WorldCommandPolicies, 'useSpace'>,
  commodity: string,
): { readonly madeOf?: string; readonly satietyPerUnit?: number; readonly recipeId?: string } {
  const industry = industryStateOf(world);
  const good: MadeGood | undefined = industry.goods[commodity];
  if (good === undefined) return {};
  const satiety =
    policies.useSpace === undefined
      ? undefined
      : satietyOf(policies.useSpace.policy, good.coordinates);
  return {
    madeOf: good.madeOf.map((one) => nameOf(world, one)).join('、'),
    satietyPerUnit: Math.round((satiety ?? 0) * 10) / 10,
    ...(industry.products.definitions[good.definitionId]?.isPublic === true
      ? { recipeId: good.definitionId }
      : {}),
  };
}

/**
 * The good a resident means by what they typed: its exact name, or its label when the stock at hand
 * has just one good of that label.
 */
export function goodMeant(
  world: WorldProjection,
  stock: Readonly<Record<string, number>>,
  typed: string,
): string {
  if ((stock[typed] ?? 0) > 0) return typed;
  const { goods } = industryStateOf(world);
  const same = Object.keys(stock).filter((one) => stock[one]! > 0 && goods[one]?.label === typed);
  return same.length === 1 ? same[0]! : typed;
}

const round = (value: number): number => Math.round(value * 100) / 100;
export const goodsText = (goods: Readonly<Record<string, number>>): string =>
  Object.entries(goods)
    .map(([good, quantity]) => `${good}×${round(quantity)}`)
    .join('、');

const PUT_DOWN = { stopped: '停手了', 'worn-out': '撑不住，停了手', gone: '没做完' } as const;

/** What came of a making, as its maker learns it when it is over. */
export function makingEndText(end: RecipeMakingEndedPayload): string {
  const where = end.ownerKind === 'enterprise' ? '店仓' : '你手里';
  const made =
    end.outcome === undefined
      ? '一份都没做出来'
      : end.outcome === 'failed'
        ? '没做成，料用掉了'
        : `${end.outcome === 'degraded' ? '做得不太好，分量差一些，' : ''}做出 ${goodsText(end.made)}，进了${where}`;
  const back =
    Object.keys(end.returned).length === 0
      ? ''
      : `；没用上的料 ${goodsText(end.returned)} 退回${where}`;
  const keep =
    end.repeated === true || end.outcome === undefined || end.outcome === 'failed'
      ? ''
      : `。想以后照着做，先登记：work_shift(action="register_recipe", recipe_id="${end.definitionId}")`;
  return `「${end.displayName}」${end.reason === 'done' ? '做完了' : PUT_DOWN[end.reason]}：${made}${back}${keep}`;
}
