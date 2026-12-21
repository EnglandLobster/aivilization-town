/**
 * Executors for `ai.pay` and `ai.trade`.
 *
 * Domain invariants enforced directly by `packages/commerce` (no adapter workarounds):
 * - Every `trade.buy` against a published offer calls the single unified `orders.buy-now` command:
 *   counters & on-site goods settle atomically; remote wholesale / `shipped` / `servedOnSite` /
 *   `service` offers pay straight into escrow (`status: 'paid'`).
 * - Every `trade.reprice` calls `offers.reprice` directly; `commerceTools.ts` keeps
 *   `EnterpriseOperatingPolicy.skus[commodity].retailPriceCents` in sync as the single source of truth.
 * - `trade.order_deliver` supplies a clean default delivery receipt when `note` is omitted, and
 *   seamlessly dispatches `parcels.send` when fulfilling a `shipped` order.
 */
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { parcelPhase } from '@aivilization/society';
import {
  commerceFreedomStateOf,
  interTownV2BoardView,
  readInterTownTradeState,
  resolveEnterpriseTradingPlaceId,
} from '@aivilization/world';
import type { OpenSocietyState } from '../../types';
import { freshId } from '../../mechanicalArguments';
import { buildDeliveryGigs, resolveOpenParcelId } from '../../logistics/view';
import { parseBundleSellNote } from '../../marketReputation/commerceFreedomBridge';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from '../selfHeal';
import {
  featureCall,
  inferSoleStockedEnterpriseId,
  liveOfferAvailable,
  num,
  readTradeItem,
  str,
  transitRefusalIfMoving,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

function orderCandidatesFor(
  state: OpenSocietyState,
  actorId: string,
  role: 'seller' | 'buyer' | 'any',
) {
  const orders = state.world.residentCommerce?.orders ?? {};
  const actsFor = (entId: string | undefined) => {
    if (entId === undefined) return false;
    const ent = state.world.enterprises[entId];
    return ent !== undefined && enterpriseMayOperate(ent, actorId, 'trade');
  };
  return Object.values(orders)
    .filter((o) => {
      if (['completed', 'cancelled', 'refunded', 'settled'].includes(o.status)) return false;
      const isBuyer = o.buyerId === actorId || actsFor(o.buyerAccount?.id);
      const isSeller = o.sellerId === actorId || actsFor(o.sellerAccount?.id);
      if (role === 'seller') return isSeller;
      if (role === 'buyer') return isBuyer;
      return isBuyer || isSeller;
    })
    .sort((a, b) => {
      const aScore =
        role === 'seller'
          ? a.status === 'paid'
            ? 0
            : 1
          : role === 'buyer'
            ? a.status === 'delivered'
              ? 0
              : 1
            : 0;
      const bScore =
        role === 'seller'
          ? b.status === 'paid'
            ? 0
            : 1
          : role === 'buyer'
            ? b.status === 'delivered'
              ? 0
              : 1
            : 0;
      return aScore - bScore || b.at - a.at || a.id.localeCompare(b.id, 'en');
    })
    .slice(0, 6)
    .map((o) => ({
      id: o.id,
      name: `${o.commodity} ×${o.quantity}`,
      kind: 'order',
      detail: `状态=${o.status} · 金额=${centsToYuan(o.total)}元`,
    }));
}

export function execPay(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const toRaw = str(input.args, 'to');
  const amountYuan = num(input.args, 'amountYuan');
  const commodity = str(input.args, 'commodity');
  const quantity = num(input.args, 'quantity');
  const purpose = str(input.args, 'purpose');

  if (toRaw === undefined) {
    return aiErr(
      'missing-payee',
      '缺少收款方参数 to。',
      '例如 transfer_pay(to_account="<居民ID或企业ID>", amount_yuan=50, purpose="gift")。',
    );
  }

  let payeeId = toRaw;
  let payeeLabel = toRaw;
  if (toRaw === 'public') {
    payeeId = 'public';
    payeeLabel = '镇公共账户';
  } else if (toRaw.startsWith('enterprise:')) {
    const ent = resolveEnterprise(input.state, toRaw);
    if (!ent.ok) return ent.err;
    payeeId = `enterprise:${ent.id}`;
    payeeLabel = ent.name;
  } else {
    const res = resolveResident(input.state, toRaw, { manifest: input.manifest });
    if (res.ok) {
      payeeId = res.id;
      payeeLabel = res.name;
    } else {
      const ent = resolveEnterprise(input.state, toRaw);
      if (!ent.ok) return res.err;
      payeeId = `enterprise:${ent.id}`;
      payeeLabel = ent.name;
    }
  }

  if (commodity !== undefined && payeeId.startsWith('enterprise:')) {
    const enterpriseId = payeeId.slice('enterprise:'.length);
    if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) {
      return aiErr(
        'invalid-quantity',
        '向企业补入物资需要正整数或正数数量 quantity。',
        `例如 transfer_pay(to_account="enterprise:${enterpriseId}", commodity="${commodity}", quantity=10)。`,
      );
    }
    if (input.hooks?.onContributeEnterpriseInventory !== undefined) {
      const contrib = input.hooks.onContributeEnterpriseInventory({
        state: input.state,
        actorId: input.actorId,
        enterpriseId,
        commodity,
        quantity,
        ...(purpose === undefined ? {} : { note: purpose }),
        requestId: input.requestId,
      });
      if (contrib.ok && amountYuan !== undefined && amountYuan > 0) {
        return {
          ...contrib,
          effects: [
            ...(contrib.effects ?? []),
            `已按物资补入执行，忽略同时传入的 amountYuan=${amountYuan}（未额外划扣现金；如需另行注资请单独调用 transfer_pay(to_account="enterprise:${enterpriseId}", amount_yuan=${amountYuan})）。`,
          ],
        };
      }
      return contrib;
    }
    return aiErr(
      'enterprise-inventory-transfer-unavailable',
      '当前运行时未接入个人物资补入企业仓通道。',
      `可先在下次进货时传 asEnterpriseId:"${enterpriseId}" 直接记入企业仓。`,
    );
  }

  if (commodity !== undefined && quantity !== undefined && amountYuan === undefined) {
    const res = call('world.give', {
      targetAgentId: payeeId,
      commodityName: commodity,
      quantity,
      ...(purpose === undefined ? {} : { note: purpose }),
    });
    return wrapResult('pay', res, `交付 ${commodity} ×${quantity} → ${payeeLabel}`);
  }

  const cents = yuanToCents(amountYuan);
  if (cents === undefined) {
    return aiErr(
      'invalid-amount',
      '金额 amountYuan 必须是大于 0 的数字（单位：元）。',
      `例如 transfer_pay(to_account="${payeeId}", amount_yuan=20)。`,
    );
  }

  if (
    input.state.agreements !== undefined &&
    !payeeId.startsWith('enterprise:') &&
    payeeId !== 'public'
  ) {
    const openMatch = Object.values(input.state.agreements.obligations).filter(
      (o) =>
        o.status === 'open' &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (openMatch.length === 1) {
      const res = call('obligations.settle', { ref: openMatch[0]!.id });
      return wrapResult(
        'pay',
        res,
        `结清债务 ${openMatch[0]!.id}：${amountYuan} 元 → ${payeeLabel}`,
      );
    }
    const alreadySettled = Object.values(input.state.agreements.obligations).find(
      (o) =>
        o.status === 'fulfilled' &&
        o.closedAt === input.state.world.clock.now &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (alreadySettled !== undefined) {
      return aiOk('pay', { alreadySettled: true, obligationId: alreadySettled.id, amountYuan }, [
        `该笔债务 ${alreadySettled.id}（${amountYuan} 元）已在当前时刻自动结清，未重复扣款。`,
      ]);
    }
  }

  const res = call('payments.transfer', {
    targetId: payeeId,
    amount: amountYuan,
    note: purpose ?? '转账',
  });
  return wrapResult('pay', res, `实付 ${amountYuan} 元 → ${payeeLabel}`);
}

export function execTrade(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const rawItem = readTradeItem(input.args);
  const item = rawItem?.startsWith('port:') ? rawItem.slice(5) : rawItem;
  const quantity = num(input.args, 'quantity') ?? num(input.args, 'maxQuantity') ?? 1;
  const priceYuan = num(input.args, 'priceYuan');
  const place = str(input.args, 'place');
  const asEnterpriseRaw = str(input.args, 'asEnterpriseId');
  const asEnterpriseId =
    asEnterpriseRaw === undefined
      ? undefined
      : (() => {
          const e = resolveEnterprise(input.state, asEnterpriseRaw);
          return e.ok ? e.id : asEnterpriseRaw;
        })();
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 trade.act 参数。',
      '例如 market_buy(item_or_offer_id="大米", quantity=2)。',
    );
  }

  const offers = input.state.world.residentCommerce?.offers ?? {};
  const orders = input.state.world.residentCommerce?.orders ?? {};
  switch (act) {
    case 'buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '购买必须指定商品名称或挂单 ID（item）。',
          '先调用 query_table(topic="market") 查看可购商品。',
        );
      }
      if (rawItem?.startsWith('port:') || place === 'port') {
        return wrapResult(
          'trade',
          call('world.import', {
            commodityName: item,
            quantity,
            ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
          }),
          `口岸进口 ${item} ×${quantity}`,
        );
      }
      // Batch B4: route prepaid cards (`card:<bundleId>`), bundles (`bundle:<id>` or exact id),
      // and custom in-person venues (`venue:<id>` or exact id/label) before regular offers.
      const freedom = commerceFreedomStateOf(input.state.world);
      if (freedom !== undefined) {
        if (rawItem?.startsWith('card:') && input.hooks?.onBuyPrepaidCard !== undefined) {
          const bundleId = rawItem.slice(5).trim();
          return input.hooks.onBuyPrepaidCard({
            state: input.state,
            actorId: input.actorId,
            bundleId,
            requestId: input.requestId,
          });
        }
        const strippedBundleId = rawItem?.startsWith('bundle:') ? rawItem.slice(7).trim() : item;
        if (
          input.hooks?.onBuyBundle !== undefined &&
          (rawItem?.startsWith('bundle:') ||
            freedom.bundles.bundles[strippedBundleId] !== undefined)
        ) {
          return input.hooks.onBuyBundle({
            state: input.state,
            actorId: input.actorId,
            bundleId: strippedBundleId,
            quantity,
            requestId: input.requestId,
          });
        }
        const strippedVenueId = rawItem?.startsWith('venue:') ? rawItem.slice(6).trim() : item;
        const venueMatch =
          freedom.venues.venues[strippedVenueId] ??
          Object.values(freedom.venues.venues).find(
            (v) => v.active && (v.serviceLabel === item || v.serviceLabel.includes(item)),
          );
        if (
          input.hooks?.onBookCustomVenue !== undefined &&
          venueMatch !== undefined &&
          (rawItem?.startsWith('venue:') ||
            freedom.venues.venues[strippedVenueId] !== undefined ||
            !Object.values(offers).some(
              (o) =>
                o.active && (o.id === item || o.commodity === item || o.commodity.includes(item)),
            ))
        ) {
          const stayMinutes = quantity > 1 && quantity <= 240 ? Math.round(quantity) : 60;
          return input.hooks.onBookCustomVenue({
            state: input.state,
            actorId: input.actorId,
            venueId: venueMatch.venueId,
            stayMinutes,
            mode: 'buy',
            requestId: input.requestId,
          });
        }
      }
      const allActive = Object.values(offers)
        .filter((o) => {
          if (!o.active) return false;
          if (o.id === item) return true;
          return o.commodity === item || o.commodity.includes(item);
        })
        .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));
      const placeIdFilter =
        place === undefined
          ? undefined
          : (() => {
              const p = resolvePlace(input.state, place);
              return p.ok ? p.id : place;
            })();
      const availableOf = (o: (typeof allActive)[number]) => liveOfferAvailable(input.state, o);
      const matchingPlace = allActive.filter(
        (o) => o.id === item || placeIdFilter === undefined || o.placeId === placeIdFilter,
      );
      const inStockHere = matchingPlace
        .filter((o) => availableOf(o) > 0)
        .sort((a, b) => {
          const aEnough = availableOf(a) >= quantity ? 0 : 1;
          const bEnough = availableOf(b) >= quantity ? 0 : 1;
          return aEnough - bEnough || a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en');
        });
      const inStockElsewhere = allActive.filter((o) => availableOf(o) > 0);
      const candidates = inStockHere;

      if (candidates.length === 0) {
        const exactOffer = offers[item];
        const fallbackQuery =
          exactOffer !== undefined && exactOffer.commodity !== item ? exactOffer.commodity : item;
        const altPool =
          inStockElsewhere.length > 0
            ? inStockElsewhere
            : exactOffer !== undefined
              ? Object.values(offers)
                  .filter(
                    (o) =>
                      o.active &&
                      o.id !== exactOffer.id &&
                      o.commodity === exactOffer.commodity &&
                      availableOf(o) > 0,
                  )
                  .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))
              : [];
        const altCandidates = altPool.slice(0, 8).map((o) => ({
          id: o.id,
          name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
          kind: o.counter === true ? 'counter' : 'secondhand',
          detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${availableOf(o)} 份${o.counter === true || o.deliveryMode === 'in-person' ? ` · 需到 ${o.placeId}` : ''}`,
        }));
        const whereText =
          place === undefined ? '当前市场' : `${placeNameOf(input.state, placeIdFilter)}`;
        const message =
          exactOffer !== undefined
            ? exactOffer.active
              ? `挂单「${item}」（${exactOffer.commodity} @ ${placeNameOf(input.state, exactOffer.placeId)}）当前已售罄（实时可买库存 0），无法购买。`
              : `挂单「${item}」（${exactOffer.commodity} @ ${placeNameOf(input.state, exactOffer.placeId)}）已下架或关闭，无法购买。`
            : `${whereText}没有找到「${item}」的现货在售挂单或柜台。`;
        return aiErr(
          'offer-not-found',
          message,
          altCandidates.length > 0
            ? `其他地点有现货，可参考下方 candidates（或先 go_to 到对应地点再用 market_buy(item_or_offer_id="${altCandidates[0]!.id}", quantity=${quantity})）；也可调用 query_table(topic="market", filter_target="${fallbackQuery}")。`
            : `调用 query_table(topic="market", filter_target="${fallbackQuery}") 查看全渠道报价（含网购与外地口岸），或用 port_or_intertown_trade(action="import", commodity="${fallbackQuery}", quantity=${quantity}) 从口岸补货。`,
          altCandidates.length > 0 ? { candidates: altCandidates } : undefined,
        );
      }
      const best = candidates[0]!;
      const capCents = priceYuan === undefined ? undefined : yuanToCents(priceYuan);
      if (capCents !== undefined && best.unitPrice > capCents) {
        return aiErr(
          'price-above-cap',
          `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你给的 priceYuan=${priceYuan} 元。`,
          `若接受现价可重调 market_buy(item_or_offer_id="${best.id}", quantity=${quantity}, max_price_yuan=${centsToYuan(best.unitPrice)})，或改选下方候选渠道。`,
          {
            candidates: candidates.slice(0, 8).map((o) => ({
              id: o.id,
              name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
              kind: o.counter === true ? 'counter' : 'secondhand',
              detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${availableOf(o)} 份`,
            })),
          },
        );
      }
      const pickupPointId =
        best.deliveryMode === 'shipped'
          ? (placeIdFilter ?? input.state.world.agents[input.actorId]?.locationId ?? undefined)
          : undefined;
      const res = call('orders.buy-now', {
        id: freshId('order', input.actorId, input.requestId),
        offerId: best.id,
        offerRevision: best.revision,
        quantity,
        ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        ...(pickupPointId === undefined ? {} : { pickupPointId }),
      });
      if (
        !res.ok &&
        (String(res.error ?? '').includes('counter-buyer-must-be-at') ||
          String(res.error ?? '').includes('served-on-site:buyer-must-be-at'))
      ) {
        const transitErr = transitRefusalIfMoving(
          input.state,
          input.actorId,
          dayLengthOfState(input.state),
          'trade',
          `购买 ${best.commodity}`,
        );
        if (transitErr !== undefined) return transitErr;
        return enrichRefusal('trade', res.error ?? 'counter-buyer-must-be-at', res.data, {
          nextHint: `该商品需到店购买，请先调用 go_to(destination="${best.placeId}") 到 ${placeNameOf(input.state, best.placeId)} 后再执行 market_buy(item_or_offer_id="${best.id}", quantity=${quantity})。`,
        });
      }
      if (!res.ok && String(res.error ?? '').includes('cannot-buy-own-offer')) {
        return enrichRefusal('trade', res.error ?? 'cannot-buy-own-offer', res.data, {
          nextHint: `不能购买自己名下或所属企业的挂单；如需自用取回库存，请先调用 market_sell(action="withdraw", offer_id="${best.id}") 撤下挂单，或核对随身库存。`,
        });
      }
      const orderStatus =
        res.ok && res.data !== null && typeof res.data === 'object'
          ? (res.data as { readonly status?: string }).status
          : undefined;
      const effectText =
        orderStatus === 'paid'
          ? best.deliveryMode === 'shipped'
            ? `下单并托管付款 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）；货款已托管、商品尚未进入随身库存，需等卖家寄出包裹并经骑手送达/签收后才会入库（急用或立刻吃请到有现货的柜台当面购买）`
            : `下单并托管付款 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）；货款已托管、商品尚未进入随身库存，需等卖家发货交割并确认收货后才会入库（急用或立刻吃请到有现货的柜台当面购买）`
          : `购买 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）`;
      return wrapResult('trade', res, effectText);
    }
    case 'sell': {
      // Batch B4: structured bundle / prepaid-card listing via `note` JSON (or `bundle:` prefix).
      const bundleSpec = parseBundleSellNote(note);
      if (bundleSpec !== undefined && input.hooks?.onPublishBundle !== undefined) {
        const bundlePriceCents =
          bundleSpec.priceCents ?? (priceYuan === undefined ? undefined : yuanToCents(priceYuan));
        if (bundlePriceCents === undefined || bundleSpec.items.length === 0) {
          return aiErr(
            'invalid-bundle-args',
            '发布套餐/次卡需要 priceYuan 与非空 items（真实商品库存清单）。',
            '例如 market_sell(action="list", commodity="茶饮套餐", unit_price_yuan=28, note=JSON.stringify({kind:"bundle",items:[{commodity:"茶叶",quantity:1}],serviceText:"到店茶座1小时",card:{uses:5,priceYuan:120,validDays:30}}))。',
          );
        }
        return input.hooks.onPublishBundle({
          state: input.state,
          actorId: input.actorId,
          ...(asEnterpriseId === undefined ? {} : { enterpriseId: asEnterpriseId }),
          ...(bundleSpec.bundleId === undefined
            ? rawItem?.startsWith('bundle:')
              ? { bundleId: rawItem.slice(7).trim() }
              : {}
            : { bundleId: bundleSpec.bundleId }),
          items: bundleSpec.items,
          serviceText: bundleSpec.serviceText || item || '套餐服务',
          priceCents: bundlePriceCents,
          ...(bundleSpec.card === undefined ? {} : { card: bundleSpec.card }),
          requestId: input.requestId,
        });
      }
      if (item === undefined || priceYuan === undefined) {
        return aiErr(
          'missing-sell-args',
          '上架出售必须指定 item 与 priceYuan。',
          '例如 market_sell(action="list", commodity="大米", quantity=10, unit_price_yuan=6.5)。',
        );
      }
      const maxQuantity = Math.max(1, Math.round(quantity));
      let effectiveEnterpriseId = asEnterpriseId;
      if (effectiveEnterpriseId === undefined) {
        effectiveEnterpriseId = inferSoleStockedEnterpriseId(
          input.state,
          input.actorId,
          item,
          maxQuantity,
          (e, actor) => enterpriseMayOperate(e, actor, 'trade'),
        );
      }
      // Guard against stacking duplicate non-counter offers beyond real available stock.
      const sellerStock =
        effectiveEnterpriseId === undefined
          ? (input.state.world.agents[input.actorId]?.inventory[item] ?? 0)
          : (input.state.world.enterprises[effectiveEnterpriseId]?.inventory[item] ?? 0);
      const existingNonCounter = Object.values(offers)
        .filter((o) => {
          if (!o.active || o.counter === true || o.commodity !== item) return false;
          if (effectiveEnterpriseId !== undefined) {
            return (
              o.sellerAccount?.kind === 'enterprise' && o.sellerAccount.id === effectiveEnterpriseId
            );
          }
          return o.sellerId === input.actorId && o.sellerAccount === undefined;
        })
        .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      if (existingNonCounter.length > 0) {
        const listedQty = existingNonCounter.reduce((sum, o) => sum + o.maxQuantity, 0);
        if (listedQty + maxQuantity > sellerStock) {
          const firstOffer = existingNonCounter[0]!;
          return aiErr(
            'duplicate-offer-exceeds-stock',
            `你对「${item}」已有 ${existingNonCounter.length} 笔活跃挂单（合计挂出 ${listedQty} 份，代表挂单 ${firstOffer.id}），但当前可用库存仅 ${Math.floor(sellerStock * 100) / 100} 份，不能再重复超额挂单。`,
            `请先调用 market_sell(action="reprice", offer_id="${firstOffer.id}", unit_price_yuan=${priceYuan}) 直接改价，或用 market_sell(action="withdraw", offer_id="${firstOffer.id}") 撤回旧挂单后再重挂。`,
            {
              candidates: existingNonCounter.slice(0, 6).map((o) => ({
                id: o.id,
                name: `${o.commodity} ×${o.maxQuantity}`,
                kind: 'offer',
                detail: `现价 ${centsToYuan(o.unitPrice)} 元/份`,
              })),
            },
          );
        }
      }
      const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
      const entPlace =
        effectiveEnterpriseId === undefined
          ? undefined
          : (() => {
              const targetFirm = input.state.world.enterprises[effectiveEnterpriseId];
              return targetFirm === undefined
                ? undefined
                : resolveEnterpriseTradingPlaceId(input.state.world, targetFirm);
            })();
      const placeId = placeMatch?.ok
        ? placeMatch.id
        : (entPlace ?? input.state.world.agents[input.actorId]?.locationId ?? undefined);
      return wrapResult(
        'trade',
        call('offers.publish', {
          id: freshId('offer', input.actorId, input.requestId),
          commodity: item,
          description: note ?? `${item} ${priceYuan} 元/份`,
          maxQuantity,
          unitPrice: priceYuan,
          ...(placeId === undefined ? {} : { placeId }),
          ...(effectiveEnterpriseId === undefined ? {} : { asEnterpriseId: effectiveEnterpriseId }),
        }),
        `挂牌出售 ${item} ×${maxQuantity}（${priceYuan} 元/份）`,
      );
    }
    case 'reprice': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined || priceYuan === undefined) {
        return aiErr(
          'offer-not-found',
          '改价需要有效挂单 ID（item）与新单价（priceYuan）。',
          '先调用 query_table(topic="market", scope="mine") 查看你的挂单 ID。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.reprice', {
          id: offer.id,
          expectedRevision: offer.revision,
          unitPrice: priceYuan,
        }),
        `挂单 ${offer.id} 改价为 ${priceYuan} 元/份`,
      );
    }
    case 'withdraw': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined) {
        return aiErr(
          'offer-not-found',
          '撤单需要有效挂单 ID（item）。',
          '先调用 query_table(topic="market", scope="mine") 查看你的挂单 ID。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.withdraw', { id: offer.id, expectedRevision: offer.revision }),
        `撤回挂单 ${offer.id}`,
      );
    }
    case 'stall': {
      const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
      const placeId = placeMatch?.ok ? placeMatch.id : place;
      return wrapResult(
        'trade',
        featureCall(call, 'market.stall', { ...(placeId === undefined ? {} : { placeId }) }),
        '赶集摆摊',
      );
    }
    case 'import': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '进口补货必须指定 item（商品名）。',
          '例如 port_or_intertown_trade(action="import", commodity="大米", quantity=20)。',
        );
      }
      const impRes = call('world.import', {
        commodityName: item,
        quantity,
        ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
      });
      let importNote = `口岸进口 ${item} ×${quantity}`;
      if (impRes.ok && asEnterpriseId === undefined) {
        const shortFirm = Object.values(input.state.world.enterprises)
          .filter(
            (e) =>
              e.status === 'active' &&
              e.ownerAgentId === input.actorId &&
              e.productionRecipeId !== undefined,
          )
          .find((e) => {
            const recipe = (input.policies.firmRecipes ?? []).find(
              (r) => r.id === e.productionRecipeId,
            );
            const need = recipe?.inputs[item];
            return need !== undefined && (e.inventory[item] ?? 0) < need;
          });
        if (shortFirm !== undefined) {
          importNote += `（已入个人背包；若要补入自家「${shortFirm.name}」店仓，请调 transfer_pay(to_account="enterprise:${shortFirm.enterpriseId}", commodity="${item}", quantity=${quantity})；下次可直接传 asEnterpriseId:"${shortFirm.enterpriseId}"）`;
        }
      }
      return wrapResult('trade', impRes, importNote);
    }
    case 'export': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '出口销售必须指定 item（商品名）。',
          '例如 port_or_intertown_trade(action="export", commodity="水泥", quantity=20)。',
        );
      }
      const personalStock = input.state.world.agents[input.actorId]?.inventory[item] ?? 0;
      let effectiveEnterpriseId = asEnterpriseId;
      if (effectiveEnterpriseId === undefined) {
        effectiveEnterpriseId = inferSoleStockedEnterpriseId(
          input.state,
          input.actorId,
          item,
          quantity,
          (e, actor) => enterpriseMayOperate(e, actor, 'trade'),
        );
      }
      const expRes = call('world.export', {
        commodityName: item,
        quantity,
        ...(effectiveEnterpriseId === undefined ? {} : { asEnterpriseId: effectiveEnterpriseId }),
      });
      if (!expRes.ok && asEnterpriseId === undefined && personalStock < quantity) {
        const operableFirms = Object.values(input.state.world.enterprises)
          .filter((e) => e.status === 'active' && enterpriseMayOperate(e, input.actorId, 'trade'))
          .map((e) => {
            const warehouse = e.inventory[item] ?? 0;
            const shelf = Object.values(offers)
              .filter(
                (o) =>
                  o.active &&
                  o.counter === true &&
                  o.commodity === item &&
                  o.sellerAccount?.kind === 'enterprise' &&
                  o.sellerAccount.id === e.enterpriseId,
              )
              .reduce((sum, o) => sum + (o.shelf ?? 0), 0);
            return { id: e.enterpriseId, name: e.name, warehouse, shelf };
          })
          .filter((f) => f.warehouse > 0 || f.shelf > 0);
        if (operableFirms.length > 0) {
          const detail = operableFirms
            .map((f) => `${f.name}（${f.id}）仓存 ${f.warehouse} / 货架 ${f.shelf}`)
            .join('；');
          return enrichRefusal('trade', expRes.error ?? 'insufficient-stock', expRes.data, {
            nextHint: `个人随身「${item}」仅 ${personalStock} 份，但你管辖的企业有货：${detail}。可直接传 asEnterpriseId:"${operableFirms[0]!.id}" 出口企业仓存；若货在柜台货架上，可先用 market_sell(action="withdraw", offer_id="<offerId>") 撤回企业仓后再出口。`,
          });
        }
      }
      const expFirmName =
        effectiveEnterpriseId === undefined
          ? undefined
          : input.state.world.enterprises[effectiveEnterpriseId]?.name;
      return wrapResult(
        'trade',
        expRes,
        asEnterpriseId === undefined && effectiveEnterpriseId !== undefined
          ? `已代企业「${expFirmName ?? effectiveEnterpriseId}」口岸出口 ${item} ×${quantity}（货款入企业账户）`
          : `口岸出口 ${item} ×${quantity}`,
      );
    }
    case 'intertown_buy': {
      const sidecar = readInterTownTradeState(input.state.world);
      const definition = input.manifest.townDefinition;
      const enabled =
        definition?.civ?.trade?.trade !== undefined &&
        sidecar?.version === 'inter-town-trade-state-v2';
      if (!enabled) {
        return aiErr(
          'intertown-not-enabled',
          '当前为单镇，未开启跨镇贸易；外地进出货请用 port_or_intertown_trade(action="import", /"export", ...)。',
          '例如 port_or_intertown_trade(action="import", commodity="大米", quantity=10) 或 port_or_intertown_trade(action="export", commodity="大米", quantity=10)。',
        );
      }
      const board = interTownV2BoardView({
        projection: input.state.world,
        definition,
        townId: sidecar.townId,
        limit: Number.MAX_SAFE_INTEGER,
      });
      const toCandidates = (entries: typeof board) =>
        entries.slice(0, 8).map((entry) => ({
          id: entry.offer.offerId,
          name: `${entry.offer.commodity} ×${entry.offer.quantity}（来自 ${entry.offer.sellerTown}）`,
          kind: 'intertown-offer',
          detail:
            entry.quote === undefined
              ? `单价 ${centsToYuan(entry.offer.unitPriceCents)} 元`
              : `货价 ${centsToYuan(entry.offer.unitPriceCents)} 元/份 · 运费 ${centsToYuan(entry.quote.freightCents)} 元 · 落地合计 ${centsToYuan(entry.quote.totalCents)} 元`,
        }));
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '跨镇购买需要指定 offerId 或无歧义的商品名（item）。',
          board.length > 0
            ? `请从下方 candidates 选择 offerId，例如 port_or_intertown_trade(action="intertown_buy", commodity="${board[0]!.offer.offerId}")。`
            : '当前暂未收到邻镇挂出的跨镇卖单；可先调用 query_table(topic="market") 查看，或改用 port_or_intertown_trade(action="import", ...) 从口岸补货。',
          board.length > 0 ? { candidates: toCandidates(board) } : undefined,
        );
      }
      let resolvedOfferId: string | undefined;
      if (sidecar.board[item] !== undefined) {
        resolvedOfferId = item;
      } else {
        const exactCommodity = board.filter((entry) => entry.offer.commodity === item);
        const matches =
          exactCommodity.length > 0
            ? exactCommodity
            : board.filter((entry) => entry.offer.commodity.includes(item));
        if (matches.length === 1) {
          resolvedOfferId = matches[0]!.offer.offerId;
        } else if (matches.length > 1) {
          return aiErr(
            'ambiguous-intertown-offer',
            `邻镇有 ${matches.length} 笔「${item}」跨镇挂单，请改传唯一 offerId。`,
            `请从下方 candidates 中选择 offerId 调用 port_or_intertown_trade(action="intertown_buy", commodity="${matches[0]!.offer.offerId}")。`,
            { candidates: toCandidates(matches) },
          );
        } else {
          return aiErr(
            'intertown-offer-not-found',
            `本镇目前没有收到与「${item}」匹配的在售跨镇挂单。`,
            board.length > 0
              ? '请参考下方 candidates 中的真实跨镇 offerId，或调用 query_table(topic="market") 查看完整跨镇挂单表。'
              : '目前没有邻镇挂出的跨镇卖单（跨镇消息需等待线路延迟同步）；你可先用 port_or_intertown_trade(action="import", commodity="' +
                  item +
                  '", quantity=' +
                  quantity +
                  ') 从口岸进货，或等邻镇发布后再买。',
            board.length > 0 ? { candidates: toCandidates(board) } : undefined,
          );
        }
      }
      const matchedEntry = board.find((entry) => entry.offer.offerId === resolvedOfferId);
      const buyRes = featureCall(call, 'trade.v2.buy', {
        offerId: resolvedOfferId,
        ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
      });
      return wrapResult(
        'trade',
        buyRes,
        matchedEntry === undefined
          ? `接受跨镇挂单 ${resolvedOfferId}`
          : `跨镇买入 ${matchedEntry.offer.commodity} ×${matchedEntry.offer.quantity}（来自 ${matchedEntry.offer.sellerTown}${matchedEntry.quote === undefined ? '' : `，落地合计 ${centsToYuan(matchedEntry.quote.totalCents)} 元`}）`,
      );
    }
    case 'intertown_sell': {
      const sidecar = readInterTownTradeState(input.state.world);
      const enabled =
        input.manifest.townDefinition?.civ?.trade?.trade !== undefined &&
        sidecar?.version === 'inter-town-trade-state-v2';
      if (!enabled) {
        return aiErr(
          'intertown-not-enabled',
          '当前为单镇，未开启跨镇贸易；外地进出货请用 port_or_intertown_trade(action="import", /"export", ...)。',
          '例如 port_or_intertown_trade(action="export", commodity="水泥", quantity=10) 或 port_or_intertown_trade(action="import", commodity="大米", quantity=10)。',
        );
      }
      if (item === undefined || priceYuan === undefined) {
        return aiErr(
          'missing-sell-args',
          '挂出跨镇卖单必须指定 item（商品名）与 priceYuan（单价，元）。',
          '例如 port_or_intertown_trade(action="intertown_sell", commodity="大米", quantity=10, unit_price_yuan=6.5)。',
        );
      }
      if (yuanToCents(priceYuan) === undefined) {
        return aiErr(
          'invalid-price',
          '跨镇卖单单价 priceYuan 必须是大于 0 的合法金额（元，最多两位小数）。',
          `例如 port_or_intertown_trade(action="intertown_sell", commodity="${item}", quantity=${quantity}, unit_price_yuan=6.5)。`,
        );
      }
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.offer', {
          commodity: item,
          quantity,
          unitPrice: priceYuan,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `向邻镇挂出跨镇卖单 ${item} ×${quantity}（${priceYuan} 元/份）`,
      );
    }
    case 'online_buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '网购下单必须指定 item（商品名）。',
          '例如 market_buy(item_or_offer_id="茶叶", quantity=5, online=true)。',
        );
      }
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'buy',
          commodity: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `网购 ${item} ×${quantity}`,
      );
    }
    case 'online_pickup': {
      const parcelId = resolveOpenParcelId(input.state, item);
      if (parcelId !== undefined) {
        return wrapResult(
          'trade',
          call('parcels.collect', { id: parcelId }),
          `自提包裹 ${parcelId}`,
        );
      }
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'pickup',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    }
    case 'online_deliver': {
      const chosenItem =
        item ??
        buildDeliveryGigs({
          state: input.state,
          manifest: input.manifest,
          actorId: input.actorId,
        }).find((g) => g.canAccept)?.id;
      if (chosenItem === undefined) {
        return aiErr(
          'no-delivery-gig',
          '当前镇上没有可接的待派送包裹或跑腿零工单。',
          '可稍后再调 query_table(topic="jobs") 查看 deliveryGigs，或先找其他工作。',
        );
      }
      const parcelId = resolveOpenParcelId(input.state, chosenItem);
      if (parcelId !== undefined) {
        const parcel = input.state.world.residentLogistics?.parcels[parcelId];
        const bountyYuan =
          parcel?.bountyHeld !== undefined && parcel.bountyHeld > 0
            ? centsToYuan(parcel.bountyHeld)
            : 0;
        return wrapResult(
          'trade',
          call('parcels.collect', { id: parcelId, gigDeliver: true }),
          bountyYuan > 0
            ? `跑腿送达包裹 ${parcelId}，挣到赏金 ${bountyYuan} 元`
            : `跑腿送达包裹 ${parcelId}`,
        );
      }
      const onlineOrder = input.state.world.onlineTrade?.orders[chosenItem];
      if (
        onlineOrder?.delivery?.status === 'in-transit' &&
        onlineOrder.delivery.courierId === input.actorId &&
        (onlineOrder.delivery.arrivesAt ?? 0) <= input.state.world.clock.now
      ) {
        return wrapResult(
          'trade',
          call('world.online_trade', {
            action: 'complete_delivery',
            orderId: chosenItem,
          }),
          `完成网购包裹 ${chosenItem} 派送`,
        );
      }
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'gig_deliver',
          orderId: chosenItem,
        }),
        `众包跑腿送达网购订单 ${chosenItem}`,
      );
    }
    case 'online_return':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'return',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    case 'order_deliver': {
      if (item === undefined) {
        return aiErr(
          'missing-order-id',
          'order_deliver 需要指定订单 ID（item）。',
          '先调用 query_table(topic="market", scope="mine") 查看订单 ID。',
        );
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'seller');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_deliver 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 fulfill_order(action="deliver", order_id="${candidates[0]!.id}")。`
            : '请先调用 query_table(topic="market", scope="mine") 查看你名下的真实订单 ID。',
          candidates.length > 0 ? { candidates } : undefined,
        );
      }
      const actsAsBuyer =
        order.buyerId === input.actorId ||
        (order.buyerAccount !== undefined &&
          (() => {
            const ent = input.state.world.enterprises[order.buyerAccount.id];
            return ent !== undefined && enterpriseMayOperate(ent, input.actorId, 'trade');
          })());
      if (actsAsBuyer && order.status === 'paid') {
        const sellerRef =
          order.sellerAccount?.kind === 'enterprise'
            ? (input.state.world.enterprises[order.sellerAccount.id]?.name ??
              order.sellerAccount.id)
            : order.sellerId;
        return enrichRefusal('trade', `wait-for-seller-delivery:${sellerRef}`, undefined, {
          nextHint: `该订单（${order.id}）已付款托管，请等待卖家「${sellerRef}」发货后再调用 fulfill_order(action="confirm_receipt", order_id="${order.id}") 确认收货；如需放弃可调 fulfill_order(action="refund", order_id="${order.id}") 取消退款。`,
        });
      }
      if (order.deliveryMode === 'shipped' && input.state.world.residentLogistics !== undefined) {
        return wrapResult(
          'trade',
          call('parcels.send', {
            orderId: order.id,
            expectedRevision: order.revision,
            tier: 'standard',
            ...(note === undefined ? {} : { note }),
          }),
          `寄出包裹履行订单 ${order.id}`,
        );
      }
      const deliveryContent = note ?? `已交付 ${order.commodity} ×${order.quantity}`;
      const deliverRes = call('orders.deliver', {
        id: order.id,
        expectedRevision: order.revision,
        content: deliveryContent,
      });
      if (
        !deliverRes.ok &&
        String(deliverRes.error ?? '').includes('participants-must-be-idle-and-colocated')
      ) {
        const buyerName =
          input.state.arrivedResidents?.[order.buyerId]?.displayName ?? order.buyerId;
        const buyerPlaceId = input.state.world.agents[order.buyerId]?.locationId ?? undefined;
        const buyerPlaceName =
          buyerPlaceId === undefined ? '位置未知' : placeNameOf(input.state, buyerPlaceId);
        const myPlaceId = input.state.world.agents[input.actorId]?.locationId ?? undefined;
        const myPlaceName =
          myPlaceId === undefined ? '位置未知' : placeNameOf(input.state, myPlaceId);
        const hasLogistics = input.state.world.residentLogistics !== undefined;
        const isColocated =
          myPlaceId !== undefined && buyerPlaceId !== undefined && myPlaceId === buyerPlaceId;
        const destinationId =
          order.pickupPointId ??
          buyerPlaceId ??
          input.state.world.agents[order.buyerId]?.residenceLocationId ??
          undefined;
        if (
          !isColocated &&
          hasLogistics &&
          order.kind === 'goods' &&
          order.status === 'paid' &&
          order.stockHeld > 0 &&
          destinationId !== undefined
        ) {
          const gigRes = call('parcels.send', {
            orderId: order.id,
            expectedRevision: order.revision,
            tier: 'standard',
            pickupPointId: destinationId,
            gigDelivery: true,
            ...(note === undefined ? {} : { note }),
          });
          if (gigRes.ok) {
            const parcelData = (
              gigRes.data as {
                readonly parcel?: { readonly id?: string; readonly bountyHeld?: number };
              } | null
            )?.parcel;
            const pid = parcelData?.id ?? order.id;
            const bountyYuan = centsToYuan(parcelData?.bountyHeld ?? 0);
            return wrapResult(
              'trade',
              gigRes,
              bountyYuan > 0
                ? `双方不在同地，已自动转入同城跑腿配送单 ${pid}（锁定跑腿赏金 ${bountyYuan} 元，送往 ${placeNameOf(input.state, destinationId)}）；买家可自提或等待骑手接单送达`
                : `双方不在同地，已自动转入同城包裹待派单 ${pid}（送往 ${placeNameOf(input.state, destinationId)}）；买家可调 online_pickup 自提或等待骑手配送`,
            );
          }
        }
        const hint = isColocated
          ? `你与买家 ${buyerName}（${order.buyerId}）都在 ${myPlaceName}，请等双方都结束移动/劳作保持空闲后重试 fulfill_order(action="deliver", order_id="${order.id}")。`
          : `该订单需当面交割：买家 ${buyerName}（${order.buyerId}）当前在 ${buyerPlaceName}${buyerPlaceId === undefined ? '' : `（${buyerPlaceId}）`}，你在 ${myPlaceName}。请先调用 go_to(destination="${buyerPlaceId ?? order.buyerId}") 碰头，或发消息约定对方来 ${myPlaceName} 后再调用 fulfill_order(action="deliver", order_id="${order.id}")${hasLogistics ? '（若双方改走驿站包裹寄送，可发消息另约寄送单）' : ''}。`;
        return enrichRefusal(
          'trade',
          deliverRes.error ?? 'participants-must-be-idle-and-colocated',
          deliverRes.data,
          {
            nextHint: hint,
            ...(buyerPlaceId === undefined
              ? {}
              : {
                  candidates: [
                    {
                      id: buyerPlaceId,
                      name: `${buyerName} 当前所在：${buyerPlaceName}`,
                      kind: 'place',
                      detail: `订单 ${order.id}（${order.commodity} ×${order.quantity}）当面交割地点`,
                    },
                  ],
                }),
          },
        );
      }
      return wrapResult('trade', deliverRes, `已交付订单 ${order.id}`);
    }
    case 'order_confirm': {
      if (item === undefined) {
        return aiErr(
          'missing-order-id',
          'order_confirm 需要指定订单 ID（item）。',
          '先调用 query_table(topic="market", scope="mine") 查看订单 ID。',
        );
      }
      // Batch B4: redeem prepaid card uses via `fulfill_order(action="confirm_receipt", order_id="card-...")`.
      const strippedCardId = item.startsWith('card:') ? item.slice(5).trim() : item;
      if (
        input.hooks?.onRedeemPrepaidCard !== undefined &&
        commerceFreedomStateOf(input.state.world)?.bundles.cards[strippedCardId] !== undefined
      ) {
        return input.hooks.onRedeemPrepaidCard({
          state: input.state,
          actorId: input.actorId,
          cardId: strippedCardId,
          uses: Math.max(1, Math.round(quantity)),
          requestId: input.requestId,
        });
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'buyer');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_confirm 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 fulfill_order(action="confirm_receipt", order_id="${candidates[0]!.id}")。`
            : '请先调用 query_table(topic="market", scope="mine") 查看你名下的真实订单 ID。',
          candidates.length > 0 ? { candidates } : undefined,
        );
      }
      const actsForEnt = (entId: string | undefined) => {
        if (entId === undefined) return false;
        const ent = input.state.world.enterprises[entId];
        return ent !== undefined && enterpriseMayOperate(ent, input.actorId, 'trade');
      };
      const isBuyer = order.buyerId === input.actorId || actsForEnt(order.buyerAccount?.id);
      const isSeller = order.sellerId === input.actorId || actsForEnt(order.sellerAccount?.id);
      const buyerName = residentNameOf(input.state, order.buyerId, input.manifest);
      const sellerRef =
        order.sellerAccount?.kind === 'enterprise'
          ? (input.state.world.enterprises[order.sellerAccount.id]?.name ?? order.sellerAccount.id)
          : residentNameOf(input.state, order.sellerId, input.manifest);
      const sellerIdHint =
        order.sellerAccount?.kind === 'enterprise' ? order.sellerAccount.id : order.sellerId;
      if (['completed', 'settled', 'refunded', 'cancelled'].includes(order.status)) {
        return aiErr(
          `order-already-${order.status}`,
          `订单 ${order.id} 已处于终态「${order.status}」，无需再次确认。`,
          '可调用 query_table(topic="market", scope="mine") 查看其他待处理订单。',
        );
      }
      if (!isBuyer && isSeller) {
        if (order.status === 'delivered') {
          return aiErr(
            'wait-for-buyer-confirm',
            `你已发货成功（订单 ${order.id} 当前状态为 delivered），卖家无需再调 order_confirm；正等待买家「${buyerName}（${order.buyerId}）」确认收货后释放托管款 ${centsToYuan(order.total)} 元。`,
            `可用 speak_or_post(to_person="${order.buyerId}", text="订单 ${order.id} 已发货，请调用 market_buy(act=\\"order_confirm\\", item=\\"${order.id}\\") 确认收货。") 提醒买家确认。`,
          );
        }
        if (order.status === 'paid') {
          return aiErr(
            'seller-must-deliver-first',
            `你作为卖家尚未完成订单 ${order.id} 的发货（当前状态为 paid），不能确认收货。`,
            `请先调用 fulfill_order(action="deliver", order_id="${order.id}") 发货（寄送单将自动发包裹）。`,
          );
        }
        if (order.status === 'shipped') {
          return aiErr(
            'wait-for-buyer-confirm',
            `订单 ${order.id} 包裹已寄出（状态 shipped），需等待骑手送达且买家「${buyerName}（${order.buyerId}）」确认收货后释放托管款。`,
            `可调用 query_table(topic="market", scope="mine") 跟踪订单状态。`,
          );
        }
      }
      if (isBuyer && order.status !== 'delivered') {
        const parcel =
          order.parcelId === undefined
            ? undefined
            : input.state.world.residentLogistics?.parcels[order.parcelId];
        if (parcel !== undefined) {
          const now = input.state.world.clock.now;
          const phase = parcelPhase(parcel, now);
          const phaseLabel =
            phase === 'in-transit'
              ? '在途配送中'
              : phase === 'waiting'
                ? `已抵达 ${placeNameOf(input.state, parcel.destinationId)} 待签收/跑腿配送`
                : phase === 'returning'
                  ? '退回中'
                  : phase === 'returned'
                    ? '已退回发货点'
                    : '已签收';
          const pickupHint =
            phase === 'waiting'
              ? `请前往 ${placeNameOf(input.state, parcel.destinationId)}（${parcel.destinationId}）自提签收（fulfill_order(action="pickup_online", order_id="${parcel.id}")），或等待骑手送达`
              : `请等待包裹送达后再调用 fulfill_order(action="confirm_receipt", order_id="${order.id}") 确认收货；如需查跑腿队列可调 query_table(topic="jobs")`;
          return aiErr(
            'order-parcel-in-transit',
            `订单 ${order.id} 对应的同城包裹（${parcel.id}）当前状态为「${phaseLabel}」（起点 ${placeNameOf(input.state, parcel.originId)} → 终点 ${placeNameOf(input.state, parcel.destinationId)}），暂未完成收货交割，尚不能确认收货。`,
            pickupHint,
          );
        }
        if (order.status === 'shipped') {
          return aiErr(
            'order-parcel-in-transit',
            `订单 ${order.id} 已寄出包裹${order.parcelId ? `（${order.parcelId}）` : ''}，正在等待送达完成交割，暂不能确认收货。`,
            `送达后再调用 fulfill_order(action="confirm_receipt", order_id="${order.id}") 确认收货。`,
          );
        }
        if (order.status === 'paid') {
          return aiErr(
            `wait-for-seller-delivery:${sellerIdHint}`,
            `订单 ${order.id} 已付款托管，卖家「${sellerRef}（${sellerIdHint}）」尚未调用 order_deliver 完成发货，暂不能确认收货。`,
            `请等待卖家「${sellerRef}」调用 fulfill_order(action="deliver", order_id="${order.id}") 发货（可用 say 提醒对方）；如需放弃可调用 fulfill_order(action="refund", order_id="${order.id}") 取消退款。`,
          );
        }
        return aiErr(
          'order-not-delivered',
          `订单 ${order.id} 当前状态为「${order.status}」，尚未进入可确认收货的 delivered 状态。`,
          `可调用 query_table(topic="market", scope="mine") 核对订单进度。`,
        );
      }
      return wrapResult(
        'trade',
        call('orders.confirm', {
          id: order.id,
          expectedRevision: order.revision,
        }),
        `已确认收货订单 ${order.id}`,
      );
    }
    case 'order_refund': {
      if (item === undefined) {
        return aiErr(
          'missing-order-id',
          'order_refund 需要指定订单 ID（item）。',
          '先调用 query_table(topic="market", scope="mine") 查看订单 ID。',
        );
      }
      // Batch B4: seller refunds remaining prepaid card value via `fulfill_order(action="refund", order_id="card-...")`.
      const strippedRefundCardId = item.startsWith('card:') ? item.slice(5).trim() : item;
      if (
        input.hooks?.onRefundPrepaidCard !== undefined &&
        commerceFreedomStateOf(input.state.world)?.bundles.cards[strippedRefundCardId] !== undefined
      ) {
        return input.hooks.onRefundPrepaidCard({
          state: input.state,
          actorId: input.actorId,
          cardId: strippedRefundCardId,
          requestId: input.requestId,
        });
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'any');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_refund 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 fulfill_order(action="refund", order_id="${candidates[0]!.id}")。`
            : '请先调用 query_table(topic="market", scope="mine") 查看你名下的真实订单 ID。',
          candidates.length > 0 ? { candidates } : undefined,
        );
      }
      const actsAsBuyer =
        order.buyerId === input.actorId ||
        (order.buyerAccount !== undefined &&
          (() => {
            const ent = input.state.world.enterprises[order.buyerAccount.id];
            return ent !== undefined && enterpriseMayOperate(ent, input.actorId, 'trade');
          })());
      if (
        ['pending', 'accepted'].includes(order.status) ||
        (actsAsBuyer && order.status === 'paid')
      ) {
        return wrapResult(
          'trade',
          call('orders.cancel', {
            id: order.id,
            expectedRevision: order.revision,
          }),
          `已取消未交付订单 ${order.id} 并退回托管款`,
        );
      }
      const defaultRefundYuan =
        order.paid > order.refunded ? centsToYuan(order.paid - order.refunded) : undefined;
      const refundYuan = priceYuan ?? defaultRefundYuan;
      return wrapResult(
        'trade',
        call('orders.refund', {
          id: order.id,
          expectedRevision: order.revision,
          ...(refundYuan === undefined ? {} : { amount: refundYuan }),
        }),
      );
    }
    default:
      return aiErr(
        'invalid-trade-act',
        `不支持的交易动作「${act}」。`,
        '请先调用 query_table(topic="market") 查看可用渠道与参数。',
      );
  }
}
