/**
 * Executors of the money-and-goods tools: `transfer_pay`, `market_buy`, `market_sell`,
 * `port_or_intertown_trade` and `fulfill_order`.
 *
 * The rules live in `packages/commerce`; an executor finds what the resident named, holds the
 * price limit they set, and says what happened:
 * - `orders.buy-now` settles a counter or on-site purchase at once and pays anything else into
 *   escrow (`status: 'paid'`).
 * - A shipped order is delivered by sending its parcel (`parcels.send`).
 */
import { keptAtShop } from '@aivilization/commerce';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { refusal } from '@aivilization/sim-core';
import { parcelPhase } from '@aivilization/society';
import {
  affairsElsewhereOf,
  isInTown,
  livesInTown,
  commerceFreedomStateOf,
  interTownV2BoardView,
  readInterTownTradeState,
  resolveEnterpriseTradingPlaceId,
  serviceStateOf,
} from '@aivilization/world';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { resolveOpenParcelId } from '../../logistics/view';
import { freshId } from '../../mechanicalArguments';
import type { OpenSocietyState } from '../../types';
import {
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  explained,
  formatTownTime,
  placeNameOf,
  refusedFor,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
} from '../selfHeal';
import { actingFirm, heldBy } from './enterprise';
import { payFromFirm } from './firmHolders';
import { outsideAskCents, outsideBidCents, outsideLeftToday } from '../sourcing';
import type { TownToolName } from '../toolContract';
import {
  type AiNativeCallFn,
  featureCall,
  inferSoleStockedEnterpriseId,
  liveOfferAvailable,
  type OwnShopGoods,
  ownShopsWith,
  type ToolContext,
  type ToolInput,
  transitRefusalIfMoving,
  wrapResult,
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

/** The firm a call acts for, checked: a name that matches nothing is never passed on as an ID. */
function firmActedFor(
  input: ToolContext,
  ref: string | undefined,
):
  | { readonly ok: true; readonly id: string | undefined }
  | { readonly ok: false; readonly err: AiToolErr } {
  if (ref === undefined) return { ok: true, id: undefined };
  return resolveEnterprise(input.state, ref);
}

const asFirm = (id: string | undefined) => (id === undefined ? {} : { asEnterpriseId: id });

/**
 * Holds the resident's price limit against the outside quote. Undefined when the trade may go
 * ahead; the quote itself is the port's, so a good it does not trade is refused there.
 */
function outsidePriceRefusal(
  input: ToolContext,
  tool: TownToolName,
  direction: 'import' | 'export',
  commodity: string,
  limitYuan: number | undefined,
): AiToolErr | undefined {
  if (limitYuan === undefined) return undefined;
  const quote = (direction === 'import' ? outsideAskCents : outsideBidCents)(input, commodity);
  const limit = yuanToCents(limitYuan)!;
  if (quote === undefined || (direction === 'import' ? quote <= limit : quote >= limit))
    return undefined;
  return aiErr(
    direction === 'import' ? 'price-above-cap' : 'price-below-floor',
    `${commodity} 外地现价 ${centsToYuan(quote)} 元/份，${direction === 'import' ? '高于' : '低于'}你的限价 ${limitYuan} 元，没有成交。`,
    `接受现价就把限价改成 ${centsToYuan(quote)} 再调用 ${tool}；否则过些天再看 query_table(topic="market", filter="${commodity}")。`,
  );
}

export function execTransferPay(
  input: ToolInput<'transfer_pay'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { to_account: account, amount_yuan: amountYuan, commodity, quantity } = input.args;
  const payee = resolvePayee(input, account);
  if (!payee.ok) return payee.err;
  if ((commodity === undefined) !== (quantity === undefined))
    return aiErr(
      'missing-argument',
      '给东西要同时写明 commodity 和 quantity。',
      '把缺的那一个补上。',
    );
  const cents = amountYuan === undefined ? 0 : yuanToCents(amountYuan, { allowZero: true })!;
  if (cents === 0 && commodity === undefined)
    return aiErr(
      'missing-argument',
      '没有说给多少钱，或给什么东西。',
      '给钱填 amount_yuan；给东西填 commodity 和 quantity。',
    );
  if (input.args.as_enterprise_id !== undefined) {
    if (commodity !== undefined)
      return aiErr(
        'firm-gives-money-only',
        '以店的名义只能付钱，不能白送店里的货。',
        '卖货用 market_sell；去掉 commodity 和 quantity 再付钱。',
      );
    const target = actingFirm(input, input.args.as_enterprise_id, heldBy(input.actorId));
    if (!target.ok) return target.err;
    const account = payee.kind === 'enterprise' ? `enterprise:${payee.id}` : payee.id;
    return payFromFirm(
      input,
      call,
      target.firm,
      { account, name: payee.name },
      cents,
      input.args.purpose,
    );
  }
  if (payee.id === input.actorId)
    return aiErr('transfer-to-self', '收的人就是你自己，不用给。', '换成要给的人。');
  // Goods and money go together or not at all: the money is counted before the goods are handed over.
  const cash = input.state.world.agents[input.actorId]?.balance ?? 0;
  if (commodity !== undefined && cents > cash)
    return explained(
      refusal('balance-short', { requiredCents: cents, availableCents: cash }),
      dayLengthOfState(input.state),
    );
  const town = payee.kind === 'resident' ? isInTown(input.state.world, payee.id) : undefined;
  if (town !== undefined && commodity !== undefined)
    return aiErr(
      'goods-do-not-go-by-post',
      `${payee.name}在 ${town}，东西寄不过去；没有给出。`,
      '只汇钱就去掉 commodity 和 quantity；要给东西，等见了面。',
    );
  const goods =
    commodity === undefined ? undefined : handOverGoods(input, call, payee, commodity, quantity!);
  if (goods !== undefined && (!goods.ok || cents === 0)) return goods;
  const money = payMoney(input, call, payee, amountYuan!, cents);
  if (goods === undefined || !money.ok) return money;
  return { ...money, effects: [...(goods.effects ?? []), ...(money.effects ?? [])] };
}

function handOverGoods(
  input: ToolInput<'transfer_pay'>,
  call: AiNativeCallFn,
  payee: Payee,
  commodity: string,
  quantity: number,
): AiToolResult {
  const { purpose } = input.args;
  if (payee.kind === 'enterprise')
    return input.hooks.onContributeEnterpriseInventory({
      actorId: input.actorId,
      enterpriseId: payee.id,
      commodity,
      quantity,
      ...(purpose === undefined ? {} : { note: purpose }),
      requestId: input.requestId,
    });
  if (payee.kind === 'public')
    return aiErr(
      'public-account-takes-money-only',
      '镇公共账户只收钱，不收东西。',
      '捐钱：transfer_pay(to_account="public", amount_yuan=<元>)。',
    );
  return tellTrade(
    call('world.give', {
      targetAgentId: payee.id,
      commodityName: commodity,
      quantity,
      ...(purpose === undefined ? {} : { note: purpose }),
    }),
    `交付 ${commodity} ×${quantity} → ${payee.name}`,
  );
}

function payMoney(
  input: ToolInput<'transfer_pay'>,
  call: AiNativeCallFn,
  payee: Payee,
  amountYuan: number,
  cents: number,
): AiToolResult {
  if (payee.kind === 'resident') {
    const elsewhere = affairsElsewhereOf(input.state.world, input.actorId).find(
      ({ affair, moneySent }) =>
        affair.kind === 'debt' &&
        !moneySent &&
        affair.withId === payee.id &&
        affair.amountCents === cents,
    );
    if (elsewhere !== undefined)
      return tellTrade(
        featureCall(call, 'affair.pay', { affairId: elsewhere.affair.id }),
        `把欠 ${payee.name} 的 ${amountYuan} 元汇去 ${elsewhere.townId}，到了就结清 ${elsewhere.affair.id}`,
      );
    const owed = Object.values(input.state.agreements?.obligations ?? {}).filter(
      (o) =>
        o.debtorId === input.actorId &&
        o.creditorId === payee.id &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    const open = owed.filter((o) => o.status === 'open');
    if (open.length === 1)
      return tellTrade(
        call('obligations.settle', { ref: open[0]!.id }),
        `结清债务 ${open[0]!.id}：${amountYuan} 元 → ${payee.name}`,
      );
    const settledNow = owed.find(
      (o) => o.status === 'fulfilled' && o.closedAt === input.state.world.clock.now,
    );
    if (settledNow !== undefined)
      return aiOk({ alreadySettled: true, obligationId: settledNow.id, amountYuan }, [
        `债务 ${settledNow.id}（${amountYuan} 元）此刻刚自动结清，没有再付一次。`,
      ]);
  }
  return tellTrade(
    call('payments.transfer', {
      targetId: payee.kind === 'enterprise' ? `enterprise:${payee.id}` : payee.id,
      amount: amountYuan,
      note: input.args.purpose ?? '转账',
    }),
    `实付 ${amountYuan} 元 → ${payee.name}${
      payee.kind === 'resident' && livesInTown(input.state.world, payee.id) !== undefined
        ? `，汇到 ${livesInTown(input.state.world, payee.id)}，路上要些时间`
        : ''
    }`,
  );
}

type Payee = {
  readonly ok: true;
  readonly kind: 'resident' | 'enterprise' | 'public';
  readonly id: string;
  readonly name: string;
};
function resolvePayee(
  input: ToolContext,
  account: string,
): Payee | { readonly ok: false; readonly err: AiToolErr } {
  if (account === 'public') return { ok: true, kind: 'public', id: 'public', name: '镇公共账户' };
  const firm = () => {
    const match = resolveEnterprise(input.state, account);
    return match.ok ? ({ ...match, kind: 'enterprise' } as const) : match;
  };
  if (account.startsWith('enterprise:')) return firm();
  const person = resolveResident(input.state, account, {
    excludeGone: true,
    elsewhereToo: true,
    manifest: input.manifest,
  });
  if (person.ok) return { ok: true, kind: 'resident', id: person.id, name: person.name };
  if (person.err.error === 'ambiguous-resident') return person;
  const match = firm();
  return match.ok ? match : person;
}

/** The part of a committed offer or order record the resident needs; its amounts are cents. */
function tradeFacts(data: unknown): unknown {
  if (data === null || typeof data !== 'object' || !('id' in data)) return data;
  if ('offerId' in data && 'total' in data)
    return { orderId: data.id, totalYuan: centsToYuan(Number(data.total)) };
  return 'unitPrice' in data ? { offerId: data.id } : data;
}
const tellTrade: typeof wrapResult = (result, effect, next) =>
  wrapResult(result.ok ? { ...result, data: tradeFacts(result.data) } : result, effect, next);

export function execMarketBuy(input: ToolInput<'market_buy'>, call: AiNativeCallFn): AiToolResult {
  const { item_or_offer_id: item, max_price_yuan: maxPriceYuan, place_id: place } = input.args;
  const quantity = input.args.quantity ?? 1;
  const firm = firmActedFor(input, input.args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  const asEnterpriseId = firm.id;

  if (input.args.online === true) {
    if (place !== undefined)
      return aiErr(
        'argument-not-used-here',
        '网购由驿站配送，不能指定 place_id；没有下单。',
        '去掉 place_id 后重试。',
      );
    const refused = outsidePriceRefusal(input, 'market_buy', 'import', item, maxPriceYuan);
    if (refused !== undefined) return refused;
    return tellTrade(
      call('world.online_trade', {
        action: 'buy',
        commodity: item,
        quantity,
        ...asFirm(asEnterpriseId),
      }),
      `网购 ${item} ×${quantity}，约 ${input.manifest.townDefinition?.gen2?.onlineTrade?.deliveryDays ?? 3} 天到；单号和取件点见 query_table(topic="online", scope="mine")`,
    );
  }

  const special =
    ownMoneyOnly(input, item, asEnterpriseId) ??
    buyBundleCardOrVenue(input, item, quantity, maxPriceYuan) ??
    bookService(input, call, item, quantity, maxPriceYuan);
  if (special !== undefined) return special;

  const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
  if (placeMatch !== undefined && !placeMatch.ok) return placeMatch.err;
  const placeIdFilter = placeMatch?.id;
  const offers = input.state.world.residentCommerce?.offers ?? {};
  const allActive = Object.values(offers)
    .filter((o) => o.active && (o.id === item || o.commodity === item))
    .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));
  const availableOf = (o: (typeof allActive)[number]) => liveOfferAvailable(input.state, o);
  const matchingPlace = allActive.filter(
    (o) => o.id === item || placeIdFilter === undefined || o.placeId === placeIdFilter,
  );
  // What can be had from where they stand comes before what they would have to walk to.
  const standsAt = input.state.world.agents[input.actorId]?.locationId;
  const outOfReach = (o: (typeof allActive)[number]) =>
    (o.counter === true || o.deliveryMode === 'in-person') && o.placeId !== standsAt ? 1 : 0;
  const inStockHere = matchingPlace
    .filter((o) => availableOf(o) > 0)
    .sort((a, b) => {
      if (outOfReach(a) !== outOfReach(b)) return outOfReach(a) - outOfReach(b);
      const aEnough = availableOf(a) >= quantity ? 0 : 1;
      const bEnough = availableOf(b) >= quantity ? 0 : 1;
      return aEnough - bEnough || a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en');
    });
  const inStockElsewhere = allActive.filter((o) => availableOf(o) > 0);
  const candidates = inStockHere;

  // From their own shop a resident takes the goods and pays the firm; they are not its customer.
  if (asEnterpriseId === undefined) {
    const wanted = offers[item];
    const sellerOf = (o: (typeof allActive)[number] | undefined) =>
      o?.sellerAccount?.kind === 'enterprise' ? o.sellerAccount.id : undefined;
    const own = ownShopsWith(input, wanted?.commodity ?? item).find((shop) =>
      wanted !== undefined
        ? sellerOf(wanted) === shop.firmId
        : placeIdFilter !== undefined
          ? placeIdFilter === shop.placeId
          : standsAt === shop.placeId ||
            candidates.length === 0 ||
            sellerOf(candidates[0]) === shop.firmId,
    );
    if (own !== undefined)
      return takeFromOwnShop(input, call, own, wanted?.commodity ?? item, quantity, maxPriceYuan);
  }

  // Asked for somewhere else, what their own shop holds is still theirs to take.
  const [mine] =
    candidates.length === 0 && asEnterpriseId === undefined
      ? ownShopsWith(input, offers[item]?.commodity ?? item)
      : [];
  if (mine !== undefined)
    return aiErr(
      'offer-not-found',
      `${placeNameOf(input.state, placeIdFilter)}没有「${item}」在卖；你自己的店里就有。`,
      mine.unitPrice === undefined
        ? priceFirst(mine, offers[item]?.commodity ?? item)
        : `从自己店里拿：market_buy(item_or_offer_id="${offers[item]?.commodity ?? item}", quantity=${quantity}, place_id="${mine.placeId}")。`,
    );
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
      placeIdFilter === undefined ? '当前市场' : `${placeNameOf(input.state, placeIdFilter)}`;
    const message =
      exactOffer !== undefined
        ? exactOffer.active
          ? `挂单「${item}」（${exactOffer.commodity} @ ${placeNameOf(input.state, exactOffer.placeId)}）现在没有货，买不到。`
          : `挂单「${item}」（${exactOffer.commodity} @ ${placeNameOf(input.state, exactOffer.placeId)}）已下架或关闭，无法购买。`
        : `${whereText}没有找到「${item}」的现货在售挂单或柜台。`;
    return aiErr(
      'offer-not-found',
      message,
      altCandidates.length > 0
        ? !affords(input, altPool[0]!.unitPrice * quantity)
          ? `别处有现货，最便宜 ${centsToYuan(altPool[0]!.unitPrice)} 元/份，你现在的钱不够买 ${quantity} 份。`
          : `别处有现货：${
              altPool[0]!.counter === true || altPool[0]!.deliveryMode === 'in-person'
                ? `先 go_to(destination="${altPool[0]!.placeId}")，到了再 `
                : ''
            }market_buy(item_or_offer_id="${altCandidates[0]!.id}", quantity=${Math.min(quantity, availableOf(altPool[0]!))})；其余见下方 candidates 或 query_table(topic="market", filter="${fallbackQuery}")。`
        : legalCapacityOf(input.state, input.actorId) !== 'full' &&
            outsideAskCents(input, fallbackQuery) !== undefined
          ? '镇上现在没有现货。从口岸进货要大人来办，可以托家里人。'
          : outsideAskCents(input, fallbackQuery) === undefined
            ? `没有叫「${fallbackQuery}」的商品，口岸也不卖。这里卖什么见 query_table(topic="market", place_id="${placeIdFilter ?? input.state.world.agents[input.actorId]?.locationId ?? ''}")；要填表里的商品名。`
            : fromThePort(input, fallbackQuery, quantity),
      altCandidates.length > 0 ? { candidates: altCandidates } : undefined,
    );
  }
  const best = candidates[0]!;
  const capCents = maxPriceYuan === undefined ? undefined : yuanToCents(maxPriceYuan);
  if (capCents !== undefined && best.unitPrice > capCents) {
    return aiErr(
      'price-above-cap',
      `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你的上限 ${maxPriceYuan} 元，没有买。`,
      `若接受现价，${
        (best.counter === true || best.deliveryMode === 'in-person') &&
        input.state.world.agents[input.actorId]?.locationId !== best.placeId
          ? `先 go_to(destination="${best.placeId}")，到了再`
          : '可重调 '
      }market_buy(item_or_offer_id="${best.id}", quantity=${quantity}, max_price_yuan=${centsToYuan(best.unitPrice)})，或改选下方候选渠道。`,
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
  const orderId = freshId('order', input.actorId, input.requestId);
  const res = call('orders.buy-now', {
    id: orderId,
    offerId: best.id,
    offerRevision: best.revision,
    quantity,
    ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
    ...(pickupPointId === undefined ? {} : { pickupPointId }),
  });
  if (
    refusedFor(res, 'counter-buyer-must-be-at') !== undefined ||
    refusedFor(res, 'served-on-site-at') !== undefined
  ) {
    const transitErr = transitRefusalIfMoving(
      input.state,
      input.actorId,
      dayLengthOfState(input.state),
      `购买 ${best.commodity}`,
    );
    if (transitErr !== undefined) return transitErr;
    return enrichRefusal(res, {
      nextHint: `该商品需到店购买，请先调用 go_to(destination="${best.placeId}") 到 ${placeNameOf(input.state, best.placeId)} 后再执行 market_buy(item_or_offer_id="${best.id}", quantity=${quantity})。`,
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
        : best.kind === 'goods' && best.placeId !== undefined
          ? `付了款，${best.commodity} ×${quantity} 留在店里（单价 ${centsToYuan(best.unitPrice)} 元），还没到手。${toPickUp(input.state, best.placeId, orderId)}`
          : `下单并托管付款 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）；货款已托管，等卖家当面交货、你确认收货后才到手`
      : `购买 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）`;
  return tellTrade(res, effectText);
}

/** How the buyer gets goods paid for and set aside where they are sold. */
const toPickUp = (state: OpenSocietyState, placeId: string, orderId: string): string =>
  `自己去${placeNameOf(state, placeId)}取：go_to(destination="${placeId}")，到了 fulfill_order(action="confirm_receipt", order_id="${orderId}") 就拿走，不用等卖家`;

const affords = (input: ToolContext, cents: number): boolean =>
  cents <= (input.state.world.agents[input.actorId]?.balance ?? 0);

/** A good nobody in town has, for the money the resident has. */
function fromThePort(input: ToolContext, commodity: string, quantity: number): string {
  const total = (outsideAskCents(input, commodity) ?? 0) * quantity;
  const cash = input.state.world.agents[input.actorId]?.balance ?? 0;
  const left = outsideLeftToday(input, commodity);
  if (left !== undefined && left < quantity)
    return `镇上现在没有现货；口岸今天也只剩 ${Math.floor(left)} 份的额度，明天再看。`;
  return total > cash
    ? `镇上现在没有现货；从口岸买 ${quantity} 份约要 ${centsToYuan(total)} 元，你现在只有 ${centsToYuan(cash)} 元。`
    : `镇上现在没有现货；可以从口岸买：port_or_intertown_trade(action="import", commodity="${commodity}", quantity=${quantity})。`;
}

function takeFromOwnShop(
  input: ToolContext,
  call: AiNativeCallFn,
  shop: OwnShopGoods,
  commodity: string,
  quantity: number,
  maxPriceYuan: number | undefined,
): AiToolResult {
  const { unitPrice } = shop;
  if (
    unitPrice !== undefined &&
    maxPriceYuan !== undefined &&
    unitPrice > yuanToCents(maxPriceYuan)!
  )
    return aiErr(
      'price-above-cap',
      `你自家「${shop.firmName}」的${commodity}标价 ${centsToYuan(unitPrice)} 元/份，高于你的上限 ${maxPriceYuan} 元，没有拿。`,
      `接受标价就把 max_price_yuan 改成 ${centsToYuan(unitPrice)}。`,
    );
  const res = call('offers.take-own', { enterpriseId: shop.firmId, commodity, quantity });
  if (refusedFor(res, 'own-goods-at-place') !== undefined)
    return (
      transitRefusalIfMoving(
        input.state,
        input.actorId,
        dayLengthOfState(input.state),
        `取 ${commodity}`,
      ) ??
      enrichRefusal(res, {
        message: `${commodity}在你自家的「${shop.firmName}」里（有 ${shop.held} 份），你人不在店里。`,
        nextHint: `先调用 go_to(destination="${shop.placeId}")，到店再调用 market_buy(item_or_offer_id="${commodity}", quantity=${quantity})。`,
      })
    );
  if (refusedFor(res, 'own-goods-short') !== undefined)
    return enrichRefusal(res, {
      message: `你自家「${shop.firmName}」里只有 ${shop.held} 份${commodity}，不够 ${quantity} 份。`,
      nextHint: `减到 ${shop.held} 份以内再拿。`,
    });
  if (refusedFor(res, 'own-goods-without-price') !== undefined)
    return enrichRefusal(res, {
      message: `你自家「${shop.firmName}」有${commodity}，但还没定价，没法算钱给店里。`,
      nextHint: priceFirst(shop, commodity),
    });
  if (!res.ok || unitPrice === undefined) return wrapResult(res);
  return aiOk(null, [
    `从自家「${shop.firmName}」拿了 ${commodity} ×${quantity}，按标价 ${centsToYuan(unitPrice)} 元/份付给店里 ${centsToYuan(Math.round(unitPrice * quantity))} 元；货在你手里，钱在店的账上`,
  ]);
}

/** A shop's goods have a price before its owner takes any: what they pay the shop. */
const priceFirst = (shop: OwnShopGoods, commodity: string): string =>
  `先用 set_shop_policy(firm_id="${shop.firmId}", skus=[{"commodity": "${commodity}", "retail_price_yuan": <单价>}]) 定个价，再来拿。`;

/** A service somebody offers, by the ID of the offer; its provider then takes the order or not. */
function bookService(
  input: ToolContext,
  call: AiNativeCallFn,
  offerId: string,
  quantity: number,
  maxPriceYuan: number | undefined,
): AiToolResult | undefined {
  const offer = serviceStateOf(input.state.world).offers[offerId];
  if (offer === undefined) return undefined;
  if (maxPriceYuan !== undefined && offer.priceCents > yuanToCents(maxPriceYuan)!)
    return aiErr(
      'price-above-cap',
      `这项服务 ${centsToYuan(offer.priceCents)} 元，高于你的上限 ${maxPriceYuan} 元，没有订。`,
      `接受现价就把 max_price_yuan 改成 ${centsToYuan(offer.priceCents)}。`,
    );
  return wrapResult(
    featureCall(call, 'service.order', {
      offerId,
      note: offer.notes ?? '按挂出的价订',
      // An offer is priced per unit or per hour; the town reads the one its terms use.
      ...(quantity === 1 ? {} : { quantity, hours: quantity }),
    }),
    `预订服务 ${offerId}`,
  );
}

/** A bundle, a card, a visit and a service are bought by a person: no firm's money pays for them. */
function ownMoneyOnly(
  input: ToolContext,
  item: string,
  firmId: string | undefined,
): AiToolErr | undefined {
  if (firmId === undefined) return undefined;
  const { world } = input.state;
  const freedom = commerceFreedomStateOf(world);
  const id = item.replace(/^(?:card|bundle|venue):/u, '');
  const isOne =
    freedom?.cardOffers[id] !== undefined ||
    freedom?.bundles.bundles[id] !== undefined ||
    freedom?.venues.venues[id] !== undefined ||
    Object.values(freedom?.venues.venues ?? {}).some((v) => v.active && v.serviceLabel === item) ||
    serviceStateOf(world).offers[item] !== undefined;
  return isOne
    ? aiErr(
        'firm-cannot-buy-this',
        '套餐、次卡和服务只能自己掏钱买，不能用店里的钱；没有买。',
        '自己付就去掉 as_enterprise_id；要店里出钱，和对方说好，用 transfer_pay(to_account="<对方>", amount_yuan=<元>, as_enterprise_id="<店>") 付。',
      )
    : undefined;
}

/**
 * What a shop put together itself: a bundle, a prepaid card (`card:<bundle ID>`) or a visit to a
 * venue. Only an exact ID or name counts, so a loose word never spends money on a service.
 */
function buyBundleCardOrVenue(
  input: ToolInput<'market_buy'>,
  item: string,
  quantity: number,
  maxPriceYuan: number | undefined,
): AiToolResult | undefined {
  const freedom = commerceFreedomStateOf(input.state.world);
  if (freedom === undefined) return undefined;
  const cap = maxPriceYuan === undefined ? undefined : yuanToCents(maxPriceYuan);
  const tooDear = (priceCents: number): AiToolErr | undefined =>
    cap === undefined || priceCents <= cap
      ? undefined
      : aiErr(
          'price-above-cap',
          `「${item}」现价 ${centsToYuan(priceCents)} 元，高于你的上限 ${maxPriceYuan} 元，没有买。`,
          `接受现价就把 max_price_yuan 改成 ${centsToYuan(priceCents)}。`,
        );
  const common = { actorId: input.actorId, requestId: input.requestId };
  const cardOf = item.startsWith('card:') ? item.slice('card:'.length) : undefined;
  if (cardOf !== undefined) {
    const card = freedom.cardOffers[cardOf];
    return (
      (card === undefined ? undefined : tooDear(card.price)) ??
      input.hooks.onBuyPrepaidCard({ ...common, bundleId: cardOf })
    );
  }
  const bundleId = item.startsWith('bundle:') ? item.slice('bundle:'.length) : item;
  const bundle = freedom.bundles.bundles[bundleId];
  if (bundle !== undefined)
    return tooDear(bundle.price) ?? input.hooks.onBuyBundle({ ...common, bundleId, quantity });
  const venueId = item.startsWith('venue:') ? item.slice('venue:'.length) : item;
  const venue =
    freedom.venues.venues[venueId] ??
    Object.values(freedom.venues.venues).find((v) => v.active && v.serviceLabel === item);
  if (venue !== undefined)
    return (
      tooDear(venue.unitPrice) ??
      input.hooks.onBookCustomVenue({ ...common, venueId: venue.venueId, mode: 'buy' })
    );
  return undefined;
}

export function execMarketSell(
  input: ToolInput<'market_sell'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const offers = input.state.world.residentCommerce?.offers ?? {};
  switch (args.action) {
    case 'list':
      return args.bundle_items === undefined ? listGoods(input, call) : listBundle(input);
    case 'reprice':
    case 'withdraw': {
      const offer = offers[args.offer_id!];
      const toTowns = readInterTownTradeState(input.state.world)?.offers[args.offer_id!]?.offer;
      if (toTowns !== undefined && args.action === 'withdraw')
        return tellTrade(
          featureCall(call, 'trade.v2.withdraw', { offerId: toTowns.offerId }),
          `撤下向邻镇挂的 ${toTowns.commodity}（${toTowns.offerId}）`,
        );
      if (toTowns !== undefined)
        return aiErr(
          'intertown-offer-keeps-its-price',
          '向邻镇挂的单改不了价。',
          `先撤下再按新价挂：market_sell(action="withdraw", offer_id="${toTowns.offerId}")，然后 port_or_intertown_trade(action="intertown_sell", commodity="${toTowns.commodity}", quantity=<数量>, unit_price_yuan=<新价>)。`,
        );
      if (offer === undefined)
        return aiErr(
          'offer-not-found',
          `找不到挂单「${args.offer_id}」。`,
          '先调用 query_table(topic="market", scope="mine") 查看你的挂单 ID。',
        );
      if (args.action === 'withdraw')
        return tellTrade(
          call('offers.withdraw', { id: offer.id, expectedRevision: offer.revision }),
          `撤下 ${offer.commodity} 的挂单 ${offer.id}`,
        );
      return tellTrade(
        call('offers.reprice', {
          id: offer.id,
          expectedRevision: offer.revision,
          unitPrice: args.unit_price_yuan,
        }),
        `${offer.commodity}（${offer.id}）改价为 ${args.unit_price_yuan} 元/份`,
      );
    }
    case 'stall':
      return openStall(input, call);
  }
}

/** A stall for the day, and on it at once what they say they bring. */
function openStall(input: ToolInput<'market_sell'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const place = args.place_id === undefined ? undefined : resolvePlace(input.state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  if ((args.commodity === undefined) !== (args.unit_price_yuan === undefined))
    return aiErr(
      'missing-argument',
      '摊上卖什么、卖多少钱要一起说；没有出摊。',
      '补上 commodity 和 unit_price_yuan，或都不写，先出摊再挂货。',
    );
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  const stall = tellTrade(
    featureCall(call, 'market.stall', {
      ...(place === undefined ? {} : { placeId: place.id }),
      ...asFirm(firm.id),
    }),
    '赶集摆摊',
  );
  if (!stall.ok || args.commodity === undefined) return stall;
  const here = place?.id ?? input.state.world.agents[input.actorId]?.locationId;
  const listed = listGoods(
    { ...input, args: { ...args, ...(here == null ? {} : { place_id: here }) } },
    call,
  );
  return {
    ...stall,
    effects: [
      ...(stall.effects ?? []),
      ...(listed.ok
        ? (listed.effects ?? [])
        : [`摊出好了，货没有挂上：${listed.message}${listed.next ?? ''}`]),
    ],
  };
}

function listBundle(input: ToolInput<'market_sell'>): AiToolResult {
  const { args } = input;
  const items = args.bundle_items!;
  if (args.commodity !== undefined || args.quantity !== undefined)
    return aiErr(
      'argument-not-used-here',
      '卖套餐时货品写在 bundle_items 里，不用 commodity 和 quantity；没有上架。',
      '去掉这两个参数后重试。',
    );
  if ((args.card_uses === undefined) !== (args.card_price_yuan === undefined))
    return aiErr(
      'missing-argument',
      '卖次卡要同时给出 card_uses 和 card_price_yuan。',
      '补上缺的那个，或两个都不填只卖单次套餐。',
    );
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  // Left out, it is the firm that has them all, as with goods sold by themselves.
  const holders = items.map(({ commodity, quantity }) =>
    inferSoleStockedEnterpriseId(input.state, input.actorId, commodity, quantity, (one, actor) =>
      enterpriseMayOperate(one, actor, 'trade'),
    ),
  );
  const enterpriseId =
    firm.id ?? (holders.every((id) => id === holders[0]) ? holders[0] : undefined);
  return input.hooks.onPublishBundle({
    actorId: input.actorId,
    ...(enterpriseId === undefined ? {} : { enterpriseId }),
    items,
    serviceText: args.service_text ?? items.map((i) => `${i.commodity}×${i.quantity}`).join('+'),
    priceCents: yuanToCents(args.unit_price_yuan)!,
    ...(args.card_uses === undefined
      ? {}
      : {
          card: {
            totalUses: args.card_uses,
            priceCents: yuanToCents(args.card_price_yuan)!,
            validityDays: args.card_valid_days ?? 30,
          },
        }),
    requestId: input.requestId,
  });
}

function listGoods(input: ToolInput<'market_sell'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const item = args.commodity;
  const priceYuan = args.unit_price_yuan!;
  if (item === undefined)
    return aiErr(
      'missing-argument',
      '没有说卖什么：单件商品填 commodity，套餐填 bundle_items。',
      '例如 market_sell(action="list", commodity="<商品名>", quantity=<份数>, unit_price_yuan=<单价>)。',
    );
  const bundleOnly = (
    ['service_text', 'card_uses', 'card_price_yuan', 'card_valid_days'] as const
  ).filter((key) => args[key] !== undefined);
  if (bundleOnly.length > 0)
    return aiErr(
      'argument-not-used-here',
      `${bundleOnly.join('、')} 只用于套餐；没有上架。`,
      '卖套餐请改用 bundle_items 列出货品，否则去掉这些参数。',
    );
  const maxQuantity = args.quantity ?? 1;
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  const offers = input.state.world.residentCommerce?.offers ?? {};
  const effectiveEnterpriseId =
    firm.id ??
    inferSoleStockedEnterpriseId(input.state, input.actorId, item, maxQuantity, (e, actor) =>
      enterpriseMayOperate(e, actor, 'trade'),
    );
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
  const place = args.place_id === undefined ? undefined : resolvePlace(input.state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const sellingFirm =
    effectiveEnterpriseId === undefined
      ? undefined
      : input.state.world.enterprises[effectiveEnterpriseId];
  const placeId =
    place?.id ??
    (sellingFirm === undefined
      ? undefined
      : resolveEnterpriseTradingPlaceId(input.state.world, sellingFirm)) ??
    input.state.world.agents[input.actorId]?.locationId ??
    undefined;
  return tellTrade(
    call('offers.publish', {
      id: freshId('offer', input.actorId, input.requestId),
      commodity: item,
      description: `${item} ${priceYuan} 元/份`,
      maxQuantity,
      unitPrice: priceYuan,
      ...(placeId === undefined ? {} : { placeId }),
      ...asFirm(effectiveEnterpriseId),
    }),
    `${sellingFirm === undefined ? '' : `以「${sellingFirm.name}」名义`}挂牌出售 ${item} ×${maxQuantity}（${priceYuan} 元/份）`,
  );
}

export function execPortOrIntertownTrade(
  input: ToolInput<'port_or_intertown_trade'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  switch (args.action) {
    case 'import':
      return importFromPort(input, call, firm.id);
    case 'export':
      return exportToPort(input, call, firm.id);
    case 'intertown_buy':
      return buyFromTown(input, call, firm.id);
    case 'intertown_sell': {
      const closed = intertownClosed(input);
      if (closed !== undefined) return closed;
      return tellTrade(
        featureCall(call, 'trade.v2.offer', {
          commodity: args.commodity,
          quantity: args.quantity,
          unitPrice: args.unit_price_yuan,
          ...asFirm(firm.id),
        }),
        `向邻镇挂出 ${args.commodity} ×${args.quantity}（${args.unit_price_yuan} 元/份）`,
      );
    }
  }
}

function importFromPort(
  input: ToolInput<'port_or_intertown_trade'>,
  call: AiNativeCallFn,
  firmId: string | undefined,
): AiToolResult {
  const commodity = input.args.commodity!;
  const quantity = input.args.quantity!;
  const refused = outsidePriceRefusal(
    input,
    'port_or_intertown_trade',
    'import',
    commodity,
    input.args.unit_price_yuan,
  );
  if (refused !== undefined) return refused;
  const result = call('world.import', { commodityName: commodity, quantity, ...asFirm(firmId) });
  const shortFirm =
    firmId !== undefined
      ? undefined
      : Object.values(input.state.world.enterprises).find((firm) => {
          if (firm.status !== 'active' || firm.ownerAgentId !== input.actorId) return false;
          const need = input.policies.firmRecipes?.find((r) => r.id === firm.productionRecipeId)
            ?.inputs[commodity];
          return need !== undefined && (firm.inventory[commodity] ?? 0) < need;
        });
  return tellTrade(
    result,
    `口岸进口 ${commodity} ×${quantity}，${firmId === undefined ? '在你自己手里' : '已入企业仓'}${
      shortFirm === undefined
        ? ''
        : `。你的「${shortFirm.name}」正缺它：可用 transfer_pay(to_account="enterprise:${shortFirm.enterpriseId}", commodity="${commodity}", quantity=${quantity}) 送进店仓，下次进口直接填 as_enterprise_id="${shortFirm.enterpriseId}"`
    }`,
  );
}

function exportToPort(
  input: ToolInput<'port_or_intertown_trade'>,
  call: AiNativeCallFn,
  firmId: string | undefined,
): AiToolResult {
  const commodity = input.args.commodity!;
  const quantity = input.args.quantity!;
  const refused = outsidePriceRefusal(
    input,
    'port_or_intertown_trade',
    'export',
    commodity,
    input.args.unit_price_yuan,
  );
  if (refused !== undefined) return refused;
  const mayTrade = (e: Parameters<typeof enterpriseMayOperate>[0], actor: string) =>
    enterpriseMayOperate(e, actor, 'trade');
  const seller =
    firmId ??
    inferSoleStockedEnterpriseId(input.state, input.actorId, commodity, quantity, mayTrade);
  const result = call('world.export', { commodityName: commodity, quantity, ...asFirm(seller) });
  const carried = input.state.world.agents[input.actorId]?.inventory[commodity] ?? 0;
  if (!result.ok && firmId === undefined && carried < quantity) {
    const stocked = Object.values(input.state.world.enterprises)
      .filter((e) => e.status === 'active' && mayTrade(e, input.actorId))
      .map((e) => ({ firm: e, stock: e.inventory[commodity] ?? 0 }))
      .filter(({ stock }) => stock > 0);
    if (stocked.length > 0)
      return enrichRefusal(result, {
        message: `你手里只有 ${commodity} ${carried} 份，不够出口 ${quantity} 份。`,
        nextHint: `你管的企业仓里有货，可填 as_enterprise_id 以企业名义出口（柜台上的货要先用 market_sell(action="withdraw", offer_id="<挂单ID>") 撤回仓里）。`,
        candidates: stocked.map(({ firm, stock }) => ({
          id: firm.enterpriseId,
          name: firm.name,
          kind: 'enterprise',
          detail: `仓存 ${stock} 份`,
        })),
      });
  }
  const sellerName = seller === undefined ? undefined : input.state.world.enterprises[seller]?.name;
  return tellTrade(
    result,
    `口岸出口 ${commodity} ×${quantity}${sellerName === undefined ? '' : `（「${sellerName}」的货，货款入企业账户）`}`,
  );
}

const intertownClosed = (input: ToolContext): AiToolErr | undefined =>
  input.manifest.townDefinition?.civ?.trade?.trade !== undefined &&
  readInterTownTradeState(input.state.world) !== undefined
    ? undefined
    : aiErr(
        'intertown-not-enabled',
        '本镇还没有和别的镇通商。',
        '和外地做买卖走口岸：进货用 import，出货用 export；能买卖什么见 query_table(topic="market")。',
      );

function buyFromTown(
  input: ToolInput<'port_or_intertown_trade'>,
  call: AiNativeCallFn,
  asEnterpriseId: string | undefined,
): AiToolResult {
  const closed = intertownClosed(input);
  if (closed !== undefined) return closed;
  const sidecar = readInterTownTradeState(input.state.world)!;
  const definition = input.manifest.townDefinition!;
  const board = interTownV2BoardView({
    projection: input.state.world,
    definition,
    townId: sidecar.townId,
    limit: Number.MAX_SAFE_INTEGER,
  });
  const { offer_id: offerId, commodity, unit_price_yuan: limitYuan } = input.args;
  const matches = board.filter(({ offer }) =>
    offerId === undefined
      ? commodity === undefined || offer.commodity === commodity
      : offer.offerId === offerId,
  );
  const entry = matches.length === 1 ? matches[0]! : undefined;
  if (entry === undefined) {
    const shown = matches.length > 0 ? matches : board;
    return aiErr(
      matches.length > 0 ? 'ambiguous-intertown-offer' : 'intertown-offer-not-found',
      matches.length > 0
        ? `邻镇有 ${matches.length} 笔挂单，请选一笔。`
        : `没有找到${offerId === undefined ? `「${commodity ?? ''}」的` : `「${offerId}」这笔`}跨镇挂单（挂单要过一段路程时间才传到本镇）。`,
      shown.length > 0
        ? '从下方 candidates 选一个 ID 作为 offer_id 重试；quantity 写要几份，不写就全买。'
        : `可以先从口岸进货：port_or_intertown_trade(action="import", commodity="${commodity ?? '大米'}", quantity=10)。`,
      {
        candidates: shown.slice(0, 8).map(({ offer, left, quote }) => ({
          id: offer.offerId,
          name: `${offer.commodity} ×${left}（来自 ${offer.sellerTown}）`,
          kind: 'intertown-offer',
          detail: `${centsToYuan(offer.unitPriceCents)} 元/份${quote === undefined ? '' : ` · 含运费每份 ${centsToYuan(quote.landedUnitPriceCents)} 元`}`,
        })),
      },
    );
  }
  const { offer, left } = entry;
  const { quantity = left } = input.args;
  if (limitYuan !== undefined && offer.unitPriceCents > yuanToCents(limitYuan)!)
    return aiErr(
      'price-above-cap',
      `这笔 ${offer.commodity} 单价 ${centsToYuan(offer.unitPriceCents)} 元，高于你的限价 ${limitYuan} 元，没有成交。`,
      `接受现价就把 unit_price_yuan 改成 ${centsToYuan(offer.unitPriceCents)}。`,
    );
  const bought = featureCall(call, 'trade.v2.buy', {
    offerId: offer.offerId,
    quantity,
    ...asFirm(asEnterpriseId),
  });
  const { goodsArriveAt, totalCents } = (bought.data ?? {}) as {
    readonly goodsArriveAt?: number;
    readonly totalCents?: number;
  };
  return tellTrade(
    bought,
    `跨镇买入 ${offer.commodity} ×${quantity}（来自 ${offer.sellerTown}${totalCents === undefined ? '' : `，含运费共 ${centsToYuan(totalCents)} 元`}）${
      goodsArriveAt === undefined
        ? ''
        : `，对方有货的话 ${formatTownTime(goodsArriveAt, dayLengthOfState(input.state))} 送到${asEnterpriseId === undefined ? '你手里' : '店仓'}，没货就退款`
    }`,
  );
}

export function execFulfillOrder(
  input: ToolInput<'fulfill_order'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, order_id: orderId } = input.args;
  const cards = commerceFreedomStateOf(input.state.world)?.bundles.cards ?? {};
  const cardId = orderId.startsWith('card:') ? orderId.slice('card:'.length) : orderId;
  switch (action) {
    case 'deliver':
      return deliverOrder(input, call);
    case 'confirm_receipt':
      return confirmReceipt(input, call);
    case 'collect_parcel': {
      const parcelId = resolveOpenParcelId(input.state, orderId);
      return parcelId === undefined
        ? tellTrade(
            call('world.online_trade', { action: 'pickup', orderId }),
            `取回网购包裹 ${orderId}`,
          )
        : tellTrade(call('parcels.collect', { id: parcelId }), `取回包裹 ${parcelId}`);
    }
    case 'deliver_gig':
      return deliverGig(input, call);
    case 'return_online':
      return tellTrade(
        call('world.online_trade', { action: 'return', orderId }),
        `退回网购订单 ${orderId}`,
      );
    case 'use_card':
      if (cards[cardId] === undefined)
        return aiErr(
          'card-not-found',
          `找不到次卡「${orderId}」。`,
          '先调用 query_table(topic="market", scope="mine") 查看你的次卡 ID。',
        );
      return input.hooks.onRedeemPrepaidCard({
        actorId: input.actorId,
        cardId,
        uses: input.args.uses ?? 1,
        requestId: input.requestId,
      });
    case 'refund':
      if (cards[cardId] !== undefined)
        return input.hooks.onRefundPrepaidCard({
          actorId: input.actorId,
          cardId,
          requestId: input.requestId,
        });
      return refundOrder(input, call);
  }
}

function deliverGig(input: ToolInput<'fulfill_order'>, call: AiNativeCallFn): AiToolResult {
  const orderId = input.args.order_id;
  const parcelId = resolveOpenParcelId(input.state, orderId);
  if (parcelId !== undefined) {
    const parcel = input.state.world.residentLogistics?.parcels[parcelId];
    const bountyYuan =
      parcel?.bountyHeld !== undefined && parcel.bountyHeld > 0
        ? centsToYuan(parcel.bountyHeld)
        : 0;
    return tellTrade(
      call('parcels.collect', { id: parcelId, gigDeliver: true }),
      bountyYuan > 0
        ? `跑腿送达包裹 ${parcelId}，挣到赏金 ${bountyYuan} 元`
        : `跑腿送达包裹 ${parcelId}`,
    );
  }
  const onlineOrder = input.state.world.onlineTrade?.orders[orderId];
  if (
    onlineOrder?.delivery?.status === 'in-transit' &&
    onlineOrder.delivery.courierId === input.actorId &&
    (onlineOrder.delivery.arrivesAt ?? 0) <= input.state.world.clock.now
  ) {
    return tellTrade(
      call('world.online_trade', {
        action: 'complete_delivery',
        orderId: orderId,
      }),
      `完成网购包裹 ${orderId} 派送`,
    );
  }
  return tellTrade(
    call('world.online_trade', {
      action: 'gig_deliver',
      orderId: orderId,
    }),
    `众包跑腿送达网购订单 ${orderId}`,
  );
}

function deliverOrder(input: ToolInput<'fulfill_order'>, call: AiNativeCallFn): AiToolResult {
  const orderId = input.args.order_id;
  const orders = input.state.world.residentCommerce?.orders ?? {};
  const order = orders[orderId];
  if (order === undefined) return orderNotFound(input, 'seller');
  const actsAsBuyer =
    order.buyerId === input.actorId ||
    (order.buyerAccount !== undefined &&
      (() => {
        const ent = input.state.world.enterprises[order.buyerAccount.id];
        return ent !== undefined && enterpriseMayOperate(ent, input.actorId, 'trade');
      })());
  if (actsAsBuyer && keptAtShop(order))
    return explained(
      refusal('counter-buyer-must-be-at', { placeId: order.placeId! }),
      dayLengthOfState(input.state),
      { nextHint: toPickUp(input.state, order.placeId!, order.id) },
    );
  if (actsAsBuyer && order.status === 'paid') {
    const sellerRef =
      order.sellerAccount?.kind === 'enterprise'
        ? (input.state.world.enterprises[order.sellerAccount.id]?.name ?? order.sellerAccount.id)
        : order.sellerId;
    return explained(refusal('wait-for-seller-delivery'), dayLengthOfState(input.state), {
      nextHint: `该订单（${order.id}）已付款托管，等卖家「${sellerRef}」交货，货到手了再确认收货；不想等了可以 fulfill_order(action="refund", order_id="${order.id}") 取消退款。`,
    });
  }
  if (order.deliveryMode === 'shipped' && input.state.world.residentLogistics !== undefined) {
    return tellTrade(
      call('parcels.send', {
        orderId: order.id,
        expectedRevision: order.revision,
        tier: 'standard',
      }),
      `寄出包裹履行订单 ${order.id}`,
    );
  }
  const deliveryContent = `已交付 ${order.commodity} ×${order.quantity}`;
  const deliverRes = call('orders.deliver', {
    id: order.id,
    expectedRevision: order.revision,
    content: deliveryContent,
  });
  if (refusedFor(deliverRes, 'not-face-to-face') !== undefined) {
    const buyerName = input.state.arrivedResidents?.[order.buyerId]?.displayName ?? order.buyerId;
    const buyerPlaceId = input.state.world.agents[order.buyerId]?.locationId ?? undefined;
    const buyerPlaceName =
      buyerPlaceId === undefined ? '位置未知' : placeNameOf(input.state, buyerPlaceId);
    const myPlaceId = input.state.world.agents[input.actorId]?.locationId ?? undefined;
    const myPlaceName = myPlaceId === undefined ? '位置未知' : placeNameOf(input.state, myPlaceId);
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
      });
      if (gigRes.ok) {
        const parcelData = (
          gigRes.data as {
            readonly parcel?: { readonly id?: string; readonly bountyHeld?: number };
          } | null
        )?.parcel;
        const pid = parcelData?.id ?? order.id;
        const bountyYuan = centsToYuan(parcelData?.bountyHeld ?? 0);
        return tellTrade(
          gigRes,
          bountyYuan > 0
            ? `双方不在同地，已自动转入同城跑腿配送单 ${pid}（锁定跑腿赏金 ${bountyYuan} 元，送往 ${placeNameOf(input.state, destinationId)}）；买家可自提或等待骑手接单送达`
            : `双方不在同地，已自动转入同城包裹待派单 ${pid}（送往 ${placeNameOf(input.state, destinationId)}）；到了以后买家自己去取，或等骑手送到`,
        );
      }
    }
    const hint = isColocated
      ? `你与买家 ${buyerName}（${order.buyerId}）都在 ${myPlaceName}，有一方还睡着或在路上，等一等再 fulfill_order(action="deliver", order_id="${order.id}")。`
      : `该订单需当面交割：买家 ${buyerName}（${order.buyerId}）当前在 ${buyerPlaceName}${buyerPlaceId === undefined ? '' : `（${buyerPlaceId}）`}，你在 ${myPlaceName}。请先调用 go_to(destination="${buyerPlaceId ?? order.buyerId}") 碰头，或发消息约定对方来 ${myPlaceName} 后再调用 fulfill_order(action="deliver", order_id="${order.id}")${hasLogistics ? '（若双方改走驿站包裹寄送，可发消息另约寄送单）' : ''}。`;
    return enrichRefusal(deliverRes, {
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
    });
  }
  return tellTrade(deliverRes, `已交付订单 ${order.id}`);
}

const orderNotFound = (
  input: ToolInput<'fulfill_order'>,
  role: 'seller' | 'buyer' | 'any',
): AiToolErr => {
  const candidates = orderCandidatesFor(input.state, input.actorId, role);
  return aiErr(
    'order-not-found',
    `找不到订单「${input.args.order_id}」。这里要填订单 ID，不是商品名。`,
    candidates.length > 0
      ? '从下方 candidates 选一个 ID 作为 order_id 重试。'
      : '先调用 query_table(topic="market", scope="mine") 查看你的订单 ID。',
    { candidates },
  );
};

function confirmReceipt(input: ToolInput<'fulfill_order'>, call: AiNativeCallFn): AiToolResult {
  const order = input.state.world.residentCommerce?.orders[input.args.order_id];
  if (order === undefined) return orderNotFound(input, 'buyer');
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
      'order-already-closed',
      `订单 ${order.id} 已处于终态「${order.status}」，无需再次确认。`,
      '可调用 query_table(topic="market", scope="mine") 查看其他待处理订单。',
    );
  }
  if (!isBuyer && isSeller) {
    if (order.status === 'delivered') {
      return aiErr(
        'wait-for-buyer-confirm',
        `你已发货成功（订单 ${order.id} 当前状态为 delivered），卖家无需再调 confirm_receipt；正等待买家「${buyerName}（${order.buyerId}）」确认收货后释放托管款 ${centsToYuan(order.total)} 元。`,
        `可用 talk(to_person="${order.buyerId}", text="订单 ${order.id} 已发货，请调用 fulfill_order(action=\\"confirm_receipt\\", order_id=\\"${order.id}\\") 确认收货。") 提醒买家确认。`,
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
  if (isBuyer && order.status !== 'delivered' && !keptAtShop(order)) {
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
          ? `请前往 ${placeNameOf(input.state, parcel.destinationId)}（${parcel.destinationId}）自提签收（fulfill_order(action="collect_parcel", order_id="${parcel.id}")），或等待骑手送达`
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
        refusal('wait-for-seller-delivery'),
        `订单 ${order.id} 已付款托管，卖家「${sellerRef}（${sellerIdHint}）」尚未发货，暂不能确认收货。`,
        `请等待卖家「${sellerRef}」调用 fulfill_order(action="deliver", order_id="${order.id}") 发货（可用 talk 提醒对方）；如需放弃可调用 fulfill_order(action="refund", order_id="${order.id}") 取消退款。`,
      );
    }
    return aiErr(
      'order-not-delivered',
      `订单 ${order.id} 当前状态为「${order.status}」，尚未进入可确认收货的 delivered 状态。`,
      `可调用 query_table(topic="market", scope="mine") 核对订单进度。`,
    );
  }
  return tellTrade(
    call('orders.confirm', {
      id: order.id,
      expectedRevision: order.revision,
    }),
    `已确认收货订单 ${order.id}`,
  );
}

function refundOrder(input: ToolInput<'fulfill_order'>, call: AiNativeCallFn): AiToolResult {
  const order = input.state.world.residentCommerce?.orders[input.args.order_id];
  if (order === undefined) return orderNotFound(input, 'any');
  const buyerFirm =
    order.buyerAccount === undefined
      ? undefined
      : input.state.world.enterprises[order.buyerAccount.id];
  const isBuyer =
    order.buyerId === input.actorId ||
    (buyerFirm !== undefined && enterpriseMayOperate(buyerFirm, input.actorId, 'trade'));
  if (['pending', 'accepted'].includes(order.status) || (isBuyer && order.status === 'paid')) {
    if (input.args.refund_yuan !== undefined)
      return aiErr(
        'argument-not-used-here',
        `订单 ${order.id} 还没交货，只能整单取消、全额退回；没有执行。`,
        `去掉 refund_yuan 后重试：fulfill_order(action="refund", order_id="${order.id}")。`,
      );
    return tellTrade(
      call('orders.cancel', { id: order.id, expectedRevision: order.revision }),
      `已取消订单 ${order.id}，托管款退回买家`,
    );
  }
  const unrefunded = order.paid - order.refunded;
  const refundYuan = input.args.refund_yuan ?? centsToYuan(unrefunded);
  return tellTrade(
    call('orders.refund', {
      id: order.id,
      expectedRevision: order.revision,
      ...(refundYuan > 0 ? { amount: refundYuan } : {}),
    }),
    `订单 ${order.id} 退款 ${refundYuan} 元`,
  );
}
