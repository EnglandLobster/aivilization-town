/**
 * Resident tool entry for transferable certificates: `propose_agreement` (bond/share issue),
 * `market_buy` (primary or resale purchase) and `market_sell` (resale ask, reprice, withdraw).
 */
import { refusal } from '@aivilization/sim-core';
import { managingPartnersOf } from '@aivilization/enterprise';
import { parseEnterprisePartyId } from '@aivilization/world';
import { partyIdsFor } from '../../agreements/agreementPolicy';
import { readTime } from '../../units/humanUnits';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  explained,
  formatTownTime,
  resolveEnterprise,
  residentNameOf,
  yuanToCents,
} from '../selfHeal';
import type { ToolInput } from './shared';
import { type AiNativeCallFn, featureCall, wrapResult } from './shared';

const TOWN_WORDS = /^(?:public|镇上|镇里|公家|镇政府)$/u;

const isPublicTownWord = (ref: string | undefined): boolean =>
  ref !== undefined && TOWN_WORDS.test(ref.trim());

/** `propose_agreement(template="bond"|"share"|"policy")`: opens a public series at once (or signs via managing partners). */
export function offerCertificate(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args, state } = input;
  const kind = args.template as 'bond' | 'share' | 'policy';
  const now = state.world.clock.now;
  const dayMs = dayLengthOfState(state);
  const priceCents = yuanToCents(args.amount_yuan!);
  if (priceCents === undefined)
    return aiErr(
      'invalid-argument',
      '每份价格或金额写不成钱数。',
      'amount_yuan 填大于 0、最多两位小数的数。',
    );
  let offerUntil = now + dayMs;
  if (args.expires_time !== undefined) {
    const at = readTime(args.expires_time, now, dayMs);
    if (at === undefined) return explained(refusal('agreement:expires-unreadable'), dayMs);
    offerUntil = at;
  } else if (kind === 'bond' && args.due_time !== undefined) {
    const dueAt = readTime(args.due_time, now, dayMs);
    if (dueAt !== undefined)
      offerUntil = now + Math.min(dayMs, Math.max(60_000, Math.floor((dueAt - now) / 2)));
  }
  const depositCents = yuanToCents(args.deposit_yuan ?? 0, { allowZero: true });
  if (depositCents === undefined)
    return aiErr('invalid-argument', '押的钱写不成钱数。', 'deposit_yuan 填 0 或正数。');

  if (kind === 'bond') {
    const repayCents = yuanToCents(args.repay_yuan!);
    const dueAt = readTime(args.due_time!, now, dayMs);
    if (repayCents === undefined || dueAt === undefined)
      return aiErr(
        'invalid-argument',
        '债券每份到期还多少、哪天还没写清。',
        '写 repay_yuan（每份到期还几元）和 due_time（如 第 10 天 08:00）。',
      );
    const toTown = isPublicTownWord(args.to_person);
    if (!toTown && args.to_person !== undefined)
      return aiErr(
        'argument-not-used-here',
        '公开债券卖给所有想买的人，不用指定买主。',
        '去掉 to_person；只有替镇上公开发债时才在 to_person 写公家。',
      );
    let enterpriseId: string | undefined;
    if (!toTown && args.as_enterprise_id !== undefined) {
      const firm = resolveEnterprise(state, args.as_enterprise_id);
      if (!firm.ok) return firm.err;
      enterpriseId = firm.id;
    }
    const payload = {
      kind: 'bond',
      text: args.text,
      priceCents,
      unitsTotal: args.quantity,
      offerUntil,
      depositCents,
      repayCents,
      dueAt,
      ...(toTown
        ? { publicTown: true, ...(args.ref_id === undefined ? {} : { billId: args.ref_id }) }
        : enterpriseId === undefined
          ? {}
          : { enterpriseId }),
    };
    const result = featureCall(call, 'cert.issue', payload);
    const data = (result.data ?? {}) as { readonly seriesId?: string; readonly agreement?: string };
    if (!result.ok) return wrapResult(result);
    if (data.agreement !== undefined)
      return wrapResult(
        result,
        `发行要约 ${data.agreement} 已提给管事合伙人签字，全部签了公开发行才成立`,
      );
    const id = data.seriesId!;
    return {
      ok: true,
      data: { seriesId: id },
      effects: [
        `已公开挂出发债凭证 ${id}：共 ${args.quantity} 份，每份 ${centsToYuan(priceCents)} 元，${formatTownTime(dueAt, dayMs)} 每份还 ${centsToYuan(repayCents)} 元（利息 ${centsToYuan(repayCents - priceCents)} 元/份），用途「${args.text}」${depositCents > 0 ? `，每份另押现金 ${centsToYuan(depositCents)} 元` : '，无现金抵押'}。`,
        `其他居民在 query_table(topic="certificates") 里能看到条款并自行决定买不买（你自己是发行人，不能再买这张单）`,
      ],
    };
  }

  if (kind === 'policy') {
    const payoutCents = yuanToCents(args.payout_yuan!);
    const coverUntil = readTime(args.until_time!, now, dayMs);
    if (payoutCents === undefined || coverUntil === undefined)
      return aiErr(
        'invalid-argument',
        '保单每份赔多少、保到哪天没写清。',
        '写 payout_yuan（每份赔几元）和 until_time（如 第 10 天 08:00）。',
      );
    let policyFirmId: string | undefined;
    if (args.as_enterprise_id !== undefined) {
      const firm = resolveEnterprise(state, args.as_enterprise_id);
      if (!firm.ok) return firm.err;
      policyFirmId = firm.id;
    }
    const result = featureCall(call, 'cert.issue', {
      kind: 'policy',
      text: args.text,
      priceCents,
      unitsTotal: args.quantity,
      offerUntil,
      depositCents,
      coverFor: args.cover_for,
      payoutCents,
      coverUntil,
      ...(policyFirmId === undefined ? {} : { enterpriseId: policyFirmId }),
    });
    const data = (result.data ?? {}) as { readonly seriesId?: string; readonly agreement?: string };
    if (!result.ok) return wrapResult(result);
    if (data.agreement !== undefined)
      return wrapResult(
        result,
        `发保单要约 ${data.agreement} 已提给管事合伙人签字，全部签了才公开卖保单`,
      );
    const id = data.seriesId!;
    const riskWords: Record<string, string> = {
      fire: '火灾房屋损失',
      injury: '工伤受伤',
      illness: '看病诊费',
      goods: '货物损坏',
    };
    return {
      ok: true,
      data: { seriesId: id },
      effects: [
        `已公开挂出保单 ${id}：保${riskWords[args.cover_for!] ?? args.cover_for}，每份保费 ${centsToYuan(priceCents)} 元、每份每次赔 ${centsToYuan(payoutCents)} 元，保到 ${formatTownTime(coverUntil, dayMs)}；每份在承保人账上押注 ${centsToYuan(depositCents)} 元现金作保。`,
        '只自动赔账本里验得着、发生在投保之后且保期内的损失（同一笔损失全镇保单加起来最多赔到损失本身），说不清的双方认或法院判。其他居民在 query_table(topic="certificates") 看条款和押注后自行决定买不买。',
      ],
    };
  }

  let firmId = args.as_enterprise_id;
  if (firmId === undefined) {
    const managed = partyIdsFor(state, input.actorId)
      .map((id) => parseEnterprisePartyId(id))
      .filter((id): id is string => id !== undefined)
      .map((id) => state.world.enterprises[id]!)
      .filter((f) => f.status === 'active' && managingPartnersOf(f).includes(input.actorId));
    if (managed.length === 0) return explained(refusal('enterprise-owner-only'), dayMs);
    if (managed.length > 1)
      return aiErr(
        'which-firm',
        '你管着不止一家店，没说是哪一家放份额。',
        `在 as_enterprise_id 填店号：${managed.map((f) => `${f.name}（${f.enterpriseId}）`).join('、')}`,
      );
    firmId = managed[0]!.enterpriseId;
  }
  const firm = resolveEnterprise(state, firmId);
  if (!firm.ok) return firm.err;
  const shareBps = Math.round(args.share_percent! * 100);
  const result = featureCall(call, 'cert.issue', {
    kind: 'share',
    enterpriseId: firm.id,
    text: args.text,
    priceCents,
    unitsTotal: args.quantity,
    offerUntil,
    depositCents: 0,
    shareBps,
  });
  const data = (result.data ?? {}) as { readonly seriesId?: string; readonly agreement?: string };
  if (!result.ok) return wrapResult(result);
  const firmName = state.world.enterprises[firm.id]?.name ?? firm.id;
  if (data.agreement !== undefined)
    return wrapResult(
      result,
      `向管事合伙人提了放股约定 ${data.agreement}：${args.quantity} 份、每份 ${args.share_percent}% 股份、每份 ${args.amount_yuan} 元，全部管事合伙人签了才公开卖出（只出钱的股东不用签）`,
    );
  const id = data.seriesId!;
  return {
    ok: true,
    data: { seriesId: id },
    effects: [
      `已公开发行「${firmName}」的出资份额 ${id}：共 ${args.quantity} 份，每份占 ${args.share_percent}% 股份、卖 ${args.amount_yuan} 元，共放出 ${(Math.round(args.quantity! * args.share_percent! * 100) / 100).toFixed(2)}%（合计不超过 50%）。`,
      `买的人只按份分红、不参与管理、最多赔掉出的钱；其他居民在 query_table(topic="certificates") 里看到条款后自己决定买不买`,
    ],
  };
}

