/**
 * Executors of the institution tools: `manage_property`, `bank_account`, `civic_governance` and
 * `court_case`.
 */
import { refusal } from '@aivilization/sim-core';
import {
  officeNoticeMs,
  officeNoticeOf,
  type PublicAction,
  type PublicPaymentRecipient,
} from '@aivilization/governance';
import { landAuctionAsk, parcelRightHolder } from '@aivilization/premises';
import { housingOccupancyRevision } from '@aivilization/society';
import {
  DEFAULT_MIN_FLOOR_AREA_SQM,
  landAuctionSettings,
  listedParcels,
  parsePublicInfraTarget,
  permitsOf,
  propertyRegistryOf,
  readW4BankingState,
  w3PropertyStateOf,
  mayVote,
} from '@aivilization/world';
import { freshId } from '../../mechanicalArguments';
import { readTime, yuanText } from '../../units/humanUnits';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  explained,
  refusedFor,
  formatTownTime,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiCandidate,
  type AiToolErr,
  type AiToolResult,
  type TownResult,
} from '../selfHeal';
import { stallText } from '../../property/buildingLines';
import type { BuildingBegun } from '../../property/building';
import { policyChange } from '../publicPolicies';
import { buildCreditRefusalForUnsecuredLoan, executePlainCaseFile } from '../../justiceCredit';
import {
  featureCall,
  wrapResult,
  type AiNativeCallFn,
  type ToolContext,
  type ToolInput,
} from './shared';

/** Basis points of a yearly percentage. */
const toBps = (percent: number): number => Math.round(percent * 100);

/** Why a building cannot begin: what to apply for first. */
function buildBlockedHint(
  input: ToolInput<'manage_property'>,
  res: TownResult,
): string | undefined {
  const parcelId = input.args.parcel_id!;
  const permits = Object.values(permitsOf(input.state.world)).filter(
    (one) => one.parcelId === parcelId,
  );
  if (
    refusedFor(res, 'construction:parcel-not-held') !== undefined ||
    refusedFor(res, 'construction:builder-not-holder') !== undefined
  )
    return `地块「${parcelId}」不在你名下，要先有使用权才能开工。你名下的地和能申请的公地见 query_table(topic="property")。`;
  if (refusedFor(res, 'construction:permit-required') === undefined) return undefined;
  return permits.some((one) => one.status === 'applied')
    ? '许可已经申请了，在等镇长批；批下来会写在你的简报里，那时再开工。'
    : `先调用 manage_property(action="permit_apply", parcel_id="${parcelId}", building_use="<用途>", area_sqm=<面积>) 申请开发许可，获批后再开工。`;
}

/** Has a building put up, by a crew of one's own or by another firm. */
function build(input: ToolInput<'manage_property'>, call: AiNativeCallFn): AiToolResult {
  const { args, state } = input;
  const what = {
    parcelId: args.parcel_id,
    ...(args.area_sqm === undefined ? {} : { floorAreaSqm: args.area_sqm }),
    ...(args.building_spec === undefined ? {} : { specId: args.building_spec }),
  };
  if (args.action === 'build') {
    const res = featureCall(call, 'building.start', {
      ...what,
      budget: args.budget_yuan,
      wagePerDay: args.daily_wage_yuan,
      hands: args.open_slots,
      buyFrom: args.buy_from,
    });
    if (!res.ok) return enrichRefusal(res, hintOf(buildBlockedHint(input, res)));
    const { enterpriseId, placeId, hours, coveredPercent, townCents, portCents, stall } =
      res.data as BuildingBegun;
    const dayMs = dayLengthOfState(state);
    return aiOk({ firmId: enterpriseId, placeId, workHours: Math.round(hours) }, [
      `工地开了：${placeId}。班子 ${enterpriseId} 拿着你给的 ${args.budget_yuan} 元，在招 ${args.open_slots} 人，日工资 ${args.daily_wage_yuan} 元`,
      `买料花了 ${yuanText(townCents + portCents)}（镇上 ${yuanText(townCents)}，口岸 ${yuanText(portCents)}），料够盖到 ${coveredPercent}%`,
      `熟手来干还要 ${Math.round(hours)} 个工时，新手更久：有人来干才会盖起来，干完就完工，到时会叫醒你`,
      ...(stall === undefined
        ? []
        : [stallText(stall, { enterpriseId, reach: coveredPercent }, dayMs)]),
    ]);
  }
  const firm = resolveEnterprise(state, args.firm_id!);
  if (!firm.ok) return firm.err;
  const due = readTime(args.due_time!, state.world.clock.now, dayLengthOfState(state));
  if (due === undefined) return explained(refusal('due-unreadable'), dayLengthOfState(state));
  const res = featureCall(call, 'building.contract', {
    ...what,
    enterpriseId: firm.id,
    price: args.price_yuan,
    ...(args.amount_yuan === undefined ? {} : { amount: args.amount_yuan }),
    due,
  });
  return res.ok
    ? aiOk(res.data ?? null, [
        `向「${firm.name}」提出：包工包料盖 ${args.parcel_id}，总价 ${args.price_yuan} 元${args.amount_yuan === undefined ? '' : `，先付 ${args.amount_yuan} 元`}，${args.due_time} 前盖好；对方答应了才开工，买料雇人都归他们`,
      ])
    : enrichRefusal(res, hintOf(buildBlockedHint(input, res)));
}
const hintOf = (nextHint: string | undefined) => (nextHint === undefined ? {} : { nextHint });

