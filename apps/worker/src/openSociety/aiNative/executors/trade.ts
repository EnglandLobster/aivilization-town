/**
 * Executors of the money-and-goods tools: `transfer_pay`, `market_buy`, `market_sell`,
 * `port_trade` and `fulfill_order`.
 *
 * The rules live in `packages/commerce`; an executor finds what the resident named, holds the
 * price limit they set, and says what happened:
 * - `orders.buy-now` settles a counter or on-site purchase at once and pays anything else into
 *   escrow (`status: 'paid'`).
 * - A shipped order is delivered by sending its parcel (`parcels.send`).
 */
import { firmOwingWages } from '../../enterprise/wagesPaid';
import { bundleOfCardOffer } from '../../marketReputation/commerceFreedomBridge';
import { fromPortAbout } from '../onTheWay';
import { goodByAnotherName } from '../goodsCover';
import { isUnderWay, keptAtShop } from '@aivilization/commerce';
import { orderStands } from '../views/orders';
import { enterpriseMayOperate, heldBySeveral } from '@aivilization/enterprise';
import type { Obligation } from '@aivilization/agreements';
import { refusal } from '@aivilization/sim-core';
import { courtSales } from '../../mortgage/courtSale';
import { parcelPhase } from '@aivilization/society';
import {
  affairsElsewhereOf,
  isPiped,
  isInTown,
  civTownText,
  livesInTown,
  commerceFreedomStateOf,
  countersNextDoor,
  enterprisePartyId,
  entrustedLots,
  firmStockOf,
  parseEnterprisePartyId,
  goodExists,
  type CounterNextDoor,
  resolveEnterpriseTradingPlaceId,
  serviceStateOf,
  readInterTownTradeState,
  readTownRule,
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
import { toHaveItMade } from '../../agreements/entrusted';
import { payablesBetween, paymentName } from '../../agreements/payments';
import { namesOf, obligationWhat, paidText } from '../../agreements/obligationWords';
import { actingFirm, heldBy, notYours, runBy } from './enterprise';
import { buyCertificateInMarket, sellCertificateMarket } from './certificates';
import { payFromFirm } from './firmHolders';
import { onlineCost, outsideAskCents, outsideBidCents, outsideLeftToday } from '../sourcing';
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
  withUnheard,
  transitRefusalIfMoving,
  notUsedHere,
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
  const cents = amountYuan === undefined ? 0 : yuanToCents(amountYuan, { allowZero: true })!;
  if (cents === 0 && commodity === undefined)
    return aiErr(
      'missing-argument',
      '没有说给多少钱，或给什么东西。',
      '给钱填 amount_yuan；给东西填 commodity 和 quantity。',
    );
  // Both would go the same way: whoever writes a price beside the goods means to be paid it.
  if (cents > 0 && commodity !== undefined)
    return aiErr(
      'goods-or-money',
      `一次只给一样：你写的 ${commodity} 和 ${amountYuan} 元都会归${payee.name}，没有给出。`,
      payee.kind === 'resident'
        ? `卖给对方：propose_agreement(template="sell", to_person="${payee.id}", commodity="${commodity}", quantity=${quantity}, amount_yuan=<一共多少钱>, text="<要说的话>")，对方答应时一手交货、一手付钱给你；是送东西就去掉 amount_yuan。`
        : '给钱就去掉 commodity 和 quantity，给东西就去掉 amount_yuan。',
    );
  if (commodity !== undefined && (movesOwnGoods(input, payee) || input.args.stays_mine === true))
    // No gift goes with a note of what it is for: whoever keeps the goods is told, or is not.
    return withUnheard(moveOwnGoods(input, payee, commodity, quantity!), input.args.purpose);
  if (input.args.as_enterprise_id !== undefined) {
    if (commodity !== undefined)
      return aiErr(
        'firm-gives-money-only',
        `「${input.args.as_enterprise_id}」的货不能白送给别人。`,
        '交给对方保管或加工、货还是店里的，加上 stays_mine=true；卖给对方用 propose_agreement(template="sell", as_enterprise_id="<店>", …)。',
      );
    const target = actingFirm(input, input.args.as_enterprise_id, heldBy(input.actorId));
    if (!target.ok) return target.err;
    const { firm } = target;
    const payerId = enterprisePartyId(firm.enterpriseId);
    const meant = whatItIsFor(input, call, payee, payerId, cents, runBy(input.actorId)(firm));
    if (meant.kind !== 'beside') return withUnheard(meant.result, input.args.purpose);
    const account = accountOfPayee(payee);
    return payFromFirm(input, call, firm, { account, name: payee.name }, cents, {
      ...(input.args.purpose === undefined ? {} : { purpose: input.args.purpose }),
      ...(meant.offerId === undefined ? {} : { forId: meant.offerId }),
    });
  }
  if (payee.id === input.actorId)
    return aiErr('transfer-to-self', '收的人就是你自己，不用给。', '换成要给的人。');
  const town = payee.kind === 'resident' ? isInTown(input.state.world, payee.id) : undefined;
  if (town !== undefined && commodity !== undefined)
    return aiErr(
      'goods-do-not-go-by-post',
      `${payee.name}在 ${town}，东西寄不过去；没有给出。`,
      `汇钱可以：transfer_pay(to_account="${payee.id}", amount_yuan=<元>)；要给东西，等见了面。`,
    );
  return commodity === undefined
    ? payMoney(input, call, payee, amountYuan!, cents)
    : handOverGoods(input, call, payee, commodity, quantity!);
}

/**
 * Goods that do not change owner, or only from one firm of theirs to another: back from whoever
 * holds them, back to whom one holds them for, or between two firms they alone own.
 */