function issuerWords(input: ToolContextLike, issuerId: string): string {
  const firmId = parseEnterprisePartyId(issuerId);
  if (issuerId === 'public') return '镇库';
  if (firmId !== undefined) return `「${input.state.world.enterprises[firmId]?.name ?? firmId}」`;
  return residentNameOf(input.state, issuerId, input.manifest);
}
type ToolContextLike = ToolInput<'market_buy'>;

export function buyCertificateInMarket(
  input: ToolInput<'market_buy'>,
  call: AiNativeCallFn,
): AiToolResult | undefined {
  const { args, state } = input;
  const c = state.agreements?.certificates;
  const item = args.item_or_offer_id;
  const series = c?.series[item];
  const ask = series === undefined ? c?.asks[item] : undefined;
  if (series === undefined && ask === undefined) return undefined;
  if (args.as_enterprise_id !== undefined || args.place_id !== undefined || args.online === true)
    return aiErr(
      'argument-not-used-here',
      '买债券、份额凭证用本人账户，在镇内随时能买，不用指定店或网购。',
      '去掉 as_enterprise_id、place_id、online，只写 item_or_offer_id 和 quantity。',
    );
  const units = args.quantity ?? 1;
  const maxUnitPriceCents =
    args.max_price_yuan === undefined ? undefined : yuanToCents(args.max_price_yuan);
  if (maxUnitPriceCents === undefined && args.max_price_yuan !== undefined)
    return aiErr('invalid-argument', '价格上限写不成钱数。', 'max_price_yuan 填正数。');
  const cap = maxUnitPriceCents === undefined ? {} : { maxUnitPriceCents };

  if (series !== undefined) {
    const result = featureCall(call, 'cert.buy', { seriesId: series.id, units, ...cap });
    const what =
      series.kind === 'bond'
        ? `债券每份到期还 ${centsToYuan(series.repayCents!)} 元`
        : series.kind === 'share'
          ? `份额每份占店 ${(series.shareBps! / 100).toFixed(2)}% 利润与余钱`
          : `保单每份每次赔 ${centsToYuan(series.payoutCents!)} 元、每份押 ${centsToYuan(series.depositCents)} 元`;
    const summary = `从 ${issuerWords(input, series.issuerId)} 买 ${series.id} 共 ${units} 份（${what}）`;
    return result.ok
      ? aiOk(result.data, [
          summary,
          '查自己的持仓：query_table(topic="certificates", scope="mine")',
        ])
      : wrapResult(result);
  }
  const targetSeries = c?.series[ask!.seriesId];
  const result = featureCall(call, 'cert.buy-ask', { askId: ask!.id, units, ...cap });
  const unitPrice = ask!.unitPriceCents;
  return result.ok
    ? aiOk(result.data, [
        `买下转手单 ${ask!.id}：${targetSeries?.kind === 'share' ? '股份凭证' : targetSeries?.kind === 'policy' ? '保单' : '债券'} ${ask!.seriesId} 共 ${units} 份，单价 ${centsToYuan(unitPrice)} 元、共付 ${centsToYuan(unitPrice * units)} 元，钱和凭证已当场过手`,
        '查自己的持仓：query_table(topic="certificates", scope="mine")',
      ])
    : wrapResult(result);
}

