/**
 * Executors of the enterprise tools: `job_employment`, `manage_enterprise` and `set_shop_policy`.
 */
import { recipesKnownTo } from '../../industry/ownRecipes';
import { refusal } from '@aivilization/sim-core';
import { getSpotPrice } from '@aivilization/economy';
import {
  activePayrollReserveCents,
  earnedPayrollArrears,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  netOpenJobSlots,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { enterpriseWorkRoom, hasActiveFormalEmployment, sitesOfFirm } from '@aivilization/world';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { publicPostDecision, recruitmentCycleNow } from '../../publicPostDecision';
import type { OpenSocietyState } from '../../types';
import {
  explained,
  dayLengthOfState,
  aiErr,
  aiOk,
  centsToYuan,
  enrichRefusal,
  refusedFor,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiCandidate,
  type AiToolErr,
  type AiToolResult,
} from '../selfHeal';
import {
  availableRecipesForFirm,
  enterpriseSlug,
  isPrivateEnterprise,
  openEnterpriseJobCandidates,
  wrapResult,
  type AiNativeCallFn,
  type ShopPolicyChange,
  type ToolContext,
  type ToolInput,
  ownEnterprisesOf,
} from './shared';

type Firm = OpenSocietyState['world']['enterprises'][string];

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
function actingFirm(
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

const ownedBy = (actorId: string) => (firm: Firm) => firm.ownerAgentId === actorId;
const runBy = (actorId: string) => (firm: Firm) => isEnterpriseOwnerOrManager(firm, actorId);

const notYours = (input: ToolContext): AiToolErr =>
  explained(refusal('enterprise-owner-only'), dayLengthOfState(input.state));

const ownerOnly = (action: string): AiToolErr =>
  aiErr(
    `delegated-manager-forbidden:${action}`,
    '店长只管日常经营（调价、补货、排产线、招工、企业买卖），这件事只有企业主本人能办。',
    '如确有需要，请联系企业主。',
  );

export function execSetShopPolicy(input: ToolInput<'set_shop_policy'>): AiToolResult {
  const { args } = input;
  const target = actingFirm(input, args.firm_id, runBy(input.actorId));
  if (!target.ok) return target.err;
  // Whether it is theirs to run comes before how to ask.
  if (!runBy(input.actorId)(target.firm)) return notYours(input);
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
  const daily = action === 'set_line' || action === 'post_job';
  const target = actingFirm(input, firmRef, (daily ? runBy : ownedBy)(input.actorId));
  if (!target.ok) return target.err;
  const { firm } = target;
  // Anybody may put money in; the rest is for whoever runs it.
  if (action !== 'fund' && !runBy(input.actorId)(firm)) return notYours(input);
  if (!daily && isDelegatedManager(firm, input.actorId)) return ownerOnly(action);
  switch (action) {
    case 'close':
      return wrapResult(
        call('world.close_enterprise', { enterpriseId: firm.enterpriseId }),
        `关闭企业「${firm.name}」`,
      );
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
    case 'post_job':
      return postJob(input, call, firm);
    case 'layoff': {
      const employee = resolveResident(input.state, input.args.employee_id!, {
        manifest: input.manifest,
      });
      if (!employee.ok) return employee.err;
      return wrapResult(
        call('world.layoff_employee', {
          enterpriseId: firm.enterpriseId,
          employeeAgentId: employee.id,
        }),
        `辞退 ${employee.name}`,
      );
    }
    case 'fund':
      return wrapResult(
        call('world.fund_enterprise', {
          enterpriseId: firm.enterpriseId,
          amount: input.args.amount_yuan,
        }),
        `向「${firm.name}」注资 ${input.args.amount_yuan} 元`,
      );
    case 'dividend':
      return payDividend(input, call, firm);
  }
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
      ...(input.policies.firmRecipes ?? []).flatMap((recipe) =>
        recipe.industryTag === undefined ? [] : [recipe.industryTag],
      ),
    ]),
  ].sort((a, b) => a.localeCompare(b, 'en'));

