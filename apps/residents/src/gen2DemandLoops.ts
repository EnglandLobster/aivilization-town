/**
 * Industry S4 demand-call loop: a resident publishes a non-addressed need through the 市集 menu,
 * a resident who actually holds matching stock sees the plain-language line in the stakes feed at
 * the next wake and quotes from 市集, the publisher accepts, an ordinary agreements-v1 agreement
 * is formed, and delivery/payment settle with goods and money conserved.
 */
import { demandCallStateOf } from '@aivilization/world';
import type { Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, ensureFundsViaGive } from './gen2W3Loops';

export const GEN2_DEMAND_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'industry.demand-call-offer-accept-deliver',
    domain: '产业',
    title:
      '甲在市集发不点名需求单（用途/数量/期限/预算）→ 乙下次醒来在利害栏看到一条人话 → 乙在市集按需求报价 → 甲接受自动生成 agreements-v1 约定 → 按约交货付款，钱物守恒',
    role: '发需求的居民 + 持货报价的居民',
    run: async (h) => {
      const adults = h.adultIds();
      const buyer = adults[1]!;
      const seller = adults[2]!;
      await ensureFundsViaGive(h, buyer, 200_000);
      await ensureFundsViaGive(h, seller, 160_000);

      const bought = await h.pickAndDo(seller, {
        step: '卖方从外地买 2 件砖备货',
        app: '外地',
        more: true,
        match: /^(?:【[^】]+】)?从外地买 砖，/u,
        quantity: '2',
      });
      if (!bought.ok) return { ok: false, step: '卖方备货砖', reason: 'seller-stock-failed' };
      const brickBefore = h.agent(seller).inventory['砖'] ?? 0;
      if (brickBefore < 2)
        return { ok: false, step: '卖方备货砖', reason: 'seller-brick-not-held' };

      const buyerName = h.runtime.context(buyer);
      void buyerName;
      const published = await h.pickAndDo(buyer, {
        step: '甲在市集发布不点名需求单（能盖房的砖，2 件，1500 元，3 天内）',
        app: '市集',
        more: true,
        match: /^发布需求单：/u,
        text: '能盖房的砖',
        quantity: '2',
        amount: '1500 元',
        when: '3 天后',
      });
      if (!published.ok) return { ok: false, step: '发布需求单', reason: 'publish-failed' };
      const created = Object.values(demandCallStateOf(h.runtime.state.world).calls).sort(
        (left, right) =>
          right.publishedAt - left.publishedAt ||
          left.demandCallId.localeCompare(right.demandCallId, 'en'),
      )[0];
      if (created === undefined)
        return { ok: false, step: '查验需求单事实', reason: 'call-missing' };
      const callId = created.demandCallId;
      const notice = demandCallStateOf(h.runtime.state.world).notices[callId];
      const routedOk =
        created.publisherId === buyer &&
        created.quantity === 2 &&
        created.budget.maxTotalCents === 150_000 &&
        created.requirement.constraints.some(
          (constraint) => constraint.dimensionId === 'strength' && constraint.min >= 0.7,
        ) &&
        created.requirement.constraints.some(
          (constraint) => constraint.dimensionId === 'durability' && constraint.min >= 0.75,
        ) &&
        created.requirement.preferredDefinitionId === undefined &&
        notice?.recipientIds.includes(seller) === true &&
        notice?.recipientIds.includes(buyer) === false;
      h.record(
        '核对需求单结构化字段与只推给客观供得了/有关系的收件人',
        routedOk,
        `需求 ${callId}，收件人 ${notice?.recipientIds.join('、') ?? '无'}（卖方 ${seller} 在其中）`,
      );
      if (!routedOk) return { ok: false, step: '核对需求单与路由', reason: 'demand-call-mismatch' };

      const sellerContext = h.runtime.context(seller) as {
        stakesFeed?: { items?: readonly { id: string; text: string }[] };
      };
      const feedItem = (sellerContext.stakesFeed?.items ?? []).find((item) =>
        item.id.startsWith(`${callId}:`),
      );
      const briefOk =
        feedItem !== undefined &&
        feedItem.text.includes('能盖房的砖') &&
        feedItem.text.includes('买') &&
        feedItem.text.includes('最高出') &&
        feedItem.text.includes('1500 元');
      h.record(
        '乙下次醒来时在利害栏看到一条人话需求摘要',
        briefOk,
        feedItem?.text ?? '未找到需求路牌',
      );
      if (!briefOk) return { ok: false, step: '利害栏需求摘要', reason: 'stakes-feed-missing' };

      // After another wake, the same call is not repeated to the same person.
      advanceUntil(h, h.runtime.state.world.clock.now + 10 * 60_000);
      await h.look(seller, { app: '市集', more: true });
      const laterContext = h.runtime.context(seller) as {
        stakesFeed?: { items?: readonly { id: string }[] };
      };
      const repeated = (laterContext.stakesFeed?.items ?? []).some((item) =>
        item.id.startsWith(`${callId}:`),
      );
      h.record('同一需求对同一人只提示一次', !repeated, repeated ? '再次出现' : '未重复');
      if (repeated) return { ok: false, step: '同一需求只提示一次', reason: 'demand-repeated' };

      const quoted = await h.pickAndDo(seller, {
        step: '乙在市集看到需求单后报价（卖 2 件砖，总价 1200 元，2 天后交货）',
        app: '市集',
        more: true,
        match: new RegExp(`^向 .* 的需求 ${callId}.*报价.*卖 砖`, 'u'),
        quantity: '2',
        amount: '1200 元',
        when: '2 天后',
      });
      if (!quoted.ok) return { ok: false, step: '供方报价', reason: 'offer-failed' };
      const offered = Object.values(demandCallStateOf(h.runtime.state.world).offers).find(
        (offer) => offer.demandCallId === callId && offer.supplierId === seller,
      );
      const offerOk =
        offered !== undefined &&
        offered.quantity === 2 &&
        offered.unitPriceCents === 60_000 &&
        offered.totalCents === 120_000 &&
        offered.status === 'open' &&
        offered.commitment.kind === 'goods' &&
        offered.commitment.definitionId === '砖';
      h.record(
        '核对供方报价（数量、单价/总价、期限、承诺货品）',
        offerOk,
        offered === undefined ? '无报价' : `${offered.offerId} 总价 ${offered.totalCents / 100} 元`,
      );
      if (!offerOk || offered === undefined)
        return { ok: false, step: '核对供方报价', reason: 'offer-mismatch' };

      const accepted = await h.pickAndDo(buyer, {
        step: '甲在市集接受报价（按批次画像验收并自动生成 agreements-v1 约定）',
        app: '市集',
        more: true,
        match: /^接受 .* 对需求单/u,
      });
      if (!accepted.ok) return { ok: false, step: '接受报价', reason: 'accept-failed' };
      const offerAfter = demandCallStateOf(h.runtime.state.world).offers[offered.offerId];
      const agreement =
        offerAfter?.agreementId === undefined
          ? undefined
          : h.runtime.state.agreements?.agreements[offerAfter.agreementId];
      const obligations = (offerAfter?.obligationIds ?? []).map(
        (id) => h.runtime.state.agreements?.obligations[id],
      );
      const callAfter = demandCallStateOf(h.runtime.state.world).calls[callId];
      const acceptedOk =
        agreement !== undefined &&
        agreement.status === 'accepted' &&
        agreement.templateId === 'supply-demand' &&
        agreement.legs.some(
          (leg) =>
            leg.kind === 'deliver' &&
            leg.commodity === '砖' &&
            leg.quantity === 2 &&
            leg.from === seller &&
            leg.to === buyer,
        ) &&
        agreement.legs.some(
          (leg) =>
            leg.kind === 'pay' &&
            leg.amountCents === 120_000 &&
            leg.from === buyer &&
            leg.to === seller,
        ) &&
        obligations.length === 2 &&
        obligations.every((obligation) => obligation?.status === 'open') &&
        callAfter?.status === 'filled' &&
        callAfter?.filledQuantity === 2 &&
        offerAfter?.acceptedQuantity === 2;
      h.record(
        '核对接受报价自动生成正常 agreements-v1 约定（交货+付款义务）与需求单成交量',
        acceptedOk,
        agreement === undefined
          ? '未生成约定'
          : `约定 ${agreement.id}，义务 ${offerAfter?.obligationIds?.join('、') ?? '无'}`,
      );
      if (!acceptedOk || agreement === undefined || offerAfter?.obligationIds === undefined)
        return { ok: false, step: '核对自动生成的约定', reason: 'agreement-mismatch' };

      const place = h.agent(buyer).locationId!;
      const sellerArrived = await h.goAndArrive(seller, place);
      if (!sellerArrived.ok)
        return { ok: false, step: '卖方到交货地点', reason: sellerArrived.reason ?? 'go-failed' };
      const buyerArrived = await h.goAndArrive(buyer, place);
      if (!buyerArrived.ok)
        return { ok: false, step: '买方到交货地点', reason: buyerArrived.reason ?? 'go-failed' };
      const brickAtSettle = h.agent(seller).inventory['砖'] ?? 0;
      const buyerBrickBefore = h.agent(buyer).inventory['砖'] ?? 0;
      const moneyBefore = h.moneySupply();
      const buyerBalanceBefore = h.agent(buyer).balance;
      const sellerBalanceBefore = h.agent(seller).balance;

      const deliver = await h.g2(seller, 'respond', {
        ref: offerAfter.obligationIds[0]!,
        answer: 'pay',
      });
      const pay = await h.g2(buyer, 'respond', {
        ref: offerAfter.obligationIds[1]!,
        answer: 'pay',
      });
      const buyerBrickAfter = h.agent(buyer).inventory['砖'] ?? 0;
      const sellerBrickAfter = h.agent(seller).inventory['砖'] ?? 0;
      const buyerBalanceAfter = h.agent(buyer).balance;
      const sellerBalanceAfter = h.agent(seller).balance;
      const cleared = offerAfter.obligationIds.every(
        (id) => h.runtime.state.agreements?.obligations[id]?.status === 'fulfilled',
      );
      const settledOk =
        deliver.ok &&
        pay.ok &&
        buyerBrickAfter - buyerBrickBefore === 2 &&
        brickAtSettle - sellerBrickAfter === 2 &&
        buyerBalanceBefore - buyerBalanceAfter === 120_000 &&
        sellerBalanceAfter - sellerBalanceBefore === 120_000 &&
        h.moneySupply() === moneyBefore &&
        cleared;
      h.record(
        '按约定交货付款：砖从卖方到买方、货款从买方到卖方，钱物守恒',
        settledOk,
        `交货 ${buyerBrickAfter - buyerBrickBefore} 件；买方付 ${(buyerBalanceBefore - buyerBalanceAfter) / 100} 元；卖方收 ${(sellerBalanceAfter - sellerBalanceBefore) / 100} 元；货币总量不变=${h.moneySupply() === moneyBefore}`,
      );
      if (!settledOk) return { ok: false, step: '按约定交货付款', reason: 'settlement-mismatch' };
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      if (!replay) return { ok: false, step: '重放一致', reason: 'replay-mismatch' };
      return { ok: true };
    },
  },
];
