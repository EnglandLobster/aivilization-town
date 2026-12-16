/**
 * `outwork-v1` affordance provider (gen2): exposes out-of-town migrant work on the `外地` app.
 *
 * - In town (unemployed adult, free, able to afford the ticket): lists each destination from
 *   `definition.gen2.outwork` with distance, travel hours, fare, daily wage, daily living cost,
 *   and stay range (`quantity` = stay days, defaulting to `minStayDays` when omitted).
 * - While away (`phase === 'working'`): lists remittance handles for household/family members
 *   plus a general acquaintance remittance handle, and an early-return handle.
 */
import { readOutworkByAgent } from '@aivilization/world';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { activeKinIdsOf } from '../household/householdRegistry';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { timeText, yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const HOUR_MS = 3_600_000;

function householdMembersOf(c: AffordanceContext): string[] {
  const me = c.actorId;
  const members = new Set<string>();
  const def = c.manifest.townDefinition;
  const opening = def === undefined ? undefined : countyOpeningOfDefinition(def);
  if (opening !== undefined) {
    const hh = opening.households.find((h) => h.memberIds.includes(me));
    if (hh !== undefined) {
      for (const id of hh.memberIds) if (id !== me) members.add(id);
    }
  }
  if (c.state.households !== undefined) {
    for (const id of activeKinIdsOf(c.state.households, me)) if (id !== me) members.add(id);
  }
  return [...members]
    .filter(
      (id) =>
        c.state.world.agents[id] !== undefined && c.state.residents[id]?.deceased === undefined,
    )
    .sort();
}

export const outworkProvider: AffordanceProvider = {
  id: 'outwork',
  apps: {
    外地: (c) => {
      const w = c.state.world;
      const me = c.actorId;
      const agent = w.agents[me];
      const terms = c.manifest.townDefinition?.gen2?.outwork;
      if (agent === undefined || terms === undefined) return [];

      const active = readOutworkByAgent(w)?.[me];
      if (active !== undefined) {
        if (active.phase !== 'working') return [];
        const out: Affordance[] = [];
        const available = active.outsideBalanceCents;
        const feeText =
          active.remitFeeCents > 0 ? `，汇款费 ${yuanText(active.remitFeeCents)}` : '，免手续费';

        if (available > active.remitFeeCents) {
          for (const memberId of householdMembersOf(c)) {
            out.push({
              identity: ['outwork-remit', memberId],
              snapshot: [available, active.remitFeeCents],
              label: `往家汇钱给 ${nameOf(c, memberId)}（${memberId}）（外地手头余钱 ${yuanText(available)}${feeText}；amount 填寄多少元）`,
              needs: 'amount',
              call: ({ amountCents }) => ({
                name: 'world.outwork',
                arguments: {
                  action: 'remit',
                  recipientId: memberId,
                  amount: amountCents / 100,
                },
              }),
            });
          }
          out.push({
            identity: ['outwork-remit-any'],
            snapshot: [available, active.remitFeeCents],
            label: `从外地给镇上熟人汇钱（外地手头余钱 ${yuanText(available)}${feeText}；to 填收款人 ID，amount 填寄多少元）`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to }) => ({
              name: 'world.outwork',
              arguments: {
                action: 'remit',
                recipientId: to ?? '',
                amount: amountCents / 100,
              },
            }),
          });
        }

        if (available + agent.balance >= active.oneWayFareCents) {
          out.push({
            identity: ['outwork-return'],
            snapshot: [active.oneWayFareCents, available],
            label: `提前动身回镇（回程 ${Math.round(active.oneWayTravelMs / HOUR_MS)} 小时，路费 ${yuanText(active.oneWayFareCents)}，余钱随身带回）`,
            call: () => ({
              name: 'world.outwork',
              arguments: { action: 'return' },
            }),
          });
        }
        return out;
      }

      // In town: unemployed adults who are free and can afford the ticket may leave for outside work.
      if (legalCapacityOf(c.state, me) !== 'full') return [];
      if (agent.job !== null) return [];
      if (w.transitByAgent?.[me] !== undefined) return [];
      const busy = w.activityTimeByAgent[me];
      if (busy !== undefined && busy.availableAt > w.clock.now) return [];

      const out: Affordance[] = [];
      for (const dest of terms.destinations) {
        if (agent.balance < dest.oneWayFareCents) continue;
        const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
        const hours = Math.round(dest.oneWayTravelMs / HOUR_MS);
        out.push({
          identity: ['outwork-depart', dest.id],
          snapshot: [
            dest.oneWayFareCents,
            dest.dailyWageCents,
            dest.dailyLivingCostCents,
            dest.minStayDays,
            dest.maxStayDays,
          ],
          unitPriceCents: dest.oneWayFareCents,
          label: `去外地打工：${dest.name}（${dest.distanceKm}公里，单程${hours}小时，路费 ${yuanText(dest.oneWayFareCents)}，日薪 ${yuanText(dest.dailyWageCents)}，外地食宿 ${yuanText(dest.dailyLivingCostCents)}/天，净攒 ${yuanText(netDaily)}/天；quantity 填天数 ${dest.minStayDays}–${dest.maxStayDays}，不填默认 ${dest.minStayDays} 天）`,
          needs: 'quantity',
          call: ({ quantity }) => {
            const raw = Math.round(quantity);
            const days = Math.max(dest.minStayDays, Math.min(dest.maxStayDays, raw));
            return {
              name: 'world.outwork',
              arguments: {
                action: 'depart',
                destinationId: dest.id,
                days,
              },
            };
          },
        });
      }
      return out;
    },
  },
};

