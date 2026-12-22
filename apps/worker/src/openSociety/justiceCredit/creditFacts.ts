/**
 * Objective, fact-only credit history and judgment-debt registry (`justiceCredit/creditFacts.ts`).
 *
 * Hard invariant: NO synthetic credit score, NO letter grade, NO subjective weighting.
 * Only verifiable event-backed fact counts and exact monetary balances (cents & Yuan).
 */
import { isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { parseEnterprisePartyId, readW4BankingState } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { aiErr, centsToYuan, residentNameOf, type AiToolErr } from '../aiNative/selfHeal';

export type ActorCreditFacts = {
  readonly actorId: string;
  readonly onTimeFulfilledCount: number;
  readonly defaultedCount: number;
  readonly courtLostCount: number;
  readonly unpaidJudgmentDebtCents: number;
  readonly unpaidJudgmentDebtYuan: number;
  readonly unpaidJudgmentObligationIds: readonly string[];
  readonly unpaidJudgmentCaseIds: readonly string[];
  readonly openObligationDebtCents: number;
  readonly openObligationDebtYuan: number;
  readonly bankLoanDebtCents: number;
  readonly bankLoanDebtYuan: number;
  readonly totalOutstandingDebtCents: number;
  readonly totalOutstandingDebtYuan: number;
  readonly hasDishonestRecord: boolean;
};

export type PublicDishonestEntry = {
  readonly actorId: string;
  readonly name: string;
  readonly courtLostCount: number;
  readonly defaultedCount: number;
  readonly unpaidJudgmentDebtYuan: number;
  readonly unpaidJudgmentCaseIds: readonly string[];
  readonly unpaidJudgmentObligationIds: readonly string[];
};

const ownedEnterpriseIdsOf = (state: OpenSocietyState, actorId: string): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const ent of Object.values(state.world.enterprises)) {
    if (ent.ownerAgentId === actorId) out.add(ent.enterpriseId);
  }
  return out;
};

const debtorMatchesActor = (
  debtorId: string,
  actorId: string,
  ownedEnterpriseIds: ReadonlySet<string>,
): boolean => {
  if (debtorId === actorId) return true;
  const entId = parseEnterprisePartyId(debtorId);
  return entId !== undefined && ownedEnterpriseIds.has(entId);
};

/**
 * Pure objective credit record projection for one actor.
 * Counts only verifiable historical facts and current unpaid liabilities; never computes a score.
 */
export function computeActorCreditFacts(
  state: OpenSocietyState,
  actorId: string,
): ActorCreditFacts {
  const ownedEnts = ownedEnterpriseIdsOf(state, actorId);
  const bank = state.world.bank;
  const history = bank?.creditHistoryByAgent[actorId];

  const bankRepaidCount = history?.repaidCount ?? 0;
  const historyDefaulted = history?.defaultedCount ?? 0;
  const activeOrDefaultedTownLoans = Object.values(bank?.loans ?? {}).filter(
    (loan) => loan.borrowerAgentId === actorId && loan.status !== 'repaid',
  );
  const unresolvedBankDefaults = activeOrDefaultedTownLoans.filter((loan) =>
    isUnresolvedDefault(loan),
  ).length;
  const bankDefaultedCount = Math.max(historyDefaulted, unresolvedBankDefaults);
  const townLoanDebtCents = activeOrDefaultedTownLoans.reduce(
    (sum, loan) => sum + Math.ceil(outstandingLoanDebt(loan)),
    0,
  );

  let commercialLoanDebtCents = 0;
  const w4 = readW4BankingState(state.world);
  if (w4 !== undefined) {
    for (const commBank of Object.values(w4.banks)) {
      for (const loan of Object.values(commBank.ledger.loans)) {
        if (loan.borrowerId === actorId && loan.outstandingCents > 0) {
          commercialLoanDebtCents += loan.outstandingCents;
        }
      }
    }
  }
  const bankLoanDebtCents = townLoanDebtCents + commercialLoanDebtCents;

  let agreementOnTimeCount = 0;
  let agreementDefaultedCount = 0;
  let openObligationDebtCents = 0;
  let unpaidJudgmentDebtCents = 0;
  const unpaidJudgmentObligationIds: string[] = [];
  const unpaidJudgmentCaseIdSet = new Set<string>();

  const ag = state.agreements;
  if (ag !== undefined) {
    const obligations = Object.values(ag.obligations).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    );
    for (const o of obligations) {
      if (!debtorMatchesActor(o.debtorId, actorId, ownedEnts)) continue;
      if (o.status === 'fulfilled' && o.defaultedAt === undefined) {
        agreementOnTimeCount += 1;
      }
      if (o.defaultedAt !== undefined || o.status === 'defaulted') {
        agreementDefaultedCount += 1;
      }
      if (
        (o.status === 'open' || o.status === 'defaulted') &&
        o.content.kind === 'money' &&
        o.content.amountCents > 0
      ) {
        openObligationDebtCents += o.content.amountCents;
        // Ordered to pay by a day that has not come is not yet failing to pay.
        if (o.source.kind === 'case' && o.dueAt <= state.world.clock.now) {
          unpaidJudgmentDebtCents += o.content.amountCents;
          unpaidJudgmentObligationIds.push(o.id);
          unpaidJudgmentCaseIdSet.add(o.source.id);
        }
      }
    }
  }

  let courtLostCount = 0;
  if (ag !== undefined) {
    for (const kase of Object.values(ag.cases)) {
      if (kase.status !== 'ruled' || kase.ruling === undefined) continue;
      const lost = kase.ruling.remedies.some((remedy) => {
        if (remedy.kind === 'transfer' || remedy.kind === 'fine') {
          return debtorMatchesActor(remedy.from, actorId, ownedEnts);
        }
        if (remedy.kind === 'judgment-obligation') {
          return debtorMatchesActor(remedy.debtorId, actorId, ownedEnts);
        }
        return false;
      });
      if (lost) courtLostCount += 1;
    }
  }

  const totalOutstandingDebtCents = openObligationDebtCents + bankLoanDebtCents;
  return {
    actorId,
    onTimeFulfilledCount: bankRepaidCount + agreementOnTimeCount,
    defaultedCount: bankDefaultedCount + agreementDefaultedCount,
    courtLostCount,
    unpaidJudgmentDebtCents,
    unpaidJudgmentDebtYuan: centsToYuan(unpaidJudgmentDebtCents),
    unpaidJudgmentObligationIds,
    unpaidJudgmentCaseIds: [...unpaidJudgmentCaseIdSet].sort((a, b) => a.localeCompare(b, 'en')),
    openObligationDebtCents,
    openObligationDebtYuan: centsToYuan(openObligationDebtCents),
    bankLoanDebtCents,
    bankLoanDebtYuan: centsToYuan(bankLoanDebtCents),
    totalOutstandingDebtCents,
    totalOutstandingDebtYuan: centsToYuan(totalOutstandingDebtCents),
    hasDishonestRecord: unpaidJudgmentDebtCents > 0,
  };
}

