/**
 * Low-barrier plain-language court case filing (`justiceCredit/plainCaseFile.ts`).
 *
 * Solves the 0/19 filing failure from live runs: residents no longer have to remember exact
 * internal agreement IDs (`A12.2`). Given a defendant (resident ID/name or enterprise ID/name)
 * plus a plain-language claim (and optional `amountYuan`), this module automatically searches
 * existing obligations, accepted agreements, unpaid `earnedPayroll` claims, and commerce orders:
 * - Unique open/defaulted obligation hit -> binds directly to that obligation (`ref`).
 * - Otherwise (including general civil tort/dispute with zero prior contract) -> files a standard
 *   civil `wrong` case (`against` + objective `cite` refs + plain-language `claim`).
 *
 * Pure resolution + canonical `cases.file` dispatch; zero changes to tool schemas or domain laws.
 */
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { enterprisePartyId, parseEnterprisePartyId } from '@aivilization/world';
import { digest } from '../journal';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  aiErr,
  centsToYuan,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  type AiCandidate,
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
  if (respondentId !== PUBLIC_CREDITOR) {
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
      const pIn =
        partyMatches(a.proposerId, plaintiffId, plaintiffEntIds) ||
        partyMatches(a.counterpartyId, plaintiffId, plaintiffEntIds);
      const dIn =
        partyMatches(a.proposerId, respondentId, defendantEntIds) ||
        partyMatches(a.counterpartyId, respondentId, defendantEntIds);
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
      respondentId: PUBLIC_CREDITOR,
      displayName: '镇政府',
      enterpriseIds: new Set(),
    };
  }
  const entMatch = resolveEnterprise(state, cleaned);
  if (entMatch.ok) {
    const ent = state.world.enterprises[entMatch.id];
    const ownerId = ent?.ownerAgentId;
    if (ownerId !== undefined && ownerId !== '' && ownerId !== PUBLIC_CREDITOR) {
      return {
        ok: true,
        respondentId: ownerId,
        displayName: `${entMatch.name}（负责人：${residentNameOf(state, ownerId, manifest)}）`,
        enterpriseIds: new Set([entMatch.id]),
      };
    }
    return {
      ok: true,
      respondentId: PUBLIC_CREDITOR,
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
      '请传被告姓名/居民 ID、企业名/ID，或协议/义务编号，例如 court_case(action="file_case", target_id="<被告姓名或ID>", amount_yuan=500, text="拖欠工钱/违约赔偿事由")。',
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

/** Try inferring a unique defendant from the plain-language claim text when `target` is omitted. */
function inferDefendantFromClaimText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  claim: string,
): ResolvedDefendant | undefined {
  const matches: {
    readonly score: number;
    readonly respondentId: string;
    readonly displayName: string;
    readonly enterpriseIds: ReadonlySet<string>;
    readonly candidate: AiCandidate;
  }[] = [];
  for (const ent of Object.values(state.world.enterprises)) {
    if (ent.status === 'closed' || ent.name.trim().length < 2) continue;
    if (claim.includes(ent.name)) {
      const ownerId =
        ent.ownerAgentId !== undefined &&
        ent.ownerAgentId !== '' &&
        ent.ownerAgentId !== PUBLIC_CREDITOR
          ? ent.ownerAgentId
          : PUBLIC_CREDITOR;
      if (ownerId === actorId) continue;
      matches.push({
        score: ent.name.length,
        respondentId: ownerId,
        displayName: ent.name,
        enterpriseIds: new Set([ent.enterpriseId]),
        candidate: { id: ent.enterpriseId, name: ent.name, kind: 'enterprise' },
      });
    }
  }
  for (const agent of Object.values(state.world.agents)) {
    if (agent.agentId === actorId) continue;
    const name = residentNameOf(state, agent.agentId, manifest);
    if (name.trim().length < 2) continue;
    if (claim.includes(name) || claim.includes(agent.agentId)) {
      matches.push({
        score: name.length,
        respondentId: agent.agentId,
        displayName: name,
        enterpriseIds: new Set(),
        candidate: { id: agent.agentId, name, kind: 'resident' },
      });
    }
  }
  if (matches.length === 0) return undefined;
  const uniqueRespondents = new Map<string, (typeof matches)[number]>();
  for (const m of matches.sort((a, b) => b.score - a.score)) {
    if (!uniqueRespondents.has(m.respondentId)) uniqueRespondents.set(m.respondentId, m);
  }
  if (uniqueRespondents.size === 1) {
    const only = [...uniqueRespondents.values()][0]!;
    return {
      ok: true,
      respondentId: only.respondentId,
      displayName: only.displayName,
      enterpriseIds: only.enterpriseIds,
    };
  }
  return {
    ok: false,
    err: aiErr(
      'ambiguous-defendant',
      '诉状中提到了多个可能的被告对象，请用 target 明确指定被告。',
      '例如 court_case(action="file_case", target_id="<被告ID>", amount_yuan=500, text="...")。',
      { candidates: [...uniqueRespondents.values()].map((m) => m.candidate) },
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
  readonly target?: string;
  readonly amountYuan?: number;
  readonly text?: string;
  readonly call: AiNativeCallFn;
}): AiToolResult {
  const { state, manifest, actorId, target, amountYuan, text, call } = input;
  const rawClaim = text?.trim() ?? '';
  if (rawClaim === '') {
    return aiErr(
      'claim-required',
      '立案必须填写案由陈述 text（说明发生了什么、诉求是什么）。',
      '例如 court_case(action="file_case", target_id="<被告姓名或企业名>", amount_yuan=500, text="拖欠工钱/违约赔偿事由")。',
    );
  }

  // 1. Exact existing agreement or obligation ID -> pass through unchanged.
  const ag = state.agreements;
  if (
    target !== undefined &&
    ag !== undefined &&
    (ag.obligations[target] !== undefined || ag.agreements[target] !== undefined)
  ) {
    const enriched = enrichClaimWithAmount(rawClaim, amountYuan, []);
    return wrapResult(
      'gov',
      call('cases.file', { ref: target, claim: enriched }),
      `已按凭证 ${target} 立案`,
    );
  }

  // 2. Resolve defendant from `target` (or unambiguous mention in `text` when `target` omitted).
  const defendant =
    target !== undefined
      ? resolveDefendant(state, manifest, target)
      : inferDefendantFromClaimText(state, manifest, actorId, rawClaim);
  if (defendant === undefined) {
    return aiErr(
      'defendant-required',
      '起诉立案请指定被告 target（居民 ID/姓名、企业 ID/名称，或协议/义务编号）。',
      '例如 court_case(action="file_case", target_id="<被告姓名或企业名>", amount_yuan=500, text="拖欠工钱/违约赔偿事由")。',
    );
  }
  if (!defendant.ok) return defendant.err;
  if (defendant.respondentId === actorId) {
    return aiErr(
      'case-against-yourself',
      '不能起诉自己（或自己名下的企业）。',
      '请核对被诉对象 target 是否为对方居民或企业。',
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
  // bind directly to that obligation for exact contract enforcement.
  if (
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
      return {
        ok: true,
        tool: 'gov',
        data,
        effects: [`已自动绑定未结义务 ${ref} 并立案（被告：${defendant.displayName}）`],
      };
    }
    return wrapResult('gov', res);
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
  if (!res.ok) return wrapResult('gov', res);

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
  return {
    ok: true,
    tool: 'gov',
    data,
    effects: [`已受理民事诉讼立案，被告：${defendant.displayName}${boundSummary}`],
  };
}
