/**
 * The affordance providers of the first generation-2 town, one per domain. Each lists only what
 * the resident can do here and now (or remotely in an app), with today's price; the world still
 * decides every call. Order is physical (newest counter first, then the resident's own things).
 */
import { getSpotPrice, outsideQuote } from '@aivilization/economy';
import { readW4BankingState } from '@aivilization/world';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { countersIn } from '../nearby/nearbyIndex';
import { yuanText, centsOfYuan } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const placeOf = (c: AffordanceContext) => c.state.world.agents[c.actorId]?.locationId ?? undefined;
const affinities = (c: AffordanceContext, placeId: string | undefined) =>
  placeId === undefined ? [] : (c.state.world.locations[placeId]?.activityAffinities ?? []);
const HOUR_SECONDS = 3600;

/** Shelves of goods sold at this place, one step to buy (commerce-counter). */
const counters: AffordanceProvider = {
  id: 'commerce-counters',
  here: (c) => {
    const place = placeOf(c);
    const offers = c.state.world.residentCommerce?.offers;
    if (place === undefined || offers === undefined) return [];
    return [...(countersIn(offers).get(place) ?? [])]
      .filter(
        (o) => o.active && o.counter === true && o.placeId === place && o.sellerId !== c.actorId,
      )
      .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))
      .map(
        (o): Affordance => ({
          identity: ['counter', o.id],
          snapshot: [o.revision, o.unitPrice],
          unitPriceCents: centsOfYuan(o.unitPrice),
          label: `买 ${o.commodity}，每份 ${yuanText(centsOfYuan(o.unitPrice))}（${nameOf(c, o.sellerId)}${o.shelf === undefined ? '' : `，架上 ${o.shelf}`}）`,
          needs: 'quantity',
          call: ({ quantity, newId }) => ({
            name: 'orders.buy-now',
            arguments: { id: newId, offerId: o.id, offerRevision: o.revision, quantity },
          }),
        }),
      );
  },
};

