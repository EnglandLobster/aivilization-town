/**
 * Executors of running a firm: `manage_enterprise` and `set_shop_policy`.
 */
import { getSpotPrice } from '@aivilization/economy';
import {
  DEFAULT_KEPT_UNITS,
  heldBySeveral,
  insidersOf,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  nobodyActsAlone,
} from '@aivilization/enterprise';
import { refusal } from '@aivilization/sim-core';
import { TOWN_TOOLS_BY_NAME } from '../toolContract';
import { CONSTRUCTION_TRADE, runsFirmRefusal, sitesOfFirm, tenancyAt } from '@aivilization/world';
import { shopRentNow } from '../../housing/townLeases';
import { firmCreditorIdsOf } from '../../enterprise/bankruptcy';
import { recipesKnownTo } from '../../industry/ownRecipes';
import type { OpenSocietyState } from '../../types';
import {
  type AiCandidate,
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  explained,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  yuanToCents,
} from '../selfHeal';
import {
  changePartners,
  closingTerms,
  decideOrOffer,
  dividendTerms,
  foundWithPartners,
} from './firmHolders';
import {
  type AiNativeCallFn,
  availableRecipesForFirm,
  enterpriseSlug,
  type ShopPolicyChange,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

export type Firm = OpenSocietyState['world']['enterprises'][string];

const firmCandidate = (firm: Firm): AiCandidate => ({
  id: firm.enterpriseId,
  name: firm.name,
  kind: 'enterprise',
  detail: `现金 ${centsToYuan(firm.balance)} 元`,
});

/**
 * The firm the resident acts for: the one named, or the only one they may act for. With several
 * the choice is theirs, so it is asked for instead of guessed.
 */
export function actingFirm(
  input: ToolContext,
  ref: string | undefined,
  mayAct: (firm: Firm) => boolean,
): { readonly ok: true; readonly firm: Firm } | { readonly ok: false; readonly err: AiToolErr } {
  if (ref !== undefined) {
    const match = resolveEnterprise(input.state, ref);
    if (!match.ok) return match;
    return { ok: true, firm: input.state.world.enterprises[match.id]! };
  }
  const firms = Object.values(input.state.world.enterprises)
    .filter((firm) => firm.status === 'active' && mayAct(firm))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (firms.length === 1) return { ok: true, firm: firms[0]! };
  return {
    ok: false,
    err:
      firms.length === 0
        ? aiErr(
            'no-own-firm',
            '你名下没有在营的企业。',
            '可用 manage_enterprise(action="found", firm_name="<店名>", amount_yuan=<注册资金>) 新开一家。',
          )
        : aiErr(
            'firm-id-required',
            `你经营着 ${firms.length} 家企业，请说明是哪一家。`,
            '从下方 candidates 选一个 ID 作为 firm_id 重试。',
            { candidates: firms.map(firmCandidate) },
          ),
  };
}

/** Theirs, alone or with others. */
export const heldBy = (actorId: string) => (firm: Firm) => insidersOf(firm).includes(actorId);

export const runBy = (actorId: string) => (firm: Firm) => isEnterpriseOwnerOrManager(firm, actorId);

export const notYours = (input: ToolContext, firm: Firm): AiToolErr =>
  explained(
    nobodyActsAlone(firm) && heldBy(input.actorId)(firm)
      ? refusal('above-solo-limit', { limitCents: 0, outCents: 0 })
      : refusal('enterprise-owner-only'),
    dayLengthOfState(input.state),
  );

export const ownerOnly = (action: string): AiToolErr =>
  aiErr(
    `delegated-manager-forbidden:${action}`,
    '店长只管日常经营（调价、补货、排产线、招工、企业买卖），这件事只有老板或合伙人能办。',
    '如确有需要，请联系企业主。',
  );

export function execSetShopPolicy(input: ToolInput<'set_shop_policy'>): AiToolResult {
  const { args } = input;
  const target = actingFirm(input, args.firm_id, runBy(input.actorId));
  if (!target.ok) return target.err;
  // Whether it is theirs to run comes before how to ask.
  if (!runBy(input.actorId)(target.firm)) return notYours(input, target.firm);
  if ((args.service_name === undefined) !== (args.service_price_yuan === undefined))
    return aiErr(
      'missing-argument',
      '开设到店服务要同时给出 service_name 和 service_price_yuan。',
      '把缺的那一个补上。',
    );
  if (args.service_minutes !== undefined && args.service_name === undefined)
    return aiErr(
      'missing-argument',
      'service_minutes 要和 service_name、service_price_yuan 一起给。',
      '请补上服务名称和价格，或去掉 service_minutes。',
    );
  const settable = Object.keys(TOWN_TOOLS_BY_NAME.get('set_shop_policy')!.parameters.properties);
  if (Object.keys(args).every((key) => key === 'firm_id'))
    return aiErr(
      'missing-argument',
      `没有说「${target.firm.name}」要改什么；什么也没改。`,
      `写上要改的那一项：${settable.filter((key) => key !== 'firm_id').join('、')}。现在定的见 query_table(topic="business", scope="mine")。`,
    );
  const cents = (yuan: number | undefined) =>
    yuan === undefined ? undefined : yuanToCents(yuan, { allowZero: true });
  const change: ShopPolicyChange = {
    skus: (args.skus ?? []).map((sku) => ({
      commodity: sku.commodity,
      retailPriceCents: cents(sku.retail_price_yuan),
      targetShelf: sku.target_shelf,
      targetStock: sku.target_stock,
      maxBuyPriceCents: cents(sku.max_buy_price_yuan),
    })),
    removeSkus: args.remove_skus ?? [],
    autoRestock: args.auto_restock,
    buyFrom: args.buy_from,
    cashReserveCents: cents(args.cash_reserve_yuan),
    managerIds: args.manager_ids,
    pieceBonusPerBatchCents: cents(args.piece_bonus_yuan),
    service:
      args.service_name === undefined
        ? undefined
        : {
            serviceLabel: args.service_name,
            priceCents: cents(args.service_price_yuan)!,
            durationMinutes: args.service_minutes ?? 60,
          },
  };
  return input.hooks.onSetEnterprisePolicy({
    actorId: input.actorId,
    enterpriseId: target.firm.enterpriseId,
    change,
    requestId: input.requestId,
  });
}

export function execManageEnterprise(
  input: ToolInput<'manage_enterprise'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, firm_id: firmRef } = input.args;
  if (action === 'found') return foundFirm(input, call);
  if (action === 'bankrupt') return startFirmBankruptcy(input);
  const daily = action === 'set_line';
  const target = actingFirm(input, firmRef, (daily ? runBy : heldBy)(input.actorId));
  if (!target.ok) return target.err;
  const { firm } = target;
  // Anybody may put money in; its daily business is for whoever runs it, the rest for its holders.
  const holds = heldBy(input.actorId)(firm);
  if (!daily && !holds && isDelegatedManager(firm, input.actorId)) return ownerOnly(action);
  if (action !== 'fund' && !(daily || action === 'move' ? runBy(input.actorId)(firm) : holds))
    return notYours(input, firm);
  switch (action) {
    case 'close':
      return decideOrOffer(
        input,
        call,
        { act: 'close', enterpriseId: firm.enterpriseId },
        closingTerms(input, firm),
        ({ wagesPaidFirstCents }) =>
          `关闭企业「${firm.name}」${settledFirst(wagesPaidFirstCents)}，剩余钱和货按份额分回；店欠的债已在关店前清掉。这家店就此注销；以后想再开就重新注册，原名、还租着的原址都行：manage_enterprise(action="found", firm_name="${firm.name}", amount_yuan=<本钱>)`,
      );
    case 'partners':
      return changePartners(input, call, input.args, firm);
    case 'move': {
      const place = resolvePlace(input.state, input.args.place_id!);
      if (!place.ok) return place.err;
      return input.hooks.onMoveEnterprise({
        actorId: input.actorId,
        enterpriseId: firm.enterpriseId,
        placeId: place.id,
        requestId: input.requestId,
      });
    }
    case 'set_line':
      return setLine(input, call, firm);
    case 'fund':
      return wrapResult(
        call('world.fund_enterprise', {
          enterpriseId: firm.enterpriseId,
          amount: input.args.amount_yuan,
        }),
        `向「${firm.name}」注资 ${input.args.amount_yuan} 元${heldBySeveral(firm) ? '；各人的份额不变，改份额要合伙人另外一起签' : ''}`,
      );
    case 'dividend':
      return payDividend(input, call, firm);
  }
}

