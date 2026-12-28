/**
 * Firm bankruptcy orchestration (`firm-bankruptcy-v1`): reads the ledger facts that make up a
 * firm's creditors and assets, runs the domain's open/vote decisions, and carries out the two
 * exits on a running state by emitting ordinary world and agreement events in one atomic commit.
 *
 * Conservation:
 * - Non-bank creditor payments and residual payments go through `agreementSettlementEvent`
 *   (balanced domestic transfers); collateral and inventory sales to the outside buyer move
 *   goods out and cash in through balanced settlements or the equipment disposal fact.
 * - Bank loan payments go through the bank loan credit events (`LoanRepaid` /
 *   `DefaultedLoanRecovered`), so loan book and bank cash stay one record. Unpaid non-guaranteed
 *   loan balance is discharged (`LoanDebtAdjusted` -> `written-off`); a guaranteed loan's unpaid
 *   balance moves to its co-signing guarantor (`LoanAssumed`).
 */
import {
  BANKRUPTCY_RULES,
  BANKRUPTCY_VOTE_RULE_TEXT,
  ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  FIRM_BANKRUPTCY_VERSION,
  assessEnterpriseClosureDividendTax,
  bankruptcyPlanExpired,
  bankruptcyPlanTally,
  computeLiquidationDistribution,
  decideMoveBankruptcyToLiquidation,
  decideOpenBankruptcy,
  decideVoteBankruptcyPlan,
  equityResidualParts,
  holdersOf,
  outstandingBallots,
  restructuredAmountCents,
  restructuringTargets,
  type BankruptcyClaim,
  type BankruptcyClaimPayout,
  type BankruptcyLiquidationReport,
  type FirmBankruptcy,
} from '@aivilization/enterprise';
import {
  decideLoanDebtAdjustment,
  enforceFirmCollateral,
  isUnresolvedDefault,
  outstandingLoanDebt,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  type CreditEvent,
  type FirmLoanCollateral,
} from '@aivilization/credit';
import {
  EMPTY_AGREEMENTS_STATE,
  liquidateFirmAgreements,
  securityFor,
  type AgreementEvent,
  type SecurityRight,
} from '@aivilization/agreements';
import { settleCertificates } from '../agreements/certificateLifecycle';
import {
  certificateEscrow,
  publicServiceBalance,
  socialInsuranceFirmArrearsEvent,
} from '@aivilization/world';
import { createEventEnvelope, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  BUILDERS_PARTY,
  enterprisePartyId,
  firmStockOf,
  handlePropertyLienRelease,
  handlePropertySecurityForeclosure,
  parseEnterprisePartyId,
  planFirmEquipmentDisposal,
  propertyRegistryOf,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { digest } from '../jsonCommitments';
import { referenceUnitPriceCents } from '../justiceCredit/enforcement';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { planFirmLoanRepay } from '../mortgage/firmLoans';
import { estimateCollateralValueCents, findMortgageLienForLoan } from '../mortgage/mortgage';
import { mergeStepEffects, propertyFacts, securityLienId } from '../agreements/settlement';
import { townShopGivenBack } from '../housing/townLeases';

export type BankruptcyPlanResult =
  | {
      readonly ok: true;
      readonly effects: OpenSocietyEffects;
      readonly data: Readonly<Record<string, unknown>>;
      readonly lines: readonly string[];
    }
  | { readonly ok: false; readonly reason: RefusalReason };

type Ctx = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
};

class StepBuilder {
  running: OpenSocietyState;
  effects: OpenSocietyEffects = {};
  private seq = 0;
  constructor(readonly ctx: Ctx) {
    this.running = ctx.state;
  }
  nextId(tag: string): string {
    return `${this.ctx.requestId}:bk${++this.seq}:${tag}`;
  }
  add(step: OpenSocietyEffects): void {
    this.effects = mergeStepEffects(this.effects, step);
    this.running = applyOpenSocietyEffects(this.running, step);
  }
  addWorldEvents(events: readonly WorldEvent[]): void {
    if (events.length > 0) this.add({ worldEvents: events });
  }
  addFacts(facts: readonly { readonly type: string; readonly payload: unknown }[]): void {
    if (facts.length === 0) return;
    const at = this.running.world.clock.now;
    const prefix = this.nextId('facts');
    const events = facts.map(
      (fact, index) =>
        createEventEnvelope({
          id: `${prefix}:${index}`,
          simulationId: this.ctx.manifest.simulationId,
          type: fact.type,
          occurredAt: at,
          sequence: this.running.worldSequence + 1 + index,
          payload: fact.payload,
        }) as unknown as WorldEvent,
    );
    this.add({ worldEvents: events });
  }
  addCreditEvents(events: readonly CreditEvent[]): void {
    this.addFacts(
      events.map((event) => {
        const { type, ...payload } = event;
        return { type, payload };
      }),
    );
  }
  addBankruptcyRecord(
    enterpriseId: string,
    bankruptcy: FirmBankruptcy,
    notice?: 'opened' | 'restructured',
  ): void {
    this.addFacts([
      {
        type: 'EnterpriseBankruptcyChanged',
        payload: {
          version: FIRM_BANKRUPTCY_VERSION,
          enterpriseId,
          bankruptcy,
          ...(notice === undefined ? {} : { notice }),
        },
      },
    ]);
  }
  settlementTransfers(
    ref: string,
    reason: 'case' | 'security' | 'obligation',
    transfers: readonly { from: string; to?: string; amount: number }[],
    goods?: readonly { from: string; to: string; commodity: string; quantity: number }[],
  ): boolean {
    const decided = agreementSettlementEvent({
      projection: this.running.world,
      ref,
      reason,
      transfers,
      ...(goods === undefined ? {} : { goods }),
      requestId: this.nextId('settle'),
      simulationId: this.ctx.manifest.simulationId,
      nextSequence: this.running.worldSequence + 1,
    });
    if (!decided.accepted) return false;
    this.addWorldEvents([decided.event]);
    return true;
  }
}