/**
 * The out-of-town work road in the resident's own brief (`outwork-v1`): same objective eligibility
 * as the 外地 menu (adult with full capacity, no local job, free, not in transit or already away,
 * able to pay at least one fare), same definition order, facts only. It never ranks or recommends;
 * it just makes the options visible without opening 外地 first.
 */
export function outworkPathLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const me = c.actorId;
  const agent = w.agents[me];
  const terms = c.manifest.townDefinition?.gen2?.outwork;
  if (agent === undefined || terms === undefined) return [];
  if (readOutworkByAgent(w)?.[me] !== undefined) return [];
  if (legalCapacityOf(c.state, me) !== 'full') return [];
  if (agent.job !== null) return [];
  if (w.transitByAgent?.[me] !== undefined) return [];
  const busy = w.activityTimeByAgent[me];
  if (busy !== undefined && busy.availableAt > w.clock.now) return [];
  const affordable = terms.destinations.filter((dest) => agent.balance >= dest.oneWayFareCents);
  if (affordable.length === 0) return [];
  const facts = affordable.map((dest) => {
    const hours = Math.round(dest.oneWayTravelMs / HOUR_MS);
    const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
    const fee = dest.remitFeeCents > 0 ? `汇款费 ${yuanText(dest.remitFeeCents)}` : '免汇款费';
    return `${dest.name}（${dest.distanceKm}公里，单程${hours}小时，路费 ${yuanText(dest.oneWayFareCents)}，日薪 ${yuanText(dest.dailyWageCents)}，外地食宿 ${yuanText(dest.dailyLivingCostCents)}/天，净攒 ${yuanText(netDaily)}/天，${dest.minStayDays}–${dest.maxStayDays}天，${fee}）`;
  });
  return [
    `外出打工（在「外地」App 菜单里看：look app=外地；离镇期间不在镇上）：${facts.join('；')}`,
  ];
}

export function outworkStatusLines(c: AffordanceContext): string[] {
  const rec = readOutworkByAgent(c.state.world)?.[c.actorId];
  if (rec === undefined) return [];
  const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const townTimeText = (ms: number) => timeText(ms, day);
  if (rec.phase === 'departing') {
    return [
      `你正在去外地「${rec.destinationName}」打工的路上，预计 ${townTimeText(rec.arrivedOutsideAt)} 到达（计划干 ${rec.stayDays} 天）。离镇期间不在镇上活动。`,
    ];
  }
  if (rec.phase === 'working') {
    return [
      `你正在外地「${rec.destinationName}」打工（已结 ${rec.settledDays}/${rec.stayDays} 天工钱，外地手头余钱 ${yuanText(rec.outsideBalanceCents)}，累计已汇回家 ${yuanText(rec.totalRemittedCents)}，计划 ${townTimeText(rec.plannedReturnDepartAt)} 动身回镇）。离镇期间不在镇上活动；打开「外地」可往家汇钱或提前回镇。`,
    ];
  }
  return [
    `你正从外地「${rec.destinationName}」坐车回镇，预计 ${townTimeText(rec.returnsAt ?? rec.plannedReturnDepartAt + rec.oneWayTravelMs)} 回到镇口，随身带回 ${yuanText(rec.outsideBalanceCents)}。`,
  ];
}
