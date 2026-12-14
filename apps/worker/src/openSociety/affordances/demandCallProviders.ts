/**
 * Generation-2 市集 demand-call actions (Industry S4): publish a demand call (as self, an
 * authorized firm, or the town institution), quote an open call from matching stock, and accept
 * or decline offers on your own call. The read-only list in `openDemandLines` is plain text in
 * publication order — no ranking, scoring or recommendation.
 */
import { effectiveDemandCallStatus } from '@aivilization/commerce';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { demandCallStateOf } from '@aivilization/world';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { demandCallBriefLine, demandCallPublisherName } from '../demandCalls/brief';
import { matchingSuppliesForActor } from '../demandCalls/matching';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const hasDemandCalls = (c: AffordanceContext): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes('demand-calls-v1');

function mayActForPublisher(
  c: AffordanceContext,
  call: {
    readonly publisherId: string;
    readonly publisherAccount?: { readonly kind: string; readonly id: string };
  },
): boolean {
  if (call.publisherAccount?.kind === 'public')
    return townRepresentativeOf(c.state.world) === c.actorId;
  if (call.publisherAccount?.kind === 'enterprise') {
    const enterprise = c.state.world.enterprises[call.publisherAccount.id];
    return (
      enterprise !== undefined &&
      enterprise.status === 'active' &&
      enterpriseMayOperate(enterprise, c.actorId, 'trade')
    );
  }
  return call.publisherId === c.actorId;
}

export function openDemandLines(c: AffordanceContext): string[] {
  if (!hasDemandCalls(c)) return [];
  const state = demandCallStateOf(c.state.world);
  const now = c.state.world.clock.now;
  return Object.values(state.calls)
    .filter((call) => {
      const status = effectiveDemandCallStatus(call, now);
      return status === 'open' || status === 'partially-filled';
    })
    .sort(
      (left, right) =>
        left.publishedAt - right.publishedAt ||
        left.demandCallId.localeCompare(right.demandCallId, 'en'),
    )
    .map((call) => {
      const brief = demandCallBriefLine(c.state, c.manifest, call, now);
      const status = effectiveDemandCallStatus(call, now);
      return `需求 ${call.demandCallId}（${status === 'partially-filled' ? '部分成交，' : ''}${call.requirement.constraints.map((constraint) => `${constraint.dimensionId}≥${constraint.min}`).join('，')}）：${brief}（在 市集 报价）`;
    });
}

