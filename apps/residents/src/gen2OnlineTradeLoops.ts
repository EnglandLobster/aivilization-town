/**
 * Deterministic gen2 online-trade loop (`online-trade-v1`): online shopping without and with a
 * parcel station, return window, online selling against the outside port's demand rule, a
 * parcel-station enterprise, per-piece courier job and home delivery.
 *
 * Runs on the 150-resident county opening over seven simulated days and drives every step
 * through generation-2 menus/tools (`look`, `do`, `give`, `go`).
 */
import { onlineOrderPhase } from '@aivilization/world';
import type { Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, ensureFundsViaGive } from './gen2W3Loops';

const DAY_MS = 86_400_000;

export const GEN2_ONLINE_TRADE_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'online.buy-sell-and-express-station',
    domain: '快递与网购',
    title:
      '150 人 7 天：居民在手机上从网上买外地货（钱流出镇、货到）→ 没驿站时到县城取件点自取并退换 → 居民开快递驿站、定按件收费、招快递员 → 网购货到驿站自取或付钱送上门、快递员按件拿工钱 → 企业把货挂到网上卖给外地（按口岸价格与外地需求成交、扣平台抽成/包装/寄件费、钱流入镇）；钱物守恒、重放一致',
    role: '网购居民 + 驿站老板 + 快递员 + 丰收合作社（卖家）',
    count: 150,
    run: async (h) => {
      const startNow = h.runtime.state.world.clock.now;
      const terms = h.runtime.manifest.townDefinition?.gen2?.onlineTrade;
      const port = h.runtime.manifest.townDefinition?.w1?.port;
      if (terms === undefined || port === undefined)
        return { ok: false, step: '读取网购与口岸条款', reason: 'no-online-trade-terms' };
      const farm = h.enterprise('farm-coop');
      const seller = farm.ownerAgentId;
      const candidates = h
        .adultAgents()
        .filter((a) => a.agentId !== seller)
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'))
        .map((a) => a.agentId);
      if (candidates.length < 4)
        return { ok: false, step: '找四位成年居民', reason: 'not-enough-adults' };
      const stationOwner = candidates[0]!;
      const buyer = candidates[1]!;
      const buyer2 = candidates[2]!;
      const courier = candidates[3]!;
      for (const actor of [buyer, buyer2, stationOwner])
        if (!(await ensureFundsViaGive(h, actor, 120_000)))
          return { ok: false, step: '筹钱', reason: `funds-failed:${actor}` };

      // ── 1. No station yet: buy online on the phone; money leaves town, goods wait at county ──
      const riceItem = (await h.look(buyer, { app: '网购', more: true })).items.find((item) =>
        /^从网上买 大米（/u.test(item.label),
      );
      if (riceItem === undefined)
        return { ok: false, step: '网购 App 看到外地货', reason: 'no-online-buy-line' };
      const noStationLine = (await h.look(buyer, { app: '网购' })).raw.includes('县城取件点');
      h.record(
        '没开驿站时「网购」写明去县城取件点自取',
        noStationLine,
        noStationLine ? '有' : '无',
      );
      if (!noStationLine)
        return { ok: false, step: '没开驿站时写明去县城取件点', reason: 'no-county-pickup-fact' };

      const moneyBeforeOrder1 = h.moneySupply();
      const buyerCashBefore = h.agent(buyer).balance;
      const buy1 = await h.pickAndDo(buyer, {
        step: '居民在手机上从网上买 1 份大米',
        app: '网购',
        more: true,
        match: /^从网上买 大米（/u,
        quantity: '1',
      });
      if (!buy1.ok) return { ok: false, step: '网上买大米', reason: 'online-buy-failed' };
      const order1 = h.runtime.state.world.onlineTrade?.orders['online-order-1'];
      if (order1 === undefined)
        return { ok: false, step: '核对网购订单', reason: 'order-1-missing' };
      const paid1 = buyerCashBefore - h.agent(buyer).balance;
      const supplyOut1 = moneyBeforeOrder1 - h.moneySupply();
      if (
        paid1 !== order1.totalPaid ||
        supplyOut1 !== order1.totalPaid ||
        order1.stationEnterpriseId !== undefined ||
        order1.pickupLocationId !== terms.countyPickupLocationId
      )
        return {
          ok: false,
          step: '核对网购钱流出镇、无驿站到县城取件点',
          reason: `paid=${paid1}, supplyOut=${supplyOut1}, total=${order1.totalPaid}, station=${String(order1.stationEnterpriseId)}, pickup=${order1.pickupLocationId}`,
        };
      h.record(
        '网购下单：钱流出镇、货约 3 天到县城取件点（无驿站）',
        true,
        `已付货款+运费 ${order1.totalPaid / 100} 元，镇内货币 -${supplyOut1 / 100} 元，取件点 ${order1.pickupLocationId}`,
      );

      // Arrival needs the real walking trip to 镇口 county pickup place.
      advanceUntil(h, order1.arrivesAt + 60_000);
      if (onlineOrderPhase(order1, h.runtime.state.world.clock.now) !== 'ready')
        return { ok: false, step: '核对网购到货', reason: 'order-not-ready' };
      const atPickupMenu = await h.goAndArrive(buyer, terms.countyPickupLocationId);
      if (!atPickupMenu.ok)
        return { ok: false, step: '去县城取件点', reason: atPickupMenu.reason ?? 'go-failed' };
      const riceBeforePickup = h.agent(buyer).inventory['大米'] ?? 0;
      const supplyBeforePickup = h.moneySupply();
      const pickup1 = await h.pickAndDo(buyer, {
        step: '居民在县城取件点取网购的大米（自取不代替收费）',
        more: true,
        match: /^取快递 online-order-1/u,
      });
      if (!pickup1.ok) return { ok: false, step: '取网购件', reason: 'pickup-failed' };
      const riceAfterPickup = h.agent(buyer).inventory['大米'] ?? 0;
      const order1AfterPickup = h.runtime.state.world.onlineTrade?.orders['online-order-1'];
      const pickupOk =
        riceAfterPickup === riceBeforePickup + 1 &&
        h.moneySupply() === supplyBeforePickup &&
        order1AfterPickup?.status === 'picked-up' &&
        order1AfterPickup.returnUntil !== undefined;
      h.record(
        '到县城取件点自取：拿到货、货币总量不变、进入退换期',
        pickupOk,
        `大米 ${riceBeforePickup} -> ${riceAfterPickup}，状态 ${order1AfterPickup?.status ?? '无'}`,
      );
      if (!pickupOk) return { ok: false, step: '核对取件与退换期', reason: 'pickup-mismatch' };

      // Return within the window: goods go back, buyer gets item price minus return shipping.
      const supplyBeforeReturn = h.moneySupply();
      const cashBeforeReturn = h.agent(buyer).balance;
      const ret = await h.pickAndDo(buyer, {
        step: '居民在退换期内从「网购」退回大米',
        app: '网购',
        more: true,
        match: /^退网购订单 online-order-1/u,
      });
      if (!ret.ok) return { ok: false, step: '退网购订单', reason: 'return-failed' };
      const order1Returned = h.runtime.state.world.onlineTrade?.orders['online-order-1'];
      const expectedRefund = order1.itemTotal - order1.returnShippingFeeCents;
      const returnOk =
        order1Returned?.status === 'returned' &&
        (h.agent(buyer).inventory['大米'] ?? 0) === riceAfterPickup - 1 &&
        h.agent(buyer).balance - cashBeforeReturn === expectedRefund &&
        h.moneySupply() - supplyBeforeReturn === expectedRefund;
      h.record(
        '退换期内退货：货退回、实退货款扣退货运费、货币守恒',
        returnOk,
        `实退 ${(h.agent(buyer).balance - cashBeforeReturn) / 100} 元（预期 ${expectedRefund / 100}），状态 ${order1Returned?.status ?? '无'}`,
      );
      if (!returnOk) return { ok: false, step: '核对退换', reason: 'return-mismatch' };

      // ── 2. A resident opens a parcel station (enterprise) at a free workplace ────────────────
      const minimum =
        h.runtime.manifest.townDefinition?.enterprise.firms.minimumInitialCapital ?? 100_000;
      if (!(await ensureFundsViaGive(h, stationOwner, minimum + 10_000)))
        return { ok: false, step: '驿站老板筹本钱', reason: 'owner-funds-failed' };
      let stationLine: { readonly place: string; readonly label: string } | undefined;
      for (const place of ['county-market', 'county-warehouse', 'county-gate']) {
        const arrived = await h.goAndArrive(stationOwner, place);
        if (!arrived.ok) continue;
        const menu = await h.look(stationOwner, { app: '组织', more: true });
        const line = menu.items.find((item) => /开一家快递驿站/u.test(item.label));
        if (line !== undefined) {
          stationLine = { place, label: line.label };
          break;
        }
      }
      if (stationLine === undefined)
        return { ok: false, step: '找可开驿站的工作地点', reason: 'no-station-site' };
      const supplyBeforeOpen = h.moneySupply();
      const ownerCashBeforeOpen = h.agent(stationOwner).balance;
      const openStation = await h.pickAndDo(stationOwner, {
        step: '居民在「组织」开一家快递驿站',
        app: '组织',
        more: true,
        match: /开一家快递驿站/u,
        amount: `${minimum / 100} 元`,
      });
      if (!openStation.ok) return { ok: false, step: '开快递驿站', reason: 'found-station-failed' };
      const station = Object.values(h.runtime.state.world.enterprises).find(
        (e) => e.industryTag === terms.stationIndustryTag && e.ownerAgentId === stationOwner,
      );
      if (station === undefined)
        return { ok: false, step: '核对驿站企业', reason: 'station-enterprise-missing' };
      const openOk =
        station.status === 'active' &&
        station.balance === minimum &&
        ownerCashBeforeOpen - h.agent(stationOwner).balance === minimum &&
        h.moneySupply() === supplyBeforeOpen;
      h.record(
        '驿站作为企业开办：本钱从老板账上进企业账、占场地、货币总量不变',
        openOk,
        `${station.name}（${station.enterpriseId}，${station.placeId ?? stationLine.place}）资本 ${station.balance / 100} 元`,
      );
      if (!openOk)
        return { ok: false, step: '核对驿站企业开办', reason: 'station-enterprise-mismatch' };

      const setPickup = await h.pickAndDo(stationOwner, {
        step: '驿站老板在「网购」设代收每件 2 元',
        app: '网购',
        more: true,
        match: new RegExp(
          `启用${station.name}并设定代收每件收费|把${station.name}代收每件收费`,
          'u',
        ),
        amount: '2 元',
      });
      if (!setPickup.ok)
        return { ok: false, step: '设驿站代收收费', reason: 'set-pickup-fee-failed' };
      const setDelivery = await h.pickAndDo(stationOwner, {
        step: '驿站老板在「网购」设送件上门每件 3 元',
        app: '网购',
        more: true,
        match: new RegExp(`把${station.name}送件上门每件收费`, 'u'),
        amount: '3 元',
      });
      if (!setDelivery.ok)
        return { ok: false, step: '设驿站送件收费', reason: 'set-delivery-fee-failed' };
      const postCourier = await h.pickAndDo(stationOwner, {
        step: '驿站老板在「网购」招快递员（计件每件 1.5 元）',
        app: '网购',
        more: true,
        match: new RegExp(`${station.name}招快递员（计件）`, 'u'),
        amount: '1.5 元',
      });
      if (!postCourier.ok)
        return { ok: false, step: '驿站招快递员', reason: 'post-courier-job-failed' };
      const jobLine = (await h.look(courier, { app: '职场', more: true })).items.find((item) =>
        new RegExp(`^应聘 ${station.name} 的快递员`, 'u').test(item.label),
      );
      h.record(
        '居民在「职场」看到驿站快递员计件工作',
        jobLine !== undefined,
        jobLine?.label ?? '职场没有快递员工作',
      );
      if (jobLine === undefined)
        return { ok: false, step: '职场看到快递员工作', reason: 'courier-job-not-visible' };
      const join = await h.pickAndDo(courier, {
        step: '居民在「职场」应聘驿站快递员（计件）',
        app: '职场',
        more: true,
        match: new RegExp(`^应聘 ${station.name} 的快递员`, 'u'),
      });
      if (!join.ok) return { ok: false, step: '应聘快递员', reason: 'join-courier-failed' };
      const stationConfig = h.runtime.state.world.onlineTrade?.stations[station.enterpriseId];
      const couriers = h.runtime.state.world.onlineTrade?.couriers[station.enterpriseId] ?? [];
      const staffOk =
        stationConfig?.pickupFeeCents === 200 &&
        stationConfig.deliveryFeeCents === 300 &&
        stationConfig.courierPieceWageCents === 150 &&
        couriers.includes(courier);
      h.record(
        '驿站定按件收费并雇到快递员（计件工钱）',
        staffOk,
        `代收 ${stationConfig?.pickupFeeCents ?? 0} 分 / 送件 ${stationConfig?.deliveryFeeCents ?? 0} 分 / 计件工钱 ${stationConfig?.courierPieceWageCents ?? 0} 分 / 快递员 ${couriers.join(',')}`,
      );
      if (!staffOk)
        return { ok: false, step: '核对驿站收费与快递员', reason: 'station-terms-mismatch' };

      // ── 3. Two online orders now route to the station; one self-pickup, one home delivery ────
      const buy2 = await h.pickAndDo(buyer2, {
        step: '第二个居民网购 1 份大米（货到驿站）',
        app: '网购',
        more: true,
        match: /^从网上买 大米（/u,
        quantity: '1',
      });
      if (!buy2.ok) return { ok: false, step: '第二单网购自取', reason: 'buy2-failed' };
      const buy3 = await h.pickAndDo(buyer2, {
        step: '第二个居民网购 1 份面粉（货到驿站，要送上门）',
        app: '网购',
        more: true,
        match: /^从网上买 面粉（/u,
        quantity: '1',
      });
      if (!buy3.ok) return { ok: false, step: '第三单网购送上门', reason: 'buy3-failed' };
      const order2 = h.runtime.state.world.onlineTrade?.orders['online-order-2'];
      const order3 = h.runtime.state.world.onlineTrade?.orders['online-order-3'];
      if (order2 === undefined || order3 === undefined)
        return { ok: false, step: '核对到驿站的两单', reason: 'orders-2-3-missing' };
      const routedOk =
        order2.stationEnterpriseId === station.enterpriseId &&
        order3.stationEnterpriseId === station.enterpriseId &&
        order2.pickupFeeCents === 200 &&
        order2.deliveryFeeCents === 300 &&
        order2.pickupLocationId === station.placeId;
      h.record(
        '开了驿站后网购货改到驿站并记下按件收费',
        routedOk,
        `order2 到 ${order2.pickupLocationId}（代收 ${order2.pickupFeeCents} 分/送件 ${order2.deliveryFeeCents} 分），order3 到 ${order3.pickupLocationId}`,
      );
      if (!routedOk) return { ok: false, step: '核对驿站路由', reason: 'station-routing-mismatch' };

      // Enterprise online listing: 20 units of 稻谷 from farm-coop, priced at today's outside willingness.
      const sellMenu = await h.look(seller, { app: '网购', more: true });
      const sellItem = sellMenu.items.find((item) =>
        /丰收种植合作社.*稻谷.*挂到网上卖给外地/u.test(item.label),
      );
      if (sellItem === undefined)
        return { ok: false, step: '企业在「网购」看到挂单卖货', reason: 'no-enterprise-sell-line' };
      const willingnessMatch = /今日外地收购价约 ([\d.]+) 元\/份/u.exec(sellItem.label);
      const willingnessYuan = willingnessMatch === null ? undefined : Number(willingnessMatch[1]);
      if (willingnessYuan === undefined || !(willingnessYuan > 0))
        return { ok: false, step: '读取外地收购价事实', reason: 'no-willingness-fact' };
      const farmRiceBefore = farm.inventory['稻谷'] ?? 0;
      const listQty = 20;
      const listPrice = Math.max(0.01, Math.floor(willingnessYuan * 100) / 100);
      const supplyBeforeList = h.moneySupply();
      const list = await h.pickAndDo(seller, {
        step: '丰收合作社把 20 份稻谷挂到网上卖给外地（按今日外地收购价）',
        app: '网购',
        more: true,
        match: /丰收种植合作社.*稻谷.*挂到网上卖给外地/u,
        amount: `${listPrice} 元`,
        quantity: String(listQty),
      });
      if (!list.ok) return { ok: false, step: '网上挂卖稻谷', reason: 'online-list-failed' };
      const listing = h.runtime.state.world.onlineTrade?.listings['online-listing-1'];
      const listOk =
        listing !== undefined &&
        listing.status === 'active' &&
        listing.remaining === listQty &&
        listing.unitPrice === Math.round(listPrice * 100) &&
        (h.enterprise('farm-coop').inventory['稻谷'] ?? 0) === farmRiceBefore - listQty &&
        h.moneySupply() === supplyBeforeList;
      h.record(
        '企业挂到网上卖：货进挂单托管、钱不动、按外地收购价挂',
        listOk,
        `挂单 ${listing?.id ?? '无'} 剩 ${listing?.remaining ?? 0} 件，挂价 ${(listing?.unitPrice ?? 0) / 100} 元/份`,
      );
      if (!listOk) return { ok: false, step: '核对网上挂单', reason: 'listing-mismatch' };

      // Advance to the orders' arrival and the daily online sale instant.
      const saleTimeMs = (saleAt: string): number => {
        const [hh, mm] = saleAt.split(':').map(Number);
        return Math.round(((hh! * 60 + mm!) / 1440) * DAY_MS);
      };
      const nextSale = (() => {
        const now = h.runtime.state.world.clock.now;
        const dayStart = Math.floor(now / DAY_MS) * DAY_MS + saleTimeMs(terms.saleAt);
        return dayStart > now ? dayStart : dayStart + DAY_MS;
      })();
      const commitsBeforeSale = h.runtime.journal.commits.length;
      advanceUntil(h, Math.max(order2.arrivesAt, order3.arrivesAt, nextSale) + 60_000);
      const saleTotals = h.runtime.state.world.onlineTrade?.totals;
      const listingAfterSale = h.runtime.state.world.onlineTrade?.listings['online-listing-1'];
      const sold = listQty - (listingAfterSale?.remaining ?? listQty);
      const saleRecords = h.runtime.journal.commits
        .slice(commitsBeforeSale)
        .flatMap((commit) => commit.worldEvents ?? [])
        .flatMap((event) => (event.type === 'OnlineSalesSettled' ? event.payload.sales : []));
      const saleNet = saleRecords.reduce((sum, sale) => sum + sale.netProceeds, 0);
      const expectedNetFromTotals =
        (saleTotals?.salesTotal ?? 0) -
        (saleTotals?.platformFees ?? 0) -
        (saleTotals?.shippingFees ?? 0) -
        (saleTotals?.packagingFees ?? 0);
      const transactionsBalanced = saleRecords.every((sale) => {
        const entries = sale.transaction.entries;
        const sum = entries.reduce((total, entry) => total + entry.amount, 0);
        const credit = entries
          .filter((entry) => entry.account.sector === 'enterprise')
          .reduce((total, entry) => total + entry.amount, 0);
        return sum === 0 && credit === sale.netProceeds;
      });
      const saleOk =
        sold > 0 &&
        saleRecords.length > 0 &&
        saleNet === expectedNetFromTotals &&
        transactionsBalanced &&
        (saleTotals?.salesQuantity ?? 0) === sold &&
        (saleTotals?.platformFees ?? 0) > 0 &&
        (saleTotals?.shippingFees ?? 0) > 0 &&
        (saleTotals?.packagingFees ?? 0) > 0 &&
        saleRecords.every(
          (sale) => sale.total > sale.commission + sale.packagingFee + sale.shippingFee,
        );
      h.record(
        '每天按外地口岸价格与外地需求结算网上卖货：扣抽成/包装/寄件费后净货款入企业账',
        saleOk,
        `卖出 ${sold} 件，销售额 ${(saleTotals?.salesTotal ?? 0) / 100} 元，抽成 ${(saleTotals?.platformFees ?? 0) / 100}、包装 ${(saleTotals?.packagingFees ?? 0) / 100}、寄件 ${(saleTotals?.shippingFees ?? 0) / 100}，净入 ${saleNet / 100} 元（复式分录平衡=${transactionsBalanced}）`,
      );
      if (!saleOk)
        return { ok: false, step: '核对外地需求结算与费用', reason: 'online-sale-mismatch' };
      if (listingAfterSale?.status === 'active') {
        const withdraw = await h.pickAndDo(seller, {
          step: '把没卖完的网上挂单撤回，货退回库存',
          app: '网购',
          more: true,
          match: /^撤回网上挂单 online-listing-1/u,
        });
        if (!withdraw.ok) return { ok: false, step: '撤回挂单', reason: 'withdraw-listing-failed' };
      }

      // Self-pickup at the station pays the per-piece fee to the station.
      const toStation = await h.goAndArrive(buyer2, station.placeId ?? stationLine.place);
      if (!toStation.ok)
        return {
          ok: false,
          step: '去快递驿站取件',
          reason: toStation.reason ?? 'go-station-failed',
        };
      const buyer2RiceBefore = h.agent(buyer2).inventory['大米'] ?? 0;
      const stationCashBeforePickup = h.enterprise(station.enterpriseId).balance;
      const supplyBeforePickup2 = h.moneySupply();
      const pickup2 = await h.pickAndDo(buyer2, {
        step: '居民在快递驿站取大米（付代收每件 2 元）',
        more: true,
        match: /^取快递 online-order-2/u,
      });
      if (!pickup2.ok) return { ok: false, step: '驿站取件', reason: 'station-pickup-failed' };
      const pickup2Ok =
        (h.agent(buyer2).inventory['大米'] ?? 0) === buyer2RiceBefore + 1 &&
        h.enterprise(station.enterpriseId).balance === stationCashBeforePickup + 200 &&
        h.moneySupply() === supplyBeforePickup2;
      h.record(
        '驿站代收按件收费：收件人付 2 元给驿站、拿到货、货币总量不变',
        pickup2Ok,
        `驿站现金 +${(h.enterprise(station.enterpriseId).balance - stationCashBeforePickup) / 100} 元，大米 +${(h.agent(buyer2).inventory['大米'] ?? 0) - buyer2RiceBefore}`,
      );
      if (!pickup2Ok)
        return { ok: false, step: '核对驿站代收收费', reason: 'station-pickup-mismatch' };

      // Home delivery: buyer asks for delivery from 网购, courier starts at station, walks to
      // buyer's place on the real map, completes and is paid the piece wage by the station.
      const toBuyerPlace = await h.goAndArrive(
        buyer2,
        h.agent(buyer2).residenceLocationId ?? 'county-market',
      );
      if (!toBuyerPlace.ok)
        return {
          ok: false,
          step: '收件人回家等送件',
          reason: toBuyerPlace.reason ?? 'go-home-failed',
        };
      const destinationPlace = h.agent(buyer2).locationId ?? stationLine.place;
      const supplyBeforeDelivery = h.moneySupply();
      const buyer2CashBeforeDelivery = h.agent(buyer2).balance;
      const stationCashBeforeDelivery = h.enterprise(station.enterpriseId).balance;
      const reqDelivery = await h.pickAndDo(buyer2, {
        step: '居民在「网购」付 3 元让驿站送面粉上门',
        app: '网购',
        more: true,
        match: /^付钱让人送网购订单 online-order-3/u,
      });
      if (!reqDelivery.ok)
        return { ok: false, step: '付钱让人送网购件', reason: 'request-delivery-failed' };
      const order3Req = h.runtime.state.world.onlineTrade?.orders['online-order-3'];
      const reqOk =
        order3Req?.delivery?.status === 'requested' &&
        order3Req.delivery.destinationLocationId === destinationPlace &&
        buyer2CashBeforeDelivery - h.agent(buyer2).balance === 300 &&
        h.enterprise(station.enterpriseId).balance === stationCashBeforeDelivery + 300 &&
        h.moneySupply() === supplyBeforeDelivery;
      h.record(
        '买家付 3 元送件费给驿站（镇内转移，货币总量不变）',
        reqOk,
        `送件地址 ${destinationPlace}`,
      );
      if (!reqOk) return { ok: false, step: '核对送件请求', reason: 'delivery-request-mismatch' };

      const courierToStation = await h.goAndArrive(courier, station.placeId ?? stationLine.place);
      if (!courierToStation.ok)
        return {
          ok: false,
          step: '快递员到驿站取件',
          reason: courierToStation.reason ?? 'courier-go-station-failed',
        };
      const startDelivery = await h.pickAndDo(courier, {
        step: '快递员在驿站取件出发送面粉',
        more: true,
        match: /^取件送快递 online-order-3/u,
      });
      if (!startDelivery.ok)
        return { ok: false, step: '快递员出发送件', reason: 'start-delivery-failed' };
      const order3Transit = h.runtime.state.world.onlineTrade?.orders['online-order-3'];
      if (
        order3Transit?.delivery?.status !== 'in-transit' ||
        order3Transit.delivery.arrivesAt === undefined
      )
        return { ok: false, step: '核对快递员在途', reason: 'delivery-not-started' };
      const courierToBuyer = await h.goAndArrive(courier, destinationPlace);
      if (!courierToBuyer.ok)
        return {
          ok: false,
          step: '快递员送到买家所在地',
          reason: courierToBuyer.reason ?? 'courier-go-buyer-failed',
        };
      advanceUntil(
        h,
        Math.max(h.runtime.state.world.clock.now, order3Transit.delivery.arrivesAt) + 60_000,
      );
      const courierCashBefore = h.agent(courier).balance;
      const stationCashBeforeWage = h.enterprise(station.enterpriseId).balance;
      const buyer2FlourBefore = h.agent(buyer2).inventory['面粉'] ?? 0;
      const supplyBeforeComplete = h.moneySupply();
      const complete = await h.pickAndDo(courier, {
        step: '快递员在买家所在地完成送件（驿站付计件工钱 1.5 元）',
        more: true,
        match: /^送达快递 online-order-3/u,
      });
      if (!complete.ok)
        return { ok: false, step: '完成快递送件', reason: 'complete-delivery-failed' };
      const order3Done = h.runtime.state.world.onlineTrade?.orders['online-order-3'];
      const deliveryOk =
        order3Done?.status === 'delivered' &&
        (h.agent(buyer2).inventory['面粉'] ?? 0) === buyer2FlourBefore + 1 &&
        h.agent(courier).balance - courierCashBefore === 150 &&
        stationCashBeforeWage - h.enterprise(station.enterpriseId).balance === 150 &&
        h.moneySupply() === supplyBeforeComplete;
      h.record(
        '快递员按件计酬：送成一件拿 1.5 元（驿站企业付），买家收到货，货币守恒',
        deliveryOk,
        `快递员 +${(h.agent(courier).balance - courierCashBefore) / 100} 元，驿站 -${(stationCashBeforeWage - h.enterprise(station.enterpriseId).balance) / 100} 元，面粉 +${(h.agent(buyer2).inventory['面粉'] ?? 0) - buyer2FlourBefore}`,
      );
      if (!deliveryOk)
        return { ok: false, step: '核对快递员计件工钱与交付', reason: 'courier-delivery-mismatch' };

      // ── 4. Seven-day span, exact replay and conservation ─────────────────────────────────────
      advanceUntil(h, startNow + 7 * DAY_MS + 60_000);
      const finalMoney = h.moneySupply();
      const finalSupplyOk = Number.isFinite(finalMoney) && finalMoney >= 0;
      const replay = h.replayIsExact();
      h.record('七天后重放逐字节一致', replay, String(replay));
      if (!replay || !finalSupplyOk)
        return { ok: false, step: '核对重放与守恒', reason: 'replay-or-supply-mismatch' };
      return { ok: true };
    },
  },
];