/** Public registry of actors with unpaid ruled judgment debts (pure facts, sorted descending). */
export function buildPublicDishonestRegistry(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): PublicDishonestEntry[] {
  const ag = state.agreements;
  if (ag === undefined) return [];
  const candidateIds = new Set<string>();
  for (const o of Object.values(ag.obligations)) {
    if (
      (o.status === 'open' || o.status === 'defaulted') &&
      o.source.kind === 'case' &&
      o.content.kind === 'money' &&
      o.content.amountCents > 0
    ) {
      const entId = parseEnterprisePartyId(o.debtorId);
      if (entId !== undefined) {
        const ownerId = state.world.enterprises[entId]?.ownerAgentId;
        if (ownerId !== undefined) candidateIds.add(ownerId);
      } else if (state.world.agents[o.debtorId] !== undefined) {
        candidateIds.add(o.debtorId);
      }
    }
  }
  const entries: PublicDishonestEntry[] = [];
  for (const actorId of candidateIds) {
    const facts = computeActorCreditFacts(state, actorId);
    if (!facts.hasDishonestRecord) continue;
    entries.push({
      actorId,
      name: residentNameOf(state, actorId, manifest),
      courtLostCount: facts.courtLostCount,
      defaultedCount: facts.defaultedCount,
      unpaidJudgmentDebtYuan: facts.unpaidJudgmentDebtYuan,
      unpaidJudgmentCaseIds: facts.unpaidJudgmentCaseIds,
      unpaidJudgmentObligationIds: facts.unpaidJudgmentObligationIds,
    });
  }
  return entries.sort(
    (a, b) =>
      b.unpaidJudgmentDebtYuan - a.unpaidJudgmentDebtYuan ||
      a.actorId.localeCompare(b.actorId, 'en'),
  );
}

/**
 * Block new unsecured town-bank loans when the borrower has unpaid court judgment debt.
 * Secured loans (`mortgage:<ref>`) remain available under full collateral & LTV checks.
 */
export function buildCreditRefusalForUnsecuredLoan(
  state: OpenSocietyState,
  actorId: string,
): AiToolErr | undefined {
  const facts = computeActorCreditFacts(state, actorId);
  if (!facts.hasDishonestRecord) return undefined;
  const caseList = facts.unpaidJudgmentCaseIds.join('、') || '相关法院判决';
  const oblList = facts.unpaidJudgmentObligationIds.join('、');
  return aiErr(
    'dishonest-judgment-debt-block',
    `你存在未清偿的法院败诉欠款 ${facts.unpaidJudgmentDebtYuan} 元（案号：${caseList}${oblList === '' ? '' : `，待执行义务：${oblList}`}），暂不能申请无抵押新贷款。`,
    `请先清偿上述失信判决欠款（例如 transfer_pay 或 respond_agreement 履行），或提供足额房产抵押申请按揭贷款：bank_account(action="borrow", amount_yuan=30000, collateral_id="<房产或地块ID>")。`,
    { current: facts },
  );
}
