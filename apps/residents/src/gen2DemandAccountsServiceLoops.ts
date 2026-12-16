/**
 * S6 completion loops for S4 demand calls: one enterprise/public account goods chain and one
 * service-demand chain that produces a unified S5 ServiceOrder inside an ordinary agreements-v1
 * agreement. Every step uses only generation-2 menus and tools.
 */
import { demandCallStateOf, readW3CityProjection, serviceStateOf } from '@aivilization/world';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, electOffice, ensureFundsViaGive } from './gen2W3Loops';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function latestCall(
  h: Gen2Harness,
  predicate: (call: {
    readonly publisherId: string;
    readonly publisherAccount?: { readonly kind: string; readonly id: string };
    readonly status: string;
  }) => boolean,
) {
  return Object.values(demandCallStateOf(h.runtime.state.world).calls)
    .filter(predicate)
    .sort(
      (left, right) =>
        right.publishedAt - left.publishedAt ||
        right.demandCallId.localeCompare(left.demandCallId, 'en'),
    )[0];
}

function latestOffer(h: Gen2Harness, demandCallId: string) {
  return Object.values(demandCallStateOf(h.runtime.state.world).offers)
    .filter((offer) => offer.demandCallId === demandCallId && offer.status === 'open')
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt || right.offerId.localeCompare(left.offerId, 'en'),
    )[0];
}

async function settleObligation(
  h: Gen2Harness,
  actorId: string,
  ref: string,
  step: string,
): Promise<boolean> {
  const res = await h.g2(actorId, 'respond', { ref, answer: 'pay' });
  h.record(step, res.ok, res.ok ? ref : `${res.error}`);
  return res.ok;
}