type ClaimMeta = {
  readonly claim: BankruptcyClaim;
  readonly loanCollateral?: FirmLoanCollateral;
  readonly security?: SecurityRight;
  readonly wageClaimId?: string;
};

export interface FirmLedgerSnapshot {
  readonly claims: readonly BankruptcyClaim[];
  readonly metaByClaimId: Readonly<Record<string, ClaimMeta>>;
  readonly liabilitiesCents: number;
  readonly assetsCents: number;
  readonly overdueCents: number;
}

const contentMoney = (o: {
  readonly content: { readonly kind: string; readonly amountCents?: number };
}): number | undefined =>
  o.content.kind === 'money' && o.content.amountCents !== undefined && o.content.amountCents > 0
    ? Math.round(o.content.amountCents)
    : undefined;

function institutionVoterId(state: OpenSocietyState): string {
  const offices = state.world.publicGovernance?.authority.offices;
  const bankOffice = offices?.offices.find((office) =>
    (office.actions as readonly string[]).includes('set-bank'),
  );
  return (
    offices?.seats[bankOffice?.id ?? '']?.holder?.residentId ??
    offices?.seats.mayor?.holder?.residentId ??
    'public'
  );
}

export function collectFirmLedger(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  firmId: string,
): FirmLedgerSnapshot {
  const firm = state.world.enterprises[firmId]!;
  const party = enterprisePartyId(firmId);
  const at = state.world.clock.now;
  const claims: BankruptcyClaim[] = [];
  const metaByClaimId: Record<string, ClaimMeta> = {};
  const add = (claim: BankruptcyClaim, meta: Omit<ClaimMeta, 'claim'> = {}) => {
    claims.push(claim);
    metaByClaimId[claim.id] = { ...meta, claim };
  };

  const payableCreditor = (partyId: string): boolean => {
    if (partyId === 'public') return true;
    const entId = parseEnterprisePartyId(partyId);
    if (entId !== undefined) {
      const target = state.world.enterprises[entId];
      return target !== undefined && target.status !== 'closed';
    }
    return state.world.agents[partyId] !== undefined;
  };
  const voterForCreditor = (partyId: string): string => {
    const entId = parseEnterprisePartyId(partyId);
    if (entId !== undefined) return String(state.world.enterprises[entId]?.ownerAgentId ?? partyId);
    if (partyId === 'public') return institutionVoterId(state);
    return partyId;
  };

  const countedPayrollIds = new Set<string>();
  const payrollClaims = Object.values(firm.earnedPayroll?.claims ?? {})
    .filter((c) => c.earnedCents - c.paidCents - (c.writtenOffCents ?? 0) > 0)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const c of payrollClaims) {
    const workerId = String(c.actorId);
    if (state.world.agents[workerId] === undefined) continue;
    const amount = Math.round(c.earnedCents - c.paidCents - (c.writtenOffCents ?? 0));
    countedPayrollIds.add(c.id);
    add(
      {
        id: `wage:${c.id}`,
        creditorId: workerId,
        voterId: workerId,
        amountCents: amount,
        class: 'wages',
        source: { kind: 'wage', id: c.id },
      },
      { wageClaimId: c.id },
    );
  }

  let overdueCents = 0;
  const bankVoter = institutionVoterId(state);
  for (const [kind, amountCents] of [
    ['tax', firm.sectorTaxArrearsCents ?? 0],
    ['social', state.world.socialInsurance?.firmArrearsCents[firmId] ?? 0],
  ] as const) {
    if (amountCents <= 0) continue;
    overdueCents += amountCents;
    add({
      id: kind,
      creditorId: 'public',
      voterId: bankVoter,
      amountCents,
      class: 'tax-social',
      source: { kind, id: firmId },
    });
  }
  const loans = Object.values(state.world.bank?.loans ?? {})
    .filter(
      (loan) =>
        loan.borrowerAgentId === party &&
        (loan.status === 'active' || isUnresolvedDefault(loan)) &&
        outstandingLoanDebt(loan) > 1e-9,
    )
    .sort((a, b) => a.loanId.localeCompare(b.loanId, 'en'));
  for (const loan of loans) {
    const amount = Math.max(1, Math.ceil(outstandingLoanDebt(loan)));
    if (loan.missedPayments > 0 || isUnresolvedDefault(loan)) overdueCents += amount;
    const groupId =
      loan.collateral === undefined || loan.collateralEnforcedAt !== undefined
        ? undefined
        : `loan-col:${loan.loanId}`;
    add(
      {
        id: `bank:${loan.loanId}`,
        creditorId: TOWN_BANK_ACCOUNT_OWNER_ID,
        voterId: bankVoter,
        amountCents: amount,
        class: 'unsecured',
        source: { kind: 'bank-loan', id: loan.loanId },
        ...(groupId === undefined ? {} : { securedGroupId: groupId }),
      },
      {
        ...(loan.collateral === undefined ? {} : { loanCollateral: loan.collateral }),
      },
    );
  }

  const book = state.agreements;
  const obligations = Object.values(book?.obligations ?? {})
    .filter(
      (o) =>
        o.debtorId === party &&
        o.creditorId !== party &&
        (o.status === 'open' || o.status === 'defaulted') &&
        contentMoney(o) !== undefined,
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const o of obligations) {
    const amount = contentMoney(o)!;
    if (o.dueAt <= at) overdueCents += amount;
    if (o.source.kind === 'wage' && countedPayrollIds.has(o.source.id)) continue;
    if (!payableCreditor(o.creditorId)) continue;
    if (o.source.kind === 'wage') {
      add({
        id: `wage-ob:${o.id}`,
        creditorId: o.creditorId,
        voterId: voterForCreditor(o.creditorId),
        amountCents: amount,
        class: 'wages',
        source: { kind: 'obligation', id: o.id },
      });
      continue;
    }
    const right = securityFor(book!, o.id);
    const groupId =
      o.source.kind === 'certificate' && book?.certificates?.series[o.source.id]?.depositCents
        ? certificateEscrow(o.source.id)
        : right === undefined
          ? undefined
          : `sec:${right.id}`;
    add(
      {
        id: `obl:${o.id}`,
        creditorId: o.creditorId,
        voterId: voterForCreditor(o.creditorId),
        amountCents: amount,
        class: 'unsecured',
        source: { kind: 'obligation', id: o.id },
        ...(groupId === undefined ? {} : { securedGroupId: groupId }),
      },
      right === undefined ? {} : { security: right },
    );
  }

  let inventoryValueCents = 0;
  const stock = { ...firm.inventory };
  for (const loan of loans)
    if (loan.collateral?.kind === 'goods' && loan.collateralEnforcedAt === undefined) {
      const { commodity, quantity } = loan.collateral;
      stock[commodity] = (stock[commodity] ?? 0) + quantity;
    }
  for (const [good, qty] of Object.entries(stock)) {
    const price = referenceUnitPriceCents(
      state,
      manifest,
      policies,
      String(firm.ownerAgentId),
      good,
    );
    if (price !== undefined && price > 0) inventoryValueCents += Math.floor(qty * price);
  }
  let ownPropertyValueCents = 0;
  for (const record of Object.values(propertyRegistryOf(state.world).records)) {
    if (
      (record.holderId === firmId || record.holderId === party) &&
      record.liens.length === 0 &&
      record.shares === undefined
    )
      ownPropertyValueCents += estimateCollateralValueCents({
        state,
        manifest,
        policies,
        actorId: record.holderId,
        record,
        asItStands: true,
      });
  }
  const escrow = Object.values(book?.certificates?.series ?? {})
    .filter((s) => s.issuerId === party)
    .reduce((n, s) => n + publicServiceBalance(state.world, certificateEscrow(s.id)), 0);
  const assetsCents = Math.round(
    escrow +
      firm.balance +
      inventoryValueCents +
      Math.floor(firm.equipmentValue ?? 0) +
      ownPropertyValueCents,
  );
  const sortedClaims = [...claims].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  return {
    claims: sortedClaims,
    metaByClaimId,
    liabilitiesCents: sortedClaims.reduce((sum, c) => sum + c.amountCents, 0),
    assetsCents,
    overdueCents: Math.round(overdueCents),
  };
}

