/**
 * Files a case from plain words: who is sued and what happened. The town looks up what stands
 * between the two (open obligations, agreements, unpaid wages, orders) and cites it. One open
 * obligation and nothing else: the case is about that obligation, so a ruling can enforce it.
 */
import { bondsBetween } from '../agreements/bonds';
import { agreementParties } from '@aivilization/agreements';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { enterprisePartyId, parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import { digest } from '../journal';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  aiErr,
  aiOk,
  centsToYuan,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  type AiToolErr,
  type AiToolResult,
} from '../aiNative/selfHeal';
import type { AiNativeCallFn } from '../aiNative/executors/shared';
import { wrapResult } from '../aiNative/executors/shared';

const MAX_CLAIM_LEN = 1000;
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

function resolveDefendant(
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

function enrichClaimWithAmount(
  claim: string,
  amountYuan: number | undefined,
  wageClaims: MatchedCaseEvidence['wageClaims'],
): string {
  const base = claim.trim();
  const suffixParts: string[] = [];
  if (amountYuan !== undefined && Number.isFinite(amountYuan) && amountYuan > 0) {
    const alreadyMentionsAmount =
      base.includes(`${amountYuan}元`) || base.includes(`${amountYuan} 元`);
    if (!alreadyMentionsAmount) suffixParts.push(`诉求金额：${amountYuan} 元`);
  }
  if (wageClaims.length > 0) {
    const unpaidTotal = wageClaims.reduce((sum, w) => sum + w.unpaidCents, 0);
    suffixParts.push(
      `关联未结欠薪：${centsToYuan(unpaidTotal)} 元（${wageClaims.map((w) => w.claimId).join('、')}）`,
    );
  }
  if (suffixParts.length === 0) return base.slice(0, MAX_CLAIM_LEN);
  const suffix = `（${suffixParts.join('；')}）`;
  const maxBase = Math.max(0, MAX_CLAIM_LEN - suffix.length);
  return `${base.slice(0, maxBase)}${suffix}`;
}

/**
 * Execute low-barrier plain-language `gov.case_file` while delegating actual state mutation
 * to the canonical `cases.file` command.
 */
export function executePlainCaseFile(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly against: string;
  readonly amountYuan?: number;
  readonly text: string;
  readonly call: AiNativeCallFn;
}): AiToolResult {
  const { state, manifest, actorId, against, amountYuan, call } = input;
  const rawClaim = input.text;

  // 1. Exact existing agreement or obligation ID -> pass through unchanged.
  const ag = state.agreements;
  if (
    ag !== undefined &&
    (ag.obligations[against] !== undefined || ag.agreements[against] !== undefined)
  ) {
    const enriched = enrichClaimWithAmount(rawClaim, amountYuan, []);
    return wrapResult(
      call('cases.file', { ref: against, claim: enriched }),
      `已按凭证 ${against} 立案`,
    );
  }

  // 2. Who is sued.
  const defendant = resolveDefendant(state, manifest, against);
  if (!defendant.ok) return defendant.err;
  if (defendant.respondentId === actorId) {
    return aiErr(
      'case-against-yourself',
      '不能起诉自己（或自己名下的企业）。',
      '核对一下 against 填的是不是对方。',
    );
  }

  // 3. Auto-match existing obligations, agreements, unpaid wage claims, and commerce orders.
  const evidence = findCaseEvidenceBetween(
    state,
    actorId,
    defendant.respondentId,
    defendant.enterpriseIds,
  );
  const enrichedClaim = enrichClaimWithAmount(rawClaim, amountYuan, evidence.wageClaims);

  // If a single open/defaulted obligation matches and there are no competing wage/order claims,
  // bind directly to that obligation for exact contract enforcement. Not between a couple or partners
  // in a firm: a suit that names no debt may be about what else binds them.
  if (
    bondsBetween(state, actorId, defendant.respondentId).length === 0 &&
    evidence.obligations.length === 1 &&
    evidence.wageClaims.length === 0 &&
    evidence.orders.length === 0
  ) {
    const ref = evidence.obligations[0]!;
    const res = call('cases.file', { ref, claim: enrichedClaim });
    if (res.ok) {
      const data =
        res.data !== null && typeof res.data === 'object'
          ? {
              ...(res.data as Record<string, unknown>),
              boundRef: ref,
              mode: 'auto-bound-obligation',
            }
          : res.data;
      return aiOk(data, [`已自动绑定未结义务 ${ref} 并立案（被告：${defendant.displayName}）`]);
    }
    return wrapResult(res);
  }

  // 4. General civil / multi-evidence / wage-claim lawsuit via standard `wrong` subject.
  const cite: string[] = [];
  for (const entId of [...defendant.enterpriseIds].sort((a, b) => a.localeCompare(b, 'en'))) {
    cite.push(enterprisePartyId(entId));
  }
  for (const wc of evidence.wageClaims) cite.push(`wage:${wc.claimId}`);
  for (const obId of evidence.obligations) cite.push(obId);
  for (const agId of evidence.agreements) cite.push(agId);
  for (const ord of evidence.orders) cite.push(`order:${ord.orderId}`);
  if (cite.length === 0) {
    const slug = digest([actorId, defendant.respondentId, rawClaim]).slice(0, 10);
    cite.push(`civil:${slug}`);
  }
  const boundedCite = cite.slice(0, 20);
  const res = call('cases.file', {
    against: defendant.respondentId,
    cite: boundedCite,
    claim: enrichedClaim,
  });
  if (!res.ok) return wrapResult(res);

  const boundSummary =
    evidence.wageClaims.length > 0
      ? `（自动关联 ${evidence.wageClaims.length} 笔未结欠薪凭证）`
      : evidence.obligations.length > 0 ||
          evidence.agreements.length > 0 ||
          evidence.orders.length > 0
        ? `（自动关联 ${evidence.obligations.length + evidence.agreements.length + evidence.orders.length} 项既有账本/协议记录）`
        : '（一般民事诉讼立案，无需既有协议号）';
  const data =
    res.data !== null && typeof res.data === 'object'
      ? {
          ...(res.data as Record<string, unknown>),
          mode: 'plain-civil-filing',
          respondentId: defendant.respondentId,
          respondentName: defendant.displayName,
          citedRefs: boundedCite,
          ...(amountYuan === undefined ? {} : { requestedAmountYuan: amountYuan }),
        }
      : res.data;
  return aiOk(data, [`已受理民事诉讼立案，被告：${defendant.displayName}${boundSummary}`]);
}