function movesOwnGoods(input: ToolInput<'transfer_pay'>, payee: Payee): boolean {
  const { state, actorId } = input;
  const { world } = state;
  const to = accountOfPayee(payee);
  const ownsAlone = (firmId: string | undefined) => {
    const firm = firmId === undefined ? undefined : world.enterprises[firmId];
    return firm !== undefined && !heldBySeveral(firm) && String(firm.ownerAgentId) === actorId;
  };
  const commodity = input.args.commodity!;
  const fromMe = giverAccount(input);
  const payeeFirm = payee.kind === 'enterprise' ? world.enterprises[payee.id] : undefined;
  // Theirs to fetch back: their own, and what the firm they run gave, with partners or without.
  const isMine = to === actorId || (payeeFirm !== undefined && runBy(actorId)(payeeFirm));
  const lots = entrustedLots(world).filter(
    (lot) => lot.commodity === commodity && lot.goods.held > 0 && lot.ownerId === to,
  );
  return (
    lots.some(({ holderId }) => isMine || holderId === fromMe) ||
    (payee.kind === 'enterprise' &&
      ownsAlone(payee.id) &&
      ownsAlone(parseEnterprisePartyId(fromMe)))
  );
}

const accountOfPayee = (payee: Payee): string =>
  payee.kind === 'enterprise' ? enterprisePartyId(payee.id) : payee.id;

/** Out of whose stock: the firm they name, or their own. */
function giverAccount(input: ToolInput<'transfer_pay'>): string {
  const { as_enterprise_id: ref } = input.args;
  const firm = ref === undefined ? undefined : resolveEnterprise(input.state, ref);
  return firm?.ok === true ? enterprisePartyId(firm.id) : input.actorId;
}

function moveOwnGoods(
  input: ToolInput<'transfer_pay'>,
  payee: Payee,
  commodity: string,
  quantity: number,
): AiToolResult {
  const { state, actorId } = input;
  const { world } = state;
  const from = giverAccount(input);
  const fromFirm = world.enterprises[parseEnterprisePartyId(from) ?? ''];
  if (input.args.as_enterprise_id !== undefined) {
    const target = actingFirm(input, input.args.as_enterprise_id, runBy(actorId));
    if (!target.ok) return target.err;
    if (!runBy(actorId)(target.firm)) return notYours(input, target.firm);
  }
  const to = accountOfPayee(payee);
  const lots = entrustedLots(world).filter(
    (lot) => lot.commodity === commodity && lot.goods.held > 0 && lot.ownerId === to,
  );
  // What somebody has in hand of theirs goes back before anything else moves.
  const lot = lots.find(({ holderId }) => holderId === from) ?? lots[0];
  const name = (id: string) => ledgerNameOf(input, id);
  if (lot !== undefined) {
    if (lot.goods.held + 1e-9 < quantity)
      return aiErr(
        'goods-short',
        `${name(lot.holderId)}那里${name(to)}的「${commodity}」只有 ${lot.goods.held}。`,
        `把 quantity 改成 ${Math.floor(lot.goods.held * 100) / 100}。`,
      );
    const together = notTogether(input, lot.holderId, to);
    if (together !== undefined) return together;
    return input.hooks.onMoveGoods({
      actorId,
      requestId: input.requestId,
      goods: { from: lot.holderId, to, staysWith: to, commodity, quantity },
      said: `${name(to)}的 ${commodity} ×${quantity} 从${name(lot.holderId)}拿回来了${input.args.stays_mine === true ? `；本来就是${name(to)}的，不是你交给对方保管，stays_mine 没有用上` : ''}`,
    });
  }
  if (payee.kind === 'public' || to === from)
    return aiErr('transfer-to-self', '收的人不对：东西没有动。', '写上交给哪个人或哪家店。');
  const stays = input.args.stays_mine === true;
  const held =
    fromFirm === undefined
      ? (world.agents[actorId]?.inventory[commodity] ?? 0)
      : (({ warehouse, counter }) => warehouse + counter)(firmStockOf(world, fromFirm, commodity));
  if (held + 1e-9 < quantity)
    return aiErr(
      'goods-short',
      `${name(from)}只有「${commodity}」${held}，不够 ${quantity}。`,
      '改少一些，或先补货。',
    );
  const together = notTogether(input, from, to);
  if (together !== undefined) return together;
  const made = stays ? toHaveItMade(world, { ownerId: from, holderId: to }) : undefined;
  return input.hooks.onMoveGoods({
    actorId,
    requestId: input.requestId,
    goods: { from, to, commodity, quantity, ...(stays ? { staysWith: from } : {}) },
    said: stays
      ? `${commodity} ×${quantity} 交给${name(to)}，还是${name(from)}的；对方不能卖、不能当自己的用。${made === undefined ? '' : `要用它做成东西交回来：${made}，签了对方店里上工会先用你的料做这一份。`}要拿回来：transfer_pay(to_account="${from}", commodity="${commodity}", quantity=${quantity})`
      : `${commodity} ×${quantity} 从${name(from)}调到${name(to)}`,
  });
}

/** Two people hand things over where both are; a firm takes and gives at its own door. */
function notTogether(input: ToolContext, a: string, b: string): AiToolResult | undefined {
  const { world } = input.state;
  const [one, other] = [world.agents[a], world.agents[b]];
  if (one === undefined || other === undefined || one.locationId === other.locationId)
    return undefined;
  return explained(
    refusal('not-in-one-place', { residentId: a === input.actorId ? b : a }),
    dayLengthOfState(input.state),
  );
}

function ledgerNameOf(input: ToolContext, partyId: string): string {
  if (partyId === input.actorId) return '你';
  const firmId = parseEnterprisePartyId(partyId);
  return firmId === undefined
    ? residentNameOf(input.state, partyId, input.manifest)
    : `「${input.state.world.enterprises[firmId]?.name ?? firmId}」`;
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
    return withUnheard(
      input.hooks.onContributeEnterpriseInventory({
        actorId: input.actorId,
        enterpriseId: payee.id,
        commodity,
        quantity,
        requestId: input.requestId,
      }),
      purpose,
    );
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
  const meant = whatItIsFor(input, call, payee, input.actorId, cents, true);
  if (meant.kind !== 'beside') return withUnheard(meant.result, input.args.purpose);
  const { offerId } = meant;
  const livesIn = payee.kind === 'resident' ? livesInTown(input.state.world, payee.id) : undefined;
  const paid = call('payments.transfer', {
    targetId: accountOfPayee(payee),
    amount: amountYuan,
    note: input.args.purpose ?? '转账',
    ...(offerId === undefined ? {} : { ref: offerId }),
  });
  const { receipt } = ((paid.ok ? paid.data : undefined) ?? {}) as {
    readonly receipt?: { readonly no?: number };
  };
  const no = receipt?.no === undefined ? undefined : paymentName(receipt.no);
  return tellTrade(
    paid,
    `实付 ${amountYuan} 元 → ${payee.name}${no === undefined ? '' : `（${no}）`}${
      livesIn === undefined ? '' : `，汇到${civTownText(input.state.world, livesIn)}，路上要些时间`
    }${
      offerId !== undefined
        ? `；是为 ${offerId} 付的，签成时算进去，不再付一次`
        : no === undefined || input.args.for_id === NOT_FOR_ANY
          ? ''
          : `。以后要为这笔钱补签约定，写上 already_paid=["${no}"]，就不会再付一次`
    }`,
  );
}

