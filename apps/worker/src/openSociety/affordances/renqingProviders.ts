/**
 * `renqing-customs-v1` menus. Every line is a fact-based handle over one ordinary capability:
 * hosting a banquet on an occasion the resident actually has, sending invitations to chosen
 * guests, proposing a marriage agreement through `agreements-v1`, ordering a restaurant or cook
 * through `service-orders-v1`, returning a favour, or giving a real payment to a connection.
 * No line chooses a guest, a gift amount or a price for the resident.
 */
import { serviceStateOf } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { readTime } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';
import { householdProposeRefusal } from '../household/householdTools';
import {
  activityKindLabel,
  favorOutstanding,
  eligibleOccasions,
  openFavorsOwedBy,
  pendingGiftInvitationFor,
  pendingInvitationsFor,
  renqingConnections,
  renqingDayLength,
  renqingEnabled,
} from '../renqing/renqingViews';

const DAY_MS = 86_400_000;

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const splitIds = (text: string | undefined): string[] =>
  (text ?? '')
    .split(/[\s,，、]+/u)
    .map((id) => id.trim())
    .filter((id) => id !== '');

const hasServiceOrders = (c: AffordanceContext): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes('service-orders-v1');

/** Answers for pending invitations and gift handles, merged into `answerAffordances`. */
export function renqingAnswerAffordances(c: AffordanceContext): readonly Affordance[] {
  if (!renqingEnabled(c.manifest) || c.state.activity === undefined) return [];
  const out: Affordance[] = [];
  for (const invitation of pendingInvitationsFor(c.state, c.actorId)) {
    const activity = c.state.activity.activities[invitation.activityId];
    if (activity === undefined) continue;
    const host = nameOf(c, invitation.hostId);
    const what = `${host}家${activityKindLabel(activity.kind)}`;
    for (const attend of [true, false] as const) {
      out.push({
        identity: ['renqing-invite', invitation.id, attend ? 'accept' : 'decline'],
        snapshot: [invitation.id],
        label: `${attend ? '答应赴宴' : '婉拒'} ${invitation.id}（${what}）`,
        call: () =>
          feature('activity.respond', {
            invitationId: invitation.id,
            attend,
          }),
      });
    }
  }
  for (const invitation of pendingGiftInvitationFor(c.state, c.actorId)) {
    const activity = c.state.activity.activities[invitation.activityId];
    if (activity === undefined) continue;
    const host = nameOf(c, invitation.hostId);
    const label = activityKindLabel(activity.kind);
    out.push({
      identity: ['renqing-gift', invitation.id],
      snapshot: [invitation.id],
      label: `给${host}家${label}随礼（${invitation.id}）：amount=随礼金额（元，随多少由你定；钱从你账上转给对方，记入双方往来流水）`,
      needs: 'amount',
      call: ({ amountCents }) => ({
        name: 'payments.transfer',
        arguments: {
          targetId: invitation.hostId,
          amount: amountCents / 100,
          purpose: 'gift',
          ref: activity.id,
          note: `随礼：${host}家${label}（${activity.id}）`,
        },
      }),
    });
  }
  return out;
}