const basisWords = (basis: readonly string[]): string =>
  basis
    .map((one) =>
      one === 'overdue-unpaid'
        ? '有到期欠款未付清'
        : one === 'liabilities-exceed-assets'
          ? '欠的比店有的多'
          : one,
    )
    .join('、') || '账目事实';

export function planOpenFirmBankruptcy(
  input: Ctx & {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly extendDays?: number;
    readonly reducePercent?: number;
  },
): BankruptcyPlanResult {
  const firm = input.state.world.enterprises[input.enterpriseId];
  if (firm === undefined) return { ok: false, reason: refusal('enterprise-closed') };
  const hasPlan = input.extendDays !== undefined || input.reducePercent !== undefined;
  if (firm.bankruptcy !== undefined && firm.bankruptcy.phase !== 'done') {
    if (hasPlan)
      return {
        ok: false,
        reason: refusal('bankruptcy-in-progress', { caseId: firm.bankruptcy.caseId }),
      };
    const moved = decideMoveBankruptcyToLiquidation(firm, input.actorId);
    if (moved.status === 'rejected') return { ok: false, reason: moved.reason };
    return runLiquidation(new StepBuilder(input), input.enterpriseId, moved.bankruptcy);
  }

  const ledger = collectFirmLedger(input.state, input.manifest, input.policies, input.enterpriseId);
  const caseId = `BK-${digest([input.requestId, input.enterpriseId]).slice(0, 10)}`;
  const decided = decideOpenBankruptcy({
    enterprise: firm,
    actorId: input.actorId,
    caseId,
    claims: ledger.claims,
    liabilitiesCents: ledger.liabilitiesCents,
    assetsCents: ledger.assetsCents,
    overdueCents: ledger.overdueCents,
    at: input.state.world.clock.now,
    planVoteMs: BANKRUPTCY_RULES.planVoteMs,
    ...(hasPlan
      ? { plan: { extendDays: input.extendDays ?? 0, reducePercent: input.reducePercent ?? 0 } }
      : {}),
  });
  if (decided.status === 'rejected') return { ok: false, reason: decided.reason };
  const b = new StepBuilder(input);
  if (decided.liquidateNow) return runLiquidation(b, input.enterpriseId, decided.bankruptcy);
  if (decided.bankruptcy.outcome === 'restructured')
    return runRestructuring(b, input.enterpriseId, decided.bankruptcy);

  b.addBankruptcyRecord(input.enterpriseId, decided.bankruptcy, 'opened');
  const plan = decided.bankruptcy.plan!;
  return {
    ok: true,
    effects: b.effects,
    data: {
      caseId,
      phase: 'reorganizing',
      extendDays: plan.extendDays,
      reducePercent: plan.reducePercent,
      expiresAt: plan.expiresAt,
      liabilitiesYuan: Math.round(ledger.liabilitiesCents / 100),
    },
    lines: [
      `破产重整案 ${caseId} 已立案：店「${firm.name}」欠债约 ${Math.round(ledger.liabilitiesCents / 100)} 元（依据：${basisWords(decided.bankruptcy.basis)}），提议普通债延期 ${plan.extendDays} 天、减免 ${plan.reducePercent}% 欠款（欠薪不打折、不延期）。`,
      `${BANKRUPTCY_VOTE_RULE_TEXT}。截止没谈成自动转清算。投票：respond_agreement(ref_id="${caseId}", answer="accept")（不同意用 respond_agreement(ref_id="${caseId}", answer="decline")）。条款和票数在 query_table(topic="bank") 里人人可查。`,
    ],
  };
}

