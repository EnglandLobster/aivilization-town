/**
 * Executors for `ai.property` (including Circuit B turnkey build hook), `ai.bank`, and `ai.gov`.
 */
import {
  officeChecksOf,
  officePaidWithinDay,
  type PublicPaymentRecipient,
} from '@aivilization/governance';
import { landAuctionAsk, parcelRightHolder } from '@aivilization/premises';
import {
  industryUseSpaceConfigOf,
  landAuctionSettings,
  nominalConstructionMaterials,
  parsePublicInfraTarget,
  propertyRegistryOf,
  publicInfraSpentWithinDay,
  readW4BankingState,
  w3PropertyStateOf,
} from '@aivilization/world';
import { localLowestCounterPriceCents, outsideAskCents } from '../sourcing';
import { freshId } from '../../mechanicalArguments';
import {
  aiErr,
  centsToYuan,
  enrichRefusal,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  yuanToCents,
  type AiCandidate,
  type AiToolResult,
} from '../selfHeal';
import { parseMortgageRef } from '../../mortgage/mortgage';
import {
  buildCreditRefusalForUnsecuredLoan,
  executePlainCaseFile,
  normalizeGovRemedies,
} from '../../justiceCredit';
import {
  featureCall,
  num,
  str,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

const OFFICE_ALIASES: Readonly<Record<string, string>> = {
  mayor: 'mayor',
  镇长: 'mayor',
  市长: 'mayor',
  县长: 'mayor',
  judge: 'judge',
  法官: 'judge',
  审判长: 'judge',
  裁判: 'judge',
};

const OFFICE_LABELS: Readonly<Record<string, string>> = {
  mayor: '镇长',
  judge: '法官',
};

function resolveOfficeId(
  seats: Readonly<Record<string, unknown>>,
  raw: string | undefined,
): string | undefined {
  if (raw === undefined) return undefined;
  let trimmed = raw.trim();
  if (trimmed === '') return undefined;
  if (trimmed.toLowerCase().startsWith('election:')) {
    trimmed = trimmed.slice('election:'.length).trim();
  } else if (trimmed.toLowerCase().endsWith('-election')) {
    trimmed = trimmed.slice(0, -'-election'.length).trim();
  } else if (trimmed.toLowerCase().endsWith('_election')) {
    trimmed = trimmed.slice(0, -'_election'.length).trim();
  }
  if (trimmed === '') return undefined;
  if (Object.hasOwn(seats, trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  const exactInsensitive = Object.keys(seats).find((k) => k.toLowerCase() === lower);
  if (exactInsensitive !== undefined) return exactInsensitive;
  const mapped = OFFICE_ALIASES[trimmed] ?? OFFICE_ALIASES[lower];
  if (mapped !== undefined && Object.hasOwn(seats, mapped)) return mapped;
  return undefined;
}

function estimateBuildYuan(input: ExecuteAiNativeInput, areaSqm: number, specId?: string) {
  const law = input.manifest.townDefinition?.w2?.builtStock;
  if (law === undefined) return undefined;
  const spec =
    (specId === undefined ? undefined : law.specs.find((s) => s.specId === specId)) ?? law.specs[0];
  if (spec === undefined) return undefined;
  const useSpace = industryUseSpaceConfigOf(input.manifest.townDefinition?.industry);
  const materials = nominalConstructionMaterials({
    spec,
    floorAreaSqm: areaSqm,
    ...(useSpace === undefined ? {} : { useSpace }),
  });
  const ctx = {
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    actorId: input.actorId,
  };
  let localCents = 0;
  let outsideCents = 0;
  let hasLocal = true;
  let hasOutside = true;
  for (const [good, qty] of Object.entries(materials)) {
    if (qty <= 0) continue;
    const local = localLowestCounterPriceCents(ctx, good);
    if (local === undefined) hasLocal = false;
    else localCents += qty * local;
    const outside = outsideAskCents(ctx, good);
    if (outside === undefined) hasOutside = false;
    else outsideCents += qty * outside;
  }
  const best = hasLocal ? localCents : hasOutside ? outsideCents : undefined;
  return best === undefined ? undefined : Math.ceil(best / 100);
}

function availableParcelCandidates(input: ExecuteAiNativeInput, useFilter?: string): AiCandidate[] {
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  if (landTerms === undefined) return [];
  const granted = w3PropertyStateOf(input.state.world).landGrants ?? {};
  const auctionCfg = landAuctionSettings(landTerms);
  const now = input.state.world.clock.now;
  return (landTerms.parcels ?? [])
    .filter((entry) => granted[entry.parcelId] === undefined)
    .filter((entry) => landTerms.methods.includes(entry.method))
    .filter((entry) => useFilter === undefined || entry.use === useFilter)
    .map((entry) => {
      const askCents =
        entry.method === 'judicial-auction'
          ? landAuctionAsk(entry, auctionCfg, now)
          : entry.floorPrice;
      return {
        id: entry.parcelId,
        name: `${entry.parcelId}（${entry.areaSqm}㎡ · ${entry.use}）`,
        kind: 'parcel',
        detail: `${entry.method} · ${centsToYuan(askCents)} 元${entry.districtId === undefined ? '' : ` · ${entry.districtId}`}`,
      };
    });
}

function heldParcelCandidates(input: ExecuteAiNativeInput): AiCandidate[] {
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const permitTerms = input.manifest.townDefinition?.w3?.permits;
  const registry = propertyRegistryOf(input.state.world);
  const seen = new Set<string>();
  const all = [
    ...(landTerms?.parcels ?? []).map((p) => ({
      parcelId: p.parcelId,
      areaSqm: p.areaSqm,
      use: p.use,
      districtId: p.districtId,
    })),
    ...(input.manifest.townDefinition?.w1?.land.parcels ?? []).map((p) => ({
      parcelId: p.parcelId,
      areaSqm: p.areaSqm,
      use: permitTerms?.defaultUse ?? 'residential',
      districtId: undefined,
    })),
  ];
  const out: AiCandidate[] = [];
  for (const entry of all) {
    if (seen.has(entry.parcelId)) continue;
    if (parcelRightHolder(registry, entry.parcelId, 'use-right') !== input.actorId) continue;
    seen.add(entry.parcelId);
    out.push({
      id: entry.parcelId,
      name: `${entry.parcelId}（${entry.areaSqm}㎡ · ${entry.use}）`,
      kind: 'parcel',
      detail: `本人持使用权${entry.districtId === undefined ? '' : ` · ${entry.districtId}`}`,
    });
  }
  return out;
}

function resolveParcelId(
  rawParcelId: string,
  candidates: readonly { readonly parcelId: string; readonly districtId?: string }[],
):
  | { readonly ok: true; readonly parcelId: string }
  | { readonly ok: false; readonly matches: readonly string[] } {
  const exact = candidates.find((c) => c.parcelId === rawParcelId);
  if (exact !== undefined) return { ok: true, parcelId: exact.parcelId };
  const lower = rawParcelId.toLowerCase();
  const partial = candidates.filter(
    (c) =>
      c.parcelId.toLowerCase().includes(lower) ||
      (c.districtId !== undefined && c.districtId.toLowerCase().includes(lower)),
  );
  const uniqueIds = [...new Set(partial.map((c) => c.parcelId))];
  if (uniqueIds.length === 1) return { ok: true, parcelId: uniqueIds[0]! };
  return { ok: false, matches: uniqueIds };
}

export function execProperty(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const parcelId = str(input.args, 'parcelId');
  const use = str(input.args, 'use');
  const areaSqm = num(input.args, 'areaSqm');
  const spec = str(input.args, 'spec');
  const maxBudgetYuan = num(input.args, 'maxBudgetYuan');
  const to = str(input.args, 'to');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 action 参数。',
      '先调用 query_table(topic="property") 查看地块与许可。',
    );
  }

  switch (act) {
    case 'build': {
      const held = heldParcelCandidates(input);
      if (parcelId === undefined) {
        return aiErr(
          'missing-parcel',
          '开工建房必须提供 parcel_id。',
          held.length > 0
            ? `请从下方 candidates 选择你名下的地块调用 manage_property(action="build", parcel_id="${held[0]!.id}", area_sqm=${areaSqm ?? 40}, max_budget_yuan=50000)。`
            : '你名下暂无可用地块；先调用 query_table(topic="property") 查看可申请公地并用 manage_property(action="land_grant", parcel_id="<id>") 拿地。',
          held.length > 0 ? { candidates: held } : undefined,
        );
      }
      const permitTerms = input.manifest.townDefinition?.w3?.permits;
      const minArea =
        (permitTerms as { readonly minFloorAreaSqm?: number } | undefined)?.minFloorAreaSqm ?? 40;
      const requestedArea = areaSqm ?? minArea;
      const maxBudgetCents = yuanToCents(maxBudgetYuan);
      if (maxBudgetCents === undefined) {
        const estYuan = estimateBuildYuan(input, requestedArea, spec);
        const suggestedBudget = estYuan ?? 50000;
        return aiErr(
          'missing-budget',
          '包工包料建房必须提供大于 0 的 max_budget_yuan 预算上限（元）。',
          `例如 manage_property(action="build", parcel_id="${parcelId}", area_sqm=${requestedArea}, spec_or_decision="${spec ?? 'old-brick'}", max_budget_yuan=${suggestedBudget})${estYuan === undefined ? '' : `（当前 ${requestedArea}㎡ 估算建材成本约 ${estYuan} 元）`}。`,
        );
      }
      if (input.hooks?.onTurnkeyBuild !== undefined) {
        return input.hooks.onTurnkeyBuild({
          state: input.state,
          actorId: input.actorId,
          parcelId,
          ...(areaSqm === undefined ? {} : { areaSqm }),
          ...(spec === undefined ? {} : { spec }),
          ...(use === undefined ? {} : { use }),
          maxBudgetCents,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'turnkey-build-unavailable',
        '当前运行时未接入包工包料建房处理器。',
        `可先调用 manage_property(action="permit_apply", parcel_id="${parcelId}", area_sqm=${requestedArea}) 准备开发许可。`,
      );
    }
    case 'build_complete':
      return wrapResult('property', featureCall(call, 'build.complete', { processId: parcelId }));
    case 'land_grant': {
      const landTerms = input.manifest.townDefinition?.w3?.landGrant;
      const openParcels = availableParcelCandidates(input, use);
      if (parcelId === undefined) {
        return aiErr(
          'missing-parcel',
          '申请批地需要指定地块编号 parcel_id。',
          openParcels.length > 0
            ? `请从下方 candidates 选择可用地块并重试，例如 manage_property(action="land_grant", parcel_id="${openParcels[0]!.id}")。`
            : '当前镇上没有可申请的空闲公地，请调用 query_table(topic="property") 查看详情。',
          openParcels.length > 0 ? { candidates: openParcels } : undefined,
        );
      }
      const allGrantable = landTerms?.parcels ?? [];
      const resolved = resolveParcelId(
        parcelId,
        allGrantable.map((p) => ({
          parcelId: p.parcelId,
          ...(p.districtId === undefined ? {} : { districtId: p.districtId }),
        })),
      );
      if (!resolved.ok) {
        return aiErr(
          resolved.matches.length > 1 ? 'ambiguous-parcel' : 'land-grant:unknown-parcel',
          resolved.matches.length > 1
            ? `「${parcelId}」匹配到多个地块，请改传唯一 parcel_id。`
            : `找不到名为「${parcelId}」的可申请公地。`,
          openParcels.length > 0
            ? `请从下方 candidates 选择真实 parcel_id 调用 manage_property(action="land_grant", parcel_id="${openParcels[0]!.id}")。`
            : '请先调用 query_table(topic="property") 查看可申请公地。',
          openParcels.length > 0 ? { candidates: openParcels } : undefined,
        );
      }
      const parcel = allGrantable.find((p) => p.parcelId === resolved.parcelId);
      const autoOfferYuan =
        parcel === undefined || landTerms === undefined
          ? undefined
          : parcel.method === 'judicial-auction'
            ? centsToYuan(
                landAuctionAsk(parcel, landAuctionSettings(landTerms), input.state.world.clock.now),
              )
            : centsToYuan(parcel.floorPrice);
      const offerYuan = maxBudgetYuan ?? autoOfferYuan;
      const grantRes = featureCall(call, 'land.grant', {
        parcelId: resolved.parcelId,
        ...(offerYuan === undefined ? {} : { offer: offerYuan }),
        ...(parcel?.method === 'homestead-allocation' ? { homestead: true } : {}),
        ...(to === undefined ? {} : { granteeId: to }),
      });
      return wrapResult(
        'property',
        grantRes,
        `申请批地 ${resolved.parcelId}${offerYuan === undefined ? '' : `（报价 ${offerYuan} 元）`}`,
      );
    }
    case 'permit_apply': {
      const permitTerms = input.manifest.townDefinition?.w3?.permits;
      const held = heldParcelCandidates(input);
      if (parcelId === undefined) {
        return aiErr(
          'missing-parcel',
          '申请开发许可需要指定你名下地块的 parcel_id。',
          held.length > 0
            ? `请从下方 candidates 选择你的地块，例如 manage_property(action="permit_apply", parcel_id="${held[0]!.id}", area_sqm=${areaSqm ?? 40})。`
            : '你名下暂无地块；请先调用 query_table(topic="property") 并通过 manage_property(action="land_grant", ...) 获取地块。',
          held.length > 0 ? { candidates: held } : undefined,
        );
      }
      const minArea =
        (permitTerms as { readonly minFloorAreaSqm?: number } | undefined)?.minFloorAreaSqm ?? 40;
      const floorAreaSqm = areaSqm ?? minArea;
      const maxHeightM =
        (permitTerms as { readonly maxHeightM?: number } | undefined)?.maxHeightM ?? 6;
      const heightM = Math.min(3, maxHeightM);
      return wrapResult(
        'property',
        featureCall(call, 'permit.apply', {
          parcelId,
          ...(use === undefined ? {} : { use }),
          floorAreaSqm,
          heightM,
        }),
        `申请地块 ${parcelId} 开发许可（${floorAreaSqm}㎡）`,
      );
    }
    case 'permit_decide':
      return wrapResult(
        'property',
        featureCall(call, 'permit.decide', {
          permitId: parcelId,
          decision: spec === 'refuse' ? 'refuse' : 'grant',
        }),
      );
    case 'sell':
      return wrapResult(
        'property',
        featureCall(call, 'property.sell', {
          propertyId: parcelId,
          counterpartyId: to,
          price: maxBudgetYuan,
        }),
      );
    case 'lien':
      return wrapResult(
        'property',
        featureCall(call, 'property.lien', {
          propertyId: parcelId,
          counterpartyId: to,
          amount: maxBudgetYuan,
        }),
      );
    case 'release':
      return wrapResult(
        'property',
        featureCall(call, 'property.release', {
          propertyId: parcelId,
          ...(to === undefined ? {} : { lienId: to }),
        }),
      );
    case 'lease_sign':
      return wrapResult(
        'property',
        featureCall(call, 'lease.sign', {
          propertyId: parcelId,
          tenantId: to,
          rentPerPeriod: maxBudgetYuan,
        }),
      );
    case 'upgrade_home': {
      const me = input.state.world.agents[input.actorId];
      const currentTier = me?.residentialTier ?? 1;
      const upgradePolicy = input.policies.residentialTierUpgrade;
      const maxTier =
        upgradePolicy?.maxResidentialTier ??
        (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
          ? Math.max(...upgradePolicy.costs.map((entry) => entry.targetResidentialTier))
          : undefined);
      const rawExplicit =
        str(input.args, 'value') ?? str(input.args, 'target') ?? str(input.args, 'spec');
      const explicitNum =
        num(input.args, 'value') ??
        num(input.args, 'target') ??
        (rawExplicit !== undefined && /^\d+$/u.test(rawExplicit)
          ? Number.parseInt(rawExplicit, 10)
          : undefined);
      if (explicitNum === undefined && maxTier !== undefined && currentTier >= maxTier) {
        return aiErr(
          'already-max-residential-tier',
          `你当前已处于最高居住档位（${currentTier} 级），无需继续升级。`,
          '可调用 query_table(topic="property") 查看名下房产与可开发地块。',
          { current: { residentialTier: currentTier, maxResidentialTier: maxTier } },
        );
      }
      const targetResidentialTier =
        explicitNum !== undefined && Number.isSafeInteger(explicitNum) && explicitNum >= 1
          ? explicitNum
          : currentTier + 1;
      const nextCost = upgradePolicy?.costs.find(
        (entry) => entry.targetResidentialTier === targetResidentialTier,
      );
      let aidedNote: string | undefined;
      if (
        nextCost?.currencyCost !== undefined &&
        me !== undefined &&
        me.balance < nextCost.currencyCost &&
        input.hooks?.onHouseholdMutualAid !== undefined
      ) {
        const shortfallCents = Math.round(nextCost.currencyCost - me.balance);
        const aid = input.hooks.onHouseholdMutualAid({
          state: input.state,
          actorId: input.actorId,
          shortfallCents,
          purposeNote: `家庭住宅升级至 ${targetResidentialTier} 档互济`,
          requestId: input.requestId,
        });
        if (aid.ok) {
          aidedNote = `配偶（${residentNameOf(input.state, aid.spouseId, input.manifest)}）共同家用分担 ${centsToYuan(aid.amountCents)} 元`;
        }
      }
      const upgradeRes = call('world.upgrade_home', { targetResidentialTier });
      if (!upgradeRes.ok) {
        const reqSummary =
          nextCost === undefined
            ? undefined
            : `升至 ${targetResidentialTier} 级需要：费用 ${centsToYuan(nextCost.currencyCost ?? 0)} 元 · 学历分≥${nextCost.minEducationScore ?? 0}${
                Object.keys(nextCost.inventoryCosts ?? {}).length === 0
                  ? ''
                  : ` · 物品 ${Object.entries(nextCost.inventoryCosts ?? {})
                      .map(([k, v]) => `${k}×${v}`)
                      .join('、')}`
              }`;
        return enrichRefusal('property', upgradeRes.error ?? 'upgrade-refused', upgradeRes.data, {
          ...(reqSummary === undefined
            ? {}
            : {
                nextHint: `${reqSummary}。调用 query_table(topic="property") 可查看完整升级条件。`,
              }),
        });
      }
      return wrapResult(
        'property',
        upgradeRes,
        `居住档位由 ${currentTier} 级升至 ${targetResidentialTier} 级${aidedNote === undefined ? '' : `（${aidedNote}）`}`,
      );
    }
    default:
      return aiErr(
        'invalid-property-act',
        `不支持的不动产操作「${act}」。`,
        '先调用 query_table(topic="property") 查看可用地块与操作。',
      );
  }
}

export function execBank(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const bankId = str(input.args, 'bankId');
  const amountYuan = num(input.args, 'amountYuan');
  const target = str(input.args, 'target');
  const rateBps = num(input.args, 'rateBps');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 bank.act 参数。',
      '先调用 query_table(topic="bank", scope="mine") 查看账户与利率。',
    );
  }

  let effectiveBankId = bankId;
  if (effectiveBankId === undefined) {
    switch (act) {
      case 'deposit':
        return wrapResult('bank', call('world.deposit', { amount: amountYuan }));
      case 'withdraw': {
        const res = call('world.withdraw', { amount: amountYuan });
        if (!res.ok && String(res.error ?? '').includes('withdrawal exceeds deposit balance')) {
          const richFirm = Object.values(input.state.world.enterprises)
            .filter(
              (e) => e.status === 'active' && e.ownerAgentId === input.actorId && e.balance >= 100,
            )
            .sort(
              (a, b) => b.balance - a.balance || a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
            )[0];
          if (richFirm !== undefined) {
            return enrichRefusal(
              'bank',
              res.error ?? 'withdrawal exceeds deposit balance',
              res.data,
              {
                nextHint: `bank.withdraw 仅支取个人银行储蓄；你名下企业「${richFirm.name}」（${richFirm.enterpriseId}）账上有 ${centsToYuan(richFirm.balance)} 元现金，提取企业经营利润请调用 manage_enterprise(action="dividend", firm_id="${richFirm.enterpriseId}", amount_yuan=<金额>)。`,
              },
            );
          }
        }
        return wrapResult('bank', res);
      }
      case 'borrow': {
        const explicitCollateral = str(input.args, 'collateralId');
        const mortgageRef = explicitCollateral ?? parseMortgageRef(note);
        if (mortgageRef !== undefined) {
          if (input.hooks?.onMortgageBorrow === undefined) {
            return aiErr(
              'mortgage-unavailable',
              '当前运行时未接入按揭抵押贷款处理器，已拒绝转为无抵押贷款。',
              '如需申请普通信用贷款，请不传 collateral_id。',
            );
          }
          const principalCents = yuanToCents(amountYuan);
          if (principalCents === undefined) {
            return aiErr(
              'invalid-amount',
              '按揭贷款金额 amount_yuan 必须是大于 0 的数字（单位：元）。',
              `例如 bank_account(action="borrow", amount_yuan=30000, collateral_id="${mortgageRef}")。`,
            );
          }
          return input.hooks.onMortgageBorrow({
            state: input.state,
            actorId: input.actorId,
            collateralRef: mortgageRef,
            principalCents,
            requestId: input.requestId,
          });
        }
        const creditBlock = buildCreditRefusalForUnsecuredLoan(input.state, input.actorId);
        if (creditBlock !== undefined) return creditBlock;
        return wrapResult('bank', call('world.borrow', { amount: amountYuan }));
      }
      case 'repay': {
        if (input.hooks?.onMortgageRepay !== undefined) {
          const amountCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);
          return input.hooks.onMortgageRepay({
            state: input.state,
            actorId: input.actorId,
            ...(target === undefined ? {} : { loanId: target }),
            ...(amountCents === undefined ? {} : { amountCents }),
            requestId: input.requestId,
          });
        }
        return wrapResult(
          'bank',
          call('world.repay_loan', {
            ...(target === undefined ? {} : { loanId: target }),
            amount: amountYuan,
          }),
        );
      }
      case 'deposit_lock':
        return wrapResult(
          'bank',
          call('deposits.lock', {
            id: freshId('deposit', input.actorId, input.requestId),
            amount: amountYuan,
            ...(target === undefined ? {} : { beneficiaryId: target }),
            purpose: note ?? '押金托管',
          }),
        );
      case 'deposit_release': {
        if (target === undefined) {
          return aiErr(
            'missing-deposit-id',
            '释放押金需要指定押金 ID（target）。',
            '先调用 query_table(topic="bank", scope="mine") 查看押金记录。',
          );
        }
        const deposit = input.state.world.residentCommerce?.deposits[target];
        if (deposit === undefined) {
          return aiErr(
            'deposit-not-found',
            `找不到押金记录「${target}」。`,
            '请先调用 query_table(topic="bank", scope="mine") 核对押金 ID。',
          );
        }
        return wrapResult(
          'bank',
          call('deposits.release', { id: deposit.id, expectedRevision: deposit.revision }),
        );
      }
      case 'deposit_settle': {
        if (target === undefined) {
          return aiErr(
            'missing-deposit-id',
            '结算押金需要指定押金 ID（target）。',
            '先调用 query_table(topic="bank", scope="mine") 查看押金记录。',
          );
        }
        const deposit = input.state.world.residentCommerce?.deposits[target];
        if (deposit === undefined) {
          return aiErr(
            'deposit-not-found',
            `找不到押金记录「${target}」。`,
            '请先调用 query_table(topic="bank", scope="mine") 核对押金 ID。',
          );
        }
        return wrapResult(
          'bank',
          call('deposits.settle', { id: deposit.id, expectedRevision: deposit.revision }),
        );
      }
      default: {
        const w4Banks = Object.values(readW4BankingState(input.state.world)?.banks ?? {});
        if (w4Banks.length === 0) {
          return aiErr(
            'no-commercial-bank',
            `本镇目前未设立商业银行，无法执行「${act}」。`,
            '日常存取借还请直接使用镇银行：不传 bankId 调用 bank_account(action="deposit"|"withdraw"|"borrow"|"repay", amount_yuan=<元>)。',
          );
        }
        if (w4Banks.length === 1) {
          effectiveBankId = w4Banks[0]!.bankId;
          break;
        }
        return aiErr(
          'bank-id-required',
          `操作「${act}」属于商业银行，请提供 bankId。`,
          '请从下方 candidates 中选择 bankId 后重试。',
          {
            candidates: w4Banks.map((b) => ({
              id: b.bankId,
              name: b.name,
              kind: 'bank',
              detail: b.status,
            })),
          },
        );
      }
    }
  }
  const resolvedBankId = effectiveBankId;
  const amountCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);

  switch (act) {
    case 'account_open':
      return wrapResult('bank', featureCall(call, 'bank.account.open', { bankId: resolvedBankId }));
    case 'deposit':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.deposit', { bankId: resolvedBankId, amountCents }),
      );
    case 'withdraw':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.withdraw', { bankId: resolvedBankId, amountCents }),
      );
    case 'transfer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.transfer', {
          bankId: resolvedBankId,
          toBankId: resolvedBankId,
          toAccountId: target,
          amountCents,
        }),
      );
    case 'term_open':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.open', {
          bankId: resolvedBankId,
          amountCents,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'term_close':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.close', { bankId: resolvedBankId, termId: target }),
      );
    case 'rates_post':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.rates.post', {
          bankId: resolvedBankId,
          rates: [{ product: target ?? 'demand-deposit', rateBps: rateBps ?? 0 }],
        }),
      );
    case 'loan_offer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.offer', {
          bankId: resolvedBankId,
          borrowerId: target,
          principalCents: amountCents,
          rateBps: rateBps ?? 500,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'loan_accept':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.accept', { bankId: resolvedBankId, offerId: target }),
      );
    case 'repay':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.repay', {
          bankId: resolvedBankId,
          loanId: target,
          amountCents,
        }),
      );
    default:
      return aiErr(
        'invalid-bank-act',
        `不支持的银行操作「${act}」。`,
        '先调用 query_table(topic="bank") 查看可用银行操作。',
      );
  }
}

