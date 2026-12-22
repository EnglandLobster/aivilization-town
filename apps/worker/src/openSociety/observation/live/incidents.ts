import type { AtlasEntry, TownIncident, TownScene } from '@aivilization/observability';
import { readLeisureState, serviceStateOf } from '@aivilization/world';
import type { OpenSocietyCommit, OpenSocietyState } from '../../types';

const kinds = new Map(
  Object.entries({
    wedding: '婚礼',
    'full-month': '满月酒',
    school: '升学宴',
    move: '乔迁宴',
    birthday: '寿宴',
    funeral: '丧宴',
  }),
);
const milestones = new Map(
  Object.entries({
    move: '搬家',
    naturalize: '落户',
    enterTown: '来到镇上',
    leaveTown: '离镇',
    death: '离世',
  }),
);

// A restaurant booking stores its venue on the catering order, not necessarily on
// the invitation. Resolve only a confirmed booking for this host and this activity.
function venue(state: OpenSocietyState, a: { placeId?: string; hostId: string; id: string }) {
  if (a.placeId) return a.placeId;
  for (const order of Object.values(serviceStateOf(state.world).orders)) {
    const effect = order.effect;
    if (
      effect.kind === 'catering' &&
      effect.activityId === a.id &&
      order.customerId === a.hostId &&
      order.status === 'confirmed' &&
      effect.venueId
    )
      return effect.venueId;
  }
  return undefined;
}