/** One thing a payment may be for: how it is called, how much of it there is, what it is, and to pay it. */
type Payable = {
  readonly id: string;
  readonly cents: number;
  readonly what: string;
  readonly pay: () => AiToolResult;
};

/**
 * What a payment is for, as whoever makes it says (`for_id`). Where there is something between the
 * two it could pay and they did not say, they are asked: the town does not guess it from the sum.
 * `beside`: it pays nothing that was agreed, and is a payment of its own; for an offer not signed
 * yet (`offerId`), it will be part of that.
 */
function whatItIsFor(
  input: ToolInput<'transfer_pay'>,
  call: AiNativeCallFn,
  payee: Payee,
  payerId: string,
  cents: number,
  /** Whether they may pay what the payer owes: of a firm, whoever runs it. */
  maySettle: boolean,
):
  | { readonly kind: 'beside'; readonly offerId?: string }
  | { readonly kind: 'done'; readonly result: AiToolResult } {
  const { state, manifest } = input;
  const dayMs = dayLengthOfState(state);
  const name = namesOf(state, manifest, input.actorId);
  const yuan = (of: number) => `${centsToYuan(of)} 元`;
  const between = payablesBetween(state, manifest, payerId, accountOfPayee(payee));
  const done = (result: AiToolResult) => ({ kind: 'done', result }) as const;
  const payables: Payable[] = between.flatMap((one): Payable[] => {
    if (one.kind !== 'owed') return [];
    const { obligation: o, cents: owed } = one;
    const isDebt = o.content.kind === 'money';
    const when = formatTownTime(o.dueAt, dayMs);
    const whose = o.debtorId === payerId || !isDebt ? '' : `（在${name(o.debtorId)}名下）`;
    return [
      {
        id: o.id,
        cents: owed,
        what: isDebt
          ? `欠${payee.name} ${yuan(owed)}${whose}${paidText(o, name(payerId))}，${when} ${o.status === 'defaulted' ? '到期没付，镇上不再自动扣' : '到期镇上自动付'}`
          : `${obligationWhat(o, name)}的${o.content.kind === 'goods' ? '货款' : '工钱'} ${yuan(owed)}${paidText(o, name(payerId))}，${o.content.kind === 'goods' ? `${when} 交货时付` : '你确认做到了就付'}`,
        pay: () => {
          const settled = call('obligations.settle', { ref: o.id, amount: cents / 100 });
          if (!settled.ok) return wrapResult(settled);
          const left = owed - cents;
          const which = `${o.id}${whose}：${yuan(cents)} → ${payee.name}`;
          if (isDebt)
            return aiOk({}, [
              left === 0
                ? `结清债务 ${which}，不会再扣`
                : `还了债务 ${which}，还欠 ${yuan(left)}，${o.status === 'defaulted' ? '早就到期了' : `${when} 到期镇上只扣这些`}`,
            ]);
          return aiOk({}, [
            `先付了 ${which}；${o.content.kind === 'goods' ? '交货' : '做完了确认'}时${left === 0 ? '不会再付一次' : `只再付 ${yuan(left)}`}`,
          ]);
        },
      },
    ];
  });
  if (payee.kind === 'resident' && payerId === input.actorId) {
    const owing = firmOwingWages(state, input.actorId, payee.id);
    if (owing !== undefined)
      payables.push({
        id: 'wages',
        cents: owing.owedCents,
        what: `「${owing.name}」欠${payee.name}的工钱 ${yuan(owing.owedCents)}，你替店里掏`,
        pay: () => payWages(input, payee, owing, cents),
      });
    for (const { affair, townId, moneySent } of affairsElsewhereOf(state.world, input.actorId))
      if (affair.kind === 'debt' && affair.withId === payee.id && !moneySent)
        payables.push({
          id: `${townId}/${affair.id}`,
          cents: affair.amountCents,
          what: `在${civTownText(state.world, townId)}欠${payee.name} ${yuan(affair.amountCents)}，${formatTownTime(affair.dueAt, dayMs)} 到期`,
          pay: () =>
            cents < affair.amountCents
              ? explained(
                  refusal('obligation:paid-whole-only', {
                    id: affair.id,
                    leftCents: affair.amountCents,
                  }),
                  dayMs,
                )
              : tellTrade(
                  featureCall(call, 'affair.pay', { affairId: affair.id }),
                  `把欠 ${payee.name} 的 ${yuan(cents)} 汇去${civTownText(state.world, townId)}，到了这笔债就结清`,
                ),
        });
  }
  const offers = between.flatMap((one) => (one.kind === 'offer' ? [one] : []));
  const { for_id: said } = input.args;
  if (said === NOT_FOR_ANY) return { kind: 'beside' };
  const justPaid = between.flatMap((one) => (one.kind === 'just-paid' ? [one.obligation] : []));
  const listed = [
    ...(maySettle ? payables : []).map(({ id, what }) => `${id}：${what}`),
    ...offers.map(
      ({ agreement, cents: of }) =>
        `${agreement.id}：还没签的约，签了要付${payee.name} ${yuan(of)}；现在付，签的时候就不再付`,
    ),
    ...justPaid.map((o) => `${o.id}：${yuan(paidOf(o))}此刻刚付清了，不用再付`),
  ];
  const next = `把它的编号写进 for_id，例如 for_id="${(maySettle ? payables[0]?.id : undefined) ?? offers[0]?.agreement.id ?? NOT_FOR_ANY}"；都不是，是送的或为别的事付的，就写 for_id="${NOT_FOR_ANY}"。`;
  if (said === undefined)
    return listed.length === 0
      ? { kind: 'beside' }
      : done(
          aiErr(
            'say-what-it-is-for',
            `你没说这 ${yuan(cents)} 付的是哪一笔，钱没有动。你和${payee.name}之间有：${listed.join('；')}。`,
            next,
          ),
        );
  const offer = offers.find(({ agreement }) => agreement.id === said);
  // A deal by its own ID is the one thing of it there is to pay.
  const exact = payables.find(({ id }) => id === said || id.endsWith(`/${said}`));
  const under = payables.filter(({ id }) => id.startsWith(`${said}.`));
  const meant = exact ?? (under.length === 1 ? under[0] : undefined);
  const limit = meant?.cents ?? offer?.cents;
  if (limit === undefined || (meant !== undefined && !maySettle)) {
    const before = state.agreements?.obligations[said];
    return done(
      before?.status === 'fulfilled'
        ? aiErr(
            'already-paid',
            `${said} ${formatTownTime(before.closedAt!, dayMs)} 已经付清了，没有再付一次。`,
            `是送的或为别的事付的，写 for_id="${NOT_FOR_ANY}"。`,
          )
        : aiErr(
            'nothing-to-pay-there',
            `${payerId === input.actorId ? '你' : name(payerId)}没有叫「${said}」、要付给${payee.name}的账，钱没有动。${listed.length === 0 ? '你们之间眼下没有要付的。' : `有的是：${listed.join('；')}。`}`,
            next,
          ),
    );
  }
  if (cents > limit)
    return done(
      aiErr(
        'more-than-is-owed',
        `${said} 只要付 ${yuan(limit)}，你写的是 ${yuan(cents)}，钱没有动。`,
        `把 amount_yuan 改成 ${centsToYuan(limit)}；多给的那 ${yuan(cents - limit)}另转一次，写 for_id="${NOT_FOR_ANY}"。`,
      ),
    );
  return meant === undefined ? { kind: 'beside', offerId: offer!.agreement.id } : done(meant.pay());
}
/** What `for_id` says of money that pays none of the things between the two. */
const NOT_FOR_ANY = 'none';
const paidOf = ({ content }: { readonly content: Obligation['content'] }): number =>
  content.kind === 'money' ? content.amountCents : 0;