function startFirmBankruptcy(input: ToolInput<'manage_enterprise'>): AiToolResult {
  const target = actingFirm(
    input,
    input.args.firm_id,
    (firm) =>
      heldBy(input.actorId)(firm) ||
      firmCreditorIdsOf(input.state, firm.enterpriseId).has(input.actorId),
  );
  if (!target.ok) return target.err;
  return input.hooks.onFirmBankruptcy({
    action: 'open',
    firmId: target.firm.enterpriseId,
    actorId: input.actorId,
    ...(input.args.extend_days === undefined ? {} : { extendDays: input.args.extend_days }),
    ...(input.args.reduce_percent === undefined
      ? {}
      : { reducePercent: input.args.reduce_percent }),
    requestId: input.requestId,
  });
}

/** The industry a word names: a tag of the town's recipes, a recipe, or something one produces. */
function industryTagOf(input: ToolContext, word: string): string | undefined {
  const recipes = input.policies.firmRecipes ?? [];
  return (
    knownIndustryTags(input).find((tag) => tag === word) ??
    recipes.find((recipe) => recipe.id === word)?.industryTag ??
    recipes.find((recipe) => Object.keys(recipe.outputs).some((good) => word.includes(good)))
      ?.industryTag
  );
}

/** Industries that need no recipe, and every industry some recipe of the town belongs to. */
const knownIndustryTags = (input: ToolContext): readonly string[] =>
  [
    ...new Set([
      'retail',
      'service',
      'catering',
      'logistics',
      // Builds for others by contract: a site is its workplace, so it needs no recipe and no shop.
      CONSTRUCTION_TRADE,
      ...(input.policies.firmRecipes ?? []).flatMap((recipe) =>
        recipe.industryTag === undefined ? [] : [recipe.industryTag],
      ),
    ]),
  ].sort((a, b) => a.localeCompare(b, 'en'));