export function planVoteFirmBankruptcyPlan(
  input: Ctx & {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly choice: 'yes' | 'no';
  },
): BankruptcyPlanResult {
  const firm = input.state.world.enterprises[input.enterpriseId];
  const existing = firm?.bankruptcy;
  if (firm === undefined || existing === undefined)
    return {
      ok: false,
      reason: refusal('bankruptcy-plan-not-open', { caseId: input.enterpriseId }),
    };
  const current = collectFirmLedger(
    input.state,
    input.manifest,
    input.policies,
    input.enterpriseId,
  );
  const decided = decideVoteBankruptcyPlan({
    bankruptcy: outstandingBallots(existing, current.claims, holdersOf(firm)),
    actorId: input.actorId,
    choice: input.choice,
    at: input.state.world.clock.now,
  });
  if (decided.status === 'rejected') return { ok: false, reason: decided.reason };
  const b = new StepBuilder(input);
  if (decided.passed) return runRestructuring(b, input.enterpriseId, decided.bankruptcy);

  b.addBankruptcyRecord(input.enterpriseId, decided.bankruptcy);
  const { yesWeightCents: yesWeight, totalWeightCents: totalWeight } = bankruptcyPlanTally(
    decided.bankruptcy,
  );
  return {
    ok: true,
    effects: b.effects,
    data: {
      caseId: existing.caseId,
      choice: input.choice,
      passed: false,
      yesAmountYuan: Math.round(yesWeight / 100),
      totalAmountYuan: Math.round(totalWeight / 100),
    },
    lines: [
      `已记你对重整案 ${existing.caseId} 投的${input.choice === 'yes' ? '赞成' : '反对'}：现在赞成票对应欠款约 ${Math.round(yesWeight / 100)} 元，有票权的债主欠款共约 ${Math.round(totalWeight / 100)} 元（含欠薪在内按金额算票，要欠款额严格过半才通过）。截止未过半转清算，详见 query_table(topic="bank")`,
    ],
  };
}

export function expiredBankruptcyFirmIds(state: OpenSocietyState): readonly string[] {
  const now = state.world.clock.now;
  return Object.values(state.world.enterprises)
    .filter((e) => e.bankruptcy !== undefined && bankruptcyPlanExpired(e.bankruptcy, now))
    .map((e) => e.enterpriseId)
    .sort();
}

export function planExpiredBankruptcyLiquidation(
  input: Ctx & { readonly enterpriseId: string },
): OpenSocietyEffects | undefined {
  const firm = input.state.world.enterprises[input.enterpriseId];
  const existing = firm?.bankruptcy;
  if (existing === undefined || !bankruptcyPlanExpired(existing, input.state.world.clock.now))
    return undefined;
  const moved: FirmBankruptcy = { ...existing, phase: 'liquidating' };
  const out = runLiquidation(new StepBuilder(input), input.enterpriseId, moved);
  return out.ok ? out.effects : undefined;
}

function runRestructuring(
  b: StepBuilder,
  enterpriseId: string,
  planCase: FirmBankruptcy,
): BankruptcyPlanResult {
  const plan = planCase.plan!;
  const dayMs = 86_400_000;
  const agreementEvents: AgreementEvent[] = [];

  for (const target of restructuringTargets(planCase)) {
    if (target.source.kind === 'bank-loan') {
      const loan = b.running.world.bank?.loans[target.source.id];
      if (
        loan !== undefined &&
        (loan.status === 'active' || loan.status === 'defaulted') &&
        outstandingLoanDebt(loan) > 1e-9
      ) {
        const decision = decideLoanDebtAdjustment({
          bank: b.running.world.bank,
          loanId: loan.loanId,
          borrowerAgentId: loan.borrowerAgentId,
          principalAfter: Math.min(
            loan.principal,
            restructuredAmountCents(loan.principal, plan.reducePercent),
          ),
          interestAfter: Math.min(
            loan.accruedInterest,
            restructuredAmountCents(Math.ceil(loan.accruedInterest), plan.reducePercent),
          ),
          extendDays: plan.extendDays,
          missedPaymentsAfter: 0,
          statusAfter: 'active',
          adjustedAt: b.running.world.clock.now,
          reason: `restructure:${planCase.caseId}`,
        });
        if (decision.status === 'rejected') return { ok: false, reason: decision.reason };
        b.addCreditEvents(decision.events);
      }
      continue;
    }
    if (target.source.kind === 'obligation') {
      const o = b.running.agreements?.obligations[target.source.id];
      if (
        o !== undefined &&
        (o.status === 'open' || o.status === 'defaulted') &&
        o.content.kind === 'money'
      ) {
        const newAmount = restructuredAmountCents(o.content.amountCents, plan.reducePercent);
        const at = b.running.world.clock.now;
        if (newAmount <= 0) {
          agreementEvents.push({
            type: 'ObligationChanged',
            change: 'discharged',
            obligation: { ...o, status: 'discharged', closedAt: at },
            by: 'agreed',
          });
        } else {
          const shift = plan.extendDays * dayMs;
          agreementEvents.push({
            type: 'ObligationChanged',
            change: 'extended',
            obligation: {
              ...o,
              content: { kind: 'money', amountCents: newAmount },
              dueAt: Math.max(at + dayMs, o.dueAt + shift),
              graceUntil: Math.max(at + 2 * dayMs, o.graceUntil + shift),
              status: 'open',
            },
          });
        }
      }
    }
  }
  if (agreementEvents.length > 0) b.add({ agreementEvents });
  b.addBankruptcyRecord(enterpriseId, planCase, 'restructured');
  const targetOwed = restructuringTargets(planCase).reduce((sum, c) => sum + c.amountCents, 0);
  return {
    ok: true,
    effects: b.effects,
    data: {
      caseId: planCase.caseId,
      outcome: 'restructured',
      extendDays: plan.extendDays,
      reducePercent: plan.reducePercent,
      targetDebtYuan: Math.round(targetOwed / 100),
    },
    lines: [
      `重整案 ${planCase.caseId} 已生效：欠款额过半债主同意，普通债务按减免 ${plan.reducePercent}%、延期 ${plan.extendDays} 天改写（涉及普通债约 ${Math.round(targetOwed / 100)} 元，欠薪不打折）；店继续经营，没有拿合伙人的私人钱填债。新到期日与余额见 query_table(topic="agreements") 和银行表。`,
    ],
  };
}

