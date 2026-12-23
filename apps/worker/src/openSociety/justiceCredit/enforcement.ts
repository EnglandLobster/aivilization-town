/**
 * Judicial dossier view, closed-list remedy normalization, and money-conserving forced enforcement
 * (`justiceCredit/enforcement.ts`).
 *
 * Invariants:
 * - Elected resident judges decide from the closed remedy list; NO LLM judge is ever invoked.
 * - Every cash transfer, inventory seizure, and mortgage foreclosure is balanced
 *   (`ResidentAgreementSettled` or `evaluateMortgageForeclosure`, `moneySupplyDelta === 0`).
 * - Wages come first, then everybody whose debt is due, by its size (`takeForDebts`). What is not
 *   covered stays owed under the same number and is taken from what comes in later.
 */
import { type RefusalReason } from '@aivilization/sim-core';
import type { Case, Obligation, AgreementEvent } from '@aivilization/agreements';
import { isUnresolvedDefault, outstandingLoanDebt } from '@aivilization/credit';
import { heldBySeveral, unpaidEarnedCents } from '@aivilization/enterprise';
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
import { localLowestCounterPriceCents, outsideAskCents } from '../aiNative/sourcing';
import { mergeStepEffects } from '../agreements/settlement';
import {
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

const settled = (o: Obligation, paidCents: number, at: number): AgreementEvent => {
  const leftCents = (o.content.kind === 'money' ? o.content.amountCents : 0) - paidCents;
  return leftCents <= 0
    ? {
        type: 'ObligationChanged',
        change: 'fulfilled',
        obligation: { ...o, status: 'fulfilled', closedAt: at },
        by: 'auto',
      }
    : {
        type: 'ObligationChanged',
        change: 'reduced',
        obligation: { ...o, content: { kind: 'money', amountCents: leftCents } },
      };
};

type Account = { readonly kind: 'firm' | 'person'; readonly id: string };
/** One debt that has fallen due, and what it has got so far. */
type Claim = {
  readonly debt: Obligation;
  /** The firms its judgment names. */
  readonly named: ReadonlySet<string>;
  left: number;
  wages: number;
  firmCash: number;
  ownCash: number;
  goodsValue: number;
  readonly cash: { from: string; to: string; amount: number }[];
  readonly goods: AgreementSettlementGoods[];
};

const partyOf = ({ kind, id }: Account): string => (kind === 'firm' ? enterprisePartyId(id) : id);

/**
 * Whether a debt can be taken from an account: a person's own, their firms', and a firm's for its
 * own debts. A firm others hold too answers for what its judgment names it for, not for what one of
 * them owes.
 */
function reaches(world: OpenSocietyState['world'], claim: Claim, account: Account): boolean {
  const { debtorId } = claim.debt;
  if (debtorId === partyOf(account)) return true;
  if (account.kind === 'person') return false;
  const firm = world.enterprises[account.id];
  return (
    firm !== undefined &&
    firm.ownerAgentId === debtorId &&
    (!heldBySeveral(firm) || claim.named.has(account.id))
  );
}

/** Every debt in money that is due and secured by nothing: a pledge answers for its own debt. */
function dueClaims(state: OpenSocietyState): Claim[] {
  const { agreements: book, world } = state;
  const secured = new Set(
    (book?.openSecurities ?? []).flatMap((id) => book?.securities?.[id]?.secures ?? []),
  );
  return Object.values(book?.obligations ?? {})
    .filter(
      (o) =>
        (o.status === 'open' || o.status === 'defaulted') &&
        o.content.kind === 'money' &&
        o.content.amountCents > 0 &&
        o.dueAt <= world.clock.now &&
        !secured.has(o.id),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((debt) => {
      const kase = debt.source.kind === 'case' ? book?.cases[debt.source.id] : undefined;
      return {
        debt,
        named: kase === undefined ? new Set<string>() : citedEnterpriseIdsOf(kase),
        left: debt.content.kind === 'money' ? debt.content.amountCents : 0,
        wages: 0,
        firmCash: 0,
        ownCash: 0,
        goodsValue: 0,
        cash: [],
        goods: [],
      };
    });
}

/** `amount` among debts by their size, to the cent; nobody gets more than they are owed. */
function sharesOf(claims: readonly Claim[], amount: number): readonly number[] {
  const total = claims.reduce((sum, one) => sum + one.left, 0);
  if (amount >= total) return claims.map((one) => one.left);
  const shares = claims.map((one) => Math.floor((amount * one.left) / total));
  let over = Math.floor(amount) - shares.reduce((sum, one) => sum + one, 0);
  return shares.map((share, at) =>
    over > 0 && share < claims[at]!.left ? (over--, share + 1) : share,
  );
}

/**
 * Takes what these debtors have for what they owe. A firm's people are paid first; what is left goes
 * to everybody whose debt is due, in proportion to it, whoever sued and whoever was heard first.
 * Goods, when they are taken too, go only to those a court has ruled for.
 */
function takeForDebts(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
  readonly debtorIds: ReadonlySet<string>;
  readonly withGoods: boolean;
}): { readonly effects: OpenSocietyEffects; readonly claims: readonly Claim[] } {
  const { manifest, policies, requestId } = input;
  const at = input.state.world.clock.now;
  let running = input.state;
  let effects: OpenSocietyEffects = {};
  const step = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  const claims = dueClaims(running);
  const { world } = running;
  const ours = claims.filter((one) => input.debtorIds.has(one.debt.debtorId));
  const accounts: Account[] = [
    ...Object.keys(world.enterprises)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .map((id): Account => ({ kind: 'firm', id }))
      .filter(
        (account) =>
          world.enterprises[account.id]!.status !== 'closed' &&
          ours.some((one) => reaches(world, one, account)),
      ),
    ...[...input.debtorIds]
      .filter((id) => world.agents[id] !== undefined)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .map((id): Account => ({ kind: 'person', id })),
  ];
  const owedFrom = (account: Account) =>
    claims.filter((one) => one.left > 0 && reaches(world, one, account));

  for (const { kind, id: firmId } of accounts) {
    if (kind !== 'firm') continue;
    const wages = Object.values(world.enterprises[firmId]!.earnedPayroll?.claims ?? {})
      .filter((wage) => unpaidEarnedCents(wage) > 0)
      .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id, 'en'));
    for (const wage of wages) {
      if (!(running.world.enterprises[firmId]!.balance >= 1)) break;
      const events = dispatchOpenWorldCommand({
        state: running,
        manifest,
        policies,
        actorId: String(wage.actorId),
        requestId: `${requestId}:wage-${wage.id}`,
        commandType: 'AgentClaimWage',
        payload: { id: wage.id, expectedRevision: wage.revision },
      });
      if (events.some((event) => event.type === 'ActionRejected')) continue;
      step({ worldEvents: events });
      const after = running.world.enterprises[firmId]!.earnedPayroll!.claims[wage.id];
      let paid = unpaidEarnedCents(wage) - (after === undefined ? 0 : unpaidEarnedCents(after));
      // Who sued for these wages has them now, and is not owed them twice.
      for (const one of claims) {
        if (one.debt.creditorId !== wage.actorId || !one.named.has(firmId)) continue;
        const met = Math.min(paid, one.left);
        one.left -= met;
        one.wages += met;
        paid -= met;
      }
    }
  }

  for (const account of accounts) {
    const held =
      account.kind === 'firm'
        ? running.world.enterprises[account.id]!.balance
        : running.world.agents[account.id]!.balance;
    const owed = owedFrom(account);
    const shares = sharesOf(owed, Math.max(0, Math.floor(held)));
    for (const [index, one] of owed.entries()) {
      const amount = shares[index]!;
      if (amount <= 0) continue;
      one.cash.push({ from: partyOf(account), to: one.debt.creditorId, amount });
      one.left -= amount;
      if (account.kind === 'firm') one.firmCash += amount;
      else one.ownCash += amount;
    }
  }

  if (input.withGoods)
    for (const account of accounts) {
      const owed = owedFrom(account);
      const stock = seizable(running, manifest, policies, account);
      const worth = stock.reduce((sum, { quantity, price }) => sum + quantity * price, 0);
      const shares = sharesOf(owed, worth);
      const open = owed.flatMap((claim, index) =>
        claim.debt.source.kind === 'case' ? [{ claim, need: shares[index]! }] : [],
      );
      for (const { commodity, quantity, price } of stock) {
        let units = quantity;
        while (units > 0) {
          const next = open.reduce<(typeof open)[number] | undefined>(
            (most, one) => (one.need > (most?.need ?? 0) ? one : most),
            undefined,
          );
          if (next === undefined) break;
          const take = Math.min(units, Math.max(1, Math.floor(next.need / price)));
          const value = Math.min(next.claim.left, take * price);
          next.claim.goods.push({
            from: partyOf(account),
            to: next.claim.debt.creditorId,
            commodity,
            quantity: take,
          });
          next.claim.left -= value;
          next.claim.goodsValue += value;
          next.need -= value;
          units -= take;
        }
      }
    }

  for (const one of claims) {
    const { debt, cash, goods } = one;
    const owedCents = debt.content.kind === 'money' ? debt.content.amountCents : 0;
    if (one.left === owedCents) continue;
    if (cash.length > 0 || goods.length > 0) {
      const decided = agreementSettlementEvent({
        projection: running.world,
        ref: debt.id,
        reason: 'case',
        transfers: cash,
        ...(goods.length === 0 ? {} : { goods }),
        requestId: `${requestId}:taken-${debt.id}`,
        simulationId: manifest.simulationId,
        nextSequence: running.worldSequence + 1,
      });
      if (!decided.accepted) {
        // Whoever cannot be paid now is owed as before; the money stays where it is.
        one.left += one.firmCash + one.ownCash + one.goodsValue;
        one.firmCash = one.ownCash = one.goodsValue = 0;
        goods.length = 0;
        if (one.left === owedCents) continue;
      } else step({ worldEvents: [decided.event] });
    }
    step({ agreementEvents: [settled(debt, owedCents - one.left, at)] });
  }
  return { effects, claims };
}

