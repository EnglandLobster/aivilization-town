/**
 * Judicial dossier view, closed-list remedy normalization, and money-conserving forced enforcement
 * (`justiceCredit/enforcement.ts`).
 *
 * Invariants:
 * - Elected resident judges decide from the closed remedy list; NO LLM judge is ever invoked.
 * - Every cash transfer, inventory seizure, and mortgage foreclosure is balanced
 *   (`ResidentAgreementSettled` or `evaluateMortgageForeclosure`, `moneySupplyDelta === 0`).
 * - Shortfalls after immediate execution remain recorded as `judgment-obligation` debts and are
 *   automatically swept when future income arrives.
 */
import type { Case, Obligation, AgreementEvent } from '@aivilization/agreements';
import { isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import {
  agreementSettlementEvent,
  commoditySatietyRecovery,
  enterprisePartyId,
  parseEnterprisePartyId,
  propertyRegistryOf,
  type AgreementSettlementGoods,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { localLowestCounterPriceCents, outsideAskCents } from '../affordances/sourcing';
import { mergeStepEffects } from '../agreements/settlement';
import {
  evaluateMortgageForeclosure,
  findMortgageLienForLoan,
  MORTGAGE_FORECLOSURE_MISSED_THRESHOLD,
} from '../mortgage/mortgage';
import { applyOpenSocietyEffects } from '../state';
import { dispatchOpenWorldCommand } from '../worldTools';
import { centsToYuan, formatTownTime, residentNameOf } from '../aiNative/selfHeal';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { findCaseEvidenceBetween } from './plainCaseFile';

const citedEnterpriseIdsOf = (kase: Case): ReadonlySet<string> => {
  const out = new Set<string>();
  if (kase.subject.kind === 'wrong') {
    for (const ref of kase.subject.refs) {
      const entId = parseEnterprisePartyId(ref);
      if (entId !== undefined) out.add(entId);
    }
  }
  return out;
};

const citedWageClaimIdsOf = (kase: Case): ReadonlySet<string> => {
  const out = new Set<string>();
  if (kase.subject.kind === 'wrong') {
    for (const ref of kase.subject.refs) {
      if (ref.startsWith('wage:')) out.add(ref.slice('wage:'.length));
    }
  }
  return out;
};

/** Pure objective judge dossier attached to `query(gov).cases`. */
export function buildCaseJudgeDossier(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly kase: Case;
  readonly dayMs: number;
}) {
  const { state, manifest, policies, kase, dayMs } = input;
  const w = state.world;
  const citedEntIds = citedEnterpriseIdsOf(kase);
  const evidence = findCaseEvidenceBetween(state, kase.filerId, kase.respondentId, citedEntIds);

  const respondentAgent = w.agents[kase.respondentId];
  const ownedEnts = Object.values(w.enterprises)
    .filter((e) => e.ownerAgentId === kase.respondentId && e.status !== 'closed')
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((e) => ({
      enterpriseId: e.enterpriseId,
      name: e.name,
      cashYuan: centsToYuan(e.balance),
      inventory: e.inventory,
    }));

  const registry = propertyRegistryOf(w);
  const respondentProps = Object.values(registry.records)
    .filter((p) => p.holderId === kase.respondentId)
    .map((p) => ({
      propertyId: p.propertyId,
      parcelId: p.parcelId,
      rightKind: p.rightKind,
      liens: p.liens.map((l) => ({
        lienId: l.lienId,
        holderId: l.holderId,
        amountYuan: centsToYuan(l.amount),
      })),
    }));

  const delinquentMortgages = Object.values(w.bank?.loans ?? {})
    .filter(
      (l) =>
        l.borrowerAgentId === kase.respondentId &&
        l.status !== 'repaid' &&
        (isUnresolvedDefault(l) || l.missedPayments >= MORTGAGE_FORECLOSURE_MISSED_THRESHOLD),
    )
    .map((l) => {
      const lien = findMortgageLienForLoan(w, l.loanId);
      return {
        loanId: l.loanId,
        propertyId: lien?.propertyId ?? null,
        outstandingYuan: centsToYuan(Math.ceil(outstandingLoanDebt(l))),
        missedPayments: l.missedPayments,
        unresolvedDefault: isUnresolvedDefault(l),
      };
    });

  const judgmentDebts = Object.values(state.agreements?.obligations ?? {})
    .filter(
      (o) => o.source.kind === 'case' && o.source.id === kase.id && o.content.kind === 'money',
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((o) => ({
      obligationId: o.id,
      debtorId: o.debtorId,
      creditorId: o.creditorId,
      amountYuan: o.content.kind === 'money' ? centsToYuan(o.content.amountCents) : 0,
      status: o.status,
      dueAt: formatTownTime(o.dueAt, dayMs),
    }));

  const obligationForEnforce =
    kase.subject.kind === 'obligation'
      ? state.agreements?.obligations[kase.subject.id]
      : evidence.obligations.length === 1
        ? state.agreements?.obligations[evidence.obligations[0]!]
        : undefined;

  return {
    id: kase.id,
    status: kase.status,
    filerId: kase.filerId,
    filerName: residentNameOf(state, kase.filerId, manifest),
    respondentId: kase.respondentId,
    respondentName: residentNameOf(state, kase.respondentId, manifest),
    judgeId: kase.judgeId ?? null,
    subject: kase.subject,
    claim: kase.claim,
    answer: kase.answer ?? null,
    filedAt: formatTownTime(kase.filedAt, dayMs),
    ...(kase.ruling === undefined
      ? {}
      : {
          ruling: {
            text: kase.ruling.text,
            remedies: kase.ruling.remedies,
            ruledAt: formatTownTime(kase.ruling.at, dayMs),
          },
        }),
    evidence: {
      obligations: evidence.obligations,
      agreements: evidence.agreements,
      wageClaims: evidence.wageClaims.map((wc) => ({
        claimId: wc.claimId,
        enterpriseId: wc.enterpriseId,
        unpaidYuan: centsToYuan(wc.unpaidCents),
      })),
      orders: evidence.orders.map((ord) => ({
        orderId: ord.orderId,
        commodity: ord.commodity,
        totalYuan: centsToYuan(ord.totalCents),
        status: ord.status,
      })),
    },
    defendantAssets: {
      cashYuan: centsToYuan(respondentAgent?.balance ?? 0),
      enterprises: ownedEnts,
      properties: respondentProps,
      ...(delinquentMortgages.length === 0 ? {} : { delinquentMortgages }),
    },
    ...(judgmentDebts.length === 0 ? {} : { judgmentDebts }),
    closedRemedies: [
      { kind: 'dismiss' },
      { kind: 'order_pay', from: kase.respondentId, to: kase.filerId, amount: '<金额> 元' },
      ...(obligationForEnforce === undefined
        ? []
        : [{ kind: 'enforce_obligation', obligation: obligationForEnforce.id }]),
      {
        kind: 'judgment-obligation',
        debtor: kase.respondentId,
        creditor: kase.filerId,
        amount: '<金额> 元',
        due: '3 天后',
      },
      { kind: 'fine', from: kase.respondentId, amount: '<金额> 元' },
    ],
    ...(policies.credit === undefined ? {} : { mortgageForeclosureSupported: true }),
  };
}

/**
 * Normalize human-friendly aliases (`order_pay`, `enforce_obligation`) into canonical closed-list
 * remedies accepted by `cases.rule`. Never invents a ruling or adds open-ended remedy kinds.
 */
export function normalizeGovRemedies(input: {
  readonly state: OpenSocietyState;
  readonly caseId?: string;
  readonly remedies?: readonly unknown[];
}): readonly unknown[] | undefined {
  const { state, caseId, remedies } = input;
  if (remedies === undefined) return undefined;
  const kase = caseId === undefined ? undefined : state.agreements?.cases[caseId];
  return remedies.map((raw) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const r = raw as Record<string, unknown>;
    if (r.kind === 'order_pay' || r.kind === 'pay') {
      const from = typeof r.from === 'string' ? r.from : kase?.respondentId;
      const to = typeof r.to === 'string' ? r.to : kase?.filerId;
      const amount =
        typeof r.amount === 'string'
          ? r.amount
          : typeof r.amountYuan === 'number' && Number.isFinite(r.amountYuan)
            ? `${r.amountYuan} 元`
            : typeof r.amount === 'number' && Number.isFinite(r.amount)
              ? `${r.amount} 元`
              : undefined;
      return {
        kind: 'transfer',
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(amount === undefined ? {} : { amount }),
      };
    }
    if (r.kind === 'enforce_obligation' && kase !== undefined) {
      const obId =
        typeof r.obligation === 'string'
          ? r.obligation
          : kase.subject.kind === 'obligation'
            ? kase.subject.id
            : undefined;
      const ob = obId === undefined ? undefined : state.agreements?.obligations[obId];
      if (ob !== undefined && ob.content.kind === 'money') {
        return {
          kind: 'transfer',
          from: ob.debtorId,
          to: ob.creditorId,
          amount: `${centsToYuan(ob.content.amountCents)} 元`,
        };
      }
      if (ob !== undefined && ob.content.kind === 'wages') {
        const claims = Object.values(
          state.world.enterprises[ob.content.enterpriseId]?.earnedPayroll?.claims ?? {},
        ).filter((c) => c.actorId === ob.creditorId);
        const owedCents = claims.reduce((sum, c) => sum + unpaidEarnedCents(c), 0);
        if (owedCents > 0) {
          return {
            kind: 'transfer',
            from: kase.respondentId,
            to: kase.filerId,
            amount: `${centsToYuan(owedCents)} 元`,
          };
        }
      }
    }
    return raw;
  });
}

function nextResidualObligationId(state: OpenSocietyState, baseId: string): string {
  const obligations = state.agreements?.obligations ?? {};
  for (let i = 1; i <= 999; i += 1) {
    const id = `${baseId}r${i}`;
    if (obligations[id] === undefined) return id;
  }
  return `${baseId}r${Date.now()}`;
}

function obligationSettlementEvents(
  running: OpenSocietyState,
  o: Obligation,
  recoveredCents: number,
  remainingCents: number,
  at: number,
): AgreementEvent[] {
  if (recoveredCents <= 0) return [];
  if (remainingCents <= 0) {
    return [
      {
        type: 'ObligationChanged',
        change: 'fulfilled',
        obligation: { ...o, status: 'fulfilled', closedAt: at },
        by: 'auto',
      },
    ];
  }
  const residualId = nextResidualObligationId(running, o.id);
  const residual: Obligation = {
    ...o,
    id: residualId,
    content: { kind: 'money', amountCents: remainingCents },
    status: o.defaultedAt !== undefined ? 'defaulted' : 'open',
    createdAt: at,
  };
  return [
    {
      type: 'ObligationChanged',
      change: 'discharged',
      obligation: { ...o, status: 'discharged', closedAt: at },
      by: 'judge',
    },
    {
      type: 'ObligationChanged',
      change: 'created',
      obligation: residual,
    },
  ];
}

function referenceUnitPriceCents(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
  commodity: string,
): number | undefined {
  const ctx = { state, manifest, policies, actorId };
  const local = localLowestCounterPriceCents(ctx, commodity);
  if (local !== undefined && local > 0) return Math.round(local);
  const outside = outsideAskCents(ctx, commodity);
  if (outside !== undefined && outside > 0) return Math.round(outside);
  return undefined;
}

export type EnforcementReport = {
  readonly caseId: string;
  readonly wageClaimedCents: number;
  readonly enterpriseCashSeizedCents: number;
  readonly personalCashSeizedCents: number;
  readonly inventoryValueSeizedCents: number;
  readonly seizedGoods: readonly AgreementSettlementGoods[];
  readonly totalRecoveredCents: number;
  readonly remainingJudgmentDebtCents: number;
  readonly dishonestRegistered: boolean;
};

/**
 * Execute money-conserving forced enforcement on any unpaid judgment obligations spawned by a
 * freshly ruled court case:
 * 1. Settle cited / matching unpaid `earnedPayroll` claims at debtor's enterprises.
 * 2. Sweep available cash from debtor's owned active enterprises.
 * 3. Seize non-essential sellable commercial/personal inventory by title at reference price
 *    (always preserving at least 1 edible food item on a resident's personal inventory).
 * 4. Record any uncovered shortfall as an open/defaulted residual `judgment-obligation`.
 */
export function buildPostRulingEnforcementEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly caseId: string;
  readonly requestId: string;
  readonly seizeInventory?: boolean;
}): { readonly effects: OpenSocietyEffects; readonly report: EnforcementReport } | undefined {
  const { state, manifest, policies, caseId, requestId } = input;
  const ag = state.agreements;
  const kase = ag?.cases[caseId];
  if (ag === undefined || kase === undefined || kase.status !== 'ruled') return undefined;

  const judgmentObligations = Object.values(ag.obligations)
    .filter(
      (o) =>
        o.source.kind === 'case' &&
        o.source.id === caseId &&
        (o.status === 'open' || o.status === 'defaulted') &&
        o.content.kind === 'money' &&
        o.content.amountCents > 0 &&
        o.dueAt <= state.world.clock.now,
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  if (judgmentObligations.length === 0) return undefined;

  const citedEntIds = citedEnterpriseIdsOf(kase);
  const citedWageIds = citedWageClaimIdsOf(kase);
  const at = state.world.clock.now;

  let running = state;
  let effects: OpenSocietyEffects = {};
  let wageClaimedCents = 0;
  let enterpriseCashSeizedCents = 0;
  let personalCashSeizedCents = 0;
  let inventoryValueSeizedCents = 0;
  const seizedGoods: AgreementSettlementGoods[] = [];
  let totalRemaining = 0;

  for (const o of judgmentObligations) {
    if (o.content.kind !== 'money') continue;
    let remaining = o.content.amountCents;
    let recovered = 0;

    // Step 1: Settle matching unpaid `earnedPayroll` claims if enterprise has cash.
    const debtorEntIds = Object.values(running.world.enterprises)
      .filter((e) => e.ownerAgentId === o.debtorId && e.status !== 'closed')
      .map((e) => e.enterpriseId)
      .sort((a, b) => {
        const aCited = citedEntIds.has(a) ? 0 : 1;
        const bCited = citedEntIds.has(b) ? 0 : 1;
        return aCited - bCited || a.localeCompare(b, 'en');
      });

    for (const entId of debtorEntIds) {
      if (remaining <= 0) break;
      const ent = running.world.enterprises[entId];
      if (ent?.earnedPayroll === undefined || ent.balance <= 0) continue;
      for (const claim of Object.values(ent.earnedPayroll.claims).sort((a, b) =>
        a.id.localeCompare(b.id, 'en'),
      )) {
        if (remaining <= 0) break;
        if (claim.actorId !== o.creditorId) continue;
        if (citedWageIds.size > 0 && !citedWageIds.has(claim.id)) continue;
        const beforeClaimed = unpaidEarnedCents(claim);
        if (beforeClaimed <= 0) continue;
        const events = dispatchOpenWorldCommand({
          state: running,
          manifest,
          policies,
          actorId: o.creditorId,
          requestId: `${requestId}:wage-${claim.id}`,
          commandType: 'AgentClaimWage',
          payload: { id: claim.id, expectedRevision: claim.revision },
        });
        if (events.some((e) => e.type === 'ActionRejected')) continue;
        const step: OpenSocietyEffects = { worldEvents: events };
        const nextState = applyOpenSocietyEffects(running, step);
        const afterClaim = nextState.world.enterprises[entId]?.earnedPayroll?.claims[claim.id];
        const paidNow = Math.max(
          0,
          beforeClaimed - (afterClaim ? unpaidEarnedCents(afterClaim) : 0),
        );
        if (paidNow <= 0) continue;
        effects = mergeStepEffects(effects, step);
        running = nextState;
        const applied = Math.min(remaining, paidNow);
        remaining -= applied;
        recovered += applied;
        wageClaimedCents += paidNow;
      }
    }

    // Step 2: Sweep available cash from debtor's owned active enterprises.
    const cashTransfers: { from: string; to: string; amount: number }[] = [];
    for (const entId of debtorEntIds) {
      if (remaining <= 0) break;
      const ent = running.world.enterprises[entId];
      if (ent === undefined || ent.balance <= 0) continue;
      const take = Math.min(remaining, Math.floor(ent.balance));
      if (take <= 0) continue;
      cashTransfers.push({ from: enterprisePartyId(entId), to: o.creditorId, amount: take });
      remaining -= take;
      recovered += take;
      enterpriseCashSeizedCents += take;
    }

    // Step 3: Sweep any remaining personal cash on debtor (e.g., if cash wasn't swept yet).
    if (remaining > 0) {
      const debtorCash = Math.floor(running.world.agents[o.debtorId]?.balance ?? 0);
      const take = Math.min(remaining, debtorCash);
      if (take > 0) {
        cashTransfers.push({ from: o.debtorId, to: o.creditorId, amount: take });
        remaining -= take;
        recovered += take;
        personalCashSeizedCents += take;
      }
    }

    if (cashTransfers.length > 0) {
      const cashDecided = agreementSettlementEvent({
        projection: running.world,
        ref: o.id,
        reason: 'case',
        transfers: cashTransfers,
        requestId: `${requestId}:enforce-cash-${o.id}`,
        simulationId: manifest.simulationId,
        nextSequence: running.worldSequence + 1,
      });
      if (cashDecided.accepted) {
        const step: OpenSocietyEffects = { worldEvents: [cashDecided.event] };
        effects = mergeStepEffects(effects, step);
        running = applyOpenSocietyEffects(running, step);
      } else {
        // Roll back counters if rejected.
        for (const t of cashTransfers) {
          remaining += t.amount;
          recovered -= t.amount;
          if (parseEnterprisePartyId(t.from) !== undefined) enterpriseCashSeizedCents -= t.amount;
          else personalCashSeizedCents -= t.amount;
        }
      }
    }

    // Step 4: Seize non-essential sellable commercial / personal inventory by title.
    if (remaining > 0 && input.seizeInventory !== false) {
      const goodsBatch: AgreementSettlementGoods[] = [];
      let goodsValue = 0;

      // 4a. Owned enterprises' inventory (cited enterprises first).
      for (const entId of debtorEntIds) {
        if (remaining <= 0) break;
        const ent = running.world.enterprises[entId];
        if (ent === undefined) continue;
        const entries = Object.entries(ent.inventory)
          .filter(([, qty]) => qty > 0)
          .sort(([a], [b]) => a.localeCompare(b, 'en'));
        for (const [commodity, qty] of entries) {
          if (remaining <= 0) break;
          const unitPrice = referenceUnitPriceCents(
            running,
            manifest,
            policies,
            o.debtorId,
            commodity,
          );
          if (unitPrice === undefined || unitPrice <= 0) continue;
          const unitsNeeded = Math.ceil(remaining / unitPrice);
          const takeQty = Math.min(Math.floor(qty), unitsNeeded);
          if (takeQty <= 0) continue;
          const value = Math.min(remaining, takeQty * unitPrice);
          goodsBatch.push({
            from: enterprisePartyId(entId),
            to: o.creditorId,
            commodity,
            quantity: takeQty,
          });
          remaining -= value;
          recovered += value;
          goodsValue += value;
        }
      }

      // 4b. Personal inventory (preserve at least 1 unit of edible food so debtor never starves).
      if (remaining > 0) {
        const agentInv = running.world.agents[o.debtorId]?.inventory ?? {};
        const entries = Object.entries(agentInv)
          .filter(([, qty]) => qty > 0)
          .sort(([a], [b]) => a.localeCompare(b, 'en'));
        let sparedOneMeal = false;
        for (const [commodity, qty] of entries) {
          if (remaining <= 0) break;
          const isFood =
            (commoditySatietyRecovery(
              running.world,
              policies.satietyRecoveryByCommodity,
              commodity,
              policies.useSpace,
            ) ?? 0) > 0;
          const reserve = isFood && !sparedOneMeal ? 1 : 0;
          if (isFood && !sparedOneMeal) sparedOneMeal = true;
          const seizable = Math.floor(qty - reserve);
          if (seizable <= 0) continue;
          const unitPrice = referenceUnitPriceCents(
            running,
            manifest,
            policies,
            o.debtorId,
            commodity,
          );
          if (unitPrice === undefined || unitPrice <= 0) continue;
          const unitsNeeded = Math.ceil(remaining / unitPrice);
          const takeQty = Math.min(seizable, unitsNeeded);
          if (takeQty <= 0) continue;
          const value = Math.min(remaining, takeQty * unitPrice);
          goodsBatch.push({
            from: o.debtorId,
            to: o.creditorId,
            commodity,
            quantity: takeQty,
          });
          remaining -= value;
          recovered += value;
          goodsValue += value;
        }
      }

      if (goodsBatch.length > 0) {
        const goodsDecided = agreementSettlementEvent({
          projection: running.world,
          ref: o.id,
          reason: 'case',
          transfers: [],
          goods: goodsBatch,
          requestId: `${requestId}:enforce-goods-${o.id}`,
          simulationId: manifest.simulationId,
          nextSequence: running.worldSequence + 1,
        });
        if (goodsDecided.accepted) {
          const step: OpenSocietyEffects = { worldEvents: [goodsDecided.event] };
          effects = mergeStepEffects(effects, step);
          running = applyOpenSocietyEffects(running, step);
          inventoryValueSeizedCents += goodsValue;
          seizedGoods.push(...goodsBatch);
        } else {
          remaining += goodsValue;
          recovered -= goodsValue;
        }
      }
    }

    const agEvents = obligationSettlementEvents(running, o, recovered, remaining, at);
    if (agEvents.length > 0) {
      const step: OpenSocietyEffects = { agreementEvents: agEvents };
      effects = mergeStepEffects(effects, step);
      running = applyOpenSocietyEffects(running, step);
    }
    totalRemaining += remaining;
  }

  const totalRecoveredCents =
    wageClaimedCents +
    enterpriseCashSeizedCents +
    personalCashSeizedCents +
    inventoryValueSeizedCents;
  if (Object.keys(effects).length === 0) return undefined;
  return {
    effects,
    report: {
      caseId,
      wageClaimedCents,
      enterpriseCashSeizedCents,
      personalCashSeizedCents,
      inventoryValueSeizedCents,
      seizedGoods,
      totalRecoveredCents,
      remainingJudgmentDebtCents: totalRemaining,
      dishonestRegistered: totalRemaining > 0,
    },
  };
}

/**
 * Cadence partial sweep for overdue `judgment-obligation` debts when debtor earns new cash
 * (personal or owned enterprise) that is positive but less than the full debt.
 */
export function buildPartialJudgmentSweepEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly obligation: Obligation;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { state, manifest, obligation: o, requestId } = input;
  if (o.source.kind !== 'case' || o.content.kind !== 'money') return undefined;
  if (o.status !== 'open' && o.status !== 'defaulted') return undefined;
  const remaining = o.content.amountCents;
  if (remaining <= 0) return undefined;

  const transfers: { from: string; to: string; amount: number }[] = [];
  let left = remaining;
  const debtorCash = Math.floor(state.world.agents[o.debtorId]?.balance ?? 0);
  if (debtorCash > 0) {
    const take = Math.min(left, debtorCash);
    transfers.push({ from: o.debtorId, to: o.creditorId, amount: take });
    left -= take;
  }
  if (left > 0) {
    const ownedEnts = Object.values(state.world.enterprises)
      .filter((e) => e.ownerAgentId === o.debtorId && e.status !== 'closed' && e.balance > 0)
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
    for (const ent of ownedEnts) {
      if (left <= 0) break;
      const take = Math.min(left, Math.floor(ent.balance));
      if (take <= 0) continue;
      transfers.push({ from: enterprisePartyId(ent.enterpriseId), to: o.creditorId, amount: take });
      left -= take;
    }
  }
  if (transfers.length === 0) return undefined;
  const decided = agreementSettlementEvent({
    projection: state.world,
    ref: o.id,
    reason: 'case',
    transfers,
    requestId: `${requestId}:partial-sweep`,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + 1,
  });
  if (!decided.accepted) return undefined;
  const recovered = remaining - left;
  const agEvents = obligationSettlementEvents(state, o, recovered, left, state.world.clock.now);
  return {
    worldEvents: [decided.event],
    agreementEvents: agEvents,
  };
}

/**
 * Judicial foreclosure wrapper delegating directly to `evaluateMortgageForeclosure`
 * (releases bank mortgage lien and transfers collateral to buyer via balanced `handlePropertySale`).
 */
export function executeCourtMortgageForeclosure(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly loanId: string;
  readonly buyerId: string;
  readonly salePriceCents: number;
  readonly requestId: string;
  readonly missedThreshold?: number;
}):
  | { readonly ok: true; readonly events: readonly WorldEvent[] }
  | { readonly ok: false; readonly reason: string } {
  return evaluateMortgageForeclosure({
    state: input.state,
    manifest: input.manifest,
    loanId: input.loanId,
    buyerId: input.buyerId,
    salePriceCents: input.salePriceCents,
    requestId: input.requestId,
    nextSequence: input.state.worldSequence + 1,
    ...(input.missedThreshold === undefined ? {} : { missedThreshold: input.missedThreshold }),
  });
}
