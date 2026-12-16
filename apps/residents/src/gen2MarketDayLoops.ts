/**
 * Deterministic end-to-end gen2 loops for the lunar market calendar: a market-day temporary stall
 * and outside crowd, and the pre/post-festival demand window reached by advancing the clock.
 */
import {
  marketCalendarScheduleOf,
  marketDayFactsAt,
  readMarketDayState,
  type MarketCalendarGood,
} from '@aivilization/world';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil } from './gen2W3Loops';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function marketSchedule(h: Gen2Harness) {
  const schedule = marketCalendarScheduleOf(
    h.runtime.manifest.townDefinition,
    h.runtime.state.world,
  );
  if (schedule === undefined) throw new Error('market-calendar-missing');
  return schedule;
}

function sellerWithMarketableGood(
  h: Gen2Harness,
  goods: readonly MarketCalendarGood[],
):
  | {
      readonly id: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly cap: number;
    }
  | undefined {
  const allowed = new Map(goods.map((good) => [good.commodity, good.maxUnitPriceCents]));
  for (const id of h.adultIds()) {
    const inventory = h.agent(id).inventory;
    for (const [commodity, quantity] of Object.entries(inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      const cap = allowed.get(commodity);
      if (cap !== undefined && quantity >= 1) return { id, commodity, quantity, cap };
    }
  }
  return undefined;
}

function currentSellableGood(
  h: Gen2Harness,
  actorId: string,
  goods: readonly MarketCalendarGood[],
): { readonly commodity: string; readonly quantity: number; readonly cap: number } | undefined {
  const allowed = new Map(goods.map((good) => [good.commodity, good.maxUnitPriceCents]));
  const inventory = h.agent(actorId).inventory;
  for (const [commodity, quantity] of Object.entries(inventory).sort(([a], [b]) =>
    a.localeCompare(b, 'zh'),
  )) {
    const cap = allowed.get(commodity);
    if (cap !== undefined && quantity >= 1) return { commodity, quantity, cap };
  }
  return undefined;
}

async function stockSupermarketRice(h: Gen2Harness, priceYuan: number, quantity: number) {
  const shop = h.enterprise('supermarket');
  const owner = shop.ownerAgentId;
  const arrived = await h.goAndArrive(owner, 'county-supermarket');
  if (!arrived.ok) return { ok: false, owner, reason: arrived.reason ?? 'go-failed' };
  const shelved = await h.pickAndDo(owner, {
    step: `惠民超市老板把 ${quantity} 份大米摆上柜台，每份 ${priceYuan} 元`,
    app: '组织',
    more: true,
    match: /惠民超市.*大米.*摆上柜台/u,
    amount: `${priceYuan} 元`,
    quantity: String(quantity),
  });
  return { ok: shelved.ok, owner, reason: shelved.ok ? '' : 'shelve-failed' };
}

export const GEN2_MARKET_DAY_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'retail.market-day-stall-and-crowd',
    domain: '零售店主',
    title:
      '农历历法与集日写在简报/菜单里 → 集日到集市广场交摊位费摆临时摊位、上架自己的货 → 四乡外地买家按往常集日人流买走 → 钱从镇外进摊主、国库收摊位费、货币守恒、观察端看见集日人流',
    role: '带自家货的居民摊主',
    withoutLife: true,
    run: async (h) => {
      const schedule = marketSchedule(h);
      const terms = schedule.terms;
      const rules = schedule.rules;
      const dayLength = h.runtime.manifest.rhythm?.dayLengthMs ?? DAY_MS;
      const factsAt = (at: number) => marketDayFactsAt(schedule, at, dayLength);
      const day1 = factsAt(0);
      if (day1 === undefined)
        return { ok: false, step: '读取开镇农历', reason: 'calendar-facts-missing' };
      // Find the next market day (town Day 3 for 2025-01-01 epoch: lunar 腊月初四).
      let marketDayIndex = 0;
      while (marketDayIndex < 40 && !factsAt(marketDayIndex * dayLength)?.isMarketDay)
        marketDayIndex += 1;
      if (marketDayIndex === 0 || marketDayIndex >= 40)
        return { ok: false, step: '找下一个集日', reason: 'no-market-day-in-range' };
      const marketFacts = factsAt(marketDayIndex * dayLength)!;
      const seller = sellerWithMarketableGood(h, terms.marketGoods);
      if (seller === undefined)
        return { ok: false, step: '找有可上架货物的居民', reason: 'no-seller-with-market-goods' };

      // 1. Before the market day the status/brief says today is not a market day and names the next one.
      const beforeLook = await h.look(seller.id, { more: true });
      const briefHasNext =
        beforeLook.raw.includes('农历') &&
        beforeLook.raw.includes('不是集日') &&
        beforeLook.raw.includes(marketFacts.lunarText) &&
        beforeLook.raw.includes('集日');
      h.record(
        '简报/此地状态写明农历、今天不是集日、下次集日',
        briefHasNext,
        `农历 ${day1.lunarText}；下一次集日 ${marketFacts.lunarText}`,
      );
      if (!briefHasNext)
        return { ok: false, step: '简报读农历与集日', reason: 'calendar-not-in-brief' };

      // 2. Advance to the morning of the market day, walk to the market square.
      advanceUntil(h, marketDayIndex * dayLength + 7 * HOUR_MS);
      const busyUntil = h.runtime.state.world.activityTimeByAgent?.[seller.id]?.availableAt ?? 0;
      if (busyUntil > h.runtime.state.world.clock.now + 60_000) advanceUntil(h, busyUntil + 60_000);
      const arrive = await h.goAndArrive(seller.id, rules.marketPlaces[0]!);
      if (!arrive.ok)
        return { ok: false, step: '集日早晨走到集市广场', reason: arrive.reason ?? 'go-failed' };
      const marketLook = await h.look(seller.id, { more: true });
      const marketInMenu =
        marketLook.raw.includes('今天是集日') &&
        marketLook.raw.includes(String(rules.marketDayCrowd)) &&
        marketLook.items.some((item) => /摆临时摊位/u.test(item.label));
      h.record(
        '集日菜单写明今天集日、往常集日人流并列出摆摊入口',
        marketInMenu,
        marketLook.items.find((item) => /摆临时摊位/u.test(item.label))?.label ??
          '菜单没有摆摊入口',
      );
      if (!marketInMenu)
        return { ok: false, step: '集日菜单有摆摊入口', reason: 'no-stall-handle' };

      // 3. Pay the stall fee into the treasury; money supply unchanged.
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const pocketBeforeFee = h.agent(seller.id).balance;
      const moneyBeforeFee = h.moneySupply();
      const stall = await h.pickAndDo(seller.id, {
        step: `在集市广场摆临时摊位（摊位费 ${rules.stallFeeCents / 100} 元）`,
        more: true,
        match: /摆临时摊位/u,
      });
      if (!stall.ok) return { ok: false, step: '交摊位费摆摊', reason: 'stall-failed' };
      const feePaid = pocketBeforeFee - h.agent(seller.id).balance;
      const treasuryGain = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      const feeConserved =
        feePaid === rules.stallFeeCents &&
        treasuryGain === rules.stallFeeCents &&
        h.moneySupply() === moneyBeforeFee &&
        Object.values(readMarketDayState(h.runtime.state.world)?.stalls ?? {}).some(
          (record) => record.sellerId === seller.id && record.feeCents === rules.stallFeeCents,
        );
      h.record(
        '摊位费从摊主进国库、货币守恒、摊位证记在账上',
        feeConserved,
        `摊主 -${feePaid / 100} 元、国库 +${treasuryGain / 100} 元、货币总量不变`,
      );
      if (!feeConserved)
        return { ok: false, step: '核对摊位费守恒', reason: 'stall-fee-not-conserved' };

      // 4. Put the seller's own goods on the stall counter (the ordinary counter path).
      const sellable = currentSellableGood(h, seller.id, terms.marketGoods);
      if (sellable === undefined)
        return { ok: false, step: '集日摊位有可上架的货', reason: 'no-current-market-goods' };
      const shelfQuantity = Math.min(3, Math.floor(sellable.quantity));
      const priceYuan = Math.max(1, Math.floor(sellable.cap / 100) - 1);
      const shelve = await h.pickAndDo(seller.id, {
        step: `在集市摊位把自己的 ${sellable.commodity} 上架，每份 ${priceYuan} 元`,
        app: '市集',
        more: true,
        match: new RegExp(`在这里摆柜台卖你自己的 ${sellable.commodity}`, 'u'),
        amount: `${priceYuan} 元`,
        quantity: String(shelfQuantity),
      });
      if (!shelve.ok)
        return { ok: false, step: '集市摊位把自家货上架', reason: 'stall-shelve-failed' };
      const offer = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (o) =>
          o.active &&
          o.counter === true &&
          o.sellerId === seller.id &&
          o.placeId === rules.marketPlaces[0],
      );
      if (offer === undefined)
        return { ok: false, step: '核对集市摊位柜台', reason: 'no-market-counter-offer' };

      // 5. Advance to the market shopping time; outside buyers pay the stall price.
      const marketBuyAt = marketDayIndex * dayLength + ((10 * 60) / 1440) * dayLength;
      const cashBefore = h.agent(seller.id).balance;
      const moneyBefore = h.moneySupply();
      const shelfBefore = offer.shelf ?? 0;
      advanceUntil(h, marketBuyAt + 30 * 60_000);
      const shelfAfter =
        h.runtime.state.world.residentCommerce?.offers[offer.id]?.shelf ?? shelfBefore;
      const sold = shelfBefore - shelfAfter;
      const earned = h.agent(seller.id).balance - cashBefore;
      const marketSalesOk =
        sold >= 1 && earned === sold * priceYuan * 100 && h.moneySupply() - moneyBefore === earned;
      h.record(
        '集日四乡外地买家在摊位买走、钱从镇外进卖家、货币总量按销售额增加',
        marketSalesOk,
        `卖出 ${sold} 份、摊主 +${earned / 100} 元、货币总量 +${(h.moneySupply() - moneyBefore) / 100} 元（应有 ${rules.marketDayCrowd} 个买家进镇）`,
      );
      if (!marketSalesOk)
        return { ok: false, step: '核对集日摊位销售', reason: 'market-sale-mismatch' };
      const crowd = readMarketDayState(h.runtime.state.world)?.crowd.find(
        (record) => record.dayIndex === marketDayIndex && record.channel === 'market-day',
      );
      const crowdOk =
        crowd !== undefined &&
        crowd.expectedBuyers === rules.marketDayCrowd &&
        crowd.servedQuantity === sold &&
        crowd.servedQuantity >= 1 &&
        rules.marketDayCrowd >= rules.usualDayCrowd * 2;
      h.record(
        '集日人流写入只读侧账（往常集日人流是平日的成倍）',
        crowdOk,
        crowd === undefined
          ? '没有集日人流记录'
          : `买家 ${crowd.expectedBuyers}/${rules.usualDayCrowd} 平日倍数=${(crowd.expectedBuyers / Math.max(1, rules.usualDayCrowd)).toFixed(1)}、成交 ${crowd.servedQuantity} 份`,
      );
      if (!crowdOk) return { ok: false, step: '核对集日人流侧账', reason: 'market-crowd-missing' };

      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'retail.festival-pre-demand-and-calendar',
    domain: '普通消费者',
    title:
      '把时钟拨到春节前七天 → 简报/菜单写明农历、距春节天数、节前需求倍数与年货类别 → 店里柜台前节前外地买家按 2.5 倍来买 → 节后回落到 1.2 倍（需求变化按县城比例）',
    role: '惠民超市老板 + 节前买家',
    withoutLife: true,
    run: async (h) => {
      const schedule = marketSchedule(h);
      const terms = schedule.terms;
      const dayLength = h.runtime.manifest.rhythm?.dayLengthMs ?? DAY_MS;
      const spring = terms.festivals.find((festival) => festival.id === 'spring-festival');
      if (spring === undefined)
        return { ok: false, step: '读取春节条款', reason: 'no-spring-festival' };
      // 2025-01-22 is lunar 腊月廿三, 7 days before 2025-01-29 Spring Festival.
      const target = Date.UTC(2025, 0, 22) - Date.UTC(2025, 0, 1);
      const preDayIndex = Math.floor(target / DAY_MS);
      const preFacts = marketDayFactsAt(schedule, preDayIndex * dayLength + 8 * HOUR_MS, dayLength);
      const activeBefore = preFacts?.festival.active.find(
        (festival) => festival.festivalId === 'spring-festival',
      );
      if (activeBefore === undefined)
        return { ok: false, step: '核对春节前窗口', reason: 'pre-festival-not-active' };

      // Advance the clock to the pre-festival morning and read the brief/menu facts.
      advanceUntil(h, preDayIndex * dayLength + 8 * HOUR_MS);
      // Stock the supermarket rice counter (a festival-category good) close to the shopping time,
      // so residents' ordinary daily consumption during the preceding weeks cannot empty it first.
      const priceYuan = 6;
      const stocked = await stockSupermarketRice(h, priceYuan, 40);
      if (!stocked.ok) return { ok: false, step: '超市备好年货大米柜台', reason: stocked.reason };
      const look = await h.look(stocked.owner, { more: true });
      const calendarInBrief =
        look.raw.includes('农历') &&
        look.raw.includes('春节') &&
        look.raw.includes(`${activeBefore.daysUntil} 天`) &&
        look.raw.includes('节前需求') &&
        look.raw.includes('年货') &&
        look.raw.includes('买不买、送不送由你定');
      h.record(
        '节前简报/菜单写明农历、距春节天数、节前需求倍数与年货类别',
        calendarInBrief,
        `腊月廿三 距春节 ${activeBefore.daysUntil} 天 倍率 ${activeBefore.demandMultiplierBps / 10_000}x`,
      );
      if (!calendarInBrief)
        return {
          ok: false,
          step: '简报读节前历法与需求事实',
          reason: 'festival-calendar-not-in-brief',
        };
      const expectedPre = Math.round((spring.baseDailyBuyers * spring.beforeDemandBps) / 10_000);
      const expectedPost = Math.round((spring.baseDailyBuyers * spring.afterDemandBps) / 10_000);
      if (
        activeBefore.demandMultiplierBps !== spring.beforeDemandBps ||
        activeBefore.shoppersPerDay !== expectedPre
      )
        return { ok: false, step: '核对节前需求比例', reason: 'pre-demand-multiplier-mismatch' };

      const offerBefore = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (offer) =>
          offer.active &&
          offer.counter === true &&
          offer.commodity === '大米' &&
          offer.sellerAccount?.id === 'supermarket',
      );
      if (offerBefore === undefined)
        return { ok: false, step: '查找超市大米柜台', reason: 'no-supermarket-rice-counter' };

      // 1. Advance to just before the festival-window shopping time (11:00) on the pre-festival
      // day, snapshot the counter, then let the outside visit shop. Residents' own in-town
      // counter purchases during the day are internal transfers: they can also move the shelf,
      // but only outside buyers add to the town's money supply.
      const shopTime = preDayIndex * dayLength + ((11 * 60) / 1440) * dayLength;
      advanceUntil(h, shopTime - 5 * 60_000);
      const cashBefore = h.enterprise('supermarket').balance;
      const shelfBefore =
        h.runtime.state.world.residentCommerce?.offers[offerBefore.id]?.shelf ?? 0;
      const moneyBefore = h.moneySupply();
      advanceUntil(h, shopTime + 30 * 60_000);
      const shelfAfter =
        h.runtime.state.world.residentCommerce?.offers[offerBefore.id]?.shelf ?? shelfBefore;
      const soldPre = shelfBefore - shelfAfter;
      const earnedPre = h.enterprise('supermarket').balance - cashBefore;
      const preCrowd = readMarketDayState(h.runtime.state.world)?.crowd.find(
        (record) =>
          record.dayIndex === preDayIndex &&
          record.channel === 'festival' &&
          record.festivalId === 'spring-festival',
      );
      const outsidePre = preCrowd?.servedQuantity ?? 0;
      const preCrowdOk =
        preCrowd !== undefined &&
        preCrowd.expectedBuyers === expectedPre &&
        preCrowd.demandMultiplierBps === spring.beforeDemandBps &&
        outsidePre >= 1 &&
        soldPre >= outsidePre;
      const preOk =
        earnedPre === soldPre * priceYuan * 100 &&
        h.moneySupply() - moneyBefore === outsidePre * priceYuan * 100;
      h.record(
        '春节前外地买家按 2.5 倍进店买年货、钱从镇外进超市、货币总量按销售额增加',
        preOk && preCrowdOk,
        preCrowd === undefined
          ? '没有节前人流记录'
          : `预期买家 ${preCrowd.expectedBuyers}、外地成交 ${outsidePre} 份、店内总售 ${soldPre} 份、超市 +${earnedPre / 100} 元、货币总量 +${(h.moneySupply() - moneyBefore) / 100} 元`,
      );
      if (!preOk || !preCrowdOk)
        return {
          ok: false,
          step: '核对节前销售与人流',
          reason: `pre-festival-demand-mismatch sold=${soldPre} earned=${earnedPre} shelf=${shelfBefore}->${shelfAfter} moneyDelta=${h.moneySupply() - moneyBefore} crowd=${JSON.stringify(preCrowd)} expectedPre=${expectedPre} totalCrowd=${JSON.stringify(readMarketDayState(h.runtime.state.world)?.crowd ?? [])}`,
        };

      // 2. Advance to an after-festival demand day (2025-02-02, lunar 正月初五, 4 days after) and
      // restock the counter. Demand falls to the 1.2x after-multiplier (10 vs 20 buyers a day).
      const afterDayIndex = Math.floor((Date.UTC(2025, 1, 2) - Date.UTC(2025, 0, 1)) / DAY_MS);
      advanceUntil(h, afterDayIndex * dayLength + 7 * HOUR_MS);
      const backAtShop = await h.goAndArrive(stocked.owner, 'county-supermarket');
      if (!backAtShop.ok)
        return { ok: false, step: '节后回到超市', reason: backAtShop.reason ?? 'go-failed' };
      const restore = await h.pickAndDo(stocked.owner, {
        step: '超市老板给大米柜台补货 30 份',
        app: '组织',
        more: true,
        match: /惠民超市的 大米 补上柜台/u,
        quantity: '30',
      });
      if (!restore.ok) return { ok: false, step: '节后补货', reason: 'post-restock-failed' };
      const offerAfter = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (offer) =>
          offer.active &&
          offer.counter === true &&
          offer.commodity === '大米' &&
          offer.sellerAccount?.id === 'supermarket',
      );
      if (offerAfter === undefined)
        return { ok: false, step: '查找节后大米柜台', reason: 'no-post-offer' };
      const postShopTime = afterDayIndex * dayLength + ((11 * 60) / 1440) * dayLength;
      advanceUntil(h, postShopTime - 5 * 60_000);
      const postCashBefore = h.enterprise('supermarket').balance;
      const postShelfBefore =
        h.runtime.state.world.residentCommerce?.offers[offerAfter.id]?.shelf ?? 0;
      const postMoneyBefore = h.moneySupply();
      advanceUntil(h, postShopTime + 30 * 60_000);
      const postShelfAfter =
        h.runtime.state.world.residentCommerce?.offers[offerAfter.id]?.shelf ?? postShelfBefore;
      const soldPost = postShelfBefore - postShelfAfter;
      const earnedPost = h.enterprise('supermarket').balance - postCashBefore;
      const postCrowd = readMarketDayState(h.runtime.state.world)?.crowd.find(
        (record) =>
          record.dayIndex === afterDayIndex &&
          record.channel === 'festival' &&
          record.festivalId === 'spring-festival',
      );
      const outsidePost = postCrowd?.servedQuantity ?? 0;
      const postOk =
        earnedPost === soldPost * priceYuan * 100 &&
        h.moneySupply() - postMoneyBefore === outsidePost * priceYuan * 100 &&
        postCrowd !== undefined &&
        postCrowd.expectedBuyers === expectedPost &&
        postCrowd.demandMultiplierBps === spring.afterDemandBps &&
        expectedPost < expectedPre &&
        outsidePost >= 1 &&
        soldPost >= outsidePost;
      h.record(
        '春节后需求回落到 1.2 倍（约 10 人多于节前 20 人中的一半），买家仍按柜台价买米',
        postOk,
        postCrowd === undefined
          ? '没有节后人流记录'
          : `预期买家 ${postCrowd.expectedBuyers}（节前 ${expectedPre}）、外地成交 ${outsidePost} 份、店内总售 ${soldPost} 份、超市 +${earnedPost / 100} 元`,
      );
      if (!postOk)
        return { ok: false, step: '核对节后销售与人流', reason: 'post-festival-demand-mismatch' };
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
];