function publishAffordances(c: AffordanceContext): Affordance[] {
  const out: Affordance[] = [];
  const locationId = c.state.world.agents[c.actorId]?.locationId;
  if (locationId === null || locationId === undefined) return out;
  const baseLabel =
    '发布需求单：text=要什么（如 能盖房的砖/顶饿的粮食/保暖的衣服），quantity=数量，amount=最高总价（元），when=期限（如 3 天后）';
  out.push({
    identity: ['demand-publish', 'self'],
    snapshot: [locationId],
    label: baseLabel,
    needs: 'amount',
    asks: ['text', 'when'],
    call: ({ quantity, amountCents, when, text }) =>
      feature('demand.publish', {
        purpose: text ?? '',
        quantity,
        locationId,
        deadline: when ?? '',
        budget: { maxTotalCents: amountCents },
        acceptance: { kind: 'attribute-check' },
      }),
  });
  const enterprises = Object.values(c.state.world.enterprises)
    .filter(
      (enterprise) =>
        enterprise.status === 'active' && enterpriseMayOperate(enterprise, c.actorId, 'trade'),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  for (const enterprise of enterprises.slice(0, 2)) {
    out.push({
      identity: ['demand-publish', 'enterprise', enterprise.enterpriseId],
      snapshot: [locationId],
      label: `以 ${enterprise.name} 名义发布需求单：text=要什么，quantity=数量，amount=最高总价（元），when=期限`,
      needs: 'amount',
      asks: ['text', 'when'],
      call: ({ quantity, amountCents, when, text }) =>
        feature('demand.publish', {
          purpose: text ?? '',
          quantity,
          locationId,
          deadline: when ?? '',
          budget: { maxTotalCents: amountCents },
          acceptance: { kind: 'attribute-check' },
          asEnterpriseId: enterprise.enterpriseId,
        }),
    });
  }
  if (townRepresentativeOf(c.state.world) === c.actorId) {
    out.push({
      identity: ['demand-publish', 'public'],
      snapshot: [locationId],
      label:
        '以镇公共机构名义发布需求单：text=要什么，quantity=数量，amount=最高总价（元），when=期限',
      needs: 'amount',
      asks: ['text', 'when'],
      call: ({ quantity, amountCents, when, text }) =>
        feature('demand.publish', {
          purpose: text ?? '',
          quantity,
          locationId,
          deadline: when ?? '',
          budget: { maxTotalCents: amountCents },
          acceptance: { kind: 'attribute-check' },
          asPublic: true,
        }),
    });
  }
  return out;
}

export const demandCallProvider: AffordanceProvider = {
  id: 'demand-calls',
  apps: {
    市集: (c) => {
      if (!hasDemandCalls(c)) return [];
      const state = demandCallStateOf(c.state.world);
      const now = c.state.world.clock.now;
      const out: Affordance[] = [...publishAffordances(c)];
      const openCalls = Object.values(state.calls)
        .filter((call) => {
          const status = effectiveDemandCallStatus(call, now);
          return status === 'open' || status === 'partially-filled';
        })
        .sort(
          (left, right) =>
            left.publishedAt - right.publishedAt ||
            left.demandCallId.localeCompare(right.demandCallId, 'en'),
        );
      for (const call of openCalls) {
        const brief = demandCallBriefLine(c.state, c.manifest, call, now);
        const remaining = Math.max(0, call.quantity - call.filledQuantity);
        // The publisher (or an authorized manager / current town representative) answers offers.
        if (mayActForPublisher(c, call)) {
          const offers = Object.values(state.offers)
            .filter((offer) => offer.demandCallId === call.demandCallId && offer.status === 'open')
            .sort(
              (left, right) =>
                left.createdAt - right.createdAt || left.offerId.localeCompare(right.offerId, 'en'),
            );
          for (const offer of offers) {
            const supplier =
              offer.supplierAccount?.kind === 'enterprise'
                ? (c.state.world.enterprises[offer.supplierAccount.id]?.name ??
                  offer.supplierAccount.id)
                : nameOf(c, offer.supplierId);
            out.push({
              identity: ['demand-accept', offer.offerId],
              snapshot: [offer.totalCents, offer.status],
              label: `接受 ${supplier} 对需求单 ${call.demandCallId} 的报价：${offer.quantity} 件 ${offer.commitment.kind === 'goods' ? (offer.commitment.definitionId ?? '货') : '服务'}，总价 ${yuanText(offer.totalCents)}，需求「${brief}」；直接做即按批次画像验收并生成协议`,
              call: () => feature('demand.accept', { offerId: offer.offerId }),
            });
            out.push({
              identity: ['demand-decline', offer.offerId],
              snapshot: [offer.status],
              label: `拒绝 ${supplier} 对需求单 ${call.demandCallId} 的报价（${yuanText(offer.totalCents)}）`,
              call: () => feature('demand.decline', { offerId: offer.offerId }),
            });
          }
        }
        // Matching stock the resident (or a firm they may act for) can quote now.
        const supplies = [
          ...matchingSuppliesForActor({
            state: c.state,
            definition: c.manifest.townDefinition,
            actorId: c.actorId,
            requirement: call.requirement,
          }),
        ].sort(
          (left, right) =>
            left.definitionId.localeCompare(right.definitionId, 'en') ||
            left.ownerId.localeCompare(right.ownerId, 'en'),
        );
        const seen = new Set<string>();
        for (const supply of supplies) {
          const key = `${supply.ownerKind}:${supply.ownerId}:${supply.definitionId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (seen.size > 4) break;
          const ownerLabel =
            supply.ownerKind === 'enterprise'
              ? `以 ${c.state.world.enterprises[supply.ownerId]?.name ?? supply.ownerId} 名义`
              : '';
          out.push({
            identity: [
              'demand-offer',
              call.demandCallId,
              supply.ownerKind,
              supply.ownerId,
              supply.definitionId,
            ],
            snapshot: [Math.floor(supply.quantity), call.revision],
            label: `向 ${demandCallPublisherName(c.state, c.manifest, call)} 的需求 ${call.demandCallId}（${brief}）报价${ownerLabel}：卖 ${supply.definitionId}（可立即供 ${Math.floor(supply.quantity)} 件），quantity=数量（默认 1，剩余 ${remaining}），amount=总价（元），when=交货期限（默认需求截止）；直接做即报价`,
            needs: 'amount',
            call: ({ quantity, amountCents, when }) =>
              feature('demand.offer', {
                demandCallId: call.demandCallId,
                quantity,
                unitPriceCents: Math.max(1, Math.floor(amountCents / quantity)),
                deliverBy: when ?? call.deadline,
                commitment: {
                  kind: 'goods',
                  definitionId: supply.definitionId,
                  coordinates: supply.coordinates,
                },
                ...(supply.ownerKind === 'enterprise' ? { asEnterpriseId: supply.ownerId } : {}),
              }),
          });
        }
      }
      return out;
    },
  },
};