/** What the payer's firm owes the payee for work, out of the payer's own pocket. */
function payWages(
  input: ToolInput<'transfer_pay'>,
  payee: Payee,
  { enterpriseId, name, owedCents }: NonNullable<ReturnType<typeof firmOwingWages>>,
  cents: number,
): AiToolResult {
  const paid = input.hooks.onPayWagesOwed({
    actorId: input.actorId,
    enterpriseId,
    workerId: payee.id,
    cents,
    requestId: `${input.requestId}:wages`,
  });
  if (!paid.ok) return paid;
  return aiOk({ enterpriseId, wagesYuan: centsToYuan(cents) }, [
    `你自己掏 ${centsToYuan(cents)} 元，付了「${name}」欠${payee.name}的工钱，记在店账上，${cents < owedCents ? `还欠 ${centsToYuan(owedCents - cents)} 元` : '不再欠了'}`,
  ]);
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
  // Somebody they owe in another town need never have been in this one.
  for (const { affair } of affairsElsewhereOf(input.state.world, input.actorId))
    if (affair.kind === 'debt' && affair.withId === account)
      return { ok: true, kind: 'resident', id: account, name: affair.withName };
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
  const certBuy = buyCertificateInMarket(input, call);
  if (certBuy !== undefined) return certBuy;
  const firm = firmActedFor(input, input.args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  const asEnterpriseId = firm.id;

  const nextDoor = countersOfOtherTowns(input);
  const elsewhere = nextDoor.find(({ id }) => id === item);
  // By an ID it is bought where that is sold; only a good by its name is looked for somewhere.
  const offers = input.state.world.residentCommerce?.offers ?? {};
  const whereSold = '按编号买，就在卖它的那一处买';
  const byId =
    elsewhere !== undefined
      ? notUsedHere(input.args, ['place_id'], whereSold)
      : offers[item] !== undefined || isOneOfAKind(input, item)
        ? notUsedHere(input.args, ['place_id', 'online'], whereSold)
        : undefined;
  if (byId !== undefined) return byId;
  if (elsewhere !== undefined) return buyNextDoor(input, call, elsewhere, quantity, asEnterpriseId);

  const gone = goneNextDoor(input, nextDoor, item);
  if (gone !== undefined) return gone;

  const special =
    ownMoneyOnly(input, item, asEnterpriseId) ??
    buyAtCourtSale(input, item, maxPriceYuan) ??
    buyBundleCardOrVenue(input, item, quantity, maxPriceYuan);
  if (special !== undefined) return special;

  if (input.args.online === true) {
    const cost = onlineCost(input, item, quantity);
    if (cost === undefined)
      return aiErr(
        'port-does-not-trade',
        `「${item}」网上没有卖的，online 用不上；没有下单。`,
        '能网购的见 query_table(topic="market") 里 channel 为 online 的；镇上卖的，去掉 online 再买。',
      );
    if (maxPriceYuan !== undefined && cost.goodsCents > yuanToCents(maxPriceYuan)! * quantity)
      return aiErr(
        'price-above-cap',
        `${item} 网上现价 ${centsToYuan(cost.goodsCents / quantity)} 元/份，高于你的上限 ${maxPriceYuan} 元，没有下单。`,
        `接受就把 max_price_yuan 改成 ${centsToYuan(cost.goodsCents / quantity)}；另收运费 ${centsToYuan(cost.shippingCents)} 元。`,
      );
    return tellTrade(
      call('world.online_trade', {
        action: 'buy',
        commodity: item,
        quantity,
        ...asFirm(asEnterpriseId),
      }),
      `网购 ${item} ×${quantity}：货款 ${centsToYuan(cost.goodsCents)} 元、运费 ${centsToYuan(cost.shippingCents)} 元，约 ${input.manifest.townDefinition?.gen2?.onlineTrade?.deliveryDays ?? 3} 天到；单号和取件点见 query_table(topic="online", scope="mine")`,
    );
  }

  const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
  if (placeMatch !== undefined && !placeMatch.ok) return placeMatch.err;
  const placeIdFilter = placeMatch?.id;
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
      `${placeNameOf(input.state, placeIdFilter)}没有「${item}」在卖；你自己的「${mine.firmName}」里就有。`,
      mine.unitPrice === undefined
        ? priceFirst(mine, offers[item]?.commodity ?? item)
        : `从自己店里拿：${mine.placeId === standsAt ? '' : `先 go_to(destination="${mine.placeId}")，到了再 `}market_buy(item_or_offer_id="${offers[item]?.commodity ?? item}", quantity=${quantity}, place_id="${mine.placeId}")。`,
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
    const otherTowns = nextDoor
      .filter(({ counter }) => counter.commodity === fallbackQuery)
      .slice(0, 4)
      .map((one) => ({
        id: one.id,
        name: `${fallbackQuery} @ ${one.counter.sellerName}（${civTownText(input.state.world, one.town)}）`,
        kind: 'neighbour',
        detail: `运到这里每份 ${centsToYuan(one.quote(1).totalCents)} 元 · 剩 ${one.left} 份 · ${formatTownTime(one.quote(1).arrivesAt, dayLengthOfState(input.state))} 到`,
      }));
    // Part of an ID is no good's name: what has that ID whole is laid out.
    if (
      exactOffer === undefined &&
      /[0-9a-f]{8}/u.test(item) &&
      !goodExists(input.state.world, item)
    ) {
      const whole = [
        ...Object.values(offers).map(({ id, active, commodity }) => ({ id, active, commodity })),
        ...nextDoor.map(({ id, counter }) => ({ id, active: true, commodity: counter.commodity })),
      ].filter(({ id, active }) => active && id.includes(item));
      return aiErr(
        'offer-not-found',
        `没有编号叫「${item}」的挂单或柜台；没有买。`,
        `编号要照抄完整${whole.length === 0 ? '，见 query_table(topic="market")' : '，是不是下方 candidates 里的'}；也可以直接写商品名。`,
        {
          candidates: whole
            .slice(0, 8)
            .map(({ id, commodity }) => ({ id, name: commodity, kind: 'offer' })),
        },
      );
    }
    const kind = exactOffer === undefined ? goodByAnotherName(input, item) : undefined;
    if (kind !== undefined)
      return aiErr('unknown-commodity', `${kind}。没有买。`, '换成类名再买；价钱是现在的。');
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
            ? `${
                goodExists(input.state.world, fallbackQuery)
                  ? `「${fallbackQuery}」眼下没有在卖的，口岸也不卖${soldAt(input, fallbackQuery)}`
                  : `没有叫「${fallbackQuery}」的商品，口岸也不卖`
              }。这里卖什么见 query_table(topic="market", place_id="${placeIdFilter ?? input.state.world.agents[input.actorId]?.locationId ?? ''}")；要填表里的商品名。`
            : fromThePort(input, fallbackQuery, quantity),
      altCandidates.length + otherTowns.length > 0
        ? { candidates: [...altCandidates, ...otherTowns] }
        : undefined,
    );
  }
  const best = candidates[0]!;
  const capCents = maxPriceYuan === undefined ? undefined : yuanToCents(maxPriceYuan);
  if (capCents !== undefined && best.unitPrice > capCents) {
    const left = Math.min(quantity, Math.floor(availableOf(best)));
    return aiErr(
      'price-above-cap',
      `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你的上限 ${maxPriceYuan} 元，没有买。${left < quantity ? `那里只剩 ${left} 份。` : ''}`,
      `若接受现价，${
        (best.counter === true || best.deliveryMode === 'in-person') &&
        input.state.world.agents[input.actorId]?.locationId !== best.placeId
          ? `先 go_to(destination="${best.placeId}")，到了再`
          : '可重调 '
      }market_buy(item_or_offer_id="${best.id}", quantity=${left}, max_price_yuan=${centsToYuan(best.unitPrice)})，或改选下方候选渠道。`,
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
      ? (input.state.world.agents[input.actorId]?.locationId ?? undefined)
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

/** Who sells a good when they have it, for somebody who finds none. */
function soldAt({ state }: ToolContext, commodity: string): string {
  const places = new Set(
    Object.values(state.world.residentCommerce?.offers ?? {})
      .filter((one) => one.active && one.counter === true && one.commodity === commodity)
      .flatMap(({ placeId }) => (placeId === undefined ? [] : [placeId])),
  );
  return places.size === 0
    ? ''
    : `；平时在 ${[...places].map((id) => `${placeNameOf(state, id)}（${id}）`).join('、')} 卖`;
}

const affords = (input: ToolContext, cents: number): boolean =>
  cents <= (input.state.world.agents[input.actorId]?.balance ?? 0);

/** A good nobody in town has, for the money the resident has. */
function fromThePort(input: ToolContext, commodity: string, quantity: number): string {
  const total = (outsideAskCents(input, commodity) ?? 0) * quantity;
  const cash = input.state.world.agents[input.actorId]?.balance ?? 0;
  const left = outsideLeftToday(input, commodity);
  if (left !== undefined && left < quantity)
    return `镇上现在没有现货；口岸今天也只剩 ${Math.floor(left)} 份的额度，明天再看。`;
  if (total > cash)
    return `镇上现在没有现货；从口岸买 ${quantity} 份约要 ${centsToYuan(total)} 元，你现在只有 ${centsToYuan(cash)} 元。`;
  const online = onlineCost(input, commodity, quantity);
  return `镇上现在没有现货；可以从口岸买：port_trade(action="import", commodity="${commodity}", quantity=${quantity})${
    online === undefined || online.goodsCents + online.shippingCents > cash
      ? ''
      : `；不急就网购，过几天送到，运费另加 ${centsToYuan(online.shippingCents)} 元：market_buy(item_or_offer_id="${commodity}", quantity=${quantity}, online=true)`
  }。`;
}

/** An offer of another town that is not there any more, and what else of the kind there is. */
function goneNextDoor(
  { state }: ToolContext,
  nextDoor: readonly CounterNextDoor[],
  id: string,
): AiToolErr | undefined {
  const [town, offerId] = id.split('/');
  const trade = readInterTownTradeState(state.world);
  if (offerId === undefined || trade?.elsewhere[town!] === undefined) return undefined;
  const told = trade.elsewhere[town!]!.counters[offerId];
  const commodity =
    told?.commodity ??
    Object.values(trade.orders).find((one) => one.offerId === offerId)?.commodity;
  const others = nextDoor.filter(({ counter }) => counter.commodity === commodity).slice(0, 4);
  return aiErr(
    'trade:counter-empty',
    `${civTownText(state.world, town!)}的这个柜台${commodity === undefined ? '' : `（${commodity}）`}${told === undefined ? '已经卖完或撤下了' : '眼下订不了：货都订出去了，或这几天的货车没有空位'}；没有下单，没有付钱。`,
    others.length === 0
      ? '表每小时更新一次，再看 query_table(topic="market")。'
      : '还有别的，把 candidates 里的 id 原样填进 item_or_offer_id。',
    others.length === 0
      ? undefined
      : {
          candidates: others.map((one) => ({
            id: one.id,
            name: `${one.counter.commodity} @ ${one.counter.sellerName}（${civTownText(state.world, one.town)}）`,
            kind: 'neighbour',
            detail: `运到这里每份 ${centsToYuan(one.quote(1).totalCents)} 元 · 剩 ${one.left} 份`,
          })),
        },
  );
}

/** The counters of the other towns this one has heard of. */
const countersOfOtherTowns = (input: ToolContext): readonly CounterNextDoor[] =>
  input.manifest.townDefinition === undefined
    ? []
    : countersNextDoor({
        projection: input.state.world,
        definition: input.manifest.townDefinition,
      });

/** From a counter in another town: paid now, on the next lorry, or the money back. */
function buyNextDoor(
  input: ToolInput<'market_buy'>,
  call: AiNativeCallFn,
  found: CounterNextDoor,
  quantity: number,
  asEnterpriseId: string | undefined,
): AiToolResult {
  const { counter, town, left } = found;
  const { max_price_yuan: maxPriceYuan } = input.args;
  const quote = found.quote(quantity);
  const each = quote.totalCents / quantity;
  if (legalCapacityOf(input.state, input.actorId) !== 'full')
    return aiErr('no-legal-capacity', '从别的镇订货要大人来办；没有下单。', '可以托家里的大人。');
  // The price of one is shown in whole cents: at that price they buy.
  if (maxPriceYuan !== undefined && Math.round(each) > yuanToCents(maxPriceYuan)!)
    return aiErr(
      'price-above-cap',
      `${counter.commodity}运到这里每份 ${centsToYuan(each)} 元（货 ${centsToYuan(counter.unitPriceCents)} 元，其余是运费），高于你的上限 ${maxPriceYuan} 元，没有买。`,
      `接受就把 max_price_yuan 改成 ${centsToYuan(Math.ceil(each))}。`,
    );
  if (quantity > left)
    return explained(refusal('trade:counter-short', { left }), dayLengthOfState(input.state));
  const name = civTownText(input.state.world, town);
  return tellTrade(
    featureCall(call, 'counter.order', {
      counterId: found.id,
      quantity,
      ...asFirm(asEnterpriseId),
    }),
    `向${name}的「${counter.sellerName}」订了 ${counter.commodity} ×${quantity}：货款 ${centsToYuan(quote.goodsCents)} 元、运费 ${centsToYuan(quote.freightCents)} 元，已付；${formatTownTime(quote.arrivesAt, dayLengthOfState(input.state))} 送到${asEnterpriseId === undefined ? '你手里' : '店仓'}。单子到了那边先占着柜台的货，发车时还不够的部分退钱；走到哪一步见 query_table(topic="online", scope="mine")${input.args.online === true ? `。online 没有用上：不走网购，是${name}的车送来` : ''}`,
  );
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

/** Sold once, or by whoever set it up: a house the court sells, a bundle, a card, a visit. */
function isOneOfAKind(input: ToolContext, item: string): boolean {
  return (
    isOffering(input, item) ||
    courtSales(input.state, input.manifest).some(({ record }) => record.propertyId === item)
  );
}
function isOffering({ state }: ToolContext, item: string): boolean {
  const freedom = commerceFreedomStateOf(state.world);
  const id = item.replace(/^(?:card|bundle|venue):/u, '');
  return (
    freedom?.cardOffers[id] !== undefined ||
    freedom?.bundles.bundles[id] !== undefined ||
    freedom?.venues.venues[id] !== undefined ||
    Object.values(freedom?.venues.venues ?? {}).some((v) => v.active && v.serviceLabel === item)
  );
}

/** A bundle, a card and a visit are bought by a person: no firm's money pays for them. */
function ownMoneyOnly(
  input: ToolContext,
  item: string,
  firmId: string | undefined,
): AiToolErr | undefined {
  return firmId !== undefined && isOffering(input, item)
    ? aiErr(
        'firm-cannot-buy-this',
        '套餐、次卡和按次的服务只能自己掏钱买，不能用店里的钱；没有买。',
        '自己付就去掉 as_enterprise_id；要店里出钱，和对方说好，用 transfer_pay(to_account="<对方>", amount_yuan=<元>, as_enterprise_id="<店>") 付。',
      )
    : undefined;
}

const oneAtATime = (input: ToolInput<'market_buy'>, why: string): AiToolErr | undefined =>
  (input.args.quantity ?? 1) === 1 ? undefined : notUsedHere(input.args, ['quantity'], why);

/** A house the court sells, by the ID it stands in the property table with. */
function buyAtCourtSale(
  input: ToolInput<'market_buy'>,
  item: string,
  maxPriceYuan: number | undefined,
): AiToolResult | undefined {
  const sale = courtSales(input.state, input.manifest).find(
    ({ record }) => record.propertyId === item,
  );
  if (sale === undefined) return undefined;
  const more = oneAtATime(input, '法院卖的房子只有一处');
  if (more !== undefined) return more;
  if (maxPriceYuan !== undefined && sale.askCents > yuanToCents(maxPriceYuan)!)
    return aiErr(
      'price-above-cap',
      `这房子现在卖 ${centsToYuan(sale.askCents)} 元，高于你的上限 ${maxPriceYuan} 元，没有买。`,
      `接受现价就把 max_price_yuan 改成 ${centsToYuan(sale.askCents)}。`,
    );
  return input.hooks.onBuyAtCourtSale({
    actorId: input.actorId,
    caseId: sale.caseId,
    requestId: input.requestId,
  });
}

/**
 * What a shop put together itself: a bundle, a prepaid card (`cardOfferId`) or a visit to a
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
  const cardOf = bundleOfCardOffer(item);
  if (cardOf !== undefined) {
    const card = freedom.cardOffers[cardOf];
    return (
      oneAtATime(input, '次卡一次买一张') ??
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
      oneAtATime(input, '到店服务一次买一回') ??
      tooDear(venue.unitPrice) ??
      input.hooks.onBuyVenueTicket({ ...common, venueId: venue.venueId })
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
      if (args.offer_id !== undefined) return sellCertificateMarket(input, call);
      return args.bundle_items === undefined ? listGoods(input, call) : listBundle(input);
    case 'reprice':
    case 'withdraw': {
      if (input.state.agreements?.certificates?.asks[args.offer_id!] !== undefined)
        return sellCertificateMarket(input, call);
      const offer = offers[args.offer_id!];
      const venue = commerceFreedomStateOf(input.state.world)?.venues.venues[args.offer_id!];
      if (venue?.active === true && args.action === 'withdraw')
        return input.hooks.onCloseCustomVenue({
          actorId: input.actorId,
          venueId: venue.venueId,
          requestId: input.requestId,
        });
      const changed =
        offer === undefined
          ? input.hooks.onChangeOffering({
              actorId: input.actorId,
              id: args.offer_id!,
              ...(args.action === 'withdraw'
                ? {}
                : { unitPrice: yuanToCents(args.unit_price_yuan!)! }),
              requestId: input.requestId,
            })
          : undefined;
      if (changed !== undefined) return changed;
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
      // The counter of a shop has the shop's own price: one number, in one place.
      const shop =
        offer.counter === true && offer.sellerAccount?.kind === 'enterprise'
          ? input.state.world.enterprises[offer.sellerAccount.id]
          : undefined;
      if (
        shop?.operatingPolicy?.skus[offer.commodity] !== undefined &&
        enterpriseMayOperate(shop, input.actorId, 'trade')
      )
        return input.hooks.onSetEnterprisePolicy({
          actorId: input.actorId,
          enterpriseId: shop.enterpriseId,
          change: {
            skus: [
              {
                commodity: offer.commodity,
                retailPriceCents: yuanToCents(args.unit_price_yuan!)!,
              },
            ],
          },
          requestId: input.requestId,
        });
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
  const unused =
    args.commodity === undefined
      ? notUsedHere(args, ['quantity'], '没写 commodity，只出摊不挂货')
      : undefined;
  if (unused !== undefined) return unused;
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  const here = place?.id ?? input.state.world.agents[input.actorId]?.locationId;
  const list = () =>
    listGoods({ ...input, args: { ...args, ...(here == null ? {} : { place_id: here }) } }, call);
  const asked = featureCall(call, 'market.stall', {
    ...(place === undefined ? {} : { placeId: place.id }),
    ...asFirm(firm.id),
  });
  // One fee is for the day: whatever else they bring goes on the stall that is up.
  if (args.commodity !== undefined && refusedFor(asked, 'market:stall-already-open') !== undefined)
    return list();
  const opened = tellTrade(asked, '赶集摆摊');
  if (!opened.ok) return opened;
  const feeYuan = centsToYuan(Number(readTownRule(input.state.world, 'market.stallFee') ?? 0));
  const stall = {
    ...opened,
    effects: [
      ...(opened.effects ?? []),
      `摊位费 ${feeYuan} 元付了，只管今天；下个集日再摆再交，不摆不交`,
    ],
  };
  if (args.commodity === undefined) return stall;
  const listed = list();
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
  // The same good written twice is so many more of it.
  const units = new Map<string, number>();
  for (const { commodity, quantity } of args.bundle_items!)
    units.set(commodity, (units.get(commodity) ?? 0) + quantity);
  const items = [...units].map(([commodity, quantity]) => ({ commodity, quantity }));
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

/** Goods on a firm's counter are sold there only, until fewer are laid out. */
const offTheCounter = (firmId: string, commodity: string): string =>
  `柜台上的要先收回店仓：set_shop_policy(firm_id="${firmId}", skus=[{"commodity": "${commodity}", "target_shelf": 0}])，回到仓里再办。`;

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
  const seller =
    effectiveEnterpriseId === undefined
      ? undefined
      : input.state.world.enterprises[effectiveEnterpriseId];
  const onCounter = seller === undefined ? 0 : firmStockOf(input.state.world, seller, item).counter;
  if (sellerStock + 1e-9 < maxQuantity && existingNonCounter.length === 0)
    return aiErr(
      'goods-short',
      `${seller === undefined ? '你在这个镇手里' : '店仓里'}只有「${item}」${Math.floor(sellerStock * 100) / 100} 份${onCounter > 0 ? `，另有 ${onCounter} 份摆在柜台上` : ''}，挂不出 ${maxQuantity} 份；没有挂牌。`,
      seller !== undefined && onCounter > 0
        ? offTheCounter(seller.enterpriseId, item)
        : sellerStock >= 1
          ? `把 quantity 改成 ${Math.floor(sellerStock)}。`
          : '货到手了再挂；放在别的镇的货要到那边才卖得了。',
    );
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
  const placeId =
    place?.id ??
    (seller === undefined
      ? undefined
      : resolveEnterpriseTradingPlaceId(input.state.world, seller)) ??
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
    `${seller === undefined ? '' : `以「${seller.name}」名义`}挂牌出售 ${item} ×${maxQuantity}（${priceYuan} 元/份）${
      sellerStock >= maxQuantity
        ? ''
        : `；现在只有 ${Math.floor(sellerStock)} 份现货，没有货的部分表上看不到、别人也买不到`
    }`,
  );
}

export function execPortTrade(input: ToolInput<'port_trade'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const firm = firmActedFor(input, args.as_enterprise_id);
  if (!firm.ok) return firm.err;
  switch (args.action) {
    case 'import':
      return importFromPort(input, call, firm.id);
    case 'export':
      return exportToPort(input, call, firm.id);
  }
}

function importFromPort(
  input: ToolInput<'port_trade'>,
  call: AiNativeCallFn,
  firmId: string | undefined,
): AiToolResult {
  const commodity = input.args.commodity!;
  const quantity = input.args.quantity!;
  const refused = outsidePriceRefusal(
    input,
    'port_trade',
    'import',
    commodity,
    input.args.unit_price_yuan,
  );
  if (refused !== undefined) return refused;
  const result = call('world.import', { commodityName: commodity, quantity, ...asFirm(firmId) });
  const about = fromPortAbout(
    input.state.world,
    { terms: input.manifest.townDefinition!.w1!.port! },
    firmId === undefined
      ? { kind: 'agent', id: input.actorId }
      : { kind: 'enterprise', id: firmId, buyerId: input.actorId },
    dayLengthOfState(input.state),
  );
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
    `从口岸买了 ${commodity} ×${quantity}，${
      isPiped(input.state.world, commodity)
        ? '随管线到了'
        : `货在路上，约 ${about} 到${firmId === undefined ? '你家，算你手里的' : '店里'}`
    }${
      shortFirm === undefined
        ? ''
        : `。你的「${shortFirm.name}」正缺它：可用 transfer_pay(to_account="enterprise:${shortFirm.enterpriseId}", commodity="${commodity}", quantity=${quantity}) 送进店仓（货到了再送），下次进口直接填 as_enterprise_id="${shortFirm.enterpriseId}"`
    }`,
  );
}