function availableParcelCandidates(input: ToolContext, useFilter?: string): AiCandidate[] {
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  if (landTerms === undefined) return [];
  const granted = w3PropertyStateOf(input.state.world).landGrants ?? {};
  const auctionCfg = landAuctionSettings(landTerms);
  const now = input.state.world.clock.now;
  return listedParcels(input.state.world, landTerms)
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

function heldParcelCandidates(input: ToolContext): AiCandidate[] {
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

/** A resident or firm as the ID an institution records. */
function resolveParty(
  input: ToolContext,
  ref: string,
):
  | {
      readonly ok: true;
      readonly kind: 'resident' | 'enterprise';
      readonly id: string;
      readonly name: string;
    }
  | { readonly ok: false; readonly err: AiToolErr } {
  const person = resolveResident(input.state, ref, { manifest: input.manifest });
  if (person.ok) return { ok: true, kind: 'resident', id: person.id, name: person.name };
  if (person.err.error === 'ambiguous-resident') return person;
  const firm = resolveEnterprise(input.state, ref);
  if (firm.ok) return { ok: true, kind: 'enterprise', id: firm.id, name: firm.name };
  return firm.err.error === 'ambiguous-enterprise' ? firm : person;
}

export function execManageProperty(
  input: ToolInput<'manage_property'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const floorAreaSqm =
    args.area_sqm ??
    input.manifest.townDefinition?.w3?.permits?.defaultFloorAreaSqm ??
    DEFAULT_MIN_FLOOR_AREA_SQM;
  switch (args.action) {
    case 'land_grant':
      return landGrant(input, call);
    case 'permit_apply': {
      const maxHeightM = input.manifest.townDefinition?.w3?.permits?.maximumHeightM ?? 3;
      const held = heldParcelCandidates(input);
      return wrapResult(
        featureCall(call, 'permit.apply', {
          parcelId: args.parcel_id,
          ...(args.building_use === undefined ? {} : { use: args.building_use }),
          floorAreaSqm,
          heightM: Math.min(3, maxHeightM),
        }),
        `为地块 ${args.parcel_id} 申请开发许可（${floorAreaSqm}㎡）`,
        held.some((parcel) => parcel.id === args.parcel_id)
          ? undefined
          : `你没有地块「${args.parcel_id}」的使用权。${held.length > 0 ? `你名下的地块：${held.map((parcel) => parcel.id).join('、')}。` : '先用 manage_property(action="land_grant", parcel_id="<地块ID>") 拿地，公地见 query_table(topic="property")。'}`,
      );
    }
    case 'permit_decide':
      return wrapResult(
        featureCall(call, 'permit.decide', {
          permitId: args.permit_id,
          decision: args.decision,
          ...(args.reason === undefined ? {} : { reason: args.reason }),
        }),
        `许可 ${args.permit_id}：${args.decision === 'grant' ? '批准' : '驳回'}`,
      );
    case 'build':
    case 'build_contract':
      return build(input, call);
    case 'sell':
    case 'pledge': {
      const other = resolveParty(input, args.to_person!);
      if (!other.ok) return other.err;
      const sells = args.action === 'sell';
      const amount = sells ? args.price_yuan : args.amount_yuan;
      const result = featureCall(call, sells ? 'property.sell' : 'property.lien', {
        propertyId: args.property_id,
        counterpartyId: other.id,
        ...(sells ? { price: amount } : { amount }),
      });
      // The same terms the other side had already offered are an acceptance.
      const done =
        (result.data as { readonly status?: unknown } | null | undefined)?.status === 'accepted';
      return wrapResult(
        result,
        sells
          ? `${done ? '成交：' : '向对方提出：'}${args.property_id}，${amount} 元，另一方 ${other.name}${done ? '' : '；对方答应了才成交'}`
          : `${done ? '抵押登记好了：' : '向对方提出抵押：'}${args.property_id}，担保 ${amount} 元，另一方 ${other.name}${done ? '' : '；对方答应了才登记'}`,
      );
    }
    case 'release_pledge':
      return wrapResult(
        featureCall(call, 'property.release', {
          propertyId: args.property_id,
          lienId: args.pledge_id,
        }),
        `解除抵押 ${args.pledge_id}`,
      );
    case 'home_move': {
      const place = resolvePlace(input.state, args.place_id!);
      if (!place.ok) return place.err;
      return wrapResult(
        call('world.choose_residence', { locationId: place.id }),
        `搬到 ${placeNameOf(input.state, place.id)}（${place.id}）`,
      );
    }
    case 'home_leave': {
      const { agents, housingOccupancy } = input.state.world;
      const home = agents[input.actorId]?.residenceLocationId;
      if (home == null) return aiErr('no-residence', '你现在没有登记的住处。', '不用搬离。');
      return wrapResult(
        call('housing.leave', {
          expectedResidenceId: home,
          expectedRevision:
            housingOccupancy === undefined
              ? 0
              : housingOccupancyRevision(housingOccupancy, input.actorId),
        }),
        `搬离 ${placeNameOf(input.state, home)}，不再登记住在那里`,
      );
    }
    case 'home_upgrade':
      return upgradeHome(input, call);
    case 'utility_connect':
      return wrapResult(
        featureCall(call, 'utility.connect', { connectionId: args.connection_id }),
        `接通 ${args.connection_id}`,
      );
  }
}

function landGrant(input: ToolInput<'manage_property'>, call: AiNativeCallFn): AiToolResult {
  const parcelId = input.args.parcel_id!;
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const openParcels = availableParcelCandidates(input, input.args.building_use);
  const allGrantable = landTerms === undefined ? [] : listedParcels(input.state.world, landTerms);
  const resolved = resolveParcelId(
    parcelId,
    allGrantable.map((p) => ({
      parcelId: p.parcelId,
      ...(p.districtId === undefined ? {} : { districtId: p.districtId }),
    })),
  );
  if (!resolved.ok) {
    return aiErr(
      resolved.matches.length > 1 ? 'ambiguous-parcel' : refusal('land-grant:unknown-parcel'),
      resolved.matches.length > 1
        ? `「${parcelId}」匹配到多个地块，请改传唯一 parcel_id。`
        : `找不到名为「${parcelId}」的可申请公地。`,
      openParcels.length > 0
        ? '从下方选一个编号填进 parcel_id，价款要一次付清。'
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
  const offerYuan = input.args.price_yuan ?? autoOfferYuan;
  const grantRes = featureCall(call, 'land.grant', {
    parcelId: resolved.parcelId,
    ...(offerYuan === undefined ? {} : { offer: offerYuan }),
    ...(parcel?.method === 'homestead-allocation' ? { homestead: true } : {}),
  });
  return wrapResult(
    grantRes,
    `申请批地 ${resolved.parcelId}${offerYuan === undefined ? '' : `（报价 ${offerYuan} 元）`}`,
  );
}

function upgradeHome(input: ToolInput<'manage_property'>, call: AiNativeCallFn): AiToolResult {
  const me = input.state.world.agents[input.actorId];
  const currentTier = me?.residentialTier ?? 1;
  const upgradePolicy = input.policies.residentialTierUpgrade;
  const maxTier =
    upgradePolicy?.maxResidentialTier ??
    (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
      ? Math.max(...upgradePolicy.costs.map((entry) => entry.targetResidentialTier))
      : undefined);
  if (maxTier !== undefined && currentTier >= maxTier) {
    return aiErr(
      'already-max-residential-tier',
      `你当前已处于最高居住档位（${currentTier} 级），无需继续升级。`,
      '可调用 query_table(topic="property") 查看名下房产与可开发地块。',
      { current: { residentialTier: currentTier, maxResidentialTier: maxTier } },
    );
  }
  const targetResidentialTier = currentTier + 1;
  const nextCost = upgradePolicy?.costs.find(
    (entry) => entry.targetResidentialTier === targetResidentialTier,
  );
  let aidedNote: string | undefined;
  let upgradeRes = call('world.upgrade_home', { targetResidentialTier });
  // The household is asked only when money is all that is missing: nothing moves for an upgrade
  // that is refused anyway.
  if (
    refusedFor(upgradeRes, 'balance-short') !== undefined &&
    nextCost?.currencyCost !== undefined &&
    me !== undefined &&
    Object.entries(nextCost.inventoryCosts ?? {}).every(
      ([good, need]) => (me.inventory[good] ?? 0) >= need,
    )
  ) {
    const shortfallCents = Math.round(nextCost.currencyCost - me.balance);
    const aid = input.hooks.onHouseholdMutualAid({
      actorId: input.actorId,
      shortfallCents,
      purposeNote: `家庭住宅升级至 ${targetResidentialTier} 档互济`,
      requestId: input.requestId,
    });
    if (aid.ok) {
      aidedNote = `配偶（${residentNameOf(input.state, aid.spouseId, input.manifest)}）共同家用分担 ${centsToYuan(aid.amountCents)} 元`;
      upgradeRes = call('world.upgrade_home', { targetResidentialTier });
    }
  }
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
    return enrichRefusal(upgradeRes, {
      ...(reqSummary === undefined
        ? {}
        : {
            nextHint: `${reqSummary}。调用 query_table(topic="property") 可查看完整升级条件。`,
          }),
    });
  }
  return wrapResult(
    upgradeRes,
    `居住档位由 ${currentTier} 级升至 ${targetResidentialTier} 级${aidedNote === undefined ? '' : `（${aidedNote}）`}`,
  );
}

export function execBankAccount(
  input: ToolInput<'bank_account'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const amount = args.amount_yuan;
  switch (args.action) {
    case 'deposit':
      if (args.bank_id !== undefined) break;
      return wrapResult(call('world.deposit', { amount }), `存入 ${amount} 元`);
    case 'withdraw':
      if (args.bank_id !== undefined) break;
      return withdrawSavings(input, call);
    case 'borrow':
      return borrow(input, call);
    case 'repay': {
      if (args.bank_id !== undefined) break;
      return input.hooks.onMortgageRepay({
        actorId: input.actorId,
        ...(args.loan_id === undefined ? {} : { loanId: args.loan_id }),
        amountCents: yuanToCents(amount)!,
        requestId: input.requestId,
      });
    }
    case 'escrow_lock': {
      const beneficiary = resolveParty(input, args.to_person!);
      if (!beneficiary.ok) return beneficiary.err;
      const escrowId = freshId('escrow', input.actorId, input.requestId);
      const locked = call('deposits.lock', {
        id: escrowId,
        amount,
        beneficiaryId: beneficiary.id,
        purpose: args.purpose ?? '押金',
      });
      return wrapResult(
        locked.ok ? { ...locked, data: { escrowId } } : locked,
        `托管押金 ${amount} 元，受益人 ${beneficiary.name}`,
      );
    }
    case 'escrow_release':
    case 'escrow_settle': {
      const escrow = input.state.world.residentCommerce?.deposits[args.escrow_id!];
      if (escrow === undefined)
        return aiErr(
          'escrow-not-found',
          `找不到托管押金「${args.escrow_id}」。`,
          '先调用 query_table(topic="bank", scope="mine") 核对押金 ID。',
        );
      const releases = args.action === 'escrow_release';
      return wrapResult(
        call(releases ? 'deposits.release' : 'deposits.settle', {
          id: escrow.id,
          expectedRevision: escrow.revision,
        }),
        releases ? `退还押金 ${escrow.id}` : `押金 ${escrow.id} 付给受益人`,
      );
    }
    default:
      break;
  }
  return useCommercialBank(input, call);
}

function withdrawSavings(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const amount = input.args.amount_yuan;
  const result = call('world.withdraw', { amount });
  const firm = result.ok
    ? undefined
    : Object.values(input.state.world.enterprises)
        .filter(
          (e) => e.status === 'active' && e.ownerAgentId === input.actorId && e.balance >= 100,
        )
        .sort((a, b) => b.balance - a.balance)[0];
  return wrapResult(
    result,
    `取出 ${amount} 元`,
    firm === undefined || refusedFor(result, 'withdrawal-exceeds-deposit') === undefined
      ? undefined
      : `这里只能取你个人的存款。你的企业「${firm.name}」账上有 ${centsToYuan(firm.balance)} 元，要拿出来用 manage_enterprise(action="dividend", firm_id="${firm.enterpriseId}", amount_yuan=<元>)。`,
  );
}

function borrow(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const { amount_yuan: amount, collateral_id: collateralRef } = input.args;
  if (collateralRef !== undefined)
    return input.hooks.onMortgageBorrow({
      actorId: input.actorId,
      collateralRef,
      principalCents: yuanToCents(amount)!,
      requestId: input.requestId,
    });
  return (
    buildCreditRefusalForUnsecuredLoan(input.state, input.actorId) ??
    wrapResult(call('world.borrow', { amount }), `向镇银行信用借款 ${amount} 元（无抵押）`)
  );
}

function useCommercialBank(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const banks = Object.values(readW4BankingState(input.state.world)?.banks ?? {});
  const bank =
    args.bank_id === undefined
      ? banks.length === 1
        ? banks[0]
        : undefined
      : banks.find((entry) => entry.bankId === args.bank_id || entry.name === args.bank_id);
  if (bank === undefined)
    return aiErr(
      banks.length === 0
        ? 'no-commercial-bank'
        : args.bank_id === undefined
          ? 'bank-id-required'
          : 'bank-not-found',
      banks.length === 0
        ? `本镇没有商业银行，办不了「${args.action}」。`
        : args.bank_id === undefined
          ? '本镇不止一家商业银行，请说明是哪一家。'
          : `找不到商业银行「${args.bank_id}」。`,
      banks.length === 0
        ? '在镇银行存取借还不用填 bank_id，例如 bank_account(action="deposit", amount_yuan=<元>)。'
        : '从下方 candidates 选一个 ID 作为 bank_id 重试。',
      {
        candidates: banks.map((entry) => ({
          id: entry.bankId,
          name: entry.name,
          kind: 'bank',
          detail: entry.status,
        })),
      },
    );
  const bankId = bank.bankId;
  const amountCents = yuanToCents(args.amount_yuan);
  const run = (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
    summary: string,
  ): AiToolResult =>
    wrapResult(featureCall(call, operation, { bankId, ...payload }), `${bank.name}：${summary}`);
  switch (args.action) {
    case 'open_account':
      return run('bank.account.open', {}, '开户');
    case 'deposit':
      return run('bank.deposit', { amountCents }, `存入 ${args.amount_yuan} 元`);
    case 'withdraw':
      return run('bank.withdraw', { amountCents }, `取出 ${args.amount_yuan} 元`);
    case 'transfer':
      return run(
        'bank.transfer',
        { toBankId: bankId, toAccountId: args.to_account_id, amountCents },
        `转账 ${args.amount_yuan} 元到 ${args.to_account_id}`,
      );
    case 'open_term':
      return run(
        'bank.term.open',
        { amountCents, termDays: args.term_days },
        `定期存入 ${args.amount_yuan} 元，${args.term_days} 天`,
      );
    case 'close_term':
      return run('bank.term.close', { termId: args.term_id }, `支取定期 ${args.term_id}`);
    case 'post_rate':
      return run(
        'bank.rates.post',
        { rates: [{ product: args.product, rateBps: toBps(args.rate_percent!) }] },
        `${args.product} 年利率挂牌 ${args.rate_percent}%`,
      );
    case 'offer_loan': {
      const borrower = resolveParty(input, args.to_person!);
      if (!borrower.ok) return borrower.err;
      return run(
        'bank.loan.offer',
        {
          borrowerId: borrower.id,
          principalCents: amountCents,
          rateBps: toBps(args.rate_percent!),
          termDays: args.term_days,
        },
        `向 ${borrower.name} 提供贷款 ${args.amount_yuan} 元，年利率 ${args.rate_percent}%，${args.term_days} 天`,
      );
    }
    case 'accept_loan':
      return run(
        'bank.loan.accept',
        { offerId: args.loan_offer_id },
        `接受贷款 ${args.loan_offer_id}`,
      );
    case 'repay':
      if (args.loan_id === undefined)
        return aiErr(
          'missing-argument',
          '还商业银行的贷款要说明是哪一笔 loan_id。',
          '贷款 ID 见 query_table(topic="bank", scope="mine")。',
        );
      return run(
        'bank.loan.repay',
        { loanId: args.loan_id, amountCents },
        `归还贷款 ${args.loan_id} ${args.amount_yuan} 元`,
      );
    case 'borrow':
    case 'escrow_lock':
    case 'escrow_release':
    case 'escrow_settle':
      throw new Error(`not-a-commercial-bank-action:${args.action}`);
  }
}

const OFFICE_NAMES = { mayor: '镇长', judge: '法官' } as const;

export function execCivicGovernance(
  input: ToolInput<'civic_governance'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const authority = input.state.world.publicGovernance?.authority;
  // A committed office act is what `petition_overturn` later names as `decision_id`.
  const done = (result: ReturnType<AiNativeCallFn>, summary: string): AiToolResult => {
    const id = (result.data as { readonly id?: unknown } | null | undefined)?.id;
    const act = typeof id === 'string' && authority?.offices?.seats[id] === undefined;
    return wrapResult(
      result.ok ? { ...result, data: act ? { decisionId: id } : null } : result,
      summary,
    );
  };
  switch (args.action) {
    case 'stand':
      return done(
        call('governance.stand', {
          office: args.office,
          statement: args.text ?? `竞选${OFFICE_NAMES[args.office!]}`,
        }),
        `报名竞选${OFFICE_NAMES[args.office!]}`,
      );
    case 'withdraw_candidacy':
      return done(
        call('governance.withdraw-candidacy', { office: args.office }),
        `退出${OFFICE_NAMES[args.office!]}竞选`,
      );
    case 'vote_election':
      return voteElection(input, call);
    case 'vote_bill':
    case 'object_bill': {
      const billId = args.bill_id!.replace(/^proposal:/u, '');
      const bill = authority?.proposals[billId];
      if (bill === undefined) {
        const voting = Object.values(authority?.proposals ?? {}).filter(
          (p) => p.status === 'voting',
        );
        return aiErr(
          'bill-not-found',
          `找不到议案「${args.bill_id}」。`,
          voting.length > 0
            ? '从下方正在表决的议案里选一个 ID 作为 bill_id。'
            : '现在没有正在表决的议案。选人投票用 civic_governance(action="vote_election", office="mayor", candidate_id="<候选人ID>")。',
          {
            candidates: voting.map((p) => ({ id: p.id, name: p.text.slice(0, 40), kind: 'bill' })),
          },
        );
      }
      if (args.action === 'object_bill')
        return done(
          call('governance.object', {
            id: freshId('obj', input.actorId, input.requestId),
            proposalId: bill.id,
            text: args.text,
          }),
          `对议案 ${bill.id} 提出异议`,
        );
      return done(
        call('governance.vote', {
          id: bill.id,
          expectedRevision: bill.revision,
          choice: args.choice,
        }),
        `对议案 ${bill.id} 投了${{ yes: '赞成', no: '反对', abstain: '弃权' }[args.choice!]}`,
      );
    }
    case 'propose_bill': {
      const change = policyChange(input, args.policy_key!, args.policy_value!);
      if (!change.ok) return change.err;
      return proposeBill(
        input,
        call,
        change.action,
        args.text ??
          `把「${change.policy.name}」从 ${change.policy.value}${change.policy.unit} 改为 ${args.policy_value}${change.policy.unit}`,
      );
    }
    case 'decree': {
      const change = policyChange(input, args.policy_key!, args.policy_value!);
      if (!change.ok) return change.err;
      const { policy, action } = change;
      const office = officeHeldFor(input, action.kind);
      if (office === undefined || policy.changedBy !== 'decree')
        return aiErr(
          'office-required',
          policy.changedBy === 'decree'
            ? `只有能管「${policy.name}」的现任公职人员可以直接颁布。`
            : `「${policy.name}」只能由居民投票修改。`,
          mayVote(input.state.world, input.actorId)
            ? `可以提交表决：civic_governance(action="propose_bill", policy_key="${policy.key}", policy_value="${args.policy_value}")。`
            : '有选举权的居民可以提交表决；你还没有，条件和你的进度见 query_table(topic="gov")。',
        );
      const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
      const told = `「${policy.name}」由 ${policy.value}${policy.unit} 改为 ${args.policy_value}${policy.unit}`;
      const notice = authority?.offices && officeNoticeOf(authority.offices.policy);
      const wait = notice && officeNoticeMs(notice, action, input.state.world.treasury ?? 0);
      return done(
        call('governance.act', {
          office,
          action,
          text: args.text === undefined ? told : `${told}：${args.text}`,
        }),
        `颁布：${told}，${wait ? `${formatTownTime(input.state.world.clock.now + wait, dayMs)} 起` : '现在就'}生效`,
      );
    }
    case 'public_spend':
      return publicSpend(input, call);
    case 'petition_remove': {
      const officer = resolveResident(input.state, args.person_id!, { manifest: input.manifest });
      if (!officer.ok) return officer.err;
      const seat = Object.entries(authority?.offices?.seats ?? {}).find(
        ([, entry]) => entry.holder?.residentId === officer.id,
      );
      if (seat === undefined)
        return aiErr(
          'not-an-officer',
          `${officer.name} 现在没有担任公职。`,
          '现任公职人员见 query_table(topic="gov")。',
        );
      return proposeBill(
        input,
        call,
        { kind: 'remove-officer', officeId: seat[0], holderId: officer.id, reason: args.text! },
        `罢免 ${officer.name}：${args.text}`,
      );
    }
    case 'petition_overturn': {
      const id = args.decision_id!;
      const decision = authority?.proposals[id] ?? authority?.offices?.acts[id];
      if (decision === undefined)
        return aiErr(
          'decision-not-found',
          `找不到决定「${id}」。`,
          '已生效的议案和公职决定见 query_table(topic="gov")。',
        );
      return proposeBill(
        input,
        call,
        {
          kind: 'invalidate-decision',
          proposalId: id,
          expectedRevision: decision.revision,
          reason: args.text!,
        },
        `撤销决定 ${id}：${args.text}`,
      );
    }
    case 'tax_pay':
      return done(
        featureCall(call, 'tax.pay', {
          assessmentId: args.assessment_id,
          ...(args.amount_yuan === undefined ? {} : { amount: args.amount_yuan }),
        }),
        `缴纳税单 ${args.assessment_id}`,
      );
    case 'migrate': {
      const cashCents = args.amount_yuan === undefined ? 0 : yuanToCents(args.amount_yuan)!;
      if (args.move_kind === 'return')
        return done(featureCall(call, 'migrate.return', { cashCents }), '启程回原来的镇');
      if (args.to_town_id === undefined)
        return aiErr(
          'missing-argument',
          '没有说要去哪个镇。',
          '补上 to_town_id；邻镇见 query_table(topic="gov")。',
        );
      return done(
        featureCall(call, 'migrate.depart', {
          toTown: args.to_town_id,
          mode: args.move_kind,
          cashCents,
        }),
        `${args.move_kind === 'settle' ? '迁往' : '暂住'} ${args.to_town_id}，随身带 ${args.amount_yuan ?? 0} 元`,
      );
    }
    case 'leave_town': {
      const left = featureCall(call, 'town.leave', {});
      const { takenCents = 0 } = (left.data ?? {}) as { readonly takenCents?: number };
      return done(
        left,
        `离开了这个镇，不再是这里的居民，带走现金 ${centsToYuan(takenCents)} 元和随身的东西`,
      );
    }
  }
}

/** The office the resident holds that may issue this kind of action. */
function officeHeldFor(input: ToolContext, kind: PublicAction['kind']): string | undefined {
  const offices = input.state.world.publicGovernance?.authority.offices;
  return offices?.offices.find(
    (office) =>
      (office.actions as readonly string[]).includes(kind) &&
      offices.seats[office.id]?.holder?.residentId === input.actorId,
  )?.id;
}

function voteElection(input: ToolInput<'civic_governance'>, call: AiNativeCallFn): AiToolResult {
  const office = input.args.office!;
  const wanted = input.args.candidate_id!;
  // Who may not vote hears that first, not how to stand or whom to pick.
  if (!mayVote(input.state.world, input.actorId))
    return wrapResult(call('governance.elect', { office, candidate: wanted }), '投票');
  const seat = input.state.world.publicGovernance?.authority.offices?.seats[office];
  const standing = Object.values(seat?.candidates ?? {})
    .sort((a, b) => a.order - b.order || a.residentId.localeCompare(b.residentId, 'en'))
    .map((candidate) => ({
      id: candidate.residentId,
      name: residentNameOf(input.state, candidate.residentId, input.manifest),
      kind: 'candidate',
      detail: candidate.statement,
    }));
  const matches = standing.filter(({ id, name }) => id === wanted || name === wanted);
  const chosen = matches.length === 1 ? matches[0]! : undefined;
  if (chosen === undefined)
    return aiErr(
      matches.length > 1 ? 'ambiguous-candidate' : 'candidate-not-found',
      standing.length === 0
        ? `还没有人报名竞选${OFFICE_NAMES[office]}。`
        : `「${wanted}」不在${OFFICE_NAMES[office]}候选人名单里，或有人同名。`,
      standing.length === 0
        ? `想参选就调用 civic_governance(action="stand", office="${office}")。`
        : '从下方 candidates 选一个 ID 作为 candidate_id 重试。',
      { candidates: standing },
    );
  return wrapResult(
    call('governance.elect', { office, candidate: chosen.id }),
    `${OFFICE_NAMES[office]}选举投给 ${chosen.name}（${chosen.id}）`,
  );
}

/** Puts a complete action to the residents' vote; counting and carrying it out are automatic. */
function proposeBill(
  input: ToolInput<'civic_governance'>,
  call: AiNativeCallFn,
  action: PublicAction,
  text: string,
): AiToolResult {
  const authority = input.state.world.publicGovernance?.authority;
  const now = input.state.world.clock.now;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const votingMs = Math.min(
    Math.max(dayMs, authority?.procedure.minimumVotingMs ?? 0),
    authority?.procedure.maximumVotingMs ?? dayMs,
  );
  const closesAt = now + votingMs;
  const billId = freshId('bill', input.actorId, input.requestId);
  const proposed = call('governance.propose', {
    id: billId,
    text,
    action,
    closesAt,
    expectedProcedureRevision: authority?.procedureRevision ?? 0,
  });
  return wrapResult(
    proposed.ok ? { ...proposed, data: { billId } } : proposed,
    `议案已提交表决，${formatTownTime(closesAt, dayMs)} 截止；通过后自动生效`,
  );
}

function publicSpend(input: ToolInput<'civic_governance'>, call: AiNativeCallFn): AiToolResult {
  const target = input.args.to_account!;
  const amountYuan = input.args.amount_yuan!;
  const text = input.args.text;
  if (parsePublicInfraTarget(target) !== undefined) {
    return input.hooks.onPublicInfraUpgrade({
      actorId: input.actorId,
      target,
      maxBudgetCents: yuanToCents(amountYuan)!,
      ...(text === undefined ? {} : { note: text }),
      requestId: input.requestId,
    });
  }
  const gov = input.state.world.publicGovernance;
  const offices = gov?.authority.offices;
  const payOffices = offices?.offices.filter((o) => o.actions.includes('pay')) ?? [];
  if (gov?.authority.grant.payments === undefined || payOffices.length === 0)
    return aiErr(
      'public-spend-not-available',
      '本镇没有能动用公款的公职。',
      '想让镇上出钱，可以用 civic_governance(action="propose_bill", …) 改救济等政策。',
    );
  const office = officeHeldFor(input, 'pay') ?? payOffices[0]!.id;
  let recipient: PublicPaymentRecipient;
  if (input.state.world.commonAccounts?.accounts[target] !== undefined) {
    recipient = { kind: 'common-account', id: target };
  } else if (
    input.state.world.publicBudget?.serviceBalances !== undefined &&
    Object.hasOwn(input.state.world.publicBudget.serviceBalances, target)
  ) {
    recipient = { kind: 'budget', service: target };
  } else {
    const party = resolveParty(input, target);
    if (!party.ok) return party.err;
    recipient = { kind: party.kind, id: party.id };
  }
  const purpose = (text ?? '公共财政拨款').slice(0, 500);
  return wrapResult(
    call('governance.act', {
      office,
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

export function execCourtCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  switch (args.action) {
    case 'file':
      return executePlainCaseFile({
        state: input.state,
        manifest: input.manifest,
        actorId: input.actorId,
        against: args.against!,
        ...(args.amount_yuan === undefined ? {} : { amountYuan: args.amount_yuan }),
        text: args.text!,
        call,
      });
    case 'answer':
      return wrapResult(
        call('cases.answer', { ref: args.case_id, text: args.text }),
        `已就案件 ${args.case_id} 答辩`,
      );
    case 'withdraw':
      return wrapResult(
        call('cases.withdraw', { ref: args.case_id }),
        `已撤回案件 ${args.case_id}`,
      );
    case 'rule':
      return ruleCase(input, call);
  }
}

type Remedy = NonNullable<ToolInput<'court_case'>['args']['remedies']>[number];

/** A remedy in the court's own terms, or the fields it still needs. */
function courtRemedy(
  remedy: Remedy,
  parties: { readonly from?: string | undefined; readonly to?: string | undefined },
  now: number,
  dayMs: number,
): { readonly remedy: Readonly<Record<string, unknown>> } | { readonly missing: string } {
  const { kind, amount_yuan: amount, due_time: due } = remedy;
  const from = remedy.from_id ?? parties.from;
  const to = remedy.to_id ?? parties.to;
  switch (kind) {
    case 'dismiss':
      return { remedy: { kind } };
    case 'discharge':
      return remedy.obligation_id === undefined
        ? { missing: 'obligation_id' }
        : { remedy: { kind, obligation: remedy.obligation_id } };
    case 'fine':
      return amount === undefined ? { missing: 'amount_yuan' } : { remedy: { kind, from, amount } };
    case 'transfer':
      return amount === undefined
        ? { missing: 'amount_yuan' }
        : { remedy: { kind, from, to, amount } };
    case 'judgment-obligation':
      return amount === undefined || due === undefined || readTime(due, now, dayMs) === undefined
        ? { missing: 'amount_yuan、due_time（如 7 天后）' }
        : { remedy: { kind, debtor: from, creditor: to, amount, due } };
  }
}

function ruleCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const caseId = input.args.case_id!;
  const now = input.state.world.clock.now;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const kase = input.state.agreements?.cases[caseId];
  const parties = { from: kase?.respondentId, to: kase?.filerId };
  const remedies: Readonly<Record<string, unknown>>[] = [];
  for (const [index, remedy] of input.args.remedies!.entries()) {
    const read = courtRemedy(remedy, parties, now, dayMs);
    if ('missing' in read)
      return aiErr(
        'missing-argument',
        `remedies[${index}]（${remedy.kind}）需要 ${read.missing}。`,
        '补齐后重试；判决还没有作出。',
      );
    remedies.push(read.remedy);
  }
  const ruleRes = call('cases.rule', { ref: caseId, text: input.args.text, remedies });
  if (!ruleRes.ok) return wrapResult(ruleRes);
  const enforcement = input.hooks.onAfterCaseRule({
    actorId: input.actorId,
    caseId,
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
    data: enrichedData,
    ...(enforcementNote === undefined ? {} : { effects: [enforcementNote] }),
  };
}
