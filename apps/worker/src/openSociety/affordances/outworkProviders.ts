/**
 * Generation-2 affordance provider for out-of-town migrant work on the `外地` app.
 *
 * - In town (unemployed adult, free, able to afford the ticket): lists each destination from
 *   `definition.gen2.outwork` with distance, travel hours, fare, daily wage, daily living cost,
 *   and stay range (`quantity` = stay days, defaulting to `minStayDays` when omitted).
 * - While away (`phase === 'working'`): `outwork-v2` lists only the early-return handle: daily
 *   net wages are already in the resident's own account and sending money home is an ordinary
 *   transfer (`give` / `payments.transfer`). Old `outwork-v1` towns keep their remittance handles.
 */
import {
  isAgentOnOutwork,
  isOutworkV2Record,
  OUTWORK_V1_VERSION,
  readOutworkByAgent,
} from '@aivilization/world';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { activeKinIdsOf } from '../household/householdRegistry';
import { ledgerMoneyViewsFor } from '../ledger/ledger';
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
        const out: Affordance[] = [];
        const v2 = isOutworkV2Record(active);
        if (active.phase === 'on-leave') {
          const remainingDays = Math.max(0, active.stayDays - active.settledDays);
          if (agent.balance >= active.oneWayFareCents) {
            out.push({
              identity: ['outwork-return-to-work'],
              snapshot: [active.oneWayFareCents, active.settledDays],
              label: `动身回外地「${active.destinationName}」继续打工（回程 ${Math.round(active.oneWayTravelMs / HOUR_MS)} 小时，路费 ${yuanText(active.oneWayFareCents)} 从你的账户扣，回来继续剩下的 ${remainingDays} 天）`,
              call: () => ({
                name: 'world.outwork',
                arguments: { action: 'return-to-work' },
              }),
            });
          }
          out.push({
            identity: ['outwork-stay'],
            snapshot: [active.settledDays],
            label: `留在镇上不再回外地「${active.destinationName}」（结束这次外地打工，不扣路费）`,
            call: () => ({
              name: 'world.outwork',
              arguments: { action: 'stay' },
            }),
          });
          return out;
        }
        if (active.phase !== 'working') return [];
        if (!v2) {
          const available = active.outsideBalanceCents ?? 0;
          const fee = active.remitFeeCents ?? 0;
          const feeText = fee > 0 ? `，汇款费 ${yuanText(fee)}` : '，免手续费';
          if (available > fee) {
            for (const memberId of householdMembersOf(c)) {
              out.push({
                identity: ['outwork-remit', memberId],
                snapshot: [available, fee],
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
              snapshot: [available, fee],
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
        } else if (agent.balance >= active.oneWayFareCents) {
          out.push({
            identity: ['outwork-leave'],
            snapshot: [active.oneWayFareCents],
            label: `临时回家探亲（单程 ${Math.round(active.oneWayTravelMs / HOUR_MS)} 小时，路费 ${yuanText(active.oneWayFareCents)} 从你的账户扣，外地工位保留；回镇后可回外地继续或留在镇上）`,
            call: () => ({
              name: 'world.outwork',
              arguments: { action: 'leave' },
            }),
          });
          out.push({
            identity: ['outwork-return'],
            snapshot: [active.oneWayFareCents],
            label: `提前动身回镇（回程 ${Math.round(active.oneWayTravelMs / HOUR_MS)} 小时，路费 ${yuanText(active.oneWayFareCents)} 从你的账户扣，结束这次外地打工）`,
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
 * The out-of-town work road in the resident's own brief: same objective eligibility as the 外地
 * menu (adult with full capacity, no local job, free, not in transit or already away, able to pay
 * at least one fare), same definition order, facts only. It never ranks or recommends; it just
 * makes the options visible without opening 外地 first.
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
    const fee =
      terms.version === OUTWORK_V1_VERSION
        ? `，${(dest.remitFeeCents ?? 0) > 0 ? `汇款费 ${yuanText(dest.remitFeeCents ?? 0)}` : '免汇款费'}`
        : '';
    return `${dest.name}（${dest.distanceKm}公里，单程${hours}小时，路费 ${yuanText(dest.oneWayFareCents)}，日薪 ${yuanText(dest.dailyWageCents)}，外地食宿 ${yuanText(dest.dailyLivingCostCents)}/天，净攒 ${yuanText(netDaily)}/天，${dest.minStayDays}–${dest.maxStayDays}天${fee}）`;
  });
  return [
    `外出打工（在「外地」App 菜单里看：look app=外地；离镇期间不在镇上）：${facts.join('；')}`,
  ];
}

const DAY_MS = 86_400_000;

export function outworkStatusLines(c: AffordanceContext): string[] {
  const rec = readOutworkByAgent(c.state.world)?.[c.actorId];
  if (rec === undefined) return [];
  const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const townTimeText = (ms: number) => timeText(ms, day);
  const v2 = isOutworkV2Record(rec);
  if (rec.phase === 'departing') {
    return [
      `你正在去外地「${rec.destinationName}」打工的路上，预计 ${townTimeText(rec.arrivedOutsideAt)} 到达（计划干 ${rec.stayDays} 天）。离镇期间不在镇上活动。`,
    ];
  }
  if (rec.phase === 'working') {
    if (v2)
      return [
        `你正在外地「${rec.destinationName}」打工（已结 ${rec.settledDays}/${rec.stayDays} 天工钱，工钱按日直接进你的账户，计划 ${townTimeText(rec.plannedReturnDepartAt)} 动身回镇）。离镇期间不在镇上活动；打开「外地」可临时回家探亲或提前回镇，给他人转钱用普通转账（give）。`,
      ];
    return [
      `你正在外地「${rec.destinationName}」打工（已结 ${rec.settledDays}/${rec.stayDays} 天工钱，外地手头余钱 ${yuanText(rec.outsideBalanceCents ?? 0)}，累计已汇回家 ${yuanText(rec.totalRemittedCents ?? 0)}，计划 ${townTimeText(rec.plannedReturnDepartAt)} 动身回镇）。离镇期间不在镇上活动；打开「外地」可往家汇钱或提前回镇。`,
    ];
  }
  if (rec.phase === 'homeward') {
    return [
      `你正从外地「${rec.destinationName}」坐车回镇探亲（外地工位保留），预计 ${townTimeText(rec.arrivesHomeAt ?? rec.departedAt + rec.oneWayTravelMs)} 到镇口。`,
    ];
  }
  if (rec.phase === 'on-leave') {
    const remainingDays = Math.max(0, rec.stayDays - rec.settledDays);
    return [
      `你正在镇上临时探亲（外地「${rec.destinationName}」的工位保留，已结 ${rec.settledDays}/${rec.stayDays} 天工钱，还剩 ${remainingDays} 天没干）。打开「外地」可选择动身回去上工，或留在镇上不再回外地。`,
    ];
  }
  if (rec.phase === 'returning-to-work') {
    const remainingDays = Math.max(0, rec.stayDays - rec.settledDays);
    return [
      `你正从镇上坐车回外地「${rec.destinationName}」继续打工（还剩 ${remainingDays} 天），预计 ${townTimeText(rec.returnsToWorkAt ?? rec.returnsAt ?? rec.plannedReturnDepartAt)} 到岗。`,
    ];
  }
  if (v2)
    return [
      `你正从外地「${rec.destinationName}」坐车回镇，预计 ${townTimeText(rec.returnsAt ?? rec.plannedReturnDepartAt + rec.oneWayTravelMs)} 回到镇口。`,
    ];
  return [
    `你正从外地「${rec.destinationName}」坐车回镇，预计 ${townTimeText(rec.returnsAt ?? rec.plannedReturnDepartAt + rec.oneWayTravelMs)} 回到镇口，随身带回 ${yuanText(rec.outsideBalanceCents ?? 0)}。`,
  ];
}

function shortText(text: string, limit: number): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
}

/**
 * Pure facts each side of an out-of-town work relationship can see without it becoming a second
 * book: a resident physically away sees where their household kin are in town; kin in town see
 * which household member has an open outside job, how long they have been out, its current phase,
 * and recent committed money/messages from them. Derived only from committed records, ledger and
 * messages; returns nothing at all when no household member has an outside work record.
 */
export function outworkFamilyLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const records = readOutworkByAgent(w);
  if (records === undefined) return [];
  const me = c.actorId;
  if (isAgentOnOutwork(w, me) && !isOutworkV2Record(records[me]!)) return [];
  const day = c.policies.calendar?.dayLengthMs ?? DAY_MS;
  const townTimeText = (ms: number) => timeText(ms, day);

  if (isAgentOnOutwork(w, me)) {
    const members = householdMembersOf(c);
    if (members.length === 0) return [];
    const parts = members.map((id) => {
      const agent = w.agents[id];
      const name = nameOf(c, id);
      if (agent === undefined) return `${name}（${id}）`;
      if (isAgentOnOutwork(w, id)) {
        const other = records[id];
        return `${name}（${id}）在外地${other === undefined ? '' : `「${other.destinationName}」`}打工`;
      }
      const travelling = w.transitByAgent?.[id] !== undefined;
      const place =
        agent.locationId === null
          ? '镇上'
          : (w.locations[agent.locationId]?.name ?? agent.locationId);
      return `${name}（${id}）在${place}${travelling ? '（路上）' : ''}`;
    });
    return [`你离家在外，家里亲人的情况：${parts.join('；')}。`];
  }

  const lines: string[] = [];
  for (const id of householdMembersOf(c)) {
    const rec = records[id];
    if (rec === undefined || !isOutworkV2Record(rec)) continue;
    const who = `${nameOf(c, id)}（${id}）`;
    const daysOut = Math.max(0, Math.floor((w.clock.now - rec.departedAt) / DAY_MS));
    if (rec.phase === 'departing') {
      lines.push(
        `家人在外打工：${who}已离家 ${daysOut} 天，正在去外地「${rec.destinationName}」的路上（计划干 ${rec.stayDays} 天）。`,
      );
    } else if (rec.phase === 'working') {
      lines.push(
        `家人在外打工：${who}已离家 ${daysOut} 天，正在外地「${rec.destinationName}」打工（已结 ${rec.settledDays}/${rec.stayDays} 天工钱，计划 ${townTimeText(rec.plannedReturnDepartAt)} 动身回镇）。`,
      );
    } else if (rec.phase === 'homeward') {
      lines.push(
        `家人在外打工：${who}已离家 ${daysOut} 天，正从外地「${rec.destinationName}」坐车回镇探亲，预计 ${townTimeText(rec.arrivesHomeAt ?? rec.departedAt + rec.oneWayTravelMs)} 到镇口。`,
      );
    } else if (rec.phase === 'on-leave') {
      lines.push(
        `家人在外打工：${who}在外地「${rec.destinationName}」打工已 ${daysOut} 天，目前回镇上临时探亲（外地工位保留）。`,
      );
    } else if (rec.phase === 'returning-to-work') {
      lines.push(
        `家人在外打工：${who}在外地「${rec.destinationName}」打工已 ${daysOut} 天，正从镇上坐车回外地继续打工，预计 ${townTimeText(rec.returnsToWorkAt ?? rec.plannedReturnDepartAt)} 到岗。`,
      );
    } else {
      lines.push(
        `家人在外打工：${who}已离家 ${daysOut} 天，正从外地「${rec.destinationName}」坐车回镇，预计 ${townTimeText(rec.returnsAt ?? rec.plannedReturnDepartAt + rec.oneWayTravelMs)} 到镇口。`,
      );
    }

    const incomingMoney =
      c.state.ledger !== undefined
        ? ledgerMoneyViewsFor(c.state, me, { withPartyId: id })
            .filter(
              (view) =>
                view.direction === 'in' &&
                view.counterparty.kind === 'resident' &&
                view.counterparty.id === id,
            )
            .slice(-3)
        : Object.values(c.state.world.residentCommerce?.receipts ?? {})
            .filter((receipt) => receipt.fromId === id && receipt.toId === me)
            .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'))
            .slice(-3)
            .map((receipt) => ({
              amountCents: receipt.amount,
              purposeLabel:
                receipt.purpose === 'gift'
                  ? '随礼'
                  : receipt.purpose === 'family'
                    ? '家用'
                    : '转账',
              ...(receipt.note.length === 0 ? {} : { note: receipt.note }),
              at: receipt.at,
            }));
    for (const view of incomingMoney)
      lines.push(
        `最近收到${who}寄来的钱 ${yuanText(view.amountCents)}（${view.purposeLabel}${view.note === undefined ? '' : `，${shortText(view.note, 40)}`}，${townTimeText(view.at)}）。`,
      );
    const letters = Object.values(c.state.information.messages)
      .filter((message) => message.senderId === id && message.recipientId === me)
      .sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id, 'en'))
      .slice(-3);
    for (const message of letters)
      lines.push(
        `最近收到${who}的消息（${townTimeText(message.sentAt)}）：${shortText(message.content, 80)}`,
      );
  }
  return lines;
}