export function execGov(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const value = str(input.args, 'value');
  const text = str(input.args, 'text');
  const remedies = Array.isArray(input.args.remedies) ? input.args.remedies : undefined;

  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 gov.act 参数。',
      '先调用 query_table(topic="gov") 查看选举、提案与案件。',
    );
  }

  const gov = input.state.world.publicGovernance;
  const seats = gov?.authority.offices?.seats ?? {};
  const proposals = gov?.authority.proposals ?? {};

  const resolveCandidatesFor = (rawRef: string | undefined, officeFilter?: string) => {
    if (rawRef === undefined) return [];
    const cleaned = rawRef.startsWith('agent:')
      ? rawRef.slice('agent:'.length).trim()
      : rawRef.trim();
    if (cleaned === '') return [];
    const entries: {
      readonly officeId: string;
      readonly candidateId: string;
      readonly candidateName: string;
      readonly statement: string;
    }[] = [];
    for (const [seatId, seat] of Object.entries(seats)) {
      if (officeFilter !== undefined && seatId !== officeFilter) continue;
      for (const cand of Object.values(seat.candidates ?? {})) {
        entries.push({
          officeId: seatId,
          candidateId: cand.residentId,
          candidateName: residentNameOf(input.state, cand.residentId, input.manifest),
          statement: cand.statement,
        });
      }
    }
    const exactId = entries.filter((e) => e.candidateId === cleaned);
    if (exactId.length > 0) return exactId;
    const exactName = entries.filter((e) => e.candidateName === cleaned);
    if (exactName.length > 0) return exactName;
    const lower = cleaned.toLowerCase();
    return entries.filter(
      (e) => e.candidateName.includes(cleaned) || e.candidateId.toLowerCase().includes(lower),
    );
  };

  const seatCandidateList = (officeId: string): AiCandidate[] => {
    const seat = seats[officeId];
    if (seat === undefined) return [];
    return Object.values(seat.candidates ?? {})
      .sort((a, b) => a.order - b.order || a.residentId.localeCompare(b.residentId, 'en'))
      .map((cand) => ({
        id: cand.residentId,
        name: residentNameOf(input.state, cand.residentId, input.manifest),
        kind: 'candidate',
        detail: `参选 ${OFFICE_LABELS[officeId] ?? officeId}（${officeId}） · 宣言：${cand.statement}`,
      }));
  };

  const allBallotTargets = (): AiCandidate[] => {
    const out: AiCandidate[] = [];
    for (const prop of Object.values(proposals)) {
      if (prop.status === 'voting') {
        out.push({
          id: prop.id,
          name: prop.text.slice(0, 40),
          kind: 'proposal',
          detail: '表决中提案',
        });
      }
    }
    for (const [seatId, seat] of Object.entries(seats)) {
      for (const cand of Object.values(seat.candidates ?? {})) {
        out.push({
          id: cand.residentId,
          name: residentNameOf(input.state, cand.residentId, input.manifest),
          kind: 'candidate',
          detail: `参选 ${OFFICE_LABELS[seatId] ?? seatId}（${seatId}）`,
        });
      }
    }
    return out;
  };

  switch (act) {
    case 'stand': {
      const seatKeys = Object.keys(seats);
      const officeId =
        resolveOfficeId(seats, target) ??
        (target === undefined && seatKeys.length === 1 ? seatKeys[0] : target);
      if (officeId === undefined) {
        return aiErr(
          'missing-office',
          '参选需要指定公职 target（如 mayor / judge / 镇长 / 法官）。',
          '请从下方 candidates 选择公职 ID 后重试。',
          seatKeys.length > 0
            ? {
                candidates: seatKeys.map((id) => ({
                  id,
                  name: OFFICE_LABELS[id] ?? id,
                  kind: 'office',
                })),
              }
            : undefined,
        );
      }
      const label = OFFICE_LABELS[officeId] ?? officeId;
      const statement = text !== undefined && text.trim() !== '' ? text.trim() : `申请参选${label}`;
      return wrapResult(
        'gov',
        call('governance.stand', { office: officeId, statement }),
        `报名参选 ${label}（${officeId}）`,
      );
    }
    case 'withdraw_candidacy': {
      const officeId = resolveOfficeId(seats, target) ?? target;
      return wrapResult(
        'gov',
        call('governance.withdraw-candidacy', {
          ...(officeId === undefined ? {} : { office: officeId }),
        }),
        officeId === undefined ? '退出参选' : `退出参选 ${OFFICE_LABELS[officeId] ?? officeId}`,
      );
    }
    case 'elect':
    case 'vote': {
      if (target === undefined && value === undefined) {
        const targets = allBallotTargets();
        return aiErr(
          'missing-vote-target',
          '投票需要指定提案 ID，或公职/候选人。',
          '先调用 query_table(topic="gov") 查看当前投票中提案与各公职候选人名单。',
          targets.length > 0 ? { candidates: targets } : undefined,
        );
      }
      // 1. Proposal ID (exact or `proposal:<id>` prefix, in `target` or reversed in `value`) -> governance.vote.
      const lookupProposal = (raw: string | undefined) => {
        if (raw === undefined) return undefined;
        const cleaned = raw
          .trim()
          .replace(/^proposal:/iu, '')
          .trim();
        return cleaned === '' ? undefined : proposals[cleaned];
      };
      const proposal = lookupProposal(target) ?? lookupProposal(value);
      if (proposal !== undefined) {
        const voteRaw = lookupProposal(target) !== undefined ? value : target;
        const normalizedVal = voteRaw?.trim().toLowerCase();
        const choice =
          normalizedVal === 'no' || normalizedVal === 'false' || voteRaw === '反对'
            ? 'no'
            : normalizedVal === 'abstain' || voteRaw === '弃权'
              ? 'abstain'
              : 'yes';
        return wrapResult(
          'gov',
          call('governance.vote', {
            id: proposal.id,
            expectedRevision: proposal.revision,
            choice,
          }),
          `已对提案 ${proposal.id} 投出 ${choice}`,
        );
      }
      // 2. Election routing by real entity type (handles both target/value orders & Chinese aliases).
      const targetOffice = resolveOfficeId(seats, target);
      const valueOffice = resolveOfficeId(seats, value);
      const isVoteWord = (s: string | undefined): boolean =>
        s === undefined ||
        ['yes', 'no', 'abstain', 'true', 'false', '支持', '赞成', '反对', '弃权', '同意'].includes(
          s.trim().toLowerCase(),
        );

      let officeId: string | undefined;
      let candidateMatches: ReturnType<typeof resolveCandidatesFor> = [];
      if (targetOffice !== undefined && valueOffice === undefined) {
        officeId = targetOffice;
        if (value !== undefined && !isVoteWord(value)) {
          candidateMatches = resolveCandidatesFor(value, officeId);
        }
      } else if (valueOffice !== undefined && targetOffice === undefined) {
        officeId = valueOffice;
        if (target !== undefined && !isVoteWord(target)) {
          candidateMatches = resolveCandidatesFor(target, officeId);
        }
      } else if (targetOffice !== undefined && valueOffice !== undefined) {
        officeId = targetOffice;
      } else {
        candidateMatches = resolveCandidatesFor(target);
        if (candidateMatches.length === 0 && value !== undefined && !isVoteWord(value)) {
          candidateMatches = resolveCandidatesFor(value);
        }
      }

      if (candidateMatches.length === 1) {
        const chosen = candidateMatches[0]!;
        return wrapResult(
          'gov',
          call('governance.elect', {
            office: chosen.officeId,
            candidate: chosen.candidateId,
          }),
          `已为 ${OFFICE_LABELS[chosen.officeId] ?? chosen.officeId}（${chosen.officeId}）投票给 ${chosen.candidateName}（${chosen.candidateId}）`,
        );
      }
      if (candidateMatches.length > 1) {
        return aiErr(
          'ambiguous-candidate',
          '匹配到多个参选公职或候选人，请明确指定公职与唯一候选人 ID。',
          `例如 civic_governance(action="vote_election", office="${candidateMatches[0]!.officeId}", candidate_id="${candidateMatches[0]!.candidateId}")。`,
          {
            candidates: candidateMatches.map((m) => ({
              id: m.candidateId,
              name: m.candidateName,
              kind: 'candidate',
              detail: `参选 ${OFFICE_LABELS[m.officeId] ?? m.officeId}（${m.officeId}）`,
            })),
          },
        );
      }
      if (officeId !== undefined) {
        const cands = seatCandidateList(officeId);
        const label = OFFICE_LABELS[officeId] ?? officeId;
        return aiErr(
          'candidate-required',
          cands.length > 0
            ? `投票选${label}（${officeId}）需要明确指明候选人 ID，系统不会替你选人。`
            : `目前还没有居民报名参选${label}（${officeId}）。`,
          cands.length > 0
            ? `请从下方 candidates 中选择候选人，例如 civic_governance(action="vote_election", office="${officeId}", candidate_id="${cands[0]!.id}")。`
            : `如想参选，请调用 civic_governance(action="stand", office="${officeId}", text="申请参选${label}")。`,
          cands.length > 0 ? { candidates: cands } : undefined,
        );
      }
      const targets = allBallotTargets();
      return aiErr(
        'public-proposal-not-found',
        `找不到提案或当前在选候选人「${target ?? value ?? ''}」。`,
        targets.length > 0
          ? '请先核对下方当前有效提案或候选人名单后再投票（query_table(topic="gov")）。'
          : '请先调用 query_table(topic="gov") 查看当前有效提案 ID 与各公职候选人。',
        targets.length > 0 ? { candidates: targets } : undefined,
      );
    }
    case 'propose': {
      const billKind = value ?? (target !== undefined ? 'remove_officer' : undefined);
      if (billKind === 'remove_officer' && target !== undefined) {
        return wrapResult(
          'gov',
          call('governance.propose', {
            id: freshId('pet', input.actorId, input.requestId),
            text: text ?? `提请罢免 ${target}`,
            action: { kind: 'remove-officer', holderId: target, reason: text ?? '' },
          }),
          `已发起罢免提案：${target}`,
        );
      }
      if (billKind === 'invalidate_decision' && target !== undefined) {
        return wrapResult(
          'gov',
          call('governance.propose', {
            id: freshId('pet', input.actorId, input.requestId),
            text: text ?? `提请撤销决定 ${target}`,
            action: { kind: 'invalidate-decision', proposalId: target, reason: text ?? '' },
          }),
          `已发起撤销决定提案：${target}`,
        );
      }
      if (
        billKind === 'pay' &&
        target !== undefined &&
        amountYuan !== undefined &&
        amountYuan > 0
      ) {
        return execGov(
          {
            ...input,
            args: { ...input.args, act: 'public_spend' },
          },
          call,
        );
      }
      return aiErr(
        'gov-propose-needs-bill-kind',
        'propose_bill 需要明确指定 bill_kind（remove_officer | invalidate_decision | pay）与对应 bill_or_target_id。',
        '例如 civic_governance(action="propose_bill", bill_kind="remove_officer", bill_or_target_id="<holderId>", text="理由") 或发帖倡议 speak_or_post(kind="post", to_person="app-community", text="...")。',
      );
    }
    case 'object':
      return wrapResult(
        'gov',
        call('governance.object', {
          id: freshId('obj', input.actorId, input.requestId),
          ...(target === undefined ? {} : { proposalId: target }),
          ...(text === undefined ? {} : { text }),
        }),
      );
    case 'decree': {
      if (target !== undefined && amountYuan !== undefined && amountYuan > 0) {
        return execGov(
          {
            ...input,
            args: { ...input.args, act: 'public_spend' },
          },
          call,
        );
      }
      return aiErr(
        'gov-decree-needs-target-and-amount',
        '行政拨款令 decree 需要明确指定受助对象 bill_or_target_id、amount_yuan（>0）与事由 text。',
        '例如 civic_governance(action="decree", bill_or_target_id="<受助居民ID>", amount_yuan=500, text="困难补助")；公开号召请改用 speak_or_post(kind="post", to_person="app-community", text="...")。',
      );
    }
    case 'petition_remove':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请罢免 ${target ?? ''}`,
          action: { kind: 'remove-officer', holderId: target, reason: text ?? '' },
        }),
      );
    case 'petition_overturn':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请撤销决定 ${target ?? ''}`,
          action: { kind: 'invalidate-decision', proposalId: target, reason: text ?? '' },
        }),
      );
    case 'tax_pay':
      return wrapResult(
        'gov',
        featureCall(call, 'tax.pay', {
          assessmentId: target,
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
        }),
      );
    case 'public_spend': {
      if (
        parsePublicInfraTarget(target) !== undefined &&
        input.hooks?.onPublicInfraUpgrade !== undefined
      ) {
        const maxBudgetCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);
        if (amountYuan !== undefined && maxBudgetCents === undefined) {
          return aiErr(
            'invalid-amount',
            `基建投资预算上限 ${amountYuan} 无效（需为正数且最多两位小数）。`,
            `例如 civic_governance(action="public_spend", bill_or_target_id="${target}", amount_yuan=5000)。`,
          );
        }
        return input.hooks.onPublicInfraUpgrade({
          state: input.state,
          actorId: input.actorId,
          target: target!,
          ...(maxBudgetCents === undefined ? {} : { maxBudgetCents }),
          ...(text === undefined ? {} : { note: text }),
          requestId: input.requestId,
        });
      }
      const hasPublicDebt = input.manifest.townDefinition?.w3?.publicDebt !== undefined;
      const gov = input.state.world.publicGovernance;
      const offices = gov?.authority.offices;
      const payOffices = offices?.offices.filter((o) => o.actions.includes('pay')) ?? [];
      if (hasPublicDebt || gov?.authority.grant.payments === undefined || payOffices.length === 0) {
        return wrapResult(
          'gov',
          featureCall(call, 'public.spend', {
            service: text ?? 'general',
            ...(target === undefined ? {} : { payeeId: target }),
            ...(amountYuan === undefined ? {} : { amount: amountYuan }),
          }),
        );
      }
      const heldPayOffice = payOffices.find(
        (o) => offices?.seats[o.id]?.holder?.residentId === input.actorId,
      );
      const payOffice = heldPayOffice ?? payOffices[0]!;
      const treasuryCents = input.state.world.treasury ?? 0;
      const treasuryYuan = centsToYuan(treasuryCents);
      const checks = offices === undefined ? undefined : officeChecksOf(offices.policy);
      const dailyCapCents =
        checks === undefined
          ? undefined
          : Math.floor(checks.maxDailyPayShare * Math.max(0, treasuryCents));
      const paidTodayCents =
        offices === undefined
          ? 0
          : officePaidWithinDay(offices, payOffice.id, input.state.world.clock.now) +
            publicInfraSpentWithinDay(
              input.state.world,
              input.state.world.clock.now,
              offices.policy.dayMs,
            );
      const remainingCapYuan =
        dailyCapCents === undefined
          ? undefined
          : centsToYuan(Math.max(0, dailyCapCents - paidTodayCents));
      const reliefNote =
        input.state.world.publicRelief === undefined
          ? ''
          : `；每日自动救济规则当前为 ${input.state.world.publicRelief.current.terms.amount > 0 ? `${input.state.world.publicRelief.current.terms.axis}<${input.state.world.publicRelief.current.terms.below} 发 ${centsToYuan(input.state.world.publicRelief.current.terms.amount)} 元` : '关闭'}`;
      const budgetFacts = `当前镇财政余额 ${treasuryYuan} 元${remainingCapYuan === undefined ? '' : `，今日剩余可拨限额 ${remainingCapYuan} 元`}${reliefNote}`;
      if (target === undefined) {
        return aiErr(
          'recipient-required',
          `镇财政拨款必须指定具体受助对象 target（居民 ID/姓名、企业 ID/名称或集体账户 ID）。${budgetFacts}。`,
          '请填具体受助人后重试，例如 civic_governance(action="public_spend", bill_or_target_id="<受助居民ID>", amount_yuan=500, text="临时困难救济")；要看财政余额与今日限额可调 query_table(topic="gov")。',
          {
            current: {
              treasuryBalanceYuan: treasuryYuan,
              ...(remainingCapYuan === undefined ? {} : { remainingCapYuan }),
              officeId: payOffice.id,
            },
          },
        );
      }
      if (amountYuan === undefined || !Number.isFinite(amountYuan) || amountYuan <= 0) {
        return aiErr(
          'missing-amount',
          `镇财政拨款必须提供大于 0 的 amountYuan（元）。${budgetFacts}。`,
          `例如 civic_governance(action="public_spend", bill_or_target_id="${target}", amount_yuan=500, text="${text ?? '临时困难救济'}")。`,
          {
            current: {
              treasuryBalanceYuan: treasuryYuan,
              ...(remainingCapYuan === undefined ? {} : { remainingCapYuan }),
            },
          },
        );
      }
      const amountCents = yuanToCents(amountYuan);
      if (amountCents === undefined) {
        return aiErr(
          'invalid-amount',
          `拨款金额 ${amountYuan} 无效（需为正数且最多两位小数）。`,
          `例如 civic_governance(action="public_spend", bill_or_target_id="${target}", amount_yuan=500, text="${text ?? '临时困难救济'}")。`,
        );
      }
      let recipient: PublicPaymentRecipient | undefined;
      if (input.state.world.commonAccounts?.accounts[target] !== undefined) {
        recipient = { kind: 'common-account', id: target };
      } else if (
        input.state.world.publicBudget?.serviceBalances !== undefined &&
        Object.hasOwn(input.state.world.publicBudget.serviceBalances, target)
      ) {
        recipient = { kind: 'budget', service: target };
      } else {
        const resMatch = resolveResident(input.state, target, { manifest: input.manifest });
        if (resMatch.ok) {
          recipient = { kind: 'resident', id: resMatch.id };
        } else if (resMatch.err.error === 'ambiguous-resident') {
          return resMatch.err;
        } else {
          const entMatch = resolveEnterprise(input.state, target);
          if (entMatch.ok) {
            recipient = { kind: 'enterprise', id: entMatch.id };
          } else if (entMatch.err.error === 'ambiguous-enterprise') {
            return entMatch.err;
          }
        }
      }
      if (recipient === undefined) {
        return aiErr(
          'recipient-not-found',
          `找不到收款对象「${target}」（既不是本镇居民，也不是企业、集体账户或预算科目）。`,
          '请先调用 query_table(topic="people") 或 query_table(topic="business") 核对准确 ID 后重试。',
        );
      }
      const purpose = (text ?? '公共财政拨款').slice(0, 500);
      return wrapResult(
        'gov',
        call('governance.act', {
          office: payOffice.id,
          action: {
            kind: 'pay',
            source: { kind: 'treasury' },
            recipient,
            amount: amountYuan,
            purpose,
          },
          text: purpose,
        }),
        `从镇财政拨款 ${amountYuan} 元给 ${target}（${purpose}）`,
      );
    }
    case 'case_file':
      return executePlainCaseFile({
        state: input.state,
        manifest: input.manifest,
        actorId: input.actorId,
        ...(target === undefined ? {} : { target }),
        ...(amountYuan === undefined ? {} : { amountYuan }),
        ...(text === undefined ? {} : { text }),
        call,
      });
    case 'case_answer':
      return wrapResult('gov', call('cases.answer', { ref: target, text: text ?? '' }));
    case 'case_rule': {
      const normalizedRemedies = normalizeGovRemedies({
        state: input.state,
        ...(target === undefined ? {} : { caseId: target }),
        ...(remedies === undefined ? {} : { remedies }),
      });
      if (normalizedRemedies === undefined || normalizedRemedies.length === 0) {
        return aiErr(
          'remedies-required',
          'rule_case 必须明确提供 remedies[] 或设置 dismiss=true，系统不会默认驳回案件。',
          `例如 court_case(action="rule_case", target_id="${target ?? '<caseId>'}", text="判决理由", remedies=[{kind:"transfer", from_id:"<败诉方>", to_id:"<胜诉方>", amount_yuan:100}]) 或 dismiss=true。`,
        );
      }
      const ruleRes = call('cases.rule', {
        ref: target,
        text: text ?? '',
        remedies: normalizedRemedies,
      });
      if (!ruleRes.ok) return wrapResult('gov', ruleRes);
      const enforcement =
        target === undefined
          ? undefined
          : input.hooks?.onAfterCaseRule?.({
              actorId: input.actorId,
              caseId: target,
              requestId: input.requestId,
            });
      const enforcementNote =
        enforcement === undefined
          ? undefined
          : `强制执行完成：追回 ${centsToYuan(enforcement.totalRecoveredCents)} 元` +
            `${enforcement.wageClaimedCents > 0 ? `（含欠薪结清 ${centsToYuan(enforcement.wageClaimedCents)} 元）` : ''}` +
            `${enforcement.enterpriseCashSeizedCents > 0 ? `（含扣划企业现金 ${centsToYuan(enforcement.enterpriseCashSeizedCents)} 元）` : ''}` +
            `${enforcement.inventoryValueSeizedCents > 0 ? `（含查封抵债库存折价 ${centsToYuan(enforcement.inventoryValueSeizedCents)} 元）` : ''}` +
            `${enforcement.remainingJudgmentDebtCents > 0 ? `；尚余失信欠款 ${centsToYuan(enforcement.remainingJudgmentDebtCents)} 元已登记入征信失信账` : '；判决已全部履行完毕'}`;
      const enrichedData =
        enforcement === undefined || ruleRes.data === null || typeof ruleRes.data !== 'object'
          ? ruleRes.data
          : {
              ...(ruleRes.data as Record<string, unknown>),
              enforcement: {
                wageClaimedYuan: centsToYuan(enforcement.wageClaimedCents),
                enterpriseCashSeizedYuan: centsToYuan(enforcement.enterpriseCashSeizedCents),
                inventoryValueSeizedYuan: centsToYuan(enforcement.inventoryValueSeizedCents),
                totalRecoveredYuan: centsToYuan(enforcement.totalRecoveredCents),
                remainingJudgmentDebtYuan: centsToYuan(enforcement.remainingJudgmentDebtCents),
                dishonestRegistered: enforcement.dishonestRegistered,
              },
            };
      return {
        ok: true,
        tool: 'gov',
        data: enrichedData,
        ...(enforcementNote === undefined ? {} : { effects: [enforcementNote] }),
      };
    }
    case 'case_withdraw':
      return wrapResult('gov', call('cases.withdraw', { ref: target }));
    default:
      return aiErr(
        'invalid-gov-act',
        `不支持的政务操作「${act}」。`,
        '先调用 query_table(topic="gov") 查看可用政务与法院操作。',
      );
  }
}
