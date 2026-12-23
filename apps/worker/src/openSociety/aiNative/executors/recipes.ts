/** Recipes of a resident's own, through `work_shift`: try one out, register it, make it again. */
import { goodsText, recipesKnownTo } from '../../industry/ownRecipes';
import {
  aiErr,
  aiOk,
  formatTownTime,
  resolveEnterprise,
  type AiToolErr,
  type AiToolResult,
} from '../selfHeal';
import {
  featureCall,
  wrapResult,
  type AiNativeCallFn,
  type ToolContext,
  type ToolInput,
} from './shared';

type RecipeCall = ToolInput<'work_shift'>;

/** What the town says of a making that began. */
type Making = {
  readonly recipeId: string;
  readonly used: Readonly<Record<string, number>>;
};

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
          detail: `用料 ${goodsText(one.materials)}`,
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
  const { recipeId, used } = result.data as Making;
  const [from, to] = firm === undefined ? ['', '你手里'] : ['店仓的 ', '店仓'];
  return aiOk({ recipeId, used }, [
    `${act}：用了${from}${goodsText(used)}，做完才进${to}${'label' in what ? '，成不成到时才知道' : ''}；中途 work_shift(action="stop") 能停，没做完的料退回`,
  ]);
}

export function execTryRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const { recipe_name: label, materials, method, fuel } = input.args;
  return make(
    input,
    call,
    { label, method, ingredients: materials, ...(fuel === undefined ? {} : { fuel }) },
    `试做「${label}」`,
  );
}

/** Put down what one is making. */
export function stopMaking(call: AiNativeCallFn): AiToolResult {
  const result = featureCall(call, 'industry.stop', {});
  if (!result.ok) return wrapResult(result);
  const { name, made, returned } = result.data as {
    readonly name: string;
    readonly made: Readonly<Record<string, number>>;
    readonly returned: Readonly<Record<string, number>>;
  };
  const kept = Object.keys(made).length === 0 ? '还没有做出来的' : `做出来的有 ${goodsText(made)}`;
  const back = Object.keys(returned).length === 0 ? '' : `，没用上的料 ${goodsText(returned)} 退回`;
  return aiOk({ made, returned }, [`停下了「${name}」：${kept}${back}`]);
}

export function execMakeRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const recipe = recipeMeant(input, input.args.recipe_id!);
  if (!recipe.ok) return recipe.err;
  const times = input.args.times ?? 1;
  return make(input, call, { recipeId: recipe.id, times }, `照配方做 ${times} 次`);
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
