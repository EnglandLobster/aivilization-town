/**
 * Executor for `ai.business` (including Circuit A declarative operating policy hook).
 */
import { getSpotPrice } from '@aivilization/economy';
import {
  activePayrollReserveCents,
  earnedPayrollArrears,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  netOpenJobSlots,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { hasActiveFormalEmployment } from '@aivilization/world';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourse/legalCapacity';
import {
  aiErr,
  aiOk,
  centsToYuan,
  enrichRefusal,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from '../selfHeal';
import { execLive } from './live';
import {
  availableRecipesForFirm,
  enterpriseSlug,
  isPrivateEnterprise,
  num,
  obj,
  openEnterpriseJobCandidates,
  ownedEnterprisesOf,
  ownEnterprisesOf,
  str,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

export function execBusiness(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const firmRaw = str(input.args, 'firmId');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const quantity = num(input.args, 'quantity');
  const rawPolicy = obj(input.args, 'policy');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 business.act 参数。',
      '例如 set_shop_policy(firm_id="<企业ID>", auto_restock=true)。',
    );
  }

  if (act === 'found') {
    const name = firmRaw ?? target;
    if (name === undefined) {
      return aiErr(
        'missing-firm-name',
        '新设企业需要提供企业名称（firmId）。',
        '例如 manage_enterprise(action="found", firm_id="老李早点铺", amount_yuan=2000, open_slots=2, place_id="餐饮")。',
      );
    }
    const minCapitalCents = input.policies.enterprise?.minimumInitialCapital ?? 10_000;
    const minCapitalYuan = centsToYuan(minCapitalCents);
    if (amountYuan === undefined || !Number.isFinite(amountYuan) || amountYuan <= 0) {
      return aiErr(
        'invalid-amount',
        `新设企业需要通过 amountYuan 提供大于 0 的注册资金（单位：元；本镇最低注册资本 ${minCapitalYuan} 元）。`,
        `例如 manage_enterprise(action="found", firm_id="${name}", amount_yuan=${Math.max(1000, Math.ceil(minCapitalYuan))}, open_slots=${Math.max(1, Math.round(quantity ?? 2))}${note === undefined ? '' : `, place_id="${note}"`})。`,
      );
    }
    const extraPlaceRaw = str(input.args, 'place') ?? str(input.args, 'placeId');
    const explicitPlaceMatch =
      extraPlaceRaw === undefined ? undefined : resolvePlace(input.state, extraPlaceRaw);
    const notePlaceMatch = note === undefined ? undefined : resolvePlace(input.state, note);
    const targetPlaceMatch = target === undefined ? undefined : resolvePlace(input.state, target);
    const actor = input.state.world.agents[input.actorId];
    const actorInTransit = input.state.world.transitByAgent?.[input.actorId] !== undefined;
    const isFreeWorkplaceAtActor = (candidateId: string | undefined): boolean => {
      if (candidateId === undefined || actorInTransit) return false;
      const loc = input.state.world.locations[candidateId];
      if (loc === undefined || !loc.activityAffinities.includes('work')) return false;
      if (actor?.locationId !== candidateId) return false;
      return !Object.values(input.state.world.enterprises).some(
        (e) => e.status !== 'closed' && e.placeId === candidateId,
      );
    };
    const explicitPlaceId = explicitPlaceMatch?.ok === true ? explicitPlaceMatch.id : extraPlaceRaw;
    const candidateAutoPlaceId =
      (notePlaceMatch?.ok === true ? notePlaceMatch.id : undefined) ??
      (targetPlaceMatch?.ok === true ? targetPlaceMatch.id : undefined) ??
      actor?.locationId ??
      undefined;
    const resolvedPlaceId =
      explicitPlaceId !== undefined
        ? explicitPlaceId
        : isFreeWorkplaceAtActor(candidateAutoPlaceId)
          ? candidateAutoPlaceId
          : undefined;
    const placeSkippedNote =
      explicitPlaceId === undefined && resolvedPlaceId === undefined
        ? `当前所在 ${placeNameOf(input.state, actor?.locationId ?? undefined)} 不是空闲独立经营场地（已先行建厂、未强占共享住宅/他人店铺）；`
        : '';

    const recipes = input.policies.firmRecipes ?? [];
    const knownTags = new Set(recipes.map((r) => r.industryTag));
    knownTags.add('retail');
    knownTags.add('catering');
    knownTags.add('logistics');
    knownTags.add('service');
    const policyObj = rawPolicy;
    const policyStr = typeof input.args.policy === 'string' ? input.args.policy.trim() : undefined;
    const explicitIndustryRaw =
      str(input.args, 'industryTag') ??
      (policyObj !== undefined && typeof policyObj.industryTag === 'string'
        ? policyObj.industryTag.trim()
        : undefined) ??
      (policyStr !== undefined && policyStr !== '' ? policyStr : undefined);
    const matchTagFromText = (text: string | undefined): string | undefined => {
      if (text === undefined || text === '') return undefined;
      if (knownTags.has(text)) return text;
      const byRecipe = recipes.find((r) => r.id === text);
      if (byRecipe !== undefined) return byRecipe.industryTag;
      for (const tag of knownTags) {
        if (text.includes(tag)) return tag;
      }
      const byOutput = recipes.find((r) =>
        Object.keys(r.outputs).some((out) => out === text || text.includes(out)),
      );
      if (byOutput !== undefined) return byOutput.industryTag;
      if (/(豆腐|磨坊|挂面|面条|粮油|榨油|食品|糕点|馒头|包子|面粉|大米|食品加工)/u.test(text)) {
        return knownTags.has('food-processing') ? 'food-processing' : undefined;
      }
      if (/(成衣|服装|纺织|裁缝|布料)/u.test(text)) {
        return knownTags.has('textiles')
          ? 'textiles'
          : knownTags.has('garment')
            ? 'garment'
            : undefined;
      }
      if (/(木工|家具|木作)/u.test(text)) {
        return knownTags.has('woodwork')
          ? 'woodwork'
          : knownTags.has('carpentry')
            ? 'carpentry'
            : undefined;
      }
      if (/(五金|铁匠|锻|铸)/u.test(text)) {
        return knownTags.has('hardware')
          ? 'hardware'
          : knownTags.has('metalwork')
            ? 'metalwork'
            : undefined;
      }
      if (/(餐饮|面馆|饭店|食堂|酒楼|早点|小吃|茶馆)/u.test(text)) {
        return knownTags.has('catering') ? 'catering' : undefined;
      }
      if (/(超市|商店|百货|杂货|零售)/u.test(text)) {
        return knownTags.has('retail') ? 'retail' : undefined;
      }
      if (/(货运|运输|物流)/u.test(text)) {
        return knownTags.has('logistics') ? 'logistics' : undefined;
      }
      return undefined;
    };
    const resolvedIndustryTag =
      matchTagFromText(explicitIndustryRaw) ??
      matchTagFromText(str(input.args, 'recipeId')) ??
      matchTagFromText(note) ??
      matchTagFromText(target) ??
      matchTagFromText(name);

    const foundRes = call('world.found_enterprise', {
      enterpriseId: enterpriseSlug(name, input.actorId, input.requestId),
      name,
      occupationName: note ?? `${name}经营`,
      initialCapital: amountYuan,
      maxEmployees: Math.max(1, Math.round(quantity ?? 4)),
      ...(resolvedPlaceId === undefined ? {} : { placeId: resolvedPlaceId }),
      ...(resolvedIndustryTag === undefined ? {} : { industryTag: resolvedIndustryTag }),
    });
    if (!foundRes.ok && String(foundRes.error ?? '').includes('initial capital must be between')) {
      return enrichRefusal(
        'business',
        foundRes.error ?? 'initial-capital-out-of-range',
        foundRes.data,
        {
          nextHint: `注册资本 amountYuan 至少需 ${minCapitalYuan} 元；请调整 amountYuan 后重试 manage_enterprise(action="found", firm_id="${name}", amount_yuan=${Math.max(1000, Math.ceil(minCapitalYuan))}, ...)。`,
        },
      );
    }
    const industryNote =
      resolvedIndustryTag !== undefined
        ? `行业=${resolvedIndustryTag}`
        : '行业待定（可直接调 manage_enterprise(action="set_line", firm_id="<ID>", recipe_id="<配方ID>") 绑定行业与产线）';
    return wrapResult(
      'business',
      foundRes,
      `已创办「${name}」（注册资本 ${amountYuan} 元，${industryNote}${resolvedPlaceId === undefined ? '' : `，地点=${resolvedPlaceId}`}）${placeSkippedNote}`,
    );
  }

  let firmId: string | undefined;
  const firmCandidate = firmRaw ?? (act === 'apply_job' ? target : undefined);
  if (firmCandidate !== undefined) {
    const resolved = resolveEnterprise(input.state, firmCandidate);
    if (resolved.ok) {
      firmId = resolved.id;
    } else if (firmRaw !== undefined) {
      return resolved.err;
    }
  }
  if (
    firmId === undefined &&
    (act === 'set_policy' ||
      act === 'set_line' ||
      act === 'post_job' ||
      act === 'layoff' ||
      act === 'close' ||
      act === 'fund' ||
      act === 'dividend')
  ) {
    const owned = ownedEnterprisesOf(input.state, input.actorId);
    if (owned.length === 1) {
      firmId = owned[0]!.enterpriseId;
    } else if (
      owned.length === 0 &&
      (act === 'set_policy' || act === 'set_line' || act === 'post_job')
    ) {
      const managed = Object.values(input.state.world.enterprises)
        .filter((e) => e.status === 'active' && isEnterpriseOwnerOrManager(e, input.actorId))
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      if (managed.length === 1) firmId = managed[0]!.enterpriseId;
    }
  }

  const firm = firmId === undefined ? undefined : input.state.world.enterprises[firmId];
  const actingAsDelegatedManager = firm !== undefined && isDelegatedManager(firm, input.actorId);

  switch (act) {
    case 'set_policy': {
      if (firmId === undefined || rawPolicy === undefined) {
        return aiErr(
          'missing-policy-args',
          'set_policy 需要 firmId 与 policy 对象。',
          '例如 set_shop_policy(firm_id="<企业ID>", auto_restock=true, prefer_local=true, cash_reserve_yuan=500, skus={"大米":{retail_price_yuan:6.5, target_shelf:20, target_stock:40, max_buy_price_yuan:5.8}})。',
        );
      }
      const policyPlaceRaw =
        str(input.args, 'place') ??
        str(input.args, 'placeId') ??
        (typeof rawPolicy.placeId === 'string' && rawPolicy.placeId.trim() !== ''
          ? rawPolicy.placeId.trim()
          : undefined) ??
        target;
      const policyPlaceMatch =
        policyPlaceRaw === undefined ? undefined : resolvePlace(input.state, policyPlaceRaw);
      const resolvedPolicyPlaceId =
        policyPlaceMatch?.ok === true
          ? policyPlaceMatch.id
          : str(input.args, 'place') !== undefined ||
              str(input.args, 'placeId') !== undefined ||
              (typeof rawPolicy.placeId === 'string' && rawPolicy.placeId.trim() !== '')
            ? policyPlaceRaw
            : undefined;
      if (input.hooks?.onSetEnterprisePolicy !== undefined) {
        return input.hooks.onSetEnterprisePolicy({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          rawPolicy,
          ...(resolvedPolicyPlaceId === undefined ? {} : { placeId: resolvedPolicyPlaceId }),
          requestId: input.requestId,
        });
      }
      return aiErr(
        'enterprise-policy-unavailable',
        '当前运行时未接入企业声明式补货策略处理器。',
        '可先通过 market_sell(action="list", ...) 或 query_table(topic="business", scope="mine") 查看当前货架与库存。',
      );
    }
    case 'close':
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '关闭企业需要指定 firmId。',
          '先调用 query_table(topic="business", scope="mine") 查看名下企业。',
        );
      }
      if (actingAsDelegatedManager) {
        return aiErr(
          'delegated-manager-forbidden:close',
          '店长/管事仅拥有日常经营权（调价、补货策略、排产线、招工、企业买卖），无权注销或关闭企业。',
          '如需关店停业，请联系企业主本人处理。',
        );
      }
      return wrapResult('business', call('world.close_enterprise', { enterpriseId: firmId }));
    case 'set_line': {
      if (firmId === undefined || target === undefined) {
        return aiErr(
          'missing-line-args',
          '设置产线需要 firmId 与 target（配方 ID）。',
          '先调用 query_table(topic="business", scope="mine") 查看企业所属行业与 availableRecipes。',
        );
      }
      const isUntaggedStartup =
        firm !== undefined && (firm.industryTag === undefined || firm.industryTag === '');
      const firmRecipes = isUntaggedStartup
        ? [...(input.policies.firmRecipes ?? [])].sort((a, b) => a.id.localeCompare(b.id, 'en'))
        : availableRecipesForFirm(input.policies, firm?.industryTag);
      if (firmRecipes.length === 0) {
        return aiErr(
          'no-recipe-for-industry',
          `企业「${firm?.name ?? firmId}」（行业：${firm?.industryTag ?? '未知'}）在当前镇规则下没有可配置的配方产线。`,
          firm?.industryTag === 'retail'
            ? `零售店无需 set_line；请改用 set_shop_policy(firm_id="${firmId}", auto_restock=true, skus={...}) 或 market_sell(action="list", ...)。`
            : '服务类企业无需 set_line；请通过服务约定 propose_agreement(template="service-order", ...) 或柜台售卖经营。',
        );
      }
      const exact = firmRecipes.find((r) => r.id === target);
      const outputMatches =
        exact !== undefined
          ? [exact]
          : firmRecipes.filter((r) => Object.keys(r.outputs).some((out) => out === target));
      const partialMatches =
        outputMatches.length > 0
          ? outputMatches
          : firmRecipes.filter((r) =>
              Object.keys(r.outputs).some((out) => out.includes(target) || target.includes(out)),
            );
      const recipeCandidates = firmRecipes.map((r) => ({
        id: r.id,
        name: Object.keys(r.outputs).join('/'),
        kind: 'recipe',
        detail: `耗料 ${Object.entries(r.inputs)
          .map(([k, v]) => `${k}×${v}`)
          .join('、')}`,
      }));
      if (exact === undefined && partialMatches.length > 1) {
        return aiErr(
          'ambiguous-recipe',
          `「${target}」对应多条合法配方，请指定唯一 recipeId。`,
          `使用下方 candidates 中的 id 调用 manage_enterprise(action="set_line", firm_id="${firmId}", recipe_id="<recipeId>")。`,
          {
            candidates: partialMatches.map((r) => ({
              id: r.id,
              name: Object.keys(r.outputs).join('/'),
              kind: 'recipe',
              detail: `耗料 ${Object.entries(r.inputs)
                .map(([k, v]) => `${k}×${v}`)
                .join('、')}`,
            })),
          },
        );
      }
      const resolvedRecipe = exact ?? (partialMatches.length === 1 ? partialMatches[0] : undefined);
      if (resolvedRecipe === undefined) {
        return aiErr(
          `unknown-recipe:${target}`,
          `「${target}」不是企业「${firm?.name ?? firmId}」的合法配方。`,
          `请从下方 candidates 中选择合法 recipeId 传入 manage_enterprise(action="set_line", firm_id="${firmId}", recipe_id="<recipeId>")。`,
          { candidates: recipeCandidates },
        );
      }
      if (firm?.productionRecipeId === resolvedRecipe.id) {
        return aiOk(
          'business',
          { alreadyMaking: true, enterpriseId: firmId, recipeId: resolvedRecipe.id },
          [`企业产线已设置为 ${resolvedRecipe.id}，无需重复设置。`],
        );
      }
      const linePlaceRaw = str(input.args, 'place') ?? str(input.args, 'placeId');
      const linePlaceMatch =
        linePlaceRaw === undefined ? undefined : resolvePlace(input.state, linePlaceRaw);
      const resolvedLinePlaceId = linePlaceMatch?.ok === true ? linePlaceMatch.id : linePlaceRaw;
      const lineRes = call('world.set_production_line', {
        enterpriseId: firmId,
        recipeId: resolvedRecipe.id,
        ...(resolvedLinePlaceId === undefined ? {} : { placeId: resolvedLinePlaceId }),
      });
      if (lineRes.ok && actingAsDelegatedManager) {
        input.hooks?.onRecordDelegatedAction?.({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          action: 'set_line',
          detail: `设置产线为 ${resolvedRecipe.id}`,
          requestId: input.requestId,
        });
      }
      let seededSkuNote = '';
      if (lineRes.ok && input.hooks?.onSetEnterprisePolicy !== undefined) {
        const primaryOutput = Object.keys(resolvedRecipe.outputs)[0];
        const currentFirm = input.state.world.enterprises[firmId];
        const existingPolicy = currentFirm?.operatingPolicy;
        if (primaryOutput !== undefined && existingPolicy?.skus[primaryOutput] === undefined) {
          const pool = Object.values(input.state.world.marketPools).find(
            (p) => p.commodity === primaryOutput && getSpotPrice(p) > 0,
          );
          const portGood = input.manifest.townDefinition?.w1?.port?.goods.find(
            (g) => g.commodity === primaryOutput && g.path.referencePrice > 0,
          );
          const refPriceCents =
            portGood !== undefined
              ? Math.round(portGood.path.referencePrice)
              : pool !== undefined
                ? Math.round(getSpotPrice(pool))
                : undefined;
          if (refPriceCents !== undefined && refPriceCents > 0) {
            const existingSkus: Record<string, Record<string, unknown>> = {};
            for (const [k, v] of Object.entries(existingPolicy?.skus ?? {})) {
              existingSkus[k] = {
                ...(v.retailPriceCents === undefined
                  ? {}
                  : { retailPriceYuan: centsToYuan(v.retailPriceCents) }),
                ...(v.targetShelf === undefined ? {} : { targetShelf: v.targetShelf }),
                ...(v.targetStock === undefined ? {} : { targetStock: v.targetStock }),
                ...(v.maxBuyPriceCents === undefined
                  ? {}
                  : { maxBuyPriceYuan: centsToYuan(v.maxBuyPriceCents) }),
              };
            }
            const refPriceYuan = centsToYuan(refPriceCents);
            const seeded = input.hooks.onSetEnterprisePolicy({
              state: input.state,
              actorId: input.actorId,
              enterpriseId: firmId,
              rawPolicy: {
                autoRestock: existingPolicy?.autoRestock ?? true,
                preferLocal: existingPolicy?.preferLocal ?? true,
                cashReserveYuan: centsToYuan(existingPolicy?.cashReserveCents ?? 0),
                ...(existingPolicy?.managerIds === undefined
                  ? {}
                  : { managerIds: [...existingPolicy.managerIds] }),
                ...(existingPolicy?.pieceBonusBps === undefined
                  ? {}
                  : { pieceBonusBps: existingPolicy.pieceBonusBps }),
                ...(existingPolicy?.pieceBonusPerBatchCents === undefined
                  ? {}
                  : {
                      pieceBonusPerBatchYuan: centsToYuan(existingPolicy.pieceBonusPerBatchCents),
                    }),
                skus: {
                  ...existingSkus,
                  [primaryOutput]: {
                    retailPriceYuan: refPriceYuan,
                    targetShelf: 20,
                    targetStock: 0,
                  },
                },
              },
              requestId: `${input.requestId}:seed-sku`,
            });
            if (seeded.ok) {
              seededSkuNote = `，并已按参考价 ${refPriceYuan} 元默认播种「${primaryOutput}」SKU（可随时用 set_policy 调整）`;
            }
          }
        }
      }
      return wrapResult(
        'business',
        lineRes,
        (isUntaggedStartup
          ? `已绑定行业 ${resolvedRecipe.industryTag} 并将产线设为 ${resolvedRecipe.id}`
          : `已将产线设为 ${resolvedRecipe.id}`) + seededSkuNote,
      );
    }
    case 'post_job': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '发布招聘需要指定 firmId。',
          '先调用 query_table(topic="business", scope="mine") 查看名下企业。',
        );
      }
      const wageOffer =
        amountYuan ??
        (firm?.jobPosting?.wageOffer !== undefined && firm.jobPosting.wageOffer > 0
          ? centsToYuan(firm.jobPosting.wageOffer)
          : undefined);
      if (wageOffer === undefined || wageOffer <= 0) {
        return aiErr(
          'missing-wage-offer',
          '发布招聘需要提供日薪 amountYuan（大于 0，单位：元）。',
          `例如 manage_enterprise(action="post_job", firm_id="${firmId}", open_slots=${Math.max(1, Math.round(quantity ?? 1))}, amount_yuan=168)。`,
        );
      }
      const requestedVacancies = Math.max(0, Math.round(quantity ?? 1));
      const currentEmployees = firm?.employeeAgentIds.length ?? 0;
      const maxEmployees = firm?.maxEmployees ?? requestedVacancies;
      // Domain stores `jobPosting.openSlots` as the total target headcount cap, while residents
      // pass `quantity` as the number of new vacancies they want to open (0 closes posting).
      const targetHeadcountCap =
        requestedVacancies === 0
          ? 0
          : Math.min(maxEmployees, currentEmployees + requestedVacancies);
      const postRes = call('world.post_job', {
        enterpriseId: firmId,
        openSlots: targetHeadcountCap,
        wageOffer,
      });
      const actualVacancies =
        targetHeadcountCap === 0 ? 0 : Math.max(0, targetHeadcountCap - currentEmployees);
      if (postRes.ok && actingAsDelegatedManager) {
        input.hooks?.onRecordDelegatedAction?.({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          action: 'post_job',
          detail: `发布招聘：空缺 ${actualVacancies} 人 / 编制上限 ${targetHeadcountCap} 人（${wageOffer} 元/天）`,
          requestId: input.requestId,
        });
      }
      const clampedNote =
        requestedVacancies > 0 && actualVacancies < requestedVacancies
          ? `（已按企业编制上限 ${maxEmployees} 人封顶，现有员工 ${currentEmployees} 人）`
          : '';
      return wrapResult(
        'business',
        postRes,
        targetHeadcountCap === 0
          ? `已关闭招聘岗位（剩余空缺 0）`
          : `发布招聘：新增空缺 ${actualVacancies} 人（现有 ${currentEmployees} / 目标上限 ${targetHeadcountCap}，${wageOffer} 元/天）${clampedNote}`,
      );
    }
    case 'layoff': {
      if (firmId === undefined || target === undefined) {
        return aiErr(
          'missing-layoff-args',
          '解雇员工需要 firmId 与 target（员工 ID）。',
          '先调用 query_table(topic="business", scope="mine") 查看员工名单。',
        );
      }
      const emp = resolveResident(input.state, target, { manifest: input.manifest });
      return wrapResult(
        'business',
        call('world.layoff_employee', {
          enterpriseId: firmId,
          employeeAgentId: emp.ok ? emp.id : target,
        }),
      );
    }
    case 'apply_job': {
      if (firmId !== undefined && isPrivateEnterprise(input.state, firmId)) {
        const myAgent = input.state.world.agents[input.actorId];
        if (
          myAgent?.job !== null &&
          myAgent?.job !== undefined &&
          hasActiveFormalEmployment(input.state.world, input.actorId)
        ) {
          return aiErr(
            `agent already has job ${myAgent.job}`,
            `你当前已有工作「${myAgent.job}」，如需换岗请先调用 job_employment(action="leave") 离职。`,
            '先调用 job_employment(action="leave") 离职，再重新申请该岗位。',
          );
        }
        const targetFirm = input.state.world.enterprises[firmId];
        if (targetFirm !== undefined) {
          const capacity = legalCapacityOf(input.state, input.actorId);
          const childWork = input.state.childhood?.work;
          const ageDays = ageDaysOf(input.state, input.actorId);
          if (capacity === 'none' || capacity === 'everyday') {
            return aiErr(
              'no-legal-capacity',
              '你当前年龄尚未达到法定务工资格，无法入职正式岗位。',
              '可先专注于学业、家庭照料或稍后再查 query_table(topic="jobs")。',
            );
          }
          if (
            capacity === 'everyday-and-work' &&
            childWork !== undefined &&
            ageDays !== undefined &&
            ageDays < childWork.lightWorkUntilAgeDays &&
            childWork.heavyOccupations.includes(targetFirm.occupationName)
          ) {
            const openLightJobs = openEnterpriseJobCandidates(input.state, input.actorId);
            return aiErr(
              'light-work-only',
              `未成年人仅可从事轻体力工作（每日最多 4 小时），不能应聘「${targetFirm.occupationName}」（禁做：${childWork.heavyOccupations.join('、')}）。`,
              openLightJobs.length > 0
                ? '请改选下方适合未成年人的轻活岗位，或查看 query_table(topic="jobs", scope="open") 中的零工/跑腿任务。'
                : '当前暂无适合未成年人的开放企业岗位；可查看 query_table(topic="jobs") 中的跑腿配送零工（deliveryGigs）或发帖求轻活/零工。',
              {
                ...(openLightJobs.length > 0 ? { candidates: openLightJobs } : {}),
                current: {
                  occupation: targetFirm.occupationName,
                  note: `Under 18 only light work: at most 4 hours a day, and not ${childWork.heavyOccupations.join(', ')}.`,
                },
              },
            );
          }
        }
        const res = call('world.join_enterprise', { enterpriseId: firmId });
        if (
          !res.ok &&
          (String(res.error ?? '').includes('no open slots') ||
            String(res.error ?? '').includes('no open positions'))
        ) {
          const openJobs = openEnterpriseJobCandidates(input.state, input.actorId);
          const actualOpen = targetFirm === undefined ? 0 : netOpenJobSlots(targetFirm);
          return enrichRefusal('business', res.error ?? 'no open slots', res.data, {
            nextHint:
              openJobs.length > 0
                ? `该企业岗位已招满（剩余空缺 ${actualOpen}），请改选下方仍有空缺的企业或调用 query_table(topic="jobs")，勿重复申请同一家满员店。`
                : `该企业岗位已招满（剩余空缺 ${actualOpen}），当前暂无其他开放企业岗位；可查看 query_table(topic="jobs") 中的公职、跑腿零工（deliveryGigs）或外出务工。`,
            ...(openJobs.length > 0 ? { candidates: openJobs } : {}),
          });
        }
        return wrapResult('business', res, `申请加入 ${firm?.name ?? firmId}`);
      }
      const occupationName = note ?? (firmId === undefined ? target : firm?.occupationName);
      if (occupationName === undefined) {
        return aiErr(
          'missing-occupation',
          '应聘公职需要指定岗位名称（note），应聘私营企业请传 firmId。',
          '先调用 query_table(topic="jobs") 查看在招企业与公职岗位。',
        );
      }
      return wrapResult('business', call('world.apply_job', { occupationName }));
    }
    case 'join': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '加入企业需要指定 firmId。',
          '先调用 query_table(topic="jobs") 查看企业 ID。',
        );
      }
      const res = call('world.join_enterprise', { enterpriseId: firmId });
      if (
        !res.ok &&
        (String(res.error ?? '').includes('no open slots') ||
          String(res.error ?? '').includes('no open positions'))
      ) {
        const openJobs = openEnterpriseJobCandidates(input.state);
        return enrichRefusal('business', res.error ?? 'no open slots', res.data, {
          nextHint:
            openJobs.length > 0
              ? '该企业岗位已招满（剩余空缺 0），请改选下方仍有空缺的企业或调用 query_table(topic="jobs")。'
              : '该企业岗位已招满（剩余空缺 0），当前暂无其他开放企业岗位。',
          ...(openJobs.length > 0 ? { candidates: openJobs } : {}),
        });
      }
      return wrapResult('business', res);
    }
    case 'work': {
      return execLive(
        {
          ...input,
          capability: 'ai.live',
          args: {
            act: 'work',
            ...(target === undefined ? {} : { target }),
            ...(firmId === undefined ? {} : { place: firmId }),
            ...(quantity === undefined ? {} : { quantity }),
            ...(note === undefined ? {} : { note }),
          },
        },
        call,
      );
    }
    case 'leave': {
      const employedFirmId = Object.values(input.state.world.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            (e.employeeAgentIds as readonly string[]).includes(input.actorId),
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0]?.enterpriseId;
      const myAgent = input.state.world.agents[input.actorId];
      const leaveFirmId =
        firmId ??
        employedFirmId ??
        (myAgent?.job !== null &&
        myAgent?.job !== undefined &&
        !hasActiveFormalEmployment(input.state.world, input.actorId)
          ? ownEnterprisesOf(input.state, input.actorId)[0]?.enterpriseId
          : undefined);
      if (leaveFirmId === undefined) {
        return wrapResult('business', call('world.leave_public_job', {}));
      }
      return wrapResult('business', call('world.leave_enterprise', { enterpriseId: leaveFirmId }));
    }
    case 'claim_wage': {
      const searchFirms =
        firmId !== undefined
          ? [input.state.world.enterprises[firmId]].filter((e) => e !== undefined)
          : Object.values(input.state.world.enterprises);
      const claimable = searchFirms
        .flatMap((e) => Object.values(e.earnedPayroll?.claims ?? {}))
        .filter((c) => c.actorId === input.actorId && unpaidEarnedCents(c) > 0)
        .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id, 'en'));
      if (claimable.length === 0) {
        return aiErr(
          'no-unpaid-wage-claim',
          '你当前没有可领取的待发工资凭证。',
          '如刚刚结束劳作且尚未结算，请先调用 query_table(topic="business", scope="mine") 核对企业欠薪情况。',
        );
      }
      const nextClaim = claimable[0]!;
      return wrapResult(
        'business',
        call('world.claim_wage', { id: nextClaim.id, expectedRevision: nextClaim.revision }),
        `已申请领取工资凭证 ${nextClaim.id}${claimable.length > 1 ? `（另有 ${claimable.length - 1} 笔待领）` : ''}`,
      );
    }
    case 'fund':
      if (firmId === undefined || amountYuan === undefined || amountYuan <= 0) {
        return aiErr(
          'missing-fund-args',
          '注资需要 firmId 与大于 0 的 amountYuan。',
          '例如 manage_enterprise(action="fund", firm_id="<企业ID>", amount_yuan=500)。',
        );
      }
      return wrapResult(
        'business',
        call('world.fund_enterprise', { enterpriseId: firmId, amount: amountYuan }),
      );
    case 'dividend': {
      if (firmId === undefined || amountYuan === undefined || amountYuan <= 0) {
        return aiErr(
          'missing-dividend-args',
          '分红需要 firmId 与大于 0 的 amountYuan。',
          '例如 manage_enterprise(action="dividend", firm_id="<企业ID>", amount_yuan=200)。',
        );
      }
      if (actingAsDelegatedManager) {
        return aiErr(
          'delegated-manager-forbidden:dividend',
          '店长/管事仅拥有日常经营权（调价、补货策略、排产线、招工、企业买卖），无权向自己或他人发起分红。',
          '如需分红，请联系企业主本人处理。',
        );
      }
      const requestedDividendCents = yuanToCents(amountYuan) ?? Math.round(amountYuan * 100);
      let settledWagesNote = '';
      if (firm?.earnedPayroll !== undefined) {
        const arrearsCents = earnedPayrollArrears(firm.earnedPayroll);
        const reserveCents = activePayrollReserveCents(firm);
        if (arrearsCents > 0) {
          const unpaidClaims = Object.values(firm.earnedPayroll.claims)
            .filter((c) => unpaidEarnedCents(c) > 0)
            .sort(
              (a, b) => a.actorId.localeCompare(b.actorId, 'en') || a.id.localeCompare(b.id, 'en'),
            );
          const detailParts = unpaidClaims.map(
            (c) =>
              `${residentNameOf(input.state, c.actorId, input.manifest)}（${c.actorId}）${centsToYuan(unpaidEarnedCents(c))}元`,
          );
          if (firm.earnedPayroll.legacyUnattributedAmount > 0) {
            detailParts.push(
              `历史未归属欠薪 ${centsToYuan(firm.earnedPayroll.legacyUnattributedAmount)}元`,
            );
          }
          const detailText =
            detailParts.length > 0 ? detailParts.join('、') : `${centsToYuan(arrearsCents)}元`;
          const canAutoSettle =
            firm.earnedPayroll.legacyUnattributedAmount === 0 &&
            firm.ownerAgentId === input.actorId &&
            firm.balance >= arrearsCents + reserveCents + requestedDividendCents &&
            input.hooks?.onSettleEarnedWagesForDividend !== undefined;
          if (canAutoSettle) {
            const settled = input.hooks.onSettleEarnedWagesForDividend({
              actorId: input.actorId,
              enterpriseId: firmId,
              requestedDividendCents,
              requestId: input.requestId,
            });
            if (settled.ok && settled.settledCents > 0) {
              settledWagesNote = `已自动先结清员工当期已赚工资 ${centsToYuan(settled.settledCents)} 元（${settled.paidCount} 笔），再`;
            } else if (!settled.ok) {
              return aiErr(
                'pay-earned-wages-first',
                `分红前需先结清员工已赚工资 ${centsToYuan(arrearsCents)} 元（${detailText}），自动结薪未成功：${settled.reason}。`,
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
      const divRes = call('world.pay_dividend', { enterpriseId: firmId, amount: amountYuan });
      if (
        !divRes.ok &&
        String(divRes.error ?? '').includes('dividend-below-active-payroll-reserve')
      ) {
        const reserveCents = firm === undefined ? 0 : activePayrollReserveCents(firm);
        const cashCents = firm?.balance ?? 0;
        const maxDivYuan = centsToYuan(Math.max(0, cashCents - reserveCents));
        return enrichRefusal(
          'business',
          divRes.error ?? 'dividend-below-active-payroll-reserve',
          divRes.data,
          {
            message: `分红金额（${amountYuan} 元）需保留在岗员工当前班次预留工资 ${centsToYuan(reserveCents)} 元；企业账上现金 ${centsToYuan(cashCents)} 元，当前最大可分红 ${maxDivYuan} 元。`,
            nextHint: `请调低 amountYuan 至不超过 ${maxDivYuan} 元后重试 manage_enterprise(action="dividend", firm_id="${firmId}", amount_yuan=${Math.floor(maxDivYuan)})`,
          },
        );
      }
      return wrapResult('business', divRes, `${settledWagesNote}分红 ${amountYuan} 元`);
    }
    default:
      return aiErr(
        'invalid-business-act',
        `不支持的企业操作「${act}」。`,
        '先调用 query_table(topic="business", scope="mine") 查看企业状态。',
      );
  }
}