function exportToPort(
  input: ToolInput<'port_trade'>,
  call: AiNativeCallFn,
  firmId: string | undefined,
): AiToolResult {
  const commodity = input.args.commodity!;
  const quantity = input.args.quantity!;
  const refused = outsidePriceRefusal(
    input,
    'port_trade',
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
        nextHint: '你管的企业仓里有货，可填 as_enterprise_id 以企业名义出口。',
        candidates: stocked.map(({ firm, stock }) => ({
          id: firm.enterpriseId,
          name: firm.name,
          kind: 'enterprise',
          detail: `仓存 ${stock} 份`,
        })),
      });
  }
  const firm = seller === undefined ? undefined : input.state.world.enterprises[seller];
  const onCounter =
    firm === undefined ? 0 : firmStockOf(input.state.world, firm, commodity).counter;
  if (!result.ok && firm !== undefined && onCounter > 0 && refusedFor(result, 'goods-short'))
    return enrichRefusal(result, {
      message: `「${firm.name}」仓里只有 ${firm.inventory[commodity] ?? 0} 份${commodity}，另有 ${onCounter} 份摆在柜台上，柜台上的不能直接出口。`,
      nextHint: offTheCounter(firm.enterpriseId, commodity),
    });
  const sellerName = seller === undefined ? undefined : input.state.world.enterprises[seller]?.name;
  return tellTrade(
    result,
    `口岸出口 ${commodity} ×${quantity}${sellerName === undefined ? '' : `（「${sellerName}」的货，货款入企业账户）`}`,
  );
}

