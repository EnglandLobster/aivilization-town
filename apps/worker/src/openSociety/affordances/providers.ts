/**
 * The affordance providers of the first generation-2 town, one per domain. Each lists only what
 * the resident can do here and now (or remotely in an app), with today's price; the world still
 * decides every call. Order is physical (newest counter first, then the resident's own things).
 */
import { readW4BankingState } from '@aivilization/world';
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

export const GEN2_AFFORDANCE_PROVIDERS: readonly AffordanceProvider[] = [
  counters,
  body,
  banking,
  market,
];
export const GEN2_APPS = ['市集', '银行'] as const;