/** A prefix index, separate from the day's routine. No names or affiliations from later frames. */
export class IncidentIndex {
  private readonly rows: TownIncident[] = [];
  private readonly life = new Map<string, TownIncident[]>();
  recent(commit: number, limit: number) {
    let end = this.rows.length;
    let low = 0;
    while (low < end) {
      const mid = Math.floor((low + end) / 2);
      if (this.rows[mid]!.commit > commit) end = mid;
      else low = mid + 1;
    }
    // Never split the entries of one commit between pages.
    let start = Math.max(0, end - limit);
    while (start > 0 && this.rows[start]?.commit === this.rows[start - 1]?.commit) start--;
    return this.rows.slice(start, end).reverse();
  }
  moments(id: string, commit: number) {
    return (this.life.get(id) ?? []).filter((r) => r.commit <= commit).reverse();
  }
  record(c: OpenSocietyCommit, state: OpenSocietyState, day: AtlasEntry[]) {
    const before = this.rows.length;
    const at = state.world.clock.now;
    const add = (
      topic: TownIncident['topic'],
      title: string,
      ids: (string | undefined)[],
      location?: string,
      milestone = topic === '人生' || topic === '案件',
    ) => {
      const people = [...new Set(ids.filter((id): id is string => !!id))];
      const row: TownIncident = {
        topic,
        title,
        people,
        at,
        commit: c.sequence,
        ...(location ? { location } : {}),
        ...(milestone ? { milestone: true } : {}),
      };
      this.rows.push(row);
      if (milestone)
        for (const id of people) {
          const rows = this.life.get(id) ?? [];
          rows.push(row);
          this.life.set(id, rows);
        }
    };
    for (const d of day) {
      const title = milestones.get(d.kind);
      if (title) add('人生', title, [d.resident], d.location);
      if (d.kind === 'buy' || d.kind === 'sell')
        add(
          '买卖',
          `${d.kind === 'buy' ? '买入' : '卖出'} ${d.item} × ${d.quantity} · ${d.amount} 分`,
          [d.resident, d.other, d.enterprise],
          d.location,
        );
    }
    for (const e of c.householdEvents ?? []) {
      if (e.type === 'HouseholdPartnershipAccepted')
        add('人生', '登记伴侣', [...e.partnership.memberIds]);
      if (e.type === 'HouseholdPartnershipEnded')
        add('人生', '解除伴侣关系', [
          ...(state.households?.partnerships[e.partnershipId]?.memberIds ?? [e.actorId]),
        ]);
    }
    for (const e of c.agreementEvents ?? [])
      if (e.type === 'CaseChanged') {
        const r = e.case;
        add(
          '案件',
          r.id +
            ' · ' +
            {
              filed: '立案',
              answered: '答辩',
              referred: '改派他人审理',
              ruled: '裁决',
              withdrawn: '撤诉',
            }[e.change] +
            (r.ruling ? ' · ' + r.ruling.text : ''),
          [r.filerId, r.respondentId, r.actingJudgeId ?? r.judgeId],
        );
      }
    const activities = state.activity?.activities;
    for (const e of c.activityEvents ?? []) {
      if (e.type === 'ActivityOccasionRecorded') {
        add('人生', e.occasion.label, [...e.occasion.hostIds]);
        continue;
      }
      const invite =
        e.type === 'ActivityAnswered'
          ? state.activity?.invitations[e.invitationId]
          : e.type === 'ActivityInvited'
            ? e.invitation
            : undefined;
      const a =
        e.type === 'ActivityPlanned'
          ? e.activity
          : activities?.['activityId' in e ? e.activityId : (invite?.activityId ?? '')];
      if (!a) continue;
      const verb =
        e.type === 'ActivityAnswered'
          ? e.attend
            ? '应邀'
            : '婉拒'
          : e.type === 'ActivityInvited'
            ? '发请帖'
            : e.type === 'ActivityHeld'
              ? '已举办'
              : e.type === 'ActivityCancelled'
                ? '取消'
                : '筹办';
      add(
        kinds.has(a.kind) ? '酒席' : '聚会',
        verb + ' · ' + (kinds.get(a.kind) ?? a.title ?? a.kind),
        [a.hostId, invite?.guestId],
        e.type === 'ActivityHeld' ? venue(state, a) : a.placeId,
        !invite,
      );
    }
    const w = state.world;
    for (const e of c.worldEvents ?? []) {
      switch (e.type) {
        case 'EnterpriseMemberJoined':
        case 'JobAssigned':
          add('人生', '入职 · ' + e.payload.occupationName, [e.payload.agentId]);
          break;
        case 'EnterpriseEmployeeLeft':
        case 'EnterpriseEmployeeLaidOff':
        case 'PublicJobLeft':
          add(
            '人生',
            (e.type === 'EnterpriseEmployeeLaidOff' ? '被裁员' : '离职') +
              ' · ' +
              e.payload.occupationName,
            [e.payload.agentId],
          );
          break;
        case 'EnterpriseFounded':
          add('人生', '开业 · ' + e.payload.name, [e.payload.ownerAgentId], e.payload.placeId);
          break;
        case 'EnterpriseClosed':
          add(
            '人生',
            (e.payload.reason === 'insolvent' ? '资不抵债关店' : '歇业') +
              ' · ' +
              (w.enterprises[e.payload.enterpriseId]?.name ?? e.payload.enterpriseId),
            [e.payload.ownerAgentId, ...e.payload.employeeAgentIds],
          );
          break;
        case 'EnterpriseBankruptcyDeclared': {
          const firm = w.enterprises[e.payload.enterpriseId];
          add('人生', '宣告破产 · ' + (firm?.name ?? e.payload.enterpriseId), [firm?.ownerAgentId]);
          break;
        }
        case 'PregnancyStarted':
          add('人生', '怀孕', [e.payload.carryingPartnerId]);
          break;
        case 'ResidentBorn':
          add('人生', '新生儿出生', [e.payload.residentId, ...(e.payload.partnerIds ?? [])]);
          break;
        case 'ResidentIllnessChanged':
          add(
            '人生',
            e.payload.status === 'started'
              ? '患病 · 严重程度 ' + e.payload.illness.severity
              : '病程结束',
            [e.payload.agentId],
          );
          break;
        case 'ResidentCourtCommitted':
        case 'ResidentPublicGovernanceCommitted': {
          const event =
            e.type === 'ResidentCourtCommitted' ? e.payload.event : e.payload.courtRuling?.event;
          if (!event) break;
          const r =
            event.type === 'CourtCaseFiled' ? event.case : w.publicCourts?.cases[event.caseId];
          if (r)
            add(
              '案件',
              r.id +
                ' · ' +
                (event.type === 'CourtCaseFiled'
                  ? '立案'
                  : event.type === 'CourtCaseAnswered'
                    ? '答辩'
                    : '裁决'),
              [r.filerId, r.respondentId, r.ruling?.judgeId],
            );
          break;
        }
        case 'ResidentCommerceCommitted':
          for (const event of e.payload.events)
            if (event.type === 'PaymentReceiptRecorded' && event.receipt.purpose === 'gift') {
              const r = event.receipt;
              const a = r.ref ? activities?.[r.ref] : undefined;
              add(
                '酒席',
                `赠礼 ${r.amount} 分` + (a ? ' · ' + (kinds.get(a.kind) ?? a.kind) : ''),
                [r.fromId, r.toId],
                a?.placeId,
              );
            }
          break;
        case 'MarketStallOpened':
          add('赶集', '临时开摊', [e.payload.stall.sellerId], e.payload.stall.placeId);
          break;
        case 'GatheringOpened':
        case 'GatheringCancelled':
        case 'GatheringJoined':
        case 'GatheringLeft':
        case 'GatheringPlayed': {
          const g = e.payload.gathering;
          const label = {
            GatheringOpened: '发起',
            GatheringCancelled: '取消',
            GatheringJoined: '加入',
            GatheringLeft: '离开',
            GatheringPlayed: '牌局结算',
          }[e.type];
          add(
            '聚会',
            label + ' · ' + g.title,
            [
              c.actorId,
              g.hostId,
              ...g.attendees.filter((a) => a.leftAt === undefined).map((a) => a.residentId),
            ],
            g.placeId,
          );
          break;
        }
        case 'OnlineOrderPlaced': {
          const o = e.payload.order;
          add('驿站', `网购进镇 · ${o.commodity} × ${o.quantity}`, [o.buyerId], o.pickupLocationId);
          break;
        }
        case 'OnlineCourierJoined':
        case 'OnlineCourierDismissed':
          add(
            '驿站',
            e.type === 'OnlineCourierJoined' ? '加入派件' : '离开驿站',
            [e.payload.agentId],
            w.enterprises[e.payload.enterpriseId]?.placeId,
            true,
          );
          break;
        case 'OnlineDeliveryStarted':
        case 'OnlineDeliveryCompleted':
        case 'OnlineDeliveryRequested':
        case 'OnlineOrderPickedUp':
        case 'OnlineOrderReturned': {
          const o = w.onlineTrade?.orders[e.payload.orderId];
          const label = {
            OnlineDeliveryStarted: '出发派送',
            OnlineDeliveryCompleted: '已送达',
            OnlineDeliveryRequested: '预约送件',
            OnlineOrderPickedUp: '到站自取',
            OnlineOrderReturned: '退货出镇',
          }[e.type];
          add(
            '驿站',
            label + ' · ' + (o?.commodity ?? e.payload.orderId),
            [
              'courierId' in e.payload ? e.payload.courierId : undefined,
              'buyerId' in e.payload ? e.payload.buyerId : o?.buyerId,
            ],
            o?.pickupLocationId,
          );
          break;
        }
        case 'OnlineSalesSettled':
          for (const s of e.payload.sales)
            add('驿站', `网销出镇 · ${s.commodity} × ${s.quantity}`, [s.sellerId]);
          break;
      }
    }
    return this.rows.length > before;
  }
}