export const renqingProvider: AffordanceProvider = {
  id: 'renqing-customs',
  apps: {
    广场: (c) => {
      if (!renqingEnabled(c.manifest) || c.state.activity === undefined) return [];
      const activityState = c.state.activity;
      const world = c.state.world;
      const now = world.clock.now;
      const day = renqingDayLength(c.manifest);
      const terms = c.manifest.townDefinition?.gen2?.renqing;
      const defaultLead = terms?.defaultCeremonyLeadMs ?? 3 * DAY_MS;
      const out: Affordance[] = [];

      // 1. Host a banquet on an occasion this household actually has.
      for (const occasion of eligibleOccasions(c.state, c.manifest, c.actorId, now).slice(0, 2))
        out.push({
          identity: ['renqing-host', occasion.id],
          snapshot: [occasion.at],
          label: `办酒（${occasion.label}）：when=哪天办（不写就按 ${Math.round(defaultLead / DAY_MS)} 天后）；订餐馆或请厨师、请谁都由你定`,
          call: ({ when }) => {
            const at = when === undefined ? now + defaultLead : readTime(when, now, day);
            if (at === undefined) throw new ToolRefusal('when-unreadable', { example: '3 天后' });
            return feature('activity.plan', {
              occasionId: occasion.id,
              kind: occasion.kind,
              startAt: at,
            });
          },
        });

      // 2. Invitations, catering orders and closing a planned activity, for the resident's own
      // planned activities.
      const planned = Object.values(activityState.activities)
        .filter((item) => item.hostId === c.actorId && item.status === 'planned')
        .sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id, 'en'));
      for (const ceremony of planned.slice(0, 2)) {
        const kindLabel = activityKindLabel(ceremony.kind);
        const invitations = Object.values(activityState.invitations).filter(
          (invitation) => invitation.activityId === ceremony.id,
        );
        const maxInvitees = terms?.maxInvitees ?? 40;
        if (invitations.length < maxInvitees)
          out.push({
            identity: ['renqing-invite', ceremony.id],
            snapshot: [invitations.length],
            label: `给${kindLabel}发请帖（${ceremony.id}）：to=客人 ID（可写多个，用逗号隔开），text=附言（可选）；请谁由你定`,
            asks: ['to'],
            call: ({ to, text }) => {
              const guestIds = splitIds(to);
              if (guestIds.length === 0) throw new ToolRefusal('to-required');
              return feature('activity.invite', {
                activityId: ceremony.id,
                guestIds,
                ...(text === undefined ? {} : { note: text }),
              });
            },
          });
        if (hasServiceOrders(c)) {
          const hasOrder = Object.values(serviceStateOf(world).orders).some(
            (order) =>
              order.effect.kind === 'catering' &&
              order.effect.activityId === ceremony.id &&
              order.status !== 'cancelled' &&
              order.status !== 'expired',
          );
          if (!hasOrder) {
            const eventAtOf = (when: string | undefined): number => {
              if (when === undefined) return ceremony.startAt;
              const at = readTime(when, now, day);
              if (at === undefined) throw new ToolRefusal('when-unreadable', { example: '3 天后' });
              return at;
            };
            const restaurants = Object.values(world.enterprises)
              .filter(
                (firm) =>
                  firm.status === 'active' &&
                  firm.industryTag === 'catering' &&
                  firm.ownerAgentId !== c.actorId &&
                  c.state.residents[firm.ownerAgentId]?.deceased === undefined &&
                  world.agents[firm.ownerAgentId] !== undefined,
              )
              .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
            let cateringLines = 0;
            for (const firm of restaurants.slice(0, 2)) {
              if (cateringLines >= 3) break;
              cateringLines++;
              out.push({
                identity: ['renqing-cater', 'restaurant', ceremony.id, firm.ownerAgentId],
                snapshot: [ceremony.startAt],
                label: `订 ${firm.name} 承办${kindLabel}酒席（服务订单，老板 ${nameOf(c, firm.ownerAgentId)} ${firm.ownerAgentId} 接单）：amount=席面钱（元），when=开席时间（不写就按办酒时间）`,
                needs: 'amount',
                call: ({ amountCents, when, newId }) => {
                  const eventAt = eventAtOf(when);
                  return feature('service.order', {
                    counterpartyId: firm.ownerAgentId,
                    effect: {
                      kind: 'catering',
                      service: 'restaurant',
                      activityId: ceremony.id,
                      from: eventAt,
                      to: eventAt + 4 * 3_600_000,
                      ...(firm.placeId === undefined ? {} : { venueId: firm.placeId }),
                      note: `承办${kindLabel}酒席`,
                    },
                    price: amountCents / 100,
                    note: `承办${kindLabel}酒席（${ceremony.id}，单 ${newId}）`,
                  });
                },
              });
            }
            const cooks = Object.values(world.agents)
              .filter(
                (agent) =>
                  agent.agentId !== c.actorId &&
                  c.state.residents[agent.agentId]?.deceased === undefined &&
                  typeof agent.job === 'string' &&
                  agent.job.includes('厨'),
              )
              .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
            for (const cook of cooks.slice(0, 2)) {
              if (cateringLines >= 3) break;
              cateringLines++;
              out.push({
                identity: ['renqing-cater', 'cook', ceremony.id, cook.agentId],
                snapshot: [ceremony.startAt],
                label: `请厨师 ${nameOf(c, cook.agentId)}（${cook.agentId}）来办${kindLabel}酒席（服务订单）：amount=工钱（元），when=开席时间（不写就按办酒时间）`,
                needs: 'amount',
                call: ({ amountCents, when }) => {
                  const eventAt = eventAtOf(when);
                  return feature('service.order', {
                    counterpartyId: cook.agentId,
                    effect: {
                      kind: 'catering',
                      service: 'cook',
                      activityId: ceremony.id,
                      from: eventAt,
                      to: eventAt + 4 * 3_600_000,
                      note: `来办${kindLabel}酒席`,
                    },
                    price: amountCents / 100,
                    note: `请${nameOf(c, cook.agentId)}办${kindLabel}酒席（${ceremony.id}）`,
                  });
                },
              });
            }
          }
        }
        if (now >= ceremony.startAt)
          out.push({
            identity: ['renqing-hold', ceremony.id],
            snapshot: [ceremony.startAt],
            label: `酒席办完（${kindLabel}，${ceremony.id}）：记下已办`,
            call: () => feature('activity.hold', { activityId: ceremony.id }),
          });
      }

      // 3. Marriage negotiation through the ordinary agreement mechanism.
      out.push({
        identity: ['renqing-marriage'],
        snapshot: [],
        label:
          '提亲/谈婚嫁（用约定谈彩礼、嫁妆、婚房、酒席）：to=对方 ID，amount=你按约给对方的钱（元，如彩礼/嫁妆），when=期限（如 90 天后），text=嫁妆、婚房、酒席谁出；对方答应了才按约',
        needs: 'amount',
        asks: ['to', 'when', 'text'],
        call: ({ amountCents, to, when, text }) => {
          const plan = text ?? '婚嫁安排';
          const amount = `${amountCents / 100} 元`;
          const due = when ?? '3 天后';
          return {
            name: 'agreements.propose',
            arguments: {
              to: to ?? '',
              text: `婚嫁约定：${plan}`,
              legs: [
                { kind: 'pay', from: 'me', amount, due },
                { kind: 'deed', from: 'me', text: `婚嫁安排：${plan}`, due },
                { kind: 'deed', from: 'them', text: `婚嫁安排：${plan}`, due },
              ],
            },
          };
        },
      });

      // 3b. A visible way to form a family from anywhere, like a matchmaker: propose partnership
      // to an eligible single resident; the other still decides. Only two lines to keep the app
      // short, and never a ranking (resident id order).
      const pendingPartners = new Set(
        Object.values(c.state.households?.proposals ?? {})
          .filter(
            (proposal) =>
              proposal.kind === 'partnership' &&
              proposal.status === 'pending' &&
              (proposal.proposerId === c.actorId || proposal.counterpartId === c.actorId),
          )
          .flatMap((proposal) => [proposal.proposerId, proposal.counterpartId]),
      );
      let matchmakerLines = 0;
      for (const other of Object.keys(c.state.residents).sort((a, b) => a.localeCompare(b, 'en'))) {
        if (matchmakerLines >= 2) break;
        if (other === c.actorId || pendingPartners.has(other)) continue;
        if (householdProposeRefusal(c.state, c.actorId, 'partner', other) !== undefined) continue;
        matchmakerLines++;
        out.push({
          identity: ['renqing-propose-partner', other],
          snapshot: [],
          label: `提亲登记：向 ${nameOf(c, other)}（${other}）提议结为伴侣、登记成一家（对方答应才算；彩礼、婚房、酒席可先在上一行用约定谈）`,
          call: () => ({
            name: 'household.propose',
            arguments: { kind: 'partner', counterpartId: other },
          }),
        });
      }

      // 3c. Generic ledger read: all money and goods movements touching this resident's accounts,
      // filterable by a party id or a purpose code.
      out.push({
        identity: ['ledger-read'],
        snapshot: [],
        label:
          '查我的往来流水：text=对方 ID 或用途（family/gift/debt/goods/wages/remittance/rent/medical/fee/other，可略），看每一笔真实转账、收据和货物往来',
        call: ({ text }) => feature('ledger.read', text === undefined ? {} : { query: text }),
      });

      // 4. Return a favour to someone whose gift is still outstanding.
      const balance = world.agents[c.actorId]?.balance ?? 0;
      if (balance >= 100)
        for (const favor of openFavorsOwedBy(c.state, c.actorId).slice(0, 2))
          out.push({
            identity: ['renqing-return-gift', favor.id],
            snapshot: [favorOutstanding(favor)],
            label: `还人情给 ${nameOf(c, favor.giverId)}（${favor.giverId}）：amount=还多少（元），text=由头（可选）；还不还、还多少由你定`,
            needs: 'amount',
            call: ({ amountCents, text }) => ({
              name: 'payments.transfer',
              arguments: {
                targetId: favor.giverId,
                amount: amountCents / 100,
                purpose: 'gift',
                ...(favor.originActivityId === undefined ? {} : { ref: favor.originActivityId }),
                note: text ?? '还人情',
              },
            }),
          });

      // 5. Thank or pay a connection from the resident's own money: a real transfer with a receipt.
      if (balance >= 100)
        for (const connection of renqingConnections(c.state, c.manifest, c.actorId).slice(0, 2))
          out.push({
            identity: ['renqing-thank', connection.id],
            snapshot: [],
            label: `给 ${connection.name}（${connection.id}）送感谢费/好处费：amount=金额（元），text=由头；真转账留收据，镇上和法院查得到`,
            needs: 'amount',
            asks: ['text'],
            call: ({ amountCents, text }) => ({
              name: 'payments.transfer',
              arguments: {
                targetId: connection.id,
                amount: amountCents / 100,
                purpose: 'gift',
                note: text ?? `感谢 ${connection.name}`,
              },
            }),
          });
      return out;
    },
  },
};
