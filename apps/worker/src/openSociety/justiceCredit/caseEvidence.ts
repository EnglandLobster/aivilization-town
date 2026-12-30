/**
 * Whom a suit is against, and what the town's records have between the two of them. Which matter a
 * suit is about is for whoever files it to say (`against` names it); nothing here picks one.
 */
import { agreementParties } from '@aivilization/agreements';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  aiErr,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  type AiToolErr,
} from '../aiNative/selfHeal';

const PUBLIC_ALIASES = new Set(['public', 'town', '镇政府', '政府', '公共财政', '镇上']);

export type MatchedCaseEvidence = {
  readonly obligations: readonly string[];
  readonly agreements: readonly string[];
  readonly wageClaims: readonly {
    readonly claimId: string;
    readonly enterpriseId: string;
    readonly unpaidCents: number;
  }[];
  readonly orders: readonly {
    readonly orderId: string;
    readonly commodity: string;
    readonly totalCents: number;
    readonly status: string;
  }[];
};

const partyMatches = (
  partyId: string,
  residentId: string,
  enterpriseIds: ReadonlySet<string>,
): boolean => {
  if (partyId === residentId) return true;
  const entId = parseEnterprisePartyId(partyId);
  return entId !== undefined && enterpriseIds.has(entId);
};

/** Collect objective evidence connecting plaintiff and defendant (pure read). */
export function findCaseEvidenceBetween(
  state: OpenSocietyState,
  plaintiffId: string,
  respondentId: string,
  targetEnterpriseIds: ReadonlySet<string>,
): MatchedCaseEvidence {
  const defendantEntIds = new Set<string>(targetEnterpriseIds);
  if (respondentId !== TOWN_PARTY) {
    for (const ent of Object.values(state.world.enterprises)) {
      if (ent.ownerAgentId === respondentId) {
        defendantEntIds.add(ent.enterpriseId);
      }
    }
  }

  const plaintiffEntIds = new Set<string>();
  for (const ent of Object.values(state.world.enterprises)) {
    if (ent.ownerAgentId === plaintiffId) {
      plaintiffEntIds.add(ent.enterpriseId);
    }
  }

  const obligations: string[] = [];
  const agreements: string[] = [];
  const ag = state.agreements;
  if (ag !== undefined) {
    for (const o of Object.values(ag.obligations).sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
      if (o.status !== 'open' && o.status !== 'defaulted') continue;
      const pIsCred = partyMatches(o.creditorId, plaintiffId, plaintiffEntIds);
      const dIsDebt = partyMatches(o.debtorId, respondentId, defendantEntIds);
      const pIsDebt = partyMatches(o.debtorId, plaintiffId, plaintiffEntIds);
      const dIsCred = partyMatches(o.creditorId, respondentId, defendantEntIds);
      if ((pIsCred && dIsDebt) || (pIsDebt && dIsCred)) {
        obligations.push(o.id);
      }
    }
    for (const a of Object.values(ag.agreements).sort((x, y) => x.id.localeCompare(y.id, 'en'))) {
      if (a.status !== 'accepted') continue;
      const parties = agreementParties(a);
      const pIn = parties.some((id) => partyMatches(id, plaintiffId, plaintiffEntIds));
      const dIn = parties.some((id) => partyMatches(id, respondentId, defendantEntIds));
      if (pIn && dIn) agreements.push(a.id);
    }
  }

  const wageClaims: {
    readonly claimId: string;
    readonly enterpriseId: string;
    readonly unpaidCents: number;
  }[] = [];
  for (const entId of [...defendantEntIds].sort((a, b) => a.localeCompare(b, 'en'))) {
    const ent = state.world.enterprises[entId];
    if (ent?.earnedPayroll === undefined) continue;
    for (const claim of Object.values(ent.earnedPayroll.claims).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    )) {
      if (claim.actorId !== plaintiffId) continue;
      const unpaid = unpaidEarnedCents(claim);
      if (unpaid > 0) {
        wageClaims.push({
          claimId: claim.id,
          enterpriseId: entId,
          unpaidCents: unpaid,
        });
      }
    }
  }

  const orders: {
    readonly orderId: string;
    readonly commodity: string;
    readonly totalCents: number;
    readonly status: string;
  }[] = [];
  for (const order of Object.values(state.world.residentCommerce?.orders ?? {}).sort((a, b) =>
    a.id.localeCompare(b.id, 'en'),
  )) {
    if (['completed', 'cancelled', 'refunded', 'settled'].includes(order.status)) continue;
    const pBuyer =
      order.buyerId === plaintiffId || plaintiffEntIds.has(order.buyerAccount?.id ?? '');
    const dSeller =
      order.sellerId === respondentId || defendantEntIds.has(order.sellerAccount?.id ?? '');
    const pSeller =
      order.sellerId === plaintiffId || plaintiffEntIds.has(order.sellerAccount?.id ?? '');
    const dBuyer =
      order.buyerId === respondentId || defendantEntIds.has(order.buyerAccount?.id ?? '');
    if ((pBuyer && dSeller) || (pSeller && dBuyer)) {
      orders.push({
        orderId: order.id,
        commodity: order.commodity,
        totalCents: order.total,
        status: order.status,
      });
    }
  }

  return { obligations, agreements, wageClaims, orders };
}

type ResolvedDefendant =
  | {
      readonly ok: true;
      readonly respondentId: string;
      readonly displayName: string;
      readonly enterpriseIds: ReadonlySet<string>;
    }
  | { readonly ok: false; readonly err: AiToolErr };

export function resolveDefendant(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  rawTarget: string,
): ResolvedDefendant {
  const cleaned = rawTarget.trim();
  if (PUBLIC_ALIASES.has(cleaned.toLowerCase()) || PUBLIC_ALIASES.has(cleaned)) {
    return {
      ok: true,
      respondentId: TOWN_PARTY,
      displayName: '镇政府',
      enterpriseIds: new Set(),
    };
  }
  const entMatch = resolveEnterprise(state, cleaned);
  if (entMatch.ok) {
    const ent = state.world.enterprises[entMatch.id];
    const ownerId = ent?.ownerAgentId;
    if (ownerId !== undefined && ownerId !== '' && ownerId !== TOWN_PARTY) {
      return {
        ok: true,
        respondentId: ownerId,
        displayName: `${entMatch.name}（负责人：${residentNameOf(state, ownerId, manifest)}）`,
        enterpriseIds: new Set([entMatch.id]),
      };
    }
    return {
      ok: true,
      respondentId: TOWN_PARTY,
      displayName: `${entMatch.name}（镇属）`,
      enterpriseIds: new Set([entMatch.id]),
    };
  }
  const resMatch = resolveResident(state, cleaned, { manifest });
  if (resMatch.ok) {
    return {
      ok: true,
      respondentId: resMatch.id,
      displayName: resMatch.name,
      enterpriseIds: new Set(),
    };
  }
  if (resMatch.err.error === 'ambiguous-resident') return { ok: false, err: resMatch.err };
  if (entMatch.err.error === 'ambiguous-enterprise') return { ok: false, err: entMatch.err };
  return {
    ok: false,
    err: aiErr(
      'defendant-not-found',
      `找不到被诉对象「${cleaned}」（既不是已知协议/义务编号，也不是本镇居民或企业）。`,
      'against 填对方的姓名、居民 ID、企业名、企业 ID，或约定/义务编号。',
      {
        candidates: [
          ...Object.values(state.world.enterprises)
            .filter((e) => e.status === 'active')
            .slice(0, 4)
            .map((e) => ({ id: e.enterpriseId, name: e.name, kind: 'enterprise' })),
        ],
      },
    ),
  };
}
