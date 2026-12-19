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
import type { OpenSocietyState } from '../../types';
import { freshId } from '../../mechanicalArguments';
import {
  aiErr,
  aiOk,
  centsToYuan,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from '../selfHeal';
import {
  featureCall,
  num,
  readTradeItem,
  str,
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
      '例如 pay({to:"<居民ID或企业ID>", amountYuan:50, purpose:"gift"})。',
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
      `例如 pay({to:"${payeeId}", amountYuan:20})。`,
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
      '例如 trade({act:"buy", item:"大米", quantity:2})。',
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
          '先调用 query({topic:"market"}) 查看可购商品。',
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
      const availableOf = (o: (typeof allActive)[number]) =>
        o.counter === true ? (o.shelf ?? 0) : o.maxQuantity;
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
        const altCandidates = inStockElsewhere.slice(0, 8).map((o) => ({
          id: o.id,
          name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
          kind: o.counter === true ? 'counter' : 'secondhand',
          detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${availableOf(o)} 份`,
        }));
        const whereText =
          place === undefined ? '当前市场' : `${placeNameOf(input.state, placeIdFilter)}`;
        return aiErr(
          'offer-not-found',
          `${whereText}没有找到「${item}」的现货在售挂单或柜台。`,
          altCandidates.length > 0
            ? `其他地点有现货，可参考下方 candidates（或先 go 过去再用 trade({act:"buy", item:"${altCandidates[0]!.id}", quantity:${quantity}})）；也可调用 query({topic:"market", target:"${item}"})。`
            : `调用 query({topic:"market", target:"${item}"}) 查看全渠道报价（含网购与外地口岸），或用 trade({act:"import", item:"${item}", quantity:${quantity}}) 从口岸补货。`,
          altCandidates.length > 0 ? { candidates: altCandidates } : undefined,
        );
      }
      const best = candidates[0]!;
      const capCents = priceYuan === undefined ? undefined : yuanToCents(priceYuan);
      if (capCents !== undefined && best.unitPrice > capCents) {
        return aiErr(
          'price-above-cap',
          `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你给的 priceYuan=${priceYuan} 元。`,
          `若接受现价可重调 trade({act:"buy", item:"${best.id}", quantity:${quantity}, priceYuan:${centsToYuan(best.unitPrice)}})，或改选下方候选渠道。`,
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
      const orderStatus =
        res.ok && res.data !== null && typeof res.data === 'object'
          ? (res.data as { readonly status?: string }).status
          : undefined;
      const effectText =
        orderStatus === 'paid'
          ? `下单并托管付款 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元），等待卖家交货`
          : `购买 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）`;
      return wrapResult('trade', res, effectText);
    }
    case 'sell': {
      if (item === undefined || priceYuan === undefined) {
        return aiErr(
          'missing-sell-args',
          '上架出售必须指定 item 与 priceYuan。',
          '例如 trade({act:"sell", item:"大米", quantity:10, priceYuan:6.5})。',
        );
      }
      const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
      const entPlace =
        asEnterpriseId === undefined
          ? undefined
          : input.state.world.enterprises[asEnterpriseId]?.placeId;
      const placeId = placeMatch?.ok
        ? placeMatch.id
        : (entPlace ?? input.state.world.agents[input.actorId]?.locationId ?? undefined);
      const maxQuantity = Math.max(1, Math.round(quantity));
      return wrapResult(
        'trade',
        call('offers.publish', {
          id: freshId('offer', input.actorId, input.requestId),
          commodity: item,
          description: note ?? `${item} ${priceYuan} 元/份`,
          maxQuantity,
          unitPrice: priceYuan,
          ...(placeId === undefined ? {} : { placeId }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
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
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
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
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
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
          '例如 trade({act:"import", item:"大米", quantity:20})。',
        );
      }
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
    case 'export': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '出口销售必须指定 item（商品名）。',
          '例如 trade({act:"export", item:"水泥", quantity:20})。',
        );
      }
      return wrapResult(
        'trade',
        call('world.export', {
          commodityName: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `口岸出口 ${item} ×${quantity}`,
      );
    }
    case 'intertown_buy':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.buy', {
          ...(item === undefined ? {} : { offerId: item }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'intertown_sell':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.offer', {
          ...(item === undefined ? {} : { commodity: item }),
          quantity,
          ...(priceYuan === undefined ? {} : { unitPrice: priceYuan }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'online_buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '网购下单必须指定 item（商品名）。',
          '例如 trade({act:"online_buy", item:"茶叶", quantity:5})。',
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
    case 'online_pickup':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'pickup',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    case 'online_deliver':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'start_delivery',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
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
          '先调用 query({topic:"market", scope:"mine"}) 查看订单 ID。',
        );
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'seller');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_deliver 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 trade({act:"order_deliver", item:"${candidates[0]!.id}"})。`
            : '请先调用 query({topic:"market", scope:"mine"}) 查看你名下的真实订单 ID。',
          candidates.length > 0 ? { candidates } : undefined,
        );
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
      return wrapResult(
        'trade',
        call('orders.deliver', {
          id: order.id,
          expectedRevision: order.revision,
          content: deliveryContent,
        }),
        `已交付订单 ${order.id}`,
      );
    }
    case 'order_confirm': {
      if (item === undefined) {
        return aiErr(
          'missing-order-id',
          'order_confirm 需要指定订单 ID（item）。',
          '先调用 query({topic:"market", scope:"mine"}) 查看订单 ID。',
        );
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'buyer');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_confirm 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 trade({act:"order_confirm", item:"${candidates[0]!.id}"})。`
            : '请先调用 query({topic:"market", scope:"mine"}) 查看你名下的真实订单 ID。',
          candidates.length > 0 ? { candidates } : undefined,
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
          '先调用 query({topic:"market", scope:"mine"}) 查看订单 ID。',
        );
      }
      const order = orders[item];
      if (order === undefined) {
        const candidates = orderCandidatesFor(input.state, input.actorId, 'any');
        return aiErr(
          'order-not-found',
          `找不到订单「${item}」。order_refund 的 item 必须是订单 ID（不是商品名）。`,
          candidates.length > 0
            ? `请从下方 candidates 选择真实订单 ID 重试 trade({act:"order_refund", item:"${candidates[0]!.id}"})。`
            : '请先调用 query({topic:"market", scope:"mine"}) 查看你名下的真实订单 ID。',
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
        '请先调用 query({topic:"market"}) 查看可用渠道与参数。',
      );
  }
}
