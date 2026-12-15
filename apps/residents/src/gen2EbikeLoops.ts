/**
 * Generation-2 electric-bike loop: buy a bike from the appliance-shop counter, put it into use
 * (a durable lot) and ride it over the same road network.
 */
import type { Gen2LoopDefinition } from './gen2LoopAudit';

export const GEN2_EBIKE_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'consumer.ebike-buy-use-ride',
    domain: '普通消费者',
    title: '到家电行柜台买电动车 → 「此地」用上（耐用品）→ 骑车走同一路网到远处',
    role: '无车居民 + 家电行店主',
    run: async (h) => {
      const shop = h.enterprise('retail-appliance');
      const buyer = h
        .adultIds()
        .find(
          (id) =>
            id !== shop.ownerAgentId &&
            h.agent(id).balance >= 300_000 &&
            !(h.agent(id).durableGoods ?? []).some((lot) => lot.commodityName === '电动车'),
        );
      if (buyer === undefined) return { ok: false, step: '找无车居民', reason: 'no-buyer' };
      const arrive = await h.goAndArrive(buyer, 'county-appliance');
      h.record('无车居民走到家电行', arrive.ok, arrive.ok ? '已到家电行' : `${arrive.reason}`);
      if (!arrive.ok) return { ok: false, step: '走到家电行', reason: `${arrive.reason}` };

      const shopBefore = h.enterprise('retail-appliance').balance;
      const buyerBefore = h.agent(buyer).balance;
      const moneyBefore = h.moneySupply();
      const buy = await h.pickAndDo(buyer, {
        step: '在家电行柜台买 1 辆电动车',
        more: true,
        match: /买 电动车/u,
        quantity: '1',
      });
      if (!buy.ok) return { ok: false, step: '买电动车', reason: 'buy-failed' };
      const paid = buyerBefore - h.agent(buyer).balance;
      const received = h.enterprise('retail-appliance').balance - shopBefore;
      const bought =
        (h.agent(buyer).inventory['电动车'] ?? 0) > 0 &&
        paid === received &&
        paid > 0 &&
        h.moneySupply() === moneyBefore;
      h.record(
        '柜台付款、库存入袋、企业入账、货币守恒',
        bought,
        `付 ${paid / 100} 元、企业收 ${received / 100} 元、袋里 ${h.agent(buyer).inventory['电动车'] ?? 0} 辆`,
      );
      if (!bought) return { ok: false, step: '核对购买', reason: 'purchase-mismatch' };

      const use = await h.pickAndDo(buyer, {
        step: '「此地」用上自己的电动车',
        more: true,
        match: /用上自己的 电动车/u,
        quantity: '1',
      });
      const lot = (h.agent(buyer).durableGoods ?? []).find(
        (entry) => entry.commodityName === '电动车',
      );
      const used = use.ok && lot !== undefined && lot.expiresAt > h.runtime.state.world.clock.now;
      h.record(
        '电动车进入耐用品台账、按寿命折旧',
        used,
        lot === undefined ? '没有批次' : `到期 第 ${Math.floor(lot.expiresAt / 86_400_000)} 天`,
      );
      if (!used) return { ok: false, step: '用上电动车', reason: 'use-failed' };

      const ride = await h.goAndArrive(buyer, 'county-brickworks', 'ebike');
      h.record('go(how=ebike) 骑车到南郊砖窑', ride.ok, ride.ok ? '已到砖窑' : `${ride.reason}`);
      return ride.ok
        ? { ok: true }
        : { ok: false, step: '骑车到砖窑', reason: ride.reason ?? 'ride-failed' };
    },
  },
];
