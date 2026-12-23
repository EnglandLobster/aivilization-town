/** Recipes of a resident's own, through `work_shift`: try one out, register it, make it again. */
import { satietyOf } from '@aivilization/industry';
import { recipesKnownTo } from '../../industry/ownRecipes';
import { aiErr, aiOk, resolveEnterprise, type AiToolErr, type AiToolResult } from '../selfHeal';
import {
  featureCall,
  wrapResult,
  type AiNativeCallFn,
  type ToolContext,
  type ToolInput,
} from './shared';

type RecipeCall = ToolInput<'work_shift'>;

/** What the town says came of a making. */
type Making = {
  readonly recipeId: string;
  readonly outcome: 'success' | 'degraded' | 'failed';
  readonly used: Readonly<Record<string, number>>;
  readonly made: readonly {
    readonly commodity: string;
    readonly quantity: number;
    readonly coordinates: Readonly<Record<string, number>>;
  }[];
};

const round = (value: number): number => Math.round(value * 100) / 100;
const listed = (goods: Readonly<Record<string, number>>): string =>
  Object.entries(goods)
    .map(([good, quantity]) => `${good}×${round(quantity)}`)
    .join('、');

/** The recipe a resident means: its ID, or its name when only one they know is called so. */
function recipeMeant(
  input: ToolContext,
  typed: string,
): { readonly ok: true; readonly id: string } | { readonly ok: false; readonly err: AiToolErr } {
  const known = recipesKnownTo(input.state.world, input.actorId);
  if (known.some((one) => one.recipeId === typed)) return { ok: true, id: typed };
  const named = known.filter((one) => one.name === typed);
  if (named.length < 2) return { ok: true, id: named[0]?.recipeId ?? typed };
  return {
    ok: false,
    err: aiErr(
      'ambiguous-recipe',
      `你有 ${named.length} 个配方都叫「${typed}」。`,
      '从下方 candidates 选一个 ID 作为 recipe_id 重试。',
      {
        candidates: named.map((one) => ({
          id: one.recipeId,
          name: one.name,
          kind: 'recipe',
          detail: `用料 ${listed(one.materials)}`,
        })),
      },
    ),
  };
}

function make(
  input: RecipeCall,
  call: AiNativeCallFn,
  what: Readonly<Record<string, unknown>>,
  act: string,
): AiToolResult {
  const firm =
    input.args.firm_id === undefined
      ? undefined
      : resolveEnterprise(input.state, input.args.firm_id);
  if (firm !== undefined && !firm.ok) return firm.err;
  const result = featureCall(call, 'industry.make', {
    ...what,
    ...(firm === undefined ? {} : { enterpriseId: firm.id }),
  });
  if (!result.ok) return wrapResult(result);
  const making = result.data as Making;
  const satiety = (coordinates: Making['made'][number]['coordinates']) =>
    input.policies.useSpace === undefined
      ? undefined
      : satietyOf(input.policies.useSpace.policy, coordinates);
  const made = making.made.map(({ commodity, quantity, coordinates }) => ({
    commodity,
    quantity,
    satietyPerUnit: round(satiety(coordinates) ?? 0),
  }));
  const where = firm === undefined ? '' : '，都从店仓出、进店仓';
  const came =
    making.outcome === 'failed'
      ? '没做成，料用掉了'
      : `${making.outcome === 'degraded' ? '做得不太好，分量差一些，' : ''}做出 ${made
          .map(
            (one) =>
              `${one.commodity} ×${one.quantity}（${one.satietyPerUnit > 0 ? `每份饱腹 ${one.satietyPerUnit}` : '不能吃'}）`,
          )
          .join('、')}`;
  return aiOk({ recipeId: making.recipeId, outcome: making.outcome, used: making.used, made }, [
    `${act}：用了 ${listed(making.used)}，${came}${where}`,
  ]);
}

export function execTryRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const { recipe_name: label, materials, method, fuel } = input.args;
  const tried = make(
    input,
    call,
    { label, method, ingredients: materials, ...(fuel === undefined ? {} : { fuel }) },
    `试做「${label}」`,
  );
  if (!tried.ok) return tried;
  const { recipeId, outcome } = tried.data as Pick<Making, 'recipeId' | 'outcome'>;
  return outcome === 'failed'
    ? tried
    : {
        ...tried,
        effects: [
          ...(tried.effects ?? []),
          `想以后照着做，先登记：work_shift(action="register_recipe", recipe_id="${recipeId}")`,
        ],
      };
}

export function execMakeRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const recipe = recipeMeant(input, input.args.recipe_id!);
  if (!recipe.ok) return recipe.err;
  const times = input.args.times ?? 1;
  return make(input, call, { recipeId: recipe.id, times }, `照配方做了 ${times} 次`);
}

export function execRegisterRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const recipe = recipeMeant(input, input.args.recipe_id!);
  if (!recipe.ok) return recipe.err;
  const { recipe_name: label, is_public: isPublic } = input.args;
  const result = featureCall(call, 'industry.register', {
    recipeId: recipe.id,
    ...(label === undefined ? {} : { label }),
    ...(isPublic === undefined ? {} : { isPublic }),
  });
  if (!result.ok) return wrapResult(result);
  const told = result.data as { readonly name: string; readonly isPublic: boolean };
  return wrapResult(
    result,
    `配方「${told.name}」记在你名下，${
      told.isPublic ? '做法公开，谁都能看、能照做' : '做法不公开，别人只看得到用了什么料'
    }；再做：work_shift(action="make_recipe", recipe_id="${recipe.id}")`,
  );
}
