/** Executor of `cook_or_craft`: recipes of a resident's own, tried out, registered, made again. */
import { kitchenOf } from '../../household/family';
import { goodsText, recipesKnownTo } from '../../industry/ownRecipes';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { comingText } from '../onTheWay';
import { restockHint } from '../restockHint';
import {
  aiErr,
  dayLengthOfState,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  enrichRefusal,
  refusedFor,
  resolveEnterprise,
} from '../selfHeal';
import { outsideAskCents } from '../sourcing';
import {
  type AiNativeCallFn,
  featureCall,
  shiftAt,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';
import { howToGetInput } from './work';

type RecipeCall = ToolInput<'cook_or_craft'>;

/** What the town says of a making that began. */
type Making = {
  readonly recipeId: string;
  readonly used: Readonly<Record<string, number>>;
  /** What they named that is no part of it. */
  readonly leftOut: readonly string[];
};

/** The recipe a resident means: its ID, or its name when only one they know is called so. */
function recipeMeant(
  input: ToolContext,
  typed: string,
): { readonly ok: true; readonly id: string } | { readonly ok: false; readonly err: AiToolErr } {
  const known = recipesKnownTo(
    input.state.world,
    input.actorId,
    kitchenOf(input.state, input.actorId),
  );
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

/** Where whoever makes something gets what is missing: for the firm, or into their own hands. */
function howToGet(
  input: ToolContext,
  firmId: string | undefined,
  commodity: string,
  lacking: number,
): string {
  const { enterprises, agents } = input.state.world;
  const coming = comingText(
    input.state.world,
    firmId === undefined
      ? { kind: 'agent', id: input.actorId }
      : { kind: 'enterprise', id: firmId },
    [commodity],
    dayLengthOfState(input.state),
  );
  if (coming !== undefined) return coming;
  if (firmId !== undefined)
    return restockHint(input, enterprises[firmId]!, commodity, Math.ceil(lacking));
  const ask = outsideAskCents(input, commodity);
  const units = Math.max(1, Math.ceil(lacking));
  return ask === undefined ||
    // Whoever is not of age buys over a counter, not of the port.
    legalCapacityOf(input.state, input.actorId) !== 'full' ||
    (agents[input.actorId]?.balance ?? 0) < (ask + 0.5) * units
    ? `谁在卖见 query_table(topic="market", filter="${commodity.split('#')[0]!}")`
    : `port_trade(action="import", commodity="${commodity}", quantity=${units})`;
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
  const short = refusedFor(result, 'goods-short');
  if (short !== undefined)
    return enrichRefusal(result, {
      nextHint: `${howToGet(input, firm?.id, short.commodity, short.required - short.available)}，有了再做。`,
    });
  if (!result.ok) return wrapResult(result);
  const { recipeId, used, leftOut } = result.data as Making;
  const [from, to] = firm === undefined ? ['', '你手里'] : ['店仓的 ', '店仓'];
  return aiOk({ recipeId, used }, [
    `${act}：用了${from}${goodsText(used)}，做完才进${to}${'label' in what ? '，成不成到时才知道' : ''}；中途 work_shift(action="stop") 能停，没做完的料退回`,
    ...(leftOut.length === 0
      ? []
      : [`${leftOut.join('、')} 不是料，没有放进去，也没有扣；烧火用的电会自己接上`]),
  ]);
}

export function execCookOrCraft(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  switch (input.args.action) {
    case 'try': {
      const { recipe_name: label, materials, method } = input.args;
      return make(input, call, { label, method, ingredients: materials }, `试做「${label}」`);
    }
    case 'register':
      return registerRecipe(input, call);
    case 'make':
      return makeAgain(input, call);
  }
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

function makeAgain(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
  const line = input.policies.firmRecipes?.find((one) => one.id === input.args.recipe_id);
  if (line !== undefined) {
    const { state, actorId } = input;
    const firm = Object.values(state.world.enterprises).find(
      (one) =>
        one.status === 'active' &&
        one.industryTag === line.industryTag &&
        (String(one.ownerAgentId) === actorId ||
          one.employeeAgentIds.some((id) => String(id) === actorId)),
    );
    const lacking = Object.keys(line.inputs).find(
      (good) => (firm?.inventory[good] ?? 0) < line.inputs[good]!,
    );
    return aiErr(
      'recipe-of-the-trade',
      `${line.id} 是行当的产线，不是自己的配方，在做这一行的店里上工就是在做它。`,
      firm === undefined
        ? '这样的店招不招人，见 query_table(topic="jobs")。'
        : lacking === undefined
          ? `${shiftAt(input, firm, `, recipe_id="${line.id}", hours=8`)}。`
          : `店里还缺${lacking}，补上了再上工。${howToGetInput(input, firm.enterpriseId, lacking)}`,
    );
  }
  const recipe = recipeMeant(input, input.args.recipe_id!);
  if (!recipe.ok) return recipe.err;
  const times = input.args.times ?? 1;
  return make(input, call, { recipeId: recipe.id, times }, `照配方做 ${times} 次`);
}

function registerRecipe(input: RecipeCall, call: AiNativeCallFn): AiToolResult {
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
    }；再做：cook_or_craft(action="make", recipe_id="${recipe.id}")`,
  );
}