function foundFirm(input: ToolInput<'manage_enterprise'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  // Whether they may run one comes before what it takes.
  const busy =
    args.run_by === undefined
      ? runsFirmRefusal(input.state.world, input.actorId, input.actorId)
      : undefined;
  if (busy !== undefined) return explained(busy, dayLengthOfState(input.state));
  const name = args.firm_name!;
  const minimumYuan = centsToYuan(input.policies.enterprise?.minimumInitialCapital ?? 10_000);
  const together = (args.partners ?? []).reduce(
    (sum, row) => sum + (row.amount_yuan ?? 0),
    args.amount_yuan!,
  );
  if (args.place_id !== undefined && together < minimumYuan)
    return aiErr(
      'initial-capital-too-low',
      `注册资金 ${together} 元不够，本镇开铺面至少要 ${minimumYuan} 元。`,
      (input.state.world.agents[input.actorId]?.balance ?? 0) >= minimumYuan * 100
        ? `例如 manage_enterprise(action="found", firm_name="${name}", amount_yuan=${Math.ceil(minimumYuan)})。`
        : '不要铺面就没有这个限制：去掉 place_id，在集市摆摊、在家做；或请人合伙，用 partners 写明各出多少。',
    );
  const tag = industryTagOf(input, args.industry_tag ?? name);
  if (args.industry_tag !== undefined && tag === undefined)
    return aiErr(
      'unknown-industry',
      `本镇没有行业「${args.industry_tag}」。`,
      `industry_tag 可用值：${knownIndustryTags(input).join(' | ')}；不确定就先不填，之后用 set_line 选配方来定行业。`,
    );
  const place = args.place_id === undefined ? undefined : resolvePlace(input.state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const placeId = place?.id;
  const rent =
    placeId === undefined ||
    tenancyAt(input.state.world, placeId, input.state.world.clock.now) !== undefined
      ? undefined
      : shopRentNow(input.state.world, input.manifest.townDefinition, placeId);
  return foundWithPartners(
    input,
    call,
    args,
    {
      enterpriseId: enterpriseSlug(name, input.actorId, input.requestId),
      name,
      occupationName: args.occupation_name ?? `${name}经营`,
      ...(placeId === undefined ? {} : { placeId }),
      ...(tag === undefined ? {} : { industryTag: tag }),
    },
    `行业 ${tag ?? (args.partners === undefined ? '待定（用 set_line 选配方来定）' : '待定')}，${
      placeId === undefined
        ? `没有铺面${args.partners === undefined ? '（在集市卖货、在家做工；想要铺面用 manage_enterprise(action="move", place_id="<地点ID>")）' : ''}`
        : `地点 ${placeNameOf(input.state, placeId)}（${placeId}）${rent === undefined ? '' : `，向镇上租的，每月 ${centsToYuan(rent)} 元，先付第一个月，以后每 30 天从店里账上付一次；租 3 个月，到期没退就按当时行情续。这份租约在 query_table(topic="agreements") 里`}`
    }`,
  );
}

function setLine(
  input: ToolInput<'manage_enterprise'>,
  call: AiNativeCallFn,
  firm: Firm,
): AiToolResult {
  const wanted = input.args.recipe_id!;
  const own = recipesKnownTo(input.state.world, firm.ownerAgentId).filter(
    (one) => one.registered && (one.recipeId === wanted || one.name === wanted),
  );
  if (own.length === 1)
    return wrapResult(
      call('world.set_production_line', {
        enterpriseId: firm.enterpriseId,
        recipeId: own[0]!.recipeId,
      }),
      `「${firm.name}」改做「${own[0]!.name}」：一次用料 ${Object.entries(own[0]!.materials)
        .map(([good, units]) => `${good}×${units}`)
        .join('、')}，做出 ${own[0]!.makes} 份`,
    );
  const untagged = firm.industryTag === undefined || firm.industryTag === '';
  const recipes = untagged
    ? [...(input.policies.firmRecipes ?? [])].sort((a, b) => a.id.localeCompare(b.id, 'en'))
    : availableRecipesForFirm(input.policies, firm.industryTag);
  if (recipes.length === 0)
    return aiErr(
      'no-recipe-for-industry',
      `「${firm.name}」不生产东西，没有产线可设。`,
      sitesOfFirm(input.state.world, firm.enterpriseId).length > 0
        ? `它在盖楼：人到工地上工就是在盖：go_to(destination="${sitesOfFirm(input.state.world, firm.enterpriseId)[0]!.place.locationId}")，到了再 work_shift(action="start", firm_id="${firm.enterpriseId}")。`
        : firm.industryTag === 'retail'
          ? `零售店靠进货卖货：set_shop_policy(firm_id="${firm.enterpriseId}", auto_restock=true, skus=[{commodity:"<商品>", retail_price_yuan:<元>, target_shelf:20}])。`
          : `服务类企业靠接待客人：set_shop_policy(firm_id="${firm.enterpriseId}", service_name="<服务>", service_price_yuan=<元>)。`,
    );
  const produces = (matches: (good: string) => boolean) =>
    recipes.filter((recipe) => Object.keys(recipe.outputs).some(matches));
  const exact = recipes.filter((recipe) => recipe.id === wanted);
  const byGood = exact.length > 0 ? exact : produces((good) => good === wanted);
  const matches =
    byGood.length > 0 ? byGood : produces((good) => good.includes(wanted) || wanted.includes(good));
  if (matches.length !== 1)
    return aiErr(
      matches.length === 0 ? 'unknown-recipe' : 'ambiguous-recipe',
      matches.length === 0
        ? `「${firm.name}」没有配方「${wanted}」。`
        : `「${wanted}」对应 ${matches.length} 条配方，请选一条。`,
      `从下方 candidates 选一个 ID 作为 recipe_id 重试。`,
      {
        candidates: (matches.length === 0 ? recipes : matches).map((recipe) => ({
          id: recipe.id,
          name: Object.keys(recipe.outputs).join('/'),
          kind: 'recipe',
          detail: `耗料 ${Object.entries(recipe.inputs)
            .map(([good, units]) => `${good}×${units}`)
            .join('、')}`,
        })),
      },
    );
  const recipe = matches[0]!;
  if (firm.productionRecipeId === recipe.id)
    return aiOk({ alreadyMaking: true, firmId: firm.enterpriseId, recipeId: recipe.id }, [
      `「${firm.name}」的产线本来就是 ${recipe.id}。`,
    ]);
  const result = call('world.set_production_line', {
    enterpriseId: firm.enterpriseId,
    recipeId: recipe.id,
  });
  if (!result.ok) return wrapResult(result);
  if (isDelegatedManager(firm, input.actorId))
    input.hooks.onRecordDelegatedAction({
      actorId: input.actorId,
      enterpriseId: firm.enterpriseId,
      action: 'set_line',
      detail: `设置产线为 ${recipe.id}`,
      requestId: input.requestId,
    });
  const shelf = shelveFirstOutput(input, firm, Object.keys(recipe.outputs)[0]!);
  return wrapResult(
    result,
    `「${firm.name}」的产线设为 ${recipe.id}${untagged ? `，行业定为 ${recipe.industryTag}` : ''}${shelf}`,
  );
}

/** A new product with no price yet goes on the counter at the reference price, and says so. */
function shelveFirstOutput(input: ToolContext, firm: Firm, good: string): string {
  if (firm.operatingPolicy?.skus[good] !== undefined) return '';
  const port = input.manifest.townDefinition?.w1?.port?.goods.find(
    (entry) => entry.commodity === good && entry.path.referencePrice > 0,
  );
  const pool = Object.values(input.state.world.marketPools).find(
    (entry) => entry.commodity === good && getSpotPrice(entry) > 0,
  );
  const reference =
    port?.path.referencePrice ?? (pool === undefined ? undefined : getSpotPrice(pool));
  if (reference === undefined || Math.round(reference) <= 0) return '';
  const priceCents = Math.round(reference);
  const seeded = input.hooks.onSetEnterprisePolicy({
    actorId: input.actorId,
    enterpriseId: firm.enterpriseId,
    change: {
      skus: [{ commodity: good, retailPriceCents: priceCents, targetShelf: DEFAULT_KEPT_UNITS }],
    },
    requestId: `${input.requestId}:seed-sku`,
  });
  return seeded.ok
    ? `；${good} 先按参考价 ${centsToYuan(priceCents)} 元上柜，可用 set_shop_policy 改价`
    : '';
}

const settledFirst = (wagesCents: unknown): string =>
  typeof wagesCents === 'number' ? `，先结清了欠的工钱 ${centsToYuan(wagesCents)} 元` : '';

function payDividend(
  input: ToolInput<'manage_enterprise'>,
  call: AiNativeCallFn,
  firm: Firm,
): AiToolResult {
  const cents = yuanToCents(input.args.amount_yuan!)!;
  const terms = dividendTerms(input, firm, cents);
  return decideOrOffer(
    input,
    call,
    { act: 'dividend', enterpriseId: firm.enterpriseId, cents },
    terms,
    ({ wagesPaidFirstCents }) => `${terms}${settledFirst(wagesPaidFirstCents)}`,
  );
}