export function currentScenes(state: OpenSocietyState, dayLength: number) {
  const scenes: TownScene[] = [];
  const now = state.world.clock.now;
  for (const a of Object.values(state.activity?.activities ?? {})) {
    if (
      a.status !== 'held' ||
      a.heldAt === undefined ||
      a.heldAt > now ||
      (a.endAt !== undefined
        ? now >= a.endAt
        : Math.floor(now / dayLength) !== Math.floor(a.heldAt / dayLength))
    )
      continue;
    const location = venue(state, a);
    if (!location) continue;
    scenes.push({
      location,
      title: (kinds.get(a.kind) ?? a.title ?? a.kind) + ' · 已举办',
      kind: a.kind === 'funeral' ? 'mourning' : kinds.has(a.kind) ? 'banquet' : 'gathering',
      people: [a.hostId],
    });
  }
  for (const g of Object.values(readLeisureState(state.world)?.gatherings ?? {})) {
    if (g.status !== 'scheduled' || now < g.startsAt || now >= g.endsAt) continue;
    scenes.push({
      location: g.placeId,
      title: g.title,
      kind: g.game ? 'cards' : /广场舞|跳舞/.test(g.title) ? 'dance' : 'gathering',
      people: g.attendees.filter((a) => a.leftAt === undefined).map((a) => a.residentId),
    });
  }
  return scenes;
}