/** Sells firm goods to the outside buyer and credits cash to the firm; returns cash raised. */
function sellFirmGoodsToOutside(
  b: StepBuilder,
  firmId: string,
  goods: readonly { commodity: string; quantity: number }[],
  proceedsCents: number,
  ref: string,
): number {
  const cleanGoods = goods.filter((g) => g.quantity > 1e-9 && Number.isFinite(g.quantity));
  if (cleanGoods.length === 0) return 0;
  const firmParty = enterprisePartyId(firmId);
  const transfers =
    proceedsCents > 0 ? [{ from: BUILDERS_PARTY, to: firmParty, amount: proceedsCents }] : [];
  const ok = b.settlementTransfers(
    ref,
    'security',
    transfers.map((t) => ({ from: t.from, to: t.to, amount: t.amount })),
    cleanGoods.map((g) => ({ from: firmParty, to: BUILDERS_PARTY, ...g })),
  );
  return ok ? proceedsCents : 0;
}

function runLiquidation(
  b: StepBuilder,
  enterpriseId: string,
  caseRecord: FirmBankruptcy,
): BankruptcyPlanResult {
  const { manifest, policies } = b.ctx;
  const at = b.running.world.clock.now;
  const initialFirm = b.running.world.enterprises[enterpriseId]!;
  const initialCashCents = Math.round(initialFirm.balance);
  const firmParty = enterprisePartyId(enterpriseId);
  const snap = collectFirmLedger(b.running, manifest, policies, enterpriseId);

  // 1. Secured pots: sell each secured group's collateral first and record cash it brought in.
  const securedProceedsCents: Record<string, number> = {};
  for (const claim of snap.claims)
    if (claim.securedGroupId !== undefined) securedProceedsCents[claim.securedGroupId] = 0;

  const groups = Object.keys(securedProceedsCents).sort();
  for (const id of groups)
    if (id.startsWith('certificate:'))
      securedProceedsCents[id] = publicServiceBalance(b.running.world, id);
  b.add(
    settleCertificates({
      state: b.running,
      manifest,
      requestId: b.nextId('escrow'),
      closing: firmParty,
    }),
  );
  for (const groupId of groups) {
    const groupClaim = snap.claims.find((c) => c.securedGroupId === groupId)!;
    const meta = snap.metaByClaimId[groupClaim.id]!;
    if (meta.loanCollateral !== undefined) {
      const loanId = groupClaim.source.id;
      const collateral = meta.loanCollateral;
      b.addFacts([enforceFirmCollateral(b.running.world.bank!.loans[loanId]!, at)]);
      if (collateral.kind === 'property') {
        const record = propertyRegistryOf(b.running.world).records[collateral.propertyId];
        const lien = findMortgageLienForLoan(b.running.world, loanId);
        if (record !== undefined && lien !== undefined) {
          const worthCents = Math.max(
            1,
            estimateCollateralValueCents({
              state: b.running,
              manifest,
              policies,
              actorId: record.holderId,
              record,
              asItStands: true,
            }),
          );
          const title = handlePropertySecurityForeclosure({
            projection: b.running.world,
            propertyId: record.propertyId,
            lienId: lien.lienId,
            holderId: BUILDERS_PARTY,
            transferId: b.nextId('foreclose'),
            at,
            soldForCents: worthCents,
          });
          if (title.accepted) {
            b.add(propertyFacts(b.running, manifest, b.nextId('title'), [title]));
            if (
              b.settlementTransfers(groupId, 'security', [
                { from: BUILDERS_PARTY, to: firmParty, amount: worthCents },
              ])
            )
              securedProceedsCents[groupId] = (securedProceedsCents[groupId] ?? 0) + worthCents;
          }
        }
      } else if (collateral.kind === 'goods') {
        const held =
          b.running.world.enterprises[enterpriseId]!.inventory[collateral.commodity] ?? 0;
        const quantity = Math.min(collateral.quantity, Math.floor(held + 1e-9));
        if (quantity > 0) {
          const price = referenceUnitPriceCents(
            b.running,
            manifest,
            policies,
            String(initialFirm.ownerAgentId),
            collateral.commodity,
          );
          const proceeds = price === undefined ? 0 : Math.floor(quantity * price);
          securedProceedsCents[groupId] =
            (securedProceedsCents[groupId] ?? 0) +
            sellFirmGoodsToOutside(
              b,
              enterpriseId,
              [{ commodity: collateral.commodity, quantity }],
              proceeds,
              groupId,
            );
        }
      } else {
        const eqNow = Math.floor(b.running.world.enterprises[enterpriseId]!.equipmentValue ?? 0);
        const valueCents = Math.min(collateral.valueCents, eqNow);
        if (valueCents > 0) {
          const disposal = planFirmEquipmentDisposal({
            enterpriseId,
            equipmentValueCents: eqNow,
            valueCents,
            proceedsCents: valueCents,
            reason: 'bankruptcy-liquidation',
            at,
            transactionId: `${b.nextId('eq-tx')}:asset`,
          });
          if (disposal.accepted) {
            b.addFacts([{ type: 'FirmEquipmentDisposed', payload: disposal.payload }]);
            securedProceedsCents[groupId] = (securedProceedsCents[groupId] ?? 0) + valueCents;
          }
        }
      }
      continue;
    }

    if (meta.security !== undefined) {
      const asset = meta.security.asset;
      if (asset.kind === 'goods') {
        const held = b.running.world.enterprises[enterpriseId]!.inventory[asset.commodity] ?? 0;
        const quantity = Math.min(asset.quantity, Math.floor(held + 1e-9));
        if (quantity > 0) {
          const price = referenceUnitPriceCents(
            b.running,
            manifest,
            policies,
            String(initialFirm.ownerAgentId),
            asset.commodity,
          );
          const proceeds = price === undefined ? 0 : Math.floor(quantity * price);
          securedProceedsCents[groupId] =
            (securedProceedsCents[groupId] ?? 0) +
            sellFirmGoodsToOutside(
              b,
              enterpriseId,
              [{ commodity: asset.commodity, quantity }],
              proceeds,
              groupId,
            );
        }
      } else {
        const record = propertyRegistryOf(b.running.world).records[asset.propertyId];
        const lienId = securityLienId(meta.security.id);
        if (record !== undefined && record.liens.some((l) => l.lienId === lienId)) {
          const worthCents = Math.max(
            1,
            estimateCollateralValueCents({
              state: b.running,
              manifest,
              policies,
              actorId: record.holderId,
              record,
              asItStands: true,
            }),
          );
          const title = handlePropertySecurityForeclosure({
            projection: b.running.world,
            propertyId: record.propertyId,
            lienId,
            holderId: BUILDERS_PARTY,
            transferId: b.nextId('sec-foreclose'),
            at,
            soldForCents: worthCents,
          });
          if (title.accepted) {
            b.add(propertyFacts(b.running, manifest, b.nextId('sec-title'), [title]));
            if (
              b.settlementTransfers(groupId, 'security', [
                { from: BUILDERS_PARTY, to: firmParty, amount: worthCents },
              ])
            )
              securedProceedsCents[groupId] = (securedProceedsCents[groupId] ?? 0) + worthCents;
          }
        }
      }
    }
  }

  // 2. Unencumbered firm stock (warehouse and counter shelves) to the outside buyer.
  const offers = b.running.world.residentCommerce?.offers ?? {};
  const goodsNames = new Set([
    ...Object.keys(b.running.world.enterprises[enterpriseId]!.inventory),
    ...Object.values(offers)
      .filter(
        (o) =>
          o.active &&
          o.counter === true &&
          o.sellerAccount?.id === enterpriseId &&
          (o.shelf ?? 0) > 0,
      )
      .map((o) => o.commodity),
  ]);
  const stockGoods: { commodity: string; quantity: number }[] = [];
  let stockProceedsCents = 0;
  for (const commodity of [...goodsNames].sort()) {
    const firmNow = b.running.world.enterprises[enterpriseId]!;
    const { warehouse, counter } = firmStockOf(b.running.world, firmNow, commodity);
    const quantity = warehouse + counter;
    if (quantity <= 1e-9) continue;
    stockGoods.push({ commodity, quantity });
    const price = referenceUnitPriceCents(
      b.running,
      manifest,
      policies,
      String(initialFirm.ownerAgentId),
      commodity,
    );
    stockProceedsCents += price === undefined ? 0 : Math.floor(quantity * price);
  }
  const soldStock = sellFirmGoodsToOutside(
    b,
    enterpriseId,
    stockGoods,
    stockProceedsCents,
    caseRecord.caseId,
  );

  // Any dust left in warehouse inventory leaves with the outside buyer too (no goods vanish).
  const leftoverInv = b.running.world.enterprises[enterpriseId]!.inventory;
  const leftovers = Object.entries(leftoverInv)
    .filter(([, qty]) => qty > 1e-9)
    .map(([commodity, quantity]) => ({ commodity, quantity }));
  if (leftovers.length > 0)
    sellFirmGoodsToOutside(b, enterpriseId, leftovers, 0, caseRecord.caseId);

  // 3. Remaining unencumbered equipment.
  const eqLeft = Math.floor(b.running.world.enterprises[enterpriseId]!.equipmentValue ?? 0);
  let equipmentProceedsCents = 0;
  if (eqLeft > 0) {
    const disposal = planFirmEquipmentDisposal({
      enterpriseId,
      equipmentValueCents: b.running.world.enterprises[enterpriseId]!.equipmentValue ?? 0,
      valueCents: eqLeft,
      proceedsCents: eqLeft,
      reason: 'bankruptcy-liquidation',
      at,
      transactionId: `${b.nextId('eq-unenc-tx')}:asset`,
    });
    if (disposal.accepted) {
      b.addFacts([{ type: 'FirmEquipmentDisposed', payload: disposal.payload }]);
      equipmentProceedsCents = eqLeft;
    }
  }

  // 4. Waterfall on exact cash in firm account now.
  const sumPots = Object.values(securedProceedsCents).reduce((sum, x) => sum + x, 0);
  const firmCashNow = Math.round(b.running.world.enterprises[enterpriseId]!.balance);
  const dist = computeLiquidationDistribution({
    claims: snap.claims,
    securedProceedsCents,
    generalPoolCents: Math.max(0, firmCashNow - sumPots),
    priorityOrder: BANKRUPTCY_RULES.priorityOrder,
    unsecuredClass: 'unsecured',
  });

  const paidByClaimId: Record<string, number> = {};
  const transferredToByClaimId: Record<string, string> = {};

  // Bank loans paid through credit events so the loan book and bank cash move together.
  const bankClaims = snap.claims
    .filter((c) => c.source.kind === 'bank-loan')
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const claim of bankClaims) {
    const loanId = claim.source.id;
    const alloc =
      (dist.securedPaidByClaimId[claim.id] ?? 0) + (dist.poolPaidByClaimId[claim.id] ?? 0);
    let paid = 0;
    if (alloc > 0) {
      const rep = planFirmLoanRepay({
        state: b.running,
        manifest,
        policies,
        firm: b.running.world.enterprises[enterpriseId]!,
        loanId,
        amountCents: alloc,
        requestId: b.nextId('bank-pay'),
        nextSequence: b.running.worldSequence + 1,
      });
      if (rep.ok) {
        b.addWorldEvents(rep.events);
        paid = rep.paidCents;
      }
    }
    paidByClaimId[claim.id] = paid;
    const loanNow = b.running.world.bank?.loans[loanId];
    if (
      loanNow !== undefined &&
      (loanNow.status === 'active' || loanNow.status === 'defaulted') &&
      outstandingLoanDebt(loanNow) > 1e-6
    ) {
      const guarantorId = loanNow.guarantorId;
      if (guarantorId !== undefined && b.running.world.agents[guarantorId] !== undefined) {
        b.addFacts([
          {
            type: 'LoanAssumed',
            payload: {
              loanId,
              borrowerAgentId: loanNow.borrowerAgentId,
              heirAgentId: guarantorId,
              assumedAt: at,
            },
          },
        ]);
        transferredToByClaimId[claim.id] = guarantorId;
      } else {
        const adjusted = decideLoanDebtAdjustment({
          bank: b.running.world.bank,
          loanId: loanNow.loanId,
          borrowerAgentId: loanNow.borrowerAgentId,
          principalAfter: 0,
          interestAfter: 0,
          missedPaymentsAfter: loanNow.missedPayments,
          statusAfter: 'written-off',
          adjustedAt: at,
          reason: `bankruptcy-liquidation:${caseRecord.caseId}`,
        });
        if (adjusted.status === 'accepted') b.addCreditEvents(adjusted.events);
      }
    }
  }

  // Non-bank money claims (wages, tax/social class, unsecured creditors) in one atomic settlement.
  const fulfilledObligationIds = new Set<string>();
  const nonBankTransfers: { from: string; to?: string; amount: number }[] = [];
  const wagePaidByClaimId: Record<string, number> = {};
  for (const claim of snap.claims) {
    if (claim.source.kind === 'bank-loan') continue;
    const amount =
      (dist.securedPaidByClaimId[claim.id] ?? 0) + (dist.poolPaidByClaimId[claim.id] ?? 0);
    paidByClaimId[claim.id] = amount;
    if (claim.source.kind === 'social') {
      if (amount > 0)
        b.addWorldEvents([
          socialInsuranceFirmArrearsEvent({
            world: b.running.world,
            firmId: enterpriseId,
            at,
            eventId: b.nextId('social'),
            simulationId: manifest.simulationId,
            sequence: b.running.worldSequence + 1,
            limitCents: amount,
          })!,
        ]);
      continue;
    }
    if (amount > 0) nonBankTransfers.push({ from: firmParty, to: claim.creditorId, amount });
    if (claim.source.kind === 'obligation' && amount >= claim.amountCents)
      fulfilledObligationIds.add(claim.source.id);
    const wageClaimId = snap.metaByClaimId[claim.id]?.wageClaimId;
    if (wageClaimId !== undefined) wagePaidByClaimId[wageClaimId] = amount;
  }
  if (nonBankTransfers.length > 0) {
    if (!b.settlementTransfers(caseRecord.caseId, 'case', nonBankTransfers))
      throw new Error('bankruptcy-creditor-settlement-refused');
  }

  // Closure dividend tax on residual profit before holders (`closureTax.ts` rule, from cash).
  let closureTaxCents = 0;
  const closurePolicy = b.running.world.townSafeguards?.policy.enterpriseClosureTax;
  const dividendTaxRate = policies.tax?.dividendTaxRate;
  const firmBeforeTax = b.running.world.enterprises[enterpriseId]!;
  if (closurePolicy !== undefined && dividendTaxRate !== undefined && firmBeforeTax.balance > 0) {
    const assessment = assessEnterpriseClosureDividendTax({
      enterprise: firmBeforeTax,
      dividendTaxRate,
      inventoryValue: 0,
      policy: closurePolicy,
    });
    closureTaxCents = assessment.tax;
    if (
      closureTaxCents > 0 &&
      b.settlementTransfers(caseRecord.caseId, 'obligation', [
        { from: firmParty, amount: closureTaxCents },
      ])
    ) {
      // Paid into the treasury (`to` omitted -> public treasury in settlement).
    } else if (closureTaxCents > 0) {
      closureTaxCents = 0;
    }
  }

  // Residual to holders by share; any dust left goes to the treasury so firm cash ends at zero.
  const cashBeforeEquity = Math.floor(b.running.world.enterprises[enterpriseId]!.balance);
  const equityParts = equityResidualParts(firmBeforeTax, cashBeforeEquity);
  const equityTransfers = equityParts
    .filter((part) => part.cents > 0 && b.running.world.agents[part.agentId] !== undefined)
    .map((part) => ({ from: firmParty, to: part.agentId, amount: part.cents }));
  if (equityTransfers.length > 0) b.settlementTransfers(caseRecord.caseId, 'case', equityTransfers);
  const dust = Math.floor(b.running.world.enterprises[enterpriseId]!.balance);
  if (dust > 0)
    b.settlementTransfers(caseRecord.caseId, 'case', [{ from: firmParty, amount: dust }]);

  // Release any remaining property liens tied to firm loans or security rights, give town shop back.
  const securityIds = new Set<string>();
  for (const claim of snap.claims) {
    const meta = snap.metaByClaimId[claim.id];
    if (meta?.security !== undefined) securityIds.add(securityLienId(meta.security.id));
  }
  for (const record of Object.values(propertyRegistryOf(b.running.world).records)) {
    for (const lien of record.liens) {
      const isFirmLoanLien = Object.values(b.running.world.bank?.loans ?? {}).some(
        (loan) =>
          loan.borrowerAgentId === firmParty && lien.lienId === `lien:mortgage:${loan.loanId}`,
      );
      if (isFirmLoanLien || securityIds.has(lien.lienId)) {
        const rel = handlePropertyLienRelease({
          projection: b.running.world,
          propertyId: record.propertyId,
          lienId: lien.lienId,
          actorId: lien.holderId,
          at,
        });
        if (rel.accepted)
          b.add(
            propertyFacts(
              b.running,
              manifest,
              b.nextId('lien-rel'),
              rel.facts.map((f) => ({ type: f.type, payload: f.payload })),
            ),
          );
      }
    }
  }
  const shopBack = townShopGivenBack({
    state: b.running,
    manifest,
    requestId: b.nextId('shop-back'),
    enterpriseId,
  });
  if (shopBack !== undefined) b.add(shopBack);

  b.add({
    agreementEvents: liquidateFirmAgreements(b.running.agreements ?? EMPTY_AGREEMENTS_STATE, {
      partyId: firmParty,
      headId: String(initialFirm.ownerAgentId),
      at,
      fulfilledObligationIds,
    }),
  });

  const payouts: BankruptcyClaimPayout[] = snap.claims.map((claim) => {
    const paid = paidByClaimId[claim.id] ?? 0;
    const secPart = Math.min(paid, dist.securedPaidByClaimId[claim.id] ?? 0);
    const poolPart = paid - secPart;
    const transferredTo = transferredToByClaimId[claim.id];
    return {
      claimId: claim.id,
      creditorId: claim.creditorId,
      class: claim.class,
      source: { ...claim.source },
      owedCents: claim.amountCents,
      securedPaidCents: secPart,
      poolPaidCents: poolPart,
      paidCents: paid,
      shortfallCents: Math.max(0, claim.amountCents - paid),
      ...(transferredTo === undefined ? {} : { transferredToId: transferredTo }),
      ...(claim.securedGroupId === undefined ? {} : { securedGroupId: claim.securedGroupId }),
    };
  });
  const wagePayouts = payouts.filter((p) => p.class === 'wages');
  const report: BankruptcyLiquidationReport = {
    at,
    priorityOrder: BANKRUPTCY_RULES.priorityOrder,
    totalRealizedCents: initialCashCents + sumPots + soldStock + equipmentProceedsCents,
    totalClaimedCents: payouts.reduce((sum, p) => sum + p.owedCents, 0),
    totalPaidToCreditorsCents: payouts.reduce((sum, p) => sum + p.paidCents, 0),
    wagesOwedCents: wagePayouts.reduce((sum, p) => sum + p.owedCents, 0),
    wagesPaidCents: wagePayouts.reduce((sum, p) => sum + p.paidCents, 0),
    closureTaxCents,
    residualToHolders: equityParts.filter(
      (part) => b.running.world.agents[part.agentId] !== undefined,
    ),
    byClass: dist.byClass,
    payouts,
  };
  const finalCase: FirmBankruptcy = {
    ...caseRecord,
    phase: 'done',
    outcome: 'liquidated',
    resolvedAt: at,
    liquidation: report,
  };
  b.addFacts([
    {
      type: 'EnterpriseLiquidated',
      payload: {
        version: FIRM_BANKRUPTCY_VERSION,
        enterpriseId,
        closedAt: at,
        bankruptcy: finalCase,
        wagePaidByClaimId,
      },
    },
    {
      type: 'EnterpriseClosed',
      payload: {
        enterpriseId,
        ownerAgentId: String(initialFirm.ownerAgentId),
        returnedBalance: 0,
        returnedInventory: {},
        employeeAgentIds: initialFirm.employeeAgentIds.map(String),
        reason: 'owner-closed',
      },
    },
  ]);

  const shortRows = report.byClass
    .map(
      (row) =>
        `${row.class} 应 ${Math.round(row.owedCents / 100)} 元、分到 ${Math.round(row.paidCents / 100)} 元、少 ${Math.round(row.shortfallCents / 100)} 元`,
    )
    .join('；');
  const firmName = initialFirm.name;
  const holderText =
    report.residualToHolders.length === 0
      ? '出资人没有分到剩余'
      : `出资人按份额分到剩余 ${Math.round(report.residualToHolders.reduce((s, r) => s + r.cents, 0) / 100)} 元`;
  return {
    ok: true,
    effects: b.effects,
    data: {
      caseId: finalCase.caseId,
      outcome: 'liquidated',
      enterpriseId,
      closed: true,
      totalPaidYuan: Math.round(report.totalPaidToCreditorsCents / 100),
      wagesPaidYuan: Math.round(report.wagesPaidCents / 100),
      wagesOwedYuan: Math.round(report.wagesOwedCents / 100),
      closureTaxYuan: Math.round(closureTaxCents / 100),
      byClass: report.byClass,
    },
    lines: [
      `「${firmName}」破产清算完成并已关店（案件 ${finalCase.caseId}）：抵押物先还各自抵押债，剩余现金按工钱、欠税社保、普通债主次序分。${shortRows}。${holderText}；店还不起的剩余债务按破产规矩了结（有担保人担保的银行贷款差额已转担保人），店、债主和工人都能查分到多少、少多少。`,
      `每人每类分到与少了多少见 query_table(topic="bank") 的清偿明细；相关债主、工人和出资人醒来也会各自收到结果。`,
    ],
  };
}