/** What can be taken in kind from an account; a person keeps one unit of something to eat. */
function seizable(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  account: Account,
): readonly { readonly commodity: string; readonly quantity: number; readonly price: number }[] {
  const firm = account.kind === 'firm' ? state.world.enterprises[account.id] : undefined;
  const holderId = firm === undefined ? account.id : String(firm.ownerAgentId);
  const inventory = firm?.inventory ?? state.world.agents[account.id]?.inventory ?? {};
  let mealKept = firm !== undefined;
  return Object.entries(inventory)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .flatMap(([commodity, held]) => {
      const isFood =
        (commoditySatietyRecovery(
          state.world,
          policies.satietyRecoveryByCommodity,
          commodity,
          policies.useSpace,
        ) ?? 0) > 0;
      const kept = isFood && !mealKept ? 1 : 0;
      if (kept > 0) mealKept = true;
      const quantity = Math.floor(held - kept);
      const price = referenceUnitPriceCents(state, manifest, policies, holderId, commodity);
      return quantity > 0 && price !== undefined && price > 0
        ? [{ commodity, quantity, price }]
        : [];
    });
}

/** Carries out a ruling at once, on what whoever owes under it has; the rest stays owed. */
export function buildPostRulingEnforcementEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly caseId: string;
  readonly requestId: string;
}): { readonly effects: OpenSocietyEffects; readonly report: EnforcementReport } | undefined {
  const { state, caseId } = input;
  if (state.agreements?.cases[caseId]?.status !== 'ruled') return undefined;
  const ofCase = (one: Claim) => one.debt.source.kind === 'case' && one.debt.source.id === caseId;
  const debtorIds = new Set(
    dueClaims(state)
      .filter(ofCase)
      .map((one) => one.debt.debtorId),
  );
  if (debtorIds.size === 0) return undefined;
  const { effects, claims } = takeForDebts({ ...input, debtorIds, withGoods: true });
  if (Object.keys(effects).length === 0) return undefined;
  const mine = claims.filter(ofCase);
  const sum = (of: (one: Claim) => number) => mine.reduce((all, one) => all + of(one), 0);
  const left = sum((one) => one.left);
  return {
    effects,
    report: {
      caseId,
      wageClaimedCents: sum((one) => one.wages),
      enterpriseCashSeizedCents: sum((one) => one.firmCash),
      personalCashSeizedCents: sum((one) => one.ownCash),
      inventoryValueSeizedCents: sum((one) => one.goodsValue),
      seizedGoods: mine.flatMap((one) => one.goods),
      totalRecoveredCents: sum((one) => one.wages + one.firmCash + one.ownCash + one.goodsValue),
      remainingJudgmentDebtCents: left,
      dishonestRegistered: left > 0,
    },
  };
}

/** What a debtor a court has ruled against earns later goes the same way, in money only. */
export function sweepForJudgments(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly debtorId: string;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { effects } = takeForDebts({
    ...input,
    debtorIds: new Set([input.debtorId]),
    withGoods: false,
  });
  return Object.keys(effects).length === 0 ? undefined : effects;
}