export const GEN2_DEMAND_ACCOUNTS_SERVICE_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'industry.demand-enterprise-public-accounts',
    domain: '产业',
    title:
      '企业买方（砖瓦作坊）向企业供方（磨坊）发需求单并成交 → 镇公共账户（镇长代表）向企业买方买砖 → 镇公共账户把公产砖卖给居民 → 交货和付款全部走企业/公共账户，管理授权照现有规则，钱物守恒',
    role: '砖瓦作坊老板 + 磨坊老板 + 镇长（公共账户）+ 居民买方',
    count: 150,
    run: async (h) => {
      const brickworks = h.enterprise('brickworks');
      const mill = h.enterprise('mill');
      const brickOwner = brickworks.ownerAgentId;
      const millOwner = mill.ownerAgentId;
      const adults = h.adultIds();
      const mayor = adults.find((id) => id !== brickOwner && id !== millOwner);
      const buyer = adults.find((id) => id !== brickOwner && id !== millOwner && id !== mayor);
      if (mayor === undefined || buyer === undefined)
        return { ok: false, step: '找镇长与居民买方', reason: 'missing-cast' };
      const elected = await electOffice(h, '镇长', mayor);
      h.record('县里任命镇长代表镇公共账户', elected.ok, elected.ok ? mayor : `${elected.reason}`);
      if (!elected.ok) return { ok: false, step: '任命镇长', reason: `${elected.reason}` };
      const funded = await ensureFundsViaGive(h, buyer, 60_000);
      if (!funded) return { ok: false, step: '居民筹钱', reason: 'buyer-funds-failed' };

      const callMoneyBefore = h.moneySupply();
      const brickCashBefore = h.enterprise('brickworks').balance;
      const millCashBefore = h.enterprise('mill').balance;
      const riceBefore = h.enterprise('mill').inventory['大米'] ?? 0;
      const brickInventoryBefore = h.enterprise('brickworks').inventory['砖'] ?? 0;

      // 1. Enterprise buyer / enterprise supplier.
      const publishedEnt = await h.pickAndDo(brickOwner, {
        step: '砖瓦作坊以企业名义在市集发布需求单（要 2 大米，300 元内）',
        app: '市集',
        more: true,
        match: new RegExp(`^以 ${escapeRegExp(brickworks.name)} 名义发布需求单`, 'u'),
        text: '顶饿的粮食',
        quantity: '2',
        amount: '300 元',
        when: '3 天后',
      });
      if (!publishedEnt.ok)
        return { ok: false, step: '企业买方发需求单', reason: 'ent-publish-failed' };
      const callEnt = latestCall(
        h,
        (call) =>
          call.publisherId === brickOwner &&
          call.publisherAccount?.kind === 'enterprise' &&
          call.publisherAccount.id === 'brickworks',
      );
      if (callEnt === undefined)
        return { ok: false, step: '查验企业需求单', reason: 'ent-call-missing' };
      const entNotice = demandCallStateOf(h.runtime.state.world).notices[callEnt.demandCallId];
      const entRouted = entNotice?.recipientIds.includes(millOwner) === true;
      h.record(
        '只推给客观持有匹配库存的企业管理者（磨坊老板）',
        entRouted,
        `收件人 ${entNotice?.recipientIds.join('、') ?? '无'}`,
      );
      if (!entRouted) return { ok: false, step: '核对路由', reason: 'mill-not-routed' };
      const quotedEnt = await h.pickAndDo(millOwner, {
        step: '磨坊以企业名义向需求单报价（卖 2 大米，共 200 元）',
        app: '市集',
        more: true,
        match: new RegExp(`报价以 ${escapeRegExp(mill.name)} 名义：卖 大米`, 'u'),
        quantity: '2',
        amount: '200 元',
      });
      if (!quotedEnt.ok) return { ok: false, step: '企业供方报价', reason: 'ent-offer-failed' };
      const offerEnt = latestOffer(h, callEnt.demandCallId);
      if (offerEnt === undefined)
        return { ok: false, step: '查验企业报价', reason: 'ent-offer-missing' };
      const acceptedEnt = await h.pickAndDo(brickOwner, {
        step: '砖瓦作坊接受企业报价，生成协议与交货/付款义务',
        app: '市集',
        more: true,
        match: new RegExp(`^接受 .* 对需求单 ${callEnt.demandCallId} 的报价`, 'u'),
      });
      if (!acceptedEnt.ok) return { ok: false, step: '接受企业报价', reason: 'ent-accept-failed' };
      const offerEntAfter = demandCallStateOf(h.runtime.state.world).offers[offerEnt.offerId];
      const entObligations = offerEntAfter?.obligationIds ?? [];
      const entAgreement =
        offerEntAfter?.agreementId === undefined
          ? undefined
          : h.runtime.state.agreements?.agreements[offerEntAfter.agreementId];
      const entAgreementOk =
        entAgreement !== undefined &&
        entAgreement.legs.some(
          (leg) =>
            leg.kind === 'deliver' &&
            leg.from === 'enterprise:mill' &&
            leg.to === 'enterprise:brickworks' &&
            leg.commodity === '大米' &&
            leg.quantity === 2,
        ) &&
        entAgreement.legs.some(
          (leg) =>
            leg.kind === 'pay' &&
            leg.from === 'enterprise:brickworks' &&
            leg.to === 'enterprise:mill' &&
            leg.amountCents === 20_000,
        );
      const entAuthRefused = !(
        await h.g2(buyer, 'respond', { ref: entObligations[0] ?? '', answer: 'pay' })
      ).ok;
      h.record(
        '协议双方与货物/付款腿走企业账户，非管理者不能代企业交货',
        entAgreementOk && entAuthRefused,
        `约定=${entAgreement?.id ?? '无'} 越权被拒=${entAuthRefused}`,
      );
      if (!entAgreementOk || !entAuthRefused)
        return {
          ok: false,
          step: '核对企业对公约定与授权',
          reason: 'enterprise-agreement-mismatch',
        };
      const deliveredEnt = await settleObligation(
        h,
        millOwner,
        entObligations[0]!,
        '磨坊老板结清企业对企业的交货义务（大米进砖瓦作坊库存）',
      );
      const paidEnt = await settleObligation(
        h,
        brickOwner,
        entObligations[1]!,
        '砖瓦作坊老板从企业账户付款（货款进磨坊企业账户）',
      );
      const entOk =
        deliveredEnt &&
        paidEnt &&
        (h.enterprise('brickworks').inventory['大米'] ?? 0) === 2 &&
        (h.enterprise('mill').inventory['大米'] ?? 0) === riceBefore - 2 &&
        h.enterprise('brickworks').balance === brickCashBefore - 20_000 &&
        h.enterprise('mill').balance === millCashBefore + 20_000 &&
        h.moneySupply() === callMoneyBefore;
      h.record(
        '企业买方/供方交货与付款走企业库存和余额，钱物守恒',
        entOk,
        `砖瓦作坊大米=${h.enterprise('brickworks').inventory['大米'] ?? 0} 余额差=${(h.enterprise('brickworks').balance - brickCashBefore) / 100}元`,
      );
      if (!entOk)
        return { ok: false, step: '核对企业对公结算', reason: 'enterprise-settlement-mismatch' };

      // 2. Public buyer (mayor) buys bricks from enterprise brickworks.
      const moneyBeforePublicBuy = h.moneySupply();
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const brickCashBeforePublic = h.enterprise('brickworks').balance;
      const publishedPublic = await h.pickAndDo(mayor, {
        step: '镇长以镇公共机构名义发布需求单（要 2 砖，800 元内）',
        app: '市集',
        more: true,
        match: /^以镇公共机构名义发布需求单/u,
        text: '能盖房的砖',
        quantity: '2',
        amount: '800 元',
        when: '3 天后',
      });
      if (!publishedPublic.ok)
        return { ok: false, step: '公共账户发需求单', reason: 'public-publish-failed' };
      const callPublic = latestCall(
        h,
        (call) => call.publisherId === mayor && call.publisherAccount?.kind === 'public',
      );
      if (callPublic === undefined)
        return { ok: false, step: '查验公共需求单', reason: 'public-call-missing' };
      const quotedPublic = await h.pickAndDo(brickOwner, {
        step: '砖瓦作坊以企业名义向镇公共账户需求单报价（卖 2 砖，共 600 元）',
        app: '市集',
        more: true,
        match: new RegExp(`报价以 ${escapeRegExp(brickworks.name)} 名义：卖 砖`, 'u'),
        quantity: '2',
        amount: '600 元',
      });
      if (!quotedPublic.ok)
        return { ok: false, step: '企业向公共需求报价', reason: 'public-offer-failed' };
      const offerPublic = latestOffer(h, callPublic.demandCallId);
      if (offerPublic === undefined)
        return { ok: false, step: '查验公共报价', reason: 'public-offer-missing' };
      const acceptedPublic = await h.pickAndDo(mayor, {
        step: '镇长接受企业报价（公共账户买砖）',
        app: '市集',
        more: true,
        match: new RegExp(`^接受 .* 对需求单 ${callPublic.demandCallId} 的报价`, 'u'),
      });
      if (!acceptedPublic.ok)
        return { ok: false, step: '公共账户接受报价', reason: 'public-accept-failed' };
      const offerPublicAfter = demandCallStateOf(h.runtime.state.world).offers[offerPublic.offerId];
      const publicObligations = offerPublicAfter?.obligationIds ?? [];
      const deliveredPublic = await settleObligation(
        h,
        brickOwner,
        publicObligations[0]!,
        '砖瓦作坊从企业库存交货给镇公共账户',
      );
      const paidPublic = await settleObligation(
        h,
        mayor,
        publicObligations[1]!,
        '镇长从镇财政付货款到砖瓦作坊企业账户',
      );
      const publicBuyOk =
        deliveredPublic &&
        paidPublic &&
        (h.enterprise('brickworks').inventory['砖'] ?? 0) === brickInventoryBefore - 2 &&
        (h.runtime.state.world.publicInventory?.['砖'] ?? 0) === 2 &&
        (h.runtime.state.world.treasury ?? 0) === treasuryBefore - 60_000 &&
        h.enterprise('brickworks').balance === brickCashBeforePublic + 60_000 &&
        h.moneySupply() === moneyBeforePublicBuy;
      h.record(
        '公共账户买方：货进镇公共库存、款从镇财政进企业账户，货币守恒',
        publicBuyOk,
        `公共砖=${h.runtime.state.world.publicInventory?.['砖'] ?? 0} 财政差=${((h.runtime.state.world.treasury ?? 0) - treasuryBefore) / 100}元`,
      );
      if (!publicBuyOk)
        return { ok: false, step: '核对公共账户买货', reason: 'public-buy-mismatch' };

      // 3. Public supplier (mayor) sells one of the public bricks to a resident buyer.
      const moneyBeforePublicSell = h.moneySupply();
      const treasuryBeforeSell = h.runtime.state.world.treasury ?? 0;
      const buyerCashBefore = h.agent(buyer).balance;
      const buyerBricksBefore = h.agent(buyer).inventory['砖'] ?? 0;
      const publishedBuyer = await h.pickAndDo(buyer, {
        step: '居民在市集发布不点名需求单（要 1 砖，500 元内）',
        app: '市集',
        more: true,
        match: /^发布需求单：/u,
        text: '能盖房的砖',
        quantity: '1',
        amount: '500 元',
        when: '3 天后',
      });
      if (!publishedBuyer.ok)
        return { ok: false, step: '居民发需求单', reason: 'buyer-publish-failed' };
      const callBuyer = latestCall(
        h,
        (call) => call.publisherId === buyer && call.publisherAccount === undefined,
      );
      if (callBuyer === undefined)
        return { ok: false, step: '查验居民需求单', reason: 'buyer-call-missing' };
      const quotedByPublic = await h.pickAndDo(mayor, {
        step: '镇长以镇公共账户名义拿公产砖报价（1 砖，400 元）',
        app: '市集',
        more: true,
        match: /报价以镇公共账户名义：卖 砖/u,
        quantity: '1',
        amount: '400 元',
      });
      if (!quotedByPublic.ok)
        return { ok: false, step: '公共账户报价', reason: 'public-sell-offer-failed' };
      const offerBuyer = latestOffer(h, callBuyer.demandCallId);
      if (offerBuyer === undefined)
        return { ok: false, step: '查验公共账户报价', reason: 'public-sell-offer-missing' };
      const acceptedBuyer = await h.pickAndDo(buyer, {
        step: '居民接受镇公共账户报价',
        app: '市集',
        more: true,
        match: new RegExp(`^接受 .* 对需求单 ${callBuyer.demandCallId} 的报价`, 'u'),
      });
      if (!acceptedBuyer.ok)
        return { ok: false, step: '居民接受报价', reason: 'buyer-accept-failed' };
      const offerBuyerAfter = demandCallStateOf(h.runtime.state.world).offers[offerBuyer.offerId];
      const buyerObligations = offerBuyerAfter?.obligationIds ?? [];
      const deliveredBuyer = await settleObligation(
        h,
        mayor,
        buyerObligations[0]!,
        '镇长从镇公共库存交货给居民',
      );
      const paidBuyer = await settleObligation(h, buyer, buyerObligations[1]!, '居民付款进镇财政');
      const publicSellOk =
        deliveredBuyer &&
        paidBuyer &&
        (h.runtime.state.world.publicInventory?.['砖'] ?? 0) === 1 &&
        (h.agent(buyer).inventory['砖'] ?? 0) === buyerBricksBefore + 1 &&
        h.agent(buyer).balance === buyerCashBefore - 40_000 &&
        (h.runtime.state.world.treasury ?? 0) === treasuryBeforeSell + 40_000 &&
        h.moneySupply() === moneyBeforePublicSell;
      h.record(
        '公共账户卖方：公产砖交付给居民、货款从居民进镇财政，钱物守恒',
        publicSellOk,
        `公共砖=${h.runtime.state.world.publicInventory?.['砖'] ?? 0} 居民砖=${h.agent(buyer).inventory['砖'] ?? 0} 财政差=${((h.runtime.state.world.treasury ?? 0) - treasuryBeforeSell) / 100}元`,
      );
      if (!publicSellOk)
        return { ok: false, step: '核对公共账户卖货', reason: 'public-sell-mismatch' };

      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'industry.service-demand-call-and-order',
    domain: '产业',
    title:
      '居民在市集发布运货服务需求单 → 有车承运人报价 → 居民接受自动生成 S5 统一 ServiceOrder 与普通 agreements-v1（act service.order + pay 腿）→ 承运人开工托运（锁货/燃油）→ 到点交付 → 居民确认；钱物守恒、重放一致',
    role: '托运居民 + 承运人 + 收货居民',
    count: 150,
    run: async (h) => {
      const vehicles = Object.values(
        readW3CityProjection(h.runtime.state.world)?.carriage?.vehicles ?? {},
      );
      const carrier = vehicles
        .map((vehicle) => vehicle.ownerId)
        .sort((left, right) => left.localeCompare(right, 'en'))[0];
      if (carrier === undefined || h.runtime.state.world.agents[carrier] === undefined)
        return { ok: false, step: '找承运人和车辆', reason: 'no-carrier' };
      const adults = h.adultIds().filter((id) => id !== carrier);
      const sender = adults[0]!;
      const recipient = adults[1]!;
      if (sender === undefined || recipient === undefined)
        return { ok: false, step: '找托运人和收货人', reason: 'missing-cast' };
      const funded = await ensureFundsViaGive(h, sender, 50_000);
      if (!funded) return { ok: false, step: '托运人筹钱', reason: 'sender-funds-failed' };
      const bought = await h.pickAndDo(sender, {
        step: '托运人从外地买 1 份大米作为货物',
        app: '外地',
        more: true,
        match: /^(?:【[^】]+】)?从外地买 大米，/u,
        quantity: '1',
      });
      if (!bought.ok) return { ok: false, step: '买货物', reason: 'buy-goods-failed' };

      const senderRiceBefore = h.agent(sender).inventory['大米'] ?? 0;
      if (senderRiceBefore < 1) return { ok: false, step: '核对货物', reason: 'sender-rice-short' };
      const recipientRiceBefore = h.agent(recipient).inventory['大米'] ?? 0;
      const fuelBefore = () =>
        (h.agent(carrier).inventory['柴油'] ?? 0) +
        (h.enterprise('transport')?.inventory['柴油'] ?? 0);
      const fuelAtStart = fuelBefore();
      const published = await h.pickAndDo(sender, {
        step: '托运人在市集发布运货服务需求单（把 1 大米运到县市集给收货人，最高 20 元）',
        app: '市集',
        more: true,
        match: /^发布运货需求单：托运 大米/u,
        to: recipient,
        text: 'county-market',
        quantity: '1',
        amount: '20 元',
        when: '1 天后',
      });
      if (!published.ok)
        return { ok: false, step: '发布服务需求单', reason: 'service-demand-publish-failed' };
      const call = latestCall(
        h,
        (entry) => entry.publisherId === sender && entry.status !== 'cancelled',
      );
      if (call === undefined)
        return { ok: false, step: '查验服务需求单', reason: 'service-call-missing' };
      const stored = demandCallStateOf(h.runtime.state.world).calls[call.demandCallId]!;
      const callOk =
        stored.serviceEffect?.kind === 'relocate' &&
        stored.serviceEffect.item.definitionId === '大米' &&
        stored.serviceEffect.item.quantity === 1 &&
        stored.serviceEffect.recipientId === recipient;
      const notice = demandCallStateOf(h.runtime.state.world).notices[call.demandCallId];
      const routedToCarrier = notice?.recipientIds.includes(carrier) === true;
      h.record(
        '运货需求单结构化，只推给客观有车的承运人',
        callOk && routedToCarrier,
        `需求=${call.demandCallId} 承运人收到=${routedToCarrier}`,
      );
      if (!callOk || !routedToCarrier)
        return { ok: false, step: '核对服务需求单', reason: 'service-call-mismatch' };

      const quoted = await h.pickAndDo(carrier, {
        step: '承运人在市集向服务需求单报价（20 元）',
        app: '市集',
        more: true,
        match: new RegExp(`^向 .* 的服务需求 ${call.demandCallId}.*报价`, 'u'),
        amount: '20 元',
      });
      if (!quoted.ok) return { ok: false, step: '承运人报价', reason: 'service-offer-failed' };
      const offer = latestOffer(h, call.demandCallId);
      const offerOk =
        offer !== undefined &&
        offer.commitment.kind === 'service' &&
        offer.commitment.effectKind === 'relocate' &&
        offer.unitPriceCents === 2_000;
      h.record(
        '核对服务报价承诺统一服务效果与价格',
        offerOk,
        offer === undefined ? '无报价' : `${offer.offerId} ${offer.totalCents / 100}元`,
      );
      if (!offerOk || offer === undefined)
        return { ok: false, step: '核对服务报价', reason: 'service-offer-mismatch' };

      const moneyBeforeAccept = h.moneySupply();
      const senderCashBefore = h.agent(sender).balance;
      const carrierCashBefore = h.agent(carrier).balance;
      const accepted = await h.pickAndDo(sender, {
        step: '托运人接受报价（自动生成统一 ServiceOrder 与普通协议并付款）',
        app: '市集',
        more: true,
        match: new RegExp(`^接受 .* 对需求单 ${call.demandCallId} 的报价`, 'u'),
      });
      if (!accepted.ok) return { ok: false, step: '接受服务报价', reason: 'service-accept-failed' };
      const offerAfter = demandCallStateOf(h.runtime.state.world).offers[offer.offerId];
      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) => entry.agreementId === offerAfter?.agreementId,
      );
      const agreement =
        offerAfter?.agreementId === undefined
          ? undefined
          : h.runtime.state.agreements?.agreements[offerAfter.agreementId];
      const actLeg = agreement?.legs.find((leg) => leg.kind === 'act');
      const payLeg = agreement?.legs.find((leg) => leg.kind === 'pay');
      const orderOk =
        order !== undefined &&
        order.effect.kind === 'relocate' &&
        order.customerId === sender &&
        order.providerId === carrier &&
        order.status === 'accepted' &&
        agreement !== undefined &&
        agreement.status === 'accepted' &&
        agreement.legs.length === 2 &&
        actLeg?.kind === 'act' &&
        actLeg.operation === 'service.order' &&
        payLeg?.kind === 'pay' &&
        payLeg.from === sender &&
        payLeg.to === carrier &&
        payLeg.amountCents === 2_000 &&
        senderCashBefore - h.agent(sender).balance === 2_000 &&
        h.agent(carrier).balance - carrierCashBefore === 2_000 &&
        h.moneySupply() === moneyBeforeAccept;
      h.record(
        '接受报价生成统一 ServiceOrder（不另造约定），协议为 acts service.order + pay 腿，付款守恒',
        orderOk,
        order === undefined
          ? '未生成服务订单'
          : `订单=${order.orderId} 协议=${agreement?.id ?? '无'} 付款=${(senderCashBefore - h.agent(sender).balance) / 100}元`,
      );
      if (!orderOk || order === undefined || agreement === undefined)
        return { ok: false, step: '核对服务订单与协议', reason: 'service-order-mismatch' };

      const started = await h.pickAndDo(carrier, {
        step: '承运人在组织 App 开始服务订单（锁定货物、扣燃油）',
        app: '组织',
        more: true,
        match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
      });
      if (!started.ok)
        return { ok: false, step: '承运人开始服务订单', reason: 'service-start-failed' };
      const shipment = serviceStateOf(h.runtime.state.world).shipments[`${order.orderId}:shipment`];
      const pickupOk =
        shipment !== undefined &&
        shipment.status === 'in-transit' &&
        (h.agent(sender).inventory['大米'] ?? 0) === senderRiceBefore - 1;
      h.record(
        '开工时货物离开托运人库存进入在途托管',
        pickupOk,
        `运单=${shipment?.shipmentId ?? '无'} 托运人余米=${h.agent(sender).inventory['大米'] ?? 0}`,
      );
      if (!pickupOk || shipment === undefined)
        return { ok: false, step: '核对托运锁定', reason: 'shipment-mismatch' };

      advanceUntil(h, shipment.arrivalAt + 60_000);
      const completed = await h.pickAndDo(carrier, {
        step: '承运人在组织 App 到点完成服务订单（交付给收货人）',
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
      });
      if (!completed.ok)
        return { ok: false, step: '承运人完成服务订单', reason: 'service-complete-failed' };
      const deliveredShipment = serviceStateOf(h.runtime.state.world).shipments[
        shipment.shipmentId
      ];
      const fuelUsed = fuelAtStart - fuelBefore();
      const recipientGain = (h.agent(recipient).inventory['大米'] ?? 0) - recipientRiceBefore;
      const deliveredOk =
        deliveredShipment?.status === 'delivered' &&
        recipientGain === 1 &&
        (h.agent(sender).inventory['大米'] ?? 0) === senderRiceBefore - 1 &&
        fuelUsed > 0;
      h.record(
        '到点交付：收货人多 1 大米、托运人少 1 大米、承运人耗油，物/燃油守恒',
        deliveredOk,
        `收货+${recipientGain} 耗油=${fuelUsed}`,
      );
      if (!deliveredOk)
        return { ok: false, step: '核对交付与燃油', reason: 'service-delivery-mismatch' };

      const confirmed = await h.pickAndDo(sender, {
        step: '托运人在市集确认服务订单完成',
        app: '市集',
        more: true,
        match: new RegExp(`^确认服务订单 ${order.orderId}`, 'u'),
      });
      const finalOrder = serviceStateOf(h.runtime.state.world).orders[order.orderId];
      const confirmOk = confirmed.ok && finalOrder?.status === 'confirmed';
      h.record('托运人确认服务完成，订单确认闭环', confirmOk, `状态=${finalOrder?.status ?? '无'}`);
      if (!confirmOk) return { ok: false, step: '确认服务订单', reason: 'service-confirm-failed' };
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
];
