/**
 * Executor for `ai.business` (including Circuit A declarative operating policy hook).
 */
import {
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import {
  aiErr,
  aiOk,
  centsToYuan,
  enrichRefusal,
  resolveEnterprise,
  resolveResident,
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
      '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true}})。',
    );
  }

  if (act === 'found') {
    const name = firmRaw ?? target;
    if (name === undefined) {
      return aiErr(
        'missing-firm-name',
        '新设企业需要提供企业名称（firmId）。',
        '例如 business({act:"found", firmId:"老李早点铺", amountYuan:2000, quantity:2, note:"餐饮"})。',
      );
    }
    return wrapResult(
      'business',
      call('world.found_enterprise', {
        enterpriseId: enterpriseSlug(name, input.actorId, input.requestId),
        name,
        occupationName: note ?? `${name}经营`,
        initialCapital: amountYuan ?? 0,
        maxEmployees: Math.max(1, Math.round(quantity ?? 4)),
      }),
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
          '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true, preferLocal:true, cashReserveYuan:500, skus:{"大米":{retailPriceYuan:6.5, targetShelf:20, targetStock:40, maxBuyPriceYuan:5.8}}}})。',
        );
      }
      if (input.hooks?.onSetEnterprisePolicy !== undefined) {
        return input.hooks.onSetEnterprisePolicy({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          rawPolicy,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'enterprise-policy-unavailable',
        '当前运行时未接入企业声明式补货策略处理器。',
        '可先通过 trade({act:"sell", ...}) 或 query({topic:"business", scope:"mine"}) 查看当前货架与库存。',
      );
    }
    case 'close':
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '关闭企业需要指定 firmId。',
          '先调用 query({topic:"business", scope:"mine"}) 查看名下企业。',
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
          '先调用 query({topic:"business", scope:"mine"}) 查看企业所属行业与 availableRecipes。',
        );
      }
      const firmRecipes = availableRecipesForFirm(input.policies, firm?.industryTag);
      if (firmRecipes.length === 0) {
        return aiErr(
          'no-recipe-for-industry',
          `企业「${firm?.name ?? firmId}」（行业：${firm?.industryTag ?? '未知'}）在当前镇规则下没有可配置的配方产线。`,
          firm?.industryTag === 'retail'
            ? `零售店无需 set_line；请改用 business({act:"set_policy", firmId:"${firmId}", policy:{autoRestock:true, skus:{...}}}) 或 trade({act:"sell", ...})。`
            : '服务类企业无需 set_line；请通过服务约定 propose({template:"service-order", ...}) 或柜台售卖经营。',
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
          `使用下方 candidates 中的 id 调用 business({act:"set_line", firmId:"${firmId}", target:"<recipeId>"})。`,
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
          `请从下方 candidates 中选择合法 recipeId 传入 business({act:"set_line", firmId:"${firmId}", target:"<recipeId>"})。`,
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
      const lineRes = call('world.set_production_line', {
        enterpriseId: firmId,
        recipeId: resolvedRecipe.id,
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
      return wrapResult('business', lineRes, `已将产线设为 ${resolvedRecipe.id}`);
    }
    case 'post_job': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '发布招聘需要指定 firmId。',
          '先调用 query({topic:"business", scope:"mine"}) 查看名下企业。',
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
          `例如 business({act:"post_job", firmId:"${firmId}", quantity:${Math.max(1, Math.round(quantity ?? 1))}, amountYuan:168})。`,
        );
      }
      const openSlots = Math.max(0, Math.round(quantity ?? 1));
      const postRes = call('world.post_job', {
        enterpriseId: firmId,
        openSlots,
        wageOffer,
      });
      if (postRes.ok && actingAsDelegatedManager) {
        input.hooks?.onRecordDelegatedAction?.({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          action: 'post_job',
          detail: `发布招聘 ${openSlots} 人（${wageOffer} 元/天）`,
          requestId: input.requestId,
        });
      }
      return wrapResult('business', postRes, `发布招聘 ${openSlots} 人（${wageOffer} 元/天）`);
    }
    case 'layoff': {
      if (firmId === undefined || target === undefined) {
        return aiErr(
          'missing-layoff-args',
          '解雇员工需要 firmId 与 target（员工 ID）。',
          '先调用 query({topic:"business", scope:"mine"}) 查看员工名单。',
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
        const res = call('world.join_enterprise', { enterpriseId: firmId });
        if (
          !res.ok &&
          (String(res.error ?? '').includes('no open slots') ||
            String(res.error ?? '').includes('no open positions'))
        ) {
          const openJobs = openEnterpriseJobCandidates(input.state, input.actorId);
          return enrichRefusal('business', res.error ?? 'no open slots', res.data, {
            nextHint:
              openJobs.length > 0
                ? '该企业岗位已招满（剩余空缺 0），请改选下方仍有空缺的企业或调用 query({topic:"jobs"})，勿重复申请同一家满员店。'
                : '该企业岗位已招满（剩余空缺 0），当前暂无其他开放企业岗位；可查看 query({topic:"jobs"}) 中的公职或外出务工。',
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
          '先调用 query({topic:"jobs"}) 查看在招企业与公职岗位。',
        );
      }
      return wrapResult('business', call('world.apply_job', { occupationName }));
    }
    case 'join': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '加入企业需要指定 firmId。',
          '先调用 query({topic:"jobs"}) 查看企业 ID。',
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
              ? '该企业岗位已招满（剩余空缺 0），请改选下方仍有空缺的企业或调用 query({topic:"jobs"})。'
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
      const leaveFirmId = firmId ?? ownEnterprisesOf(input.state, input.actorId)[0]?.enterpriseId;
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
          '如刚刚结束劳作且尚未结算，请先调用 query({topic:"business", scope:"mine"}) 核对企业欠薪情况。',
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
          '例如 business({act:"fund", firmId:"<企业ID>", amountYuan:500})。',
        );
      }
      return wrapResult(
        'business',
        call('world.fund_enterprise', { enterpriseId: firmId, amount: amountYuan }),
      );
    case 'dividend':
      if (firmId === undefined || amountYuan === undefined || amountYuan <= 0) {
        return aiErr(
          'missing-dividend-args',
          '分红需要 firmId 与大于 0 的 amountYuan。',
          '例如 business({act:"dividend", firmId:"<企业ID>", amountYuan:200})。',
        );
      }
      if (actingAsDelegatedManager) {
        return aiErr(
          'delegated-manager-forbidden:dividend',
          '店长/管事仅拥有日常经营权（调价、补货策略、排产线、招工、企业买卖），无权向自己或他人发起分红。',
          '如需分红，请联系企业主本人处理。',
        );
      }
      return wrapResult(
        'business',
        call('world.pay_dividend', { enterpriseId: firmId, amount: amountYuan }),
      );
    default:
      return aiErr(
        'invalid-business-act',
        `不支持的企业操作「${act}」。`,
        '先调用 query({topic:"business", scope:"mine"}) 查看企业状态。',
      );
  }
}