export function execFulfillOrder(
  input: ToolInput<'fulfill_order'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, order_id: orderId } = input.args;
  const cards = commerceFreedomStateOf(input.state.world)?.bundles.cards ?? {};
  const cardId = orderId.startsWith('card:') ? orderId.slice('card:'.length) : orderId;
  const between = betweenTowns(input, orderId);
  if (between !== undefined) return between;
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
        return (
          notUsedHere(input.args, ['refund_yuan'], '次卡没用的次数一起退') ??
          input.hooks.onRefundPrepaidCard({
            actorId: input.actorId,
            cardId,
            requestId: input.requestId,
          })
        );
      return refundOrder(input, call);
  }
}

/** An order between towns goes by itself: where it is, for either side. */
function betweenTowns({ state }: ToolContext, orderId: string): AiToolErr | undefined {
  const { world } = state;
  const order = Object.values(readInterTownTradeState(world)?.orders ?? {}).find(
    (one) => one.orderId === orderId || one.orderId.endsWith(`:${orderId}`),
  );
  if (order === undefined) return undefined;
  const dayMs = dayLengthOfState(state);
  const goods = `${order.commodity} ×${order.quantity}`;
  const when = formatTownTime(order.arrivesAt, dayMs);
  const stands =
    order.side === 'seller'
      ? {
          ordered: `柜台上不够，有的和补上来的先留给它；${formatTownTime(order.departsAt ?? order.arrivesAt, dayMs)} 发车，有多少发多少，发走就收到钱`,
          sent: `已经装车发往${civTownText(world, order.buyerTown)}，约 ${when} 到；货款收过了`,
          arrived: '已经发走',
          refunded: '发车前没有货，钱退给买家了',
        }[order.status]
      : `${orderStands(order, dayMs)}${isUnderWay(order) ? `；约 ${when} 到` : ''}`;
  return aiErr(
    'order-goes-by-itself',
    `这是跨镇的货运单（${goods}）：${stands}。`,
    '不用签收、不用发货，货到了直接进店仓或你手里；用 wait_until 等。',
  );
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
  if (unrefunded <= 0)
    return aiErr(
      'nothing-to-refund',
      `订单 ${order.id} 没有可退的钱：${order.paid > 0 ? '付过的都退了' : '没有付过钱'}。`,
      '不用再退。',
    );
  const refundYuan = input.args.refund_yuan ?? centsToYuan(unrefunded);
  return tellTrade(
    call('orders.refund', {
      id: order.id,
      expectedRevision: order.revision,
      amount: refundYuan,
    }),
    `订单 ${order.id} 退款 ${refundYuan} 元`,
  );
}