/** The resident's own body: eat what they hold, sleep at home, work their job, study. */
const body: AffordanceProvider = {
  id: 'body',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    if (agent === undefined) return [];
    const place = placeOf(c);
    const here = affinities(c, place);
    const out: Affordance[] = [];
    const edible = c.policies.satietyRecoveryByCommodity ?? {};
    for (const [commodity, quantity] of Object.entries(agent.inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      if (!(quantity > 0) || edible[commodity] === undefined) continue;
      out.push({
        identity: ['eat', commodity],
        snapshot: [],
        label: `吃自己的 ${commodity}（有 ${quantity}）`,
        needs: 'quantity',
        call: ({ quantity: eat }) => ({
          name: 'world.eat',
          arguments: { commodityName: commodity, quantity: eat },
        }),
      });
    }
    if (place !== undefined && place === agent.residenceLocationId)
      out.push({
        identity: ['sleep', place],
        snapshot: [],
        label: '在家睡觉，睡 8 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.sleep',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 8 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    if (agent.job !== null && here.includes('work'))
      out.push({
        identity: ['work', agent.job, place],
        snapshot: [],
        label: `上班做${agent.job}，4 小时（数量写小时数）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.work',
          arguments: {
            occupationName: agent.job,
            laborSeconds: Math.min(quantity === 1 ? 4 : quantity, 8) * HOUR_SECONDS,
          },
        }),
      });
    if (here.includes('study'))
      out.push({
        identity: ['study', place],
        snapshot: [],
        label: '在这里学习，2 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.study',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 2 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    return out;
  },
};

/** The bank app: the town bank and every commercial bank the resident has an account at. */
const banking: AffordanceProvider = {
  id: 'banking',
  apps: {
    银行: (c) => {
      const out: Affordance[] = [];
      if (c.state.world.bank !== undefined) {
        out.push({
          identity: ['town-bank', 'deposit'],
          snapshot: [],
          label: '存钱到镇银行（写金额）',
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.deposit',
            arguments: { amount: amountCents / 100 },
          }),
        });
        out.push({
          identity: ['town-bank', 'withdraw'],
          snapshot: [],
          label: '从镇银行取钱（写金额）',
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.withdraw',
            arguments: { amount: amountCents / 100 },
          }),
        });
      }
      for (const bank of Object.values(readW4BankingState(c.state.world)?.banks ?? {}).sort(
        (a, b) => a.bankId.localeCompare(b.bankId, 'en'),
      )) {
        if (bank.status !== 'active') continue;
        const call =
          (operation: string) =>
          ({ amountCents }: { amountCents: number }) => ({
            name: 'feature.invoke',
            arguments: { operation, payload: JSON.stringify({ bankId: bank.bankId, amountCents }) },
          });
        out.push({
          identity: ['bank', bank.bankId, 'deposit'],
          snapshot: [],
          label: `存钱到${bank.name}（写金额）`,
          needs: 'amount',
          call: call('bank.deposit'),
        });
        out.push({
          identity: ['bank', bank.bankId, 'withdraw'],
          snapshot: [],
          label: `从${bank.name}取钱（写金额）`,
          needs: 'amount',
          call: call('bank.withdraw'),
        });
      }
      return out;
    },
  },
};

/** The market app: orders that wait for the resident's next step, oldest first. */
const market: AffordanceProvider = {
  id: 'commerce-orders',
  apps: {
    市集: (c) => {
      const orders = c.state.world.residentCommerce?.orders ?? {};
      const out: Affordance[] = [];
      for (const o of Object.values(orders).sort(
        (a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'),
      )) {
        const step =
          o.buyerId === c.actorId && o.status === 'accepted'
            ? (['orders.pay', `付款 ${yuanText(centsOfYuan(o.total))}`] as const)
            : o.buyerId === c.actorId && o.status === 'delivered'
              ? (['orders.confirm', '确认收货'] as const)
              : o.sellerId === c.actorId && o.status === 'pending'
                ? (['orders.accept', '接单'] as const)
                : undefined;
        if (step === undefined) continue;
        out.push({
          identity: ['order', o.id, step[0]],
          snapshot: [o.revision],
          unitPriceCents: centsOfYuan(o.total),
          label: `订单 ${o.commodity} ${o.quantity}（${nameOf(c, o.buyerId === c.actorId ? o.sellerId : o.buyerId)}）：${step[1]}`,
          call: () => ({ name: step[0], arguments: { id: o.id, expectedRevision: o.revision } }),
        });
      }
      return out;
    },
  },
};

/** Where the resident's own job is, when they are not there: one step to go to work. */
const workplace: AffordanceProvider = {
  id: 'workplace',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    if (agent === undefined || agent.job === null) return [];
    const employer = Object.values(c.state.world.enterprises)
      .filter(
        (e) =>
          e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
      )
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
    const placeId = employer === undefined ? undefined : enterprisePlace(c, employer.enterpriseId);
    if (placeId === undefined || placeId === placeOf(c)) return [];
    return [
      {
        identity: ['go-to-work', placeId],
        snapshot: [],
        label: `去 ${c.state.world.locations[placeId]?.name ?? placeId} 上班（${employer!.name}）`,
        call: () => ({ name: 'world.move', arguments: { targetLocationId: placeId } }),
      },
    ];
  },
};

/** A firm's own place: where the town's opening sited it. */
function enterprisePlace(c: AffordanceContext, enterpriseId: string): string | undefined {
  const definition = c.manifest.townDefinition;
  if (definition === undefined) return undefined;
  return countyOpeningOfDefinition(definition)?.enterprises.find((e) => e.id === enterpriseId)
    ?.placeId;
}

/** The jobs app: firms hiring now and the public posts open this cycle. */
const jobs: AffordanceProvider = {
  id: 'jobs',
  apps: {
    职场: (c) => {
      const out: Affordance[] = [];
      for (const e of Object.values(c.state.world.enterprises).sort((a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
      )) {
        const posting = e.jobPosting;
        if (e.status !== 'active' || posting === undefined) continue;
        if ((e.employeeAgentIds as readonly string[]).includes(c.actorId)) continue;
        if (posting.openSlots <= e.employeeAgentIds.length) continue;
        out.push({
          identity: ['join', e.enterpriseId],
          snapshot: [posting.wageOffer, posting.openSlots],
          unitPriceCents: centsOfYuan(posting.wageOffer),
          label: `应聘 ${e.name} 的${e.occupationName}，工钱 ${yuanText(centsOfYuan(posting.wageOffer))}（还缺 ${posting.openSlots - e.employeeAgentIds.length} 人）`,
          call: () => ({
            name: 'world.join_enterprise',
            arguments: { enterpriseId: e.enterpriseId },
          }),
        });
      }
      const agent = c.state.world.agents[c.actorId];
      const employment = c.state.world.publicEmployment;
      if (employment !== undefined && agent !== undefined && agent.job === null) {
        const latest = employment.revisions[employment.revisions.length - 1];
        for (const occupation of latest?.terms.occupations ?? [])
          out.push({
            identity: ['public-post', occupation.occupationName],
            snapshot: [latest!.revision],
            label: `申请公岗：${occupation.occupationName}（按学历和名额录取）`,
            call: () => ({
              name: 'world.apply_job',
              arguments: { occupationName: occupation.occupationName },
            }),
          });
      }
      return out;
    },
  },
};

/** The government app: open public votes and elections (in-person acts are on place menus). */
const government: AffordanceProvider = {
  id: 'government',
  apps: {
    政务: (c) => {
      const authority = c.state.world.publicGovernance?.authority;
      if (authority === undefined) return [];
      const now = c.state.world.clock.now;
      const out: Affordance[] = [];
      for (const p of Object.values(authority.proposals).sort(
        (a, b) => a.createdAt - b.createdAt,
      )) {
        if (p.status !== 'voting' || p.closesAt <= now || p.votes[c.actorId] !== undefined)
          continue;
        for (const choice of ['yes', 'no'] as const)
          out.push({
            identity: ['vote', p.id, choice],
            snapshot: [p.revision],
            label: `对提案「${p.text.length > 30 ? `${p.text.slice(0, 29)}…` : p.text}」投${choice === 'yes' ? '赞成' : '反对'}票`,
            call: () => ({
              name: 'governance.vote',
              arguments: { id: p.id, expectedRevision: p.revision, choice },
            }),
          });
      }
      for (const seat of Object.values(authority.offices?.seats ?? {}).sort((a, b) =>
        a.officeId.localeCompare(b.officeId, 'en'),
      )) {
        if (seat.electionClosesAt <= now) continue;
        for (const candidateId of Object.keys(seat.candidates).sort()) {
          if (seat.ballots[c.actorId]?.candidateId === candidateId) continue;
          out.push({
            identity: ['elect', seat.officeId, candidateId],
            snapshot: [seat.revision],
            label: `选 ${nameOf(c, candidateId)} 当${seat.officeId}`,
            call: () => ({
              name: 'governance.elect',
              arguments: { office: seat.officeId, candidate: candidateId },
            }),
          });
        }
      }
      return out;
    },
  },
};

/**
 * The outside market: buy from or sell to the world beyond the town at its price now. A town with
 * the outside trader (bid/ask spread) trades through it within a price bound; otherwise through the
 * town's external market (`world.import`/`world.export` at the spot price, the handle's snapshot).
 */
const outside: AffordanceProvider = {
  id: 'outside-market',
  apps: {
    外地: (c) => {
      const trader = c.state.world.outsideTrader;
      const agent = c.state.world.agents[c.actorId];
      const out: Affordance[] = [];
      const seen = new Set<string>();
      for (const pool of Object.values(c.state.world.marketPools).sort(
        (a, b) =>
          a.commodity.localeCompare(b.commodity, 'zh') ||
          (a.regionId ?? '').localeCompare(b.regionId ?? '', 'en'),
      )) {
        if (seen.has(pool.commodity) || !(getSpotPrice(pool) > 0)) continue;
        seen.add(pool.commodity);
        const spot = getSpotPrice(pool);
        const q =
          trader === undefined ? { ask: spot, bid: spot } : outsideQuote(pool, trader.policy);
        const ask = centsOfYuan(q.ask);
        const bid = centsOfYuan(q.bid);
        out.push({
          identity: ['outside-buy', pool.commodity],
          snapshot: [ask],
          unitPriceCents: ask,
          label: `从外地买 ${pool.commodity}，每份约 ${yuanText(ask)}`,
          needs: 'quantity',
          call: ({ quantity }) =>
            trader === undefined
              ? { name: 'world.import', arguments: { commodityName: pool.commodity, quantity } }
              : {
                  name: 'world.trade',
                  arguments: {
                    commodityName: pool.commodity,
                    quantity,
                    side: 'buy',
                    maxCurrencyIn: Math.ceil(ask * quantity * 1.02) / 100,
                  },
                },
        });
        const have = agent?.inventory[pool.commodity] ?? 0;
        if (have > 0)
          out.push({
            identity: ['outside-sell', pool.commodity],
            snapshot: [bid],
            unitPriceCents: bid,
            label: `卖给外地 ${pool.commodity}（你有 ${have}），每份约 ${yuanText(bid)}`,
            needs: 'quantity',
            call: ({ quantity }) =>
              trader === undefined
                ? { name: 'world.export', arguments: { commodityName: pool.commodity, quantity } }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: pool.commodity,
                      quantity,
                      side: 'sell',
                      minCurrencyOut: Math.floor(bid * quantity * 0.98) / 100,
                    },
                  },
          });
      }
      return out;
    },
  },
};

/** The organisation app: the firms the resident runs (hiring) and the collectives they belong to. */
const organisation: AffordanceProvider = {
  id: 'organisation',
  apps: {
    组织: (c) => {
      const out: Affordance[] = [];
      for (const e of Object.values(c.state.world.enterprises).sort((a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
      )) {
        if (e.status !== 'active' || e.ownerAgentId !== c.actorId) continue;
        const slots = Math.max(e.employeeAgentIds.length + 1, e.jobPosting?.openSlots ?? 0);
        out.push({
          identity: ['hire', e.enterpriseId],
          snapshot: [e.jobPosting?.wageOffer ?? 0, e.jobPosting?.openSlots ?? 0],
          label: `${e.name} 招一个${e.occupationName}（写工钱，元）`,
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.post_job',
            arguments: {
              enterpriseId: e.enterpriseId,
              wageOffer: amountCents / 100,
              openSlots: slots,
            },
          }),
        });
      }
      return out;
    },
  },
};

export const GEN2_AFFORDANCE_PROVIDERS: readonly AffordanceProvider[] = [
  counters,
  body,
  workplace,
  banking,
  market,
  jobs,
  government,
  outside,
  organisation,
];
/**
 * The apps of a generation-2 town: remote places, one provider each. In-person acts (going,
 * working, studying, seeing a doctor, riding) are on place menus only, never in an app.
 */
export const GEN2_APPS = ['市集', '银行', '职场', '政务', '外地', '组织'] as const;