function foundFirm(input: ToolInput<'manage_enterprise'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const name = args.firm_name!;
  const capital = args.amount_yuan!;
  const minimumYuan = centsToYuan(input.policies.enterprise?.minimumInitialCapital ?? 10_000);
  if (capital < minimumYuan)
    return aiErr(
      'initial-capital-too-low',
      `注册资金 ${capital} 元不够，本镇开办企业至少要 ${minimumYuan} 元。`,
      (input.state.world.agents[input.actorId]?.balance ?? 0) >= minimumYuan * 100
        ? `例如 manage_enterprise(action="found", firm_name="${name}", amount_yuan=${Math.ceil(minimumYuan)})。`
        : '你手上的钱还不够，攒够了再来。',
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
  const rent = input.policies.shopfronts?.find((one) => one.placeId === placeId)?.rentPerPeriod;
  const result = call('world.found_enterprise', {
    enterpriseId: enterpriseSlug(name, input.actorId, input.requestId),
    name,
    occupationName: args.occupation_name ?? `${name}经营`,
    initialCapital: capital,
    ...(placeId === undefined ? {} : { placeId }),
    ...(tag === undefined ? {} : { industryTag: tag }),
  });
  return wrapResult(
    result,
    `已创办「${name}」：注册资金 ${capital} 元，行业 ${tag ?? '待定（用 set_line 选配方来定）'}，${
      placeId === undefined
        ? '没有铺面（在集市卖货、在家做工；想要铺面用 manage_enterprise(action="move", place_id="<地点ID>")）'
        : `地点 ${placeNameOf(input.state, placeId)}（${placeId}）${rent === undefined ? '' : `，向镇上租的，每月 ${centsToYuan(rent)} 元，已付第一个月`}`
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
        ? `它在盖楼：人到工地上工就是在盖，work_shift(action="start", firm_id="${firm.enterpriseId}")。`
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
      skus: [{ commodity: good, retailPriceCents: priceCents, targetShelf: 20, targetStock: 0 }],
    },
    requestId: `${input.requestId}:seed-sku`,
  });
  return seeded.ok
    ? `；${good} 先按参考价 ${centsToYuan(priceCents)} 元上柜，可用 set_shop_policy 改价`
    : '';
}

function postJob(
  input: ToolInput<'manage_enterprise'>,
  call: AiNativeCallFn,
  firm: Firm,
): AiToolResult {
  const vacancies = input.args.open_slots!;
  const posted = firm.jobPosting?.wageOffer ?? 0;
  const wage = input.args.daily_wage_yuan ?? (posted > 0 ? centsToYuan(posted) : undefined);
  if (wage === undefined)
    return aiErr(
      'missing-argument',
      '第一次招聘要给出日薪 daily_wage_yuan。',
      `例如 manage_enterprise(action="post_job", firm_id="${firm.enterpriseId}", open_slots=${Math.max(1, vacancies)}, daily_wage_yuan=168)。`,
    );
  const job = input.args.occupation_name ?? firm.jobPosting?.occupationName;
  const staff = firm.employeeAgentIds.length;
  // The posting records the head count hired up to; a resident says how many more they want.
  const holds = enterpriseWorkRoom(input.state.world, firm) ?? Infinity;
  const headcount = vacancies === 0 ? 0 : Math.min(holds, staff + vacancies);
  if (vacancies > 0 && headcount <= staff)
    return aiErr(
      'workplace-too-small',
      `「${firm.name}」的地方最多装得下 ${holds} 个人做工，已经有 ${staff} 人了。`,
      '换个大些的地方：盖楼，或租空铺（query_table(topic="property")），再用 manage_enterprise(action="move", place_id="<地点ID>") 搬过去。',
    );
  const result = call('world.post_job', {
    enterpriseId: firm.enterpriseId,
    openSlots: headcount,
    wageOffer: wage,
    ...(job === undefined ? {} : { occupationName: job }),
  });
  const open = Math.max(0, headcount - staff);
  const summary =
    headcount === 0
      ? '停止招聘'
      : `招聘${job === undefined ? '' : `「${job}」`} ${open} 人，日薪 ${wage} 元（现有 ${staff} 人${open < vacancies ? `；地方最多装得下 ${holds} 人，所以没有招满 ${vacancies} 人` : ''}）`;
  if (result.ok && isDelegatedManager(firm, input.actorId))
    input.hooks.onRecordDelegatedAction({
      actorId: input.actorId,
      enterpriseId: firm.enterpriseId,
      action: 'post_job',
      detail: summary,
      requestId: input.requestId,
    });
  return wrapResult(result, summary);
}

function payDividend(
  input: ToolInput<'manage_enterprise'>,
  call: AiNativeCallFn,
  firm: Firm,
): AiToolResult {
  const amountYuan = input.args.amount_yuan!;
  const requestedDividendCents = yuanToCents(amountYuan) ?? Math.round(amountYuan * 100);
  let settledWagesNote = '';
  if (firm.earnedPayroll !== undefined) {
    const arrearsCents = earnedPayrollArrears(firm.earnedPayroll);
    const reserveCents = activePayrollReserveCents(firm);
    if (arrearsCents > 0) {
      const unpaidClaims = Object.values(firm.earnedPayroll.claims)
        .filter((c) => unpaidEarnedCents(c) > 0)
        .sort((a, b) => a.actorId.localeCompare(b.actorId, 'en') || a.id.localeCompare(b.id, 'en'));
      const detailParts = unpaidClaims.map(
        (c) =>
          `${residentNameOf(input.state, c.actorId, input.manifest)}（${c.actorId}）${centsToYuan(unpaidEarnedCents(c))}元`,
      );
      const detailText =
        detailParts.length > 0 ? detailParts.join('、') : `${centsToYuan(arrearsCents)}元`;
      const canAutoSettle =
        firm.ownerAgentId === input.actorId &&
        firm.balance >= arrearsCents + reserveCents + requestedDividendCents;
      if (canAutoSettle) {
        const settled = input.hooks.onSettleEarnedWagesForDividend({
          actorId: input.actorId,
          enterpriseId: firm.enterpriseId,
          requestedDividendCents,
          requestId: input.requestId,
        });
        if (settled.ok && settled.settledCents > 0) {
          settledWagesNote = `已自动先结清员工当期已赚工资 ${centsToYuan(settled.settledCents)} 元（${settled.paidCount} 笔），再`;
        } else if (!settled.ok) {
          return aiErr(
            'pay-earned-wages-first',
            `分红前需先结清员工已赚工资 ${centsToYuan(arrearsCents)} 元（${detailText}），自动结薪没有办成。`,
            `请核对企业现金（${centsToYuan(firm.balance)} 元）与欠薪明细（query_table(topic="business", scope="mine")）后重试。`,
          );
        }
      } else {
        const maxAfterPay = Math.max(0, firm.balance - arrearsCents - reserveCents);
        return aiErr(
          'pay-earned-wages-first',
          `企业当前有未结清已赚工资 ${centsToYuan(arrearsCents)} 元（${detailText}）${reserveCents > 0 ? `，另有在岗班次预留工资 ${centsToYuan(reserveCents)} 元` : ''}；当前现金 ${centsToYuan(firm.balance)} 元，结清后最大可分红约 ${centsToYuan(maxAfterPay)} 元。`,
          maxAfterPay > 0
            ? `请将分红金额调整为不超过 ${centsToYuan(maxAfterPay)} 元后重试。`
            : '企业现金不足以同时结清员工工资并分红，请先通过经营回款或注资补充现金。',
        );
      }
    }
  }
  const divRes = call('world.pay_dividend', {
    enterpriseId: firm.enterpriseId,
    amount: amountYuan,
  });
  const cut = refusedFor(divRes, 'dividend-cuts-payroll');
  if (cut !== undefined) {
    const { reserveCents, cashCents } = cut;
    const maxDivYuan = centsToYuan(Math.max(0, cashCents - reserveCents));
    return enrichRefusal(divRes, {
      message: `分红金额（${amountYuan} 元）需保留在岗员工当前班次预留工资 ${centsToYuan(reserveCents)} 元；企业账上现金 ${centsToYuan(cashCents)} 元，当前最大可分红 ${maxDivYuan} 元。`,
      nextHint: `把 amount_yuan 降到 ${maxDivYuan} 元以内再试： manage_enterprise(action="dividend", firm_id="${firm.enterpriseId}", amount_yuan=${Math.floor(maxDivYuan)})`,
    });
  }
  return wrapResult(divRes, `${settledWagesNote}分红 ${amountYuan} 元`);
}

export function execJobEmployment(
  input: ToolInput<'job_employment'>,
  call: AiNativeCallFn,
): AiToolResult {
  switch (input.args.action) {
    case 'apply':
      return applyForJob(input, call);
    case 'leave':
      return leaveJob(input, call);
    case 'claim_wage':
      return claimWage(input, call);
  }
}

function applyForJob(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const { firm_id: firmRef, public_post: post } = input.args;
  if ((firmRef === undefined) === (post === undefined))
    return aiErr(
      'missing-argument',
      '应聘企业填 firm_id，应聘公职填 public_post，只填其中一个。',
      '先调用 query_table(topic="jobs") 查看在招岗位。',
    );
  if (post !== undefined) {
    const decision = publicPostDecision(
      input.state.world,
      recruitmentCycleNow(input.state.world),
      input.policies.calendar?.dayLengthMs,
    );
    return wrapResult(
      call('world.apply_job', { occupationName: post }),
      `申请了公职「${post}」${decision === undefined ? '' : `，${decision.at} 出结果：${decision.how}`}`,
    );
  }
  const match = resolveEnterprise(input.state, firmRef!);
  if (!match.ok) return match.err;
  const firm = input.state.world.enterprises[match.id]!;
  if (!isPrivateEnterprise(input.state, firm.enterpriseId))
    return wrapResult(
      call('world.apply_job', { occupationName: firm.occupationName }),
      `应聘「${firm.name}」`,
    );
  const job = input.state.world.agents[input.actorId]?.job;
  if (
    job !== null &&
    job !== undefined &&
    hasActiveFormalEmployment(input.state.world, input.actorId)
  )
    return aiErr(
      'already-employed',
      `你现在有工作「${job}」，同时只能有一份正式工作。`,
      '想换工作就先调用 job_employment(action="leave") 离职。',
    );
  const unfit = minorRefusal(input, firm);
  if (unfit !== undefined) return unfit;
  const result = call('world.join_enterprise', { enterpriseId: firm.enterpriseId });
  if (refusedFor(result, 'enterprise job posting has no open slots') !== undefined) {
    const candidates = openEnterpriseJobCandidates(input.state, input.actorId);
    return enrichRefusal(result, {
      message: `「${firm.name}」现在不缺人（空缺 ${netOpenJobSlots(firm)}）。`,
      nextHint:
        candidates.length > 0
          ? '下方是还在招人的企业。'
          : '眼下没有企业在招人；公职、跑腿零工和外地岗位见 query_table(topic="jobs")。',
      candidates,
    });
  }
  return wrapResult(result, `加入「${firm.name}」`);
}

/** Why a minor cannot take this job, if so. */
function minorRefusal(input: ToolContext, firm: Firm): AiToolErr | undefined {
  const capacity = legalCapacityOf(input.state, input.actorId);
  if (capacity === 'none' || capacity === 'everyday')
    return aiErr(
      'no-legal-capacity',
      '你还没到法定务工年龄，不能正式上班。',
      '可以去上学；学校见 query_table(topic="places")。',
    );
  const terms = input.state.childhood?.work;
  const age = ageDaysOf(input.state, input.actorId);
  if (
    capacity !== 'everyday-and-work' ||
    terms === undefined ||
    age === undefined ||
    age >= terms.lightWorkUntilAgeDays ||
    !terms.heavyOccupations.includes(firm.occupationName)
  )
    return undefined;
  const candidates = openEnterpriseJobCandidates(input.state, input.actorId);
  return aiErr(
    'light-work-only',
    `未成年人每天最多做 ${terms.lightWorkMaxHoursPerDay} 小时轻活，不能做「${firm.occupationName}」（禁做：${terms.heavyOccupations.join('、')}）。`,
    candidates.length > 0
      ? '下方是你能做的岗位。'
      : '眼下没有合适的企业岗位；跑腿配送零工见 query_table(topic="jobs")。',
    { candidates },
  );
}

function leaveJob(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const { world } = input.state;
  if (input.args.firm_id !== undefined) {
    const match = resolveEnterprise(input.state, input.args.firm_id);
    if (!match.ok) return match.err;
    return wrapResult(
      call('world.leave_enterprise', { enterpriseId: match.id }),
      `离开「${match.name}」`,
    );
  }
  const firms = Object.values(world.enterprises).filter((firm) => firm.status === 'active');
  const employer = firms.find((firm) => firm.employeeAgentIds.some((id) => id === input.actorId));
  if (employer !== undefined)
    return wrapResult(
      call('world.leave_enterprise', { enterpriseId: employer.enterpriseId }),
      `从「${employer.name}」离职`,
    );
  // A founder may still carry the title of a firm that never employed them: hand that back.
  const job = world.agents[input.actorId]?.job;
  const owned = ownEnterprisesOf(input.state, input.actorId)[0];
  if (job != null && owned !== undefined && !hasActiveFormalEmployment(world, input.actorId))
    return wrapResult(
      call('world.leave_enterprise', { enterpriseId: owned.enterpriseId }),
      `不再挂「${job}」的名`,
    );
  return wrapResult(call('world.leave_public_job', {}), '辞去公职');
}

function claimWage(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const named =
    input.args.firm_id === undefined
      ? undefined
      : resolveEnterprise(input.state, input.args.firm_id);
  if (named !== undefined && !named.ok) return named.err;
  const firms = Object.values(input.state.world.enterprises).filter(
    (firm) => named === undefined || firm.enterpriseId === named.id,
  );
  const claims = firms
    .flatMap((firm) => Object.values(firm.earnedPayroll?.claims ?? {}))
    .filter((claim) => claim.actorId === input.actorId && unpaidEarnedCents(claim) > 0)
    .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id, 'en'));
  const oldest = claims[0];
  if (oldest === undefined)
    return aiErr(
      'no-unpaid-wage-claim',
      '没有欠你的工资。',
      '刚下班的话，工资会在结算后到账；明细见 query_table(topic="ledger", scope="mine")。',
    );
  return wrapResult(
    call('world.claim_wage', { id: oldest.id, expectedRevision: oldest.revision }),
    `领取欠薪 ${centsToYuan(unpaidEarnedCents(oldest))} 元${claims.length > 1 ? `（还有 ${claims.length - 1} 笔，可继续领）` : ''}`,
  );
}