/** Names of the creditors (resident or firm owner) owed by a firm — for the executor's default firm picker. */
export const firmCreditorIdsOf = (
  state: OpenSocietyState,
  enterpriseId: string,
): ReadonlySet<string> => {
  const party = enterprisePartyId(enterpriseId);
  const ids = new Set<string>();
  const firm = state.world.enterprises[enterpriseId];
  for (const claim of Object.values(firm?.earnedPayroll?.claims ?? {}))
    if (claim.earnedCents > claim.paidCents + (claim.writtenOffCents ?? 0)) ids.add(claim.actorId);
  if (
    firm?.sectorTaxArrearsCents ||
    state.world.socialInsurance?.firmArrearsCents[enterpriseId] ||
    Object.values(state.world.bank?.loans ?? {}).some(
      (l) => l.borrowerAgentId === party && outstandingLoanDebt(l) > 0,
    )
  )
    ids.add(institutionVoterId(state));
  for (const o of Object.values(state.agreements?.obligations ?? {})) {
    if (o.debtorId !== party || (o.status !== 'open' && o.status !== 'defaulted')) continue;
    const creditor = state.world.enterprises[parseEnterprisePartyId(o.creditorId) ?? ''];
    ids.add(
      o.creditorId === 'public'
        ? institutionVoterId(state)
        : (creditor?.ownerAgentId ?? o.creditorId),
    );
  }
  return ids;
};