export function sellCertificateMarket(
  input: ToolInput<'market_sell'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args, state } = input;
  if (
    args.as_enterprise_id !== undefined ||
    args.place_id !== undefined ||
    (args.action === 'list' && (args.commodity !== undefined || args.bundle_items !== undefined))
  )
    return aiErr(
      'argument-not-used-here',
      '转手凭证挂在本人名下，按凭证编号挂，不用写商品名、地方或企业账号。',
      '去掉 commodity、place_id、as_enterprise_id，只留 offer_id、unit_price_yuan、quantity。',
    );
  if (args.action === 'list') {
    let seriesId = args.offer_id;
    if (seriesId !== undefined && state.agreements?.certificates?.series[seriesId] === undefined) {
      const ob = state.agreements?.obligations[seriesId];
      seriesId = ob !== undefined && ob.source.kind === 'certificate' ? ob.source.id : seriesId;
    }
    const series =
      seriesId === undefined ? undefined : state.agreements?.certificates?.series[seriesId];
    if (series === undefined)
      return aiErr(
        'offer-not-found',
        `找不到要转手的凭证「${args.offer_id ?? '（没写 offer_id）'}」。`,
        'offer_id 填你持有的凭证编号（系列号或单张债券的编号）；卖普通商品才填 commodity。持仓见 query_table(topic="certificates", scope="mine")。',
      );
    const result = featureCall(call, 'cert.list', {
      seriesId: series.id,
      units: args.quantity ?? 1,
      unitPriceCents: yuanToCents(args.unit_price_yuan!),
    });
    const data = (result.data ?? {}) as { readonly askId?: string };
    const askId = data.askId ?? '';
    return wrapResult(
      result,
      `已挂转手卖 ${series.id} ${args.quantity ?? 1} 份，每份开价 ${args.unit_price_yuan} 元（挂单号 ${askId}，其他居民买下时钱和凭证同时过手）。改价用 market_sell(action="reprice", offer_id="${askId}", unit_price_yuan=${args.unit_price_yuan})，撤下用 market_sell(action="withdraw", offer_id="${askId}")`,
    );
  }
  const askId = args.offer_id!;
  if (args.action === 'reprice') {
    const result = featureCall(call, 'cert.reprice', {
      askId,
      unitPriceCents: yuanToCents(args.unit_price_yuan!),
    });
    return wrapResult(result, `转手单 ${askId} 改价为每份 ${args.unit_price_yuan} 元`);
  }
  const result = featureCall(call, 'cert.unlist', { askId });
  return wrapResult(result, `转手单 ${askId} 已撤下，份数退回你名下`);
}
