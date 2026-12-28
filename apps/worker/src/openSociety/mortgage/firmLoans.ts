/**
 * Firm bank loans at the town bank: collateral resolution, issuance and repayment events (also
 * run through the firm's partner-consent decision in `firmDecisions.ts`), and the bank's cadence
 * of collecting firm installments and enforcing collateral or a signed guarantor after default.
 *
 * Limited recourse is a fact on the loan and in its receipts: a firm bank loan is answered by the
 * firm's own cash and pledged collateral; its holders' personal money is not taken unless a
 * resident separately co-signed as guarantor (`guarantorId`).
 */
import {
  applyCreditEvent,
  CREDIT_RISK_POLICY,
  decideIssueFirmLoan,
  decideRecoverDefaultedLoan,
  decideRepayLoan,
  evaluateFirmLoanAccrual,
  firmBorrowerId,
  firmIdOfBorrower,
  isUnresolvedDefault,
  mortgageLienIdFor,
  outstandingLoanDebt,
  quoteFirmLoanForBank,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  type FirmLoanCollateral,
} from '@aivilization/credit';
import { type PropertyRecord } from '@aivilization/premises';
import {
  asLoanId,
  createEventEnvelope,
  refusal,
  type LoanId,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  BUILDERS_PARTY,
  enterprisePartyId,
  handlePropertyLien,
  handlePropertyLienRelease,
  handlePropertySecurityForeclosure,
  planFirmEquipmentDisposal,
  propertyRegistryOf,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { referenceUnitPriceCents } from '../justiceCredit/enforcement';
import { mergeStepEffects, propertyFacts } from '../agreements/settlement';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { estimateCollateralValueCents, findMortgageLienForLoan } from './mortgage';

const firmById = (state: OpenSocietyState, firmId: string) => state.world.enterprises[firmId];

type Ctx = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
};

function wrapWorld(
  manifest: OpenSocietyManifest,
  requestId: string,
  startSequence: number,
  at: number,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): WorldEvent[] {
  return facts.map(
    (fact, index) =>
      createEventEnvelope({
        id: `${requestId}:${fact.type}:${index}`,
        simulationId: manifest.simulationId,
        type: fact.type,
        occurredAt: at,
        sequence: startSequence + index,
        payload: fact.payload,
      }) as unknown as WorldEvent,
  );
}

export type FirmCollateralResolution =
  | {
      readonly ok: true;
      readonly collateral?: FirmLoanCollateral;
      readonly collateralValueCents: number;
    }
  | { readonly ok: false; readonly reason: RefusalReason };

export function resolveFirmLoanCollateral(
  input: Ctx & {
    readonly firm: NonNullable<ReturnType<typeof firmById>>;
    readonly collateralRef?: string;
    readonly collateralQuantity?: number;
  },
): FirmCollateralResolution {
  const { firm, collateralRef } = input;
  if (collateralRef === undefined || collateralRef.trim() === '')
    return { ok: true, collateralValueCents: 0 };
  const w = input.state.world;
  const bank = w.bank;
  const openFirmLoans = Object.values(bank?.loans ?? {}).filter(
    (loan) =>
      loan.borrowerAgentId === firmBorrowerId(firm.enterpriseId) &&
      (loan.status === 'active' || isUnresolvedDefault(loan)),
  );
  if (collateralRef === '设备' || collateralRef === 'equipment') {
    const value = Math.floor(firm.equipmentValue ?? 0);
    const taken = openFirmLoans.some((loan) => loan.collateral?.kind === 'equipment');
    if (value <= 0 || taken)
      return {
        ok: false,
        reason: refusal('firm-collateral-not-available', { collateral: collateralRef }),
      };
    return {
      ok: true,
      collateral: { kind: 'equipment', valueCents: value },
      collateralValueCents: value,
    };
  }
  const records = Object.values(propertyRegistryOf(w).records);
  const property = records.find(
    (record) => record.propertyId === collateralRef || record.parcelId === collateralRef,
  );
  if (property !== undefined) {
    const holders = new Set([
      firm.enterpriseId,
      enterprisePartyId(firm.enterpriseId),
      String(firm.ownerAgentId),
    ]);
    const value = estimateCollateralValueCents({
      ...input,
      actorId: property.holderId,
      record: property,
      asItStands: true,
    });
    if (
      !holders.has(property.holderId) ||
      property.liens.length > 0 ||
      property.shares !== undefined ||
      value <= 0
    )
      return {
        ok: false,
        reason: refusal('firm-collateral-not-available', { collateral: collateralRef }),
      };
    return {
      ok: true,
      collateral: { kind: 'property', propertyId: property.propertyId },
      collateralValueCents: value,
    };
  }
  const held = firm.inventory[collateralRef] ?? 0;
  const pledgedElsewhere = openFirmLoans.reduce(
    (sum, loan) =>
      loan.collateral?.kind === 'goods' && loan.collateral.commodity === collateralRef
        ? sum + loan.collateral.quantity
        : sum,
    0,
  );
  const available = Math.max(0, held - pledgedElsewhere);
  const quantity =
    input.collateralQuantity === undefined
      ? Math.floor(available + 1e-9)
      : Math.floor(input.collateralQuantity);
  const unitPrice = referenceUnitPriceCents(
    input.state,
    input.manifest,
    input.policies,
    String(firm.ownerAgentId),
    collateralRef,
  );
  if (quantity <= 0 || quantity > available + 1e-9 || unitPrice === undefined || unitPrice <= 0)
    return {
      ok: false,
      reason: refusal('firm-collateral-not-available', { collateral: collateralRef }),
    };
  const value = Math.floor(quantity * unitPrice);
  return {
    ok: true,
    collateral: { kind: 'goods', commodity: collateralRef, quantity },
    collateralValueCents: value,
  };
}

export type FirmLoanQuoteResult =
  | {
      readonly ok: true;
      readonly dailyInterestRate: number;
      readonly baseDailyInterestRate: number;
      readonly ltvRatio: number | null;
      readonly breakdown: ReturnType<typeof quoteFirmLoanForBank>['breakdown'];
      readonly lendableReserveCents: number;
      readonly collateral?: FirmLoanCollateral;
      readonly collateralValueCents: number;
      readonly termDays: number;
      readonly maxLtvRatio: number;
      readonly unsecuredMaxLoanYuan: number;
      readonly maxLoanYuan: number;
    }
  | { readonly ok: false; readonly reason: RefusalReason };

export function firmLoanQuote(
  input: Ctx & {
    readonly firm: NonNullable<ReturnType<typeof firmById>>;
    readonly principalCents: number;
    readonly collateralRef?: string;
    readonly collateralQuantity?: number;
  },
): FirmLoanQuoteResult {
  const terms = input.manifest.townDefinition?.credit.firm;
  if (terms === undefined || input.policies.credit === undefined)
    return { ok: false, reason: refusal('bank-unavailable') };
  const collateral = resolveFirmLoanCollateral(input);
  if (!collateral.ok) return { ok: false, reason: collateral.reason };
  const collateralValueCents = collateral.collateralValueCents;
  const quote = quoteFirmLoanForBank({
    bank: input.state.world.bank,
    borrowerParty: firmBorrowerId(input.firm.enterpriseId),
    principalCents: input.principalCents,
    collateralValueCents,
    policy: input.policies.credit,
    terms,
  });
  return {
    ok: true,
    ...quote,
    ...(collateral.collateral === undefined ? {} : { collateral: collateral.collateral }),
    collateralValueCents,
    termDays: terms.termDays,
    maxLtvRatio: terms.maxLtvRatio,
    unsecuredMaxLoanYuan: terms.unsecuredMaxLoanCents / 100,
    maxLoanYuan: terms.maxLoanCents / 100,
  };
}

export type FirmLoanIssuePlan =
  | {
      readonly ok: true;
      readonly loanId: string;
      readonly principalCents: number;
      readonly dailyInterestRate: number;
      readonly termDays: number;
      readonly collateral?: FirmLoanCollateral;
      readonly guarantorId?: string;
      readonly collateralValueCents: number;
      readonly events: readonly WorldEvent[];
    }
  | { readonly ok: false; readonly reason: RefusalReason };

export function planFirmLoanWorldEvents(
  input: Ctx & {
    readonly firm: NonNullable<ReturnType<typeof firmById>>;
    readonly principalCents: number;
    readonly collateralRef?: string;
    readonly collateralQuantity?: number;
    readonly guarantorId?: string;
    readonly requestId: string;
    readonly nextSequence: number;
  },
): FirmLoanIssuePlan {
  const terms = input.manifest.townDefinition?.credit.firm;
  const policy = input.policies.credit;
  if (terms === undefined || policy === undefined)
    return { ok: false, reason: refusal('bank-unavailable') };
  if (input.firm.status !== 'active') return { ok: false, reason: refusal('enterprise is closed') };
  if (input.guarantorId !== undefined && input.state.world.agents[input.guarantorId] === undefined)
    return { ok: false, reason: refusal('guarantor-invalid', { guarantorId: input.guarantorId }) };
  const resolved = resolveFirmLoanCollateral(input);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  const loanId = asLoanId(`${input.requestId}:firm-loan`);
  const at = input.state.world.clock.now;
  const decision = decideIssueFirmLoan({
    bank: input.state.world.bank,
    loanId,
    borrowerParty: firmBorrowerId(input.firm.enterpriseId),
    principalCents: input.principalCents,
    ...(resolved.collateral === undefined ? {} : { collateral: resolved.collateral }),
    collateralValueCents: resolved.collateralValueCents,
    ...(input.guarantorId === undefined ? {} : { guarantorId: input.guarantorId }),
    issuedAt: at,
    policy,
    terms,
    riskPolicy: CREDIT_RISK_POLICY,
  });
  if (decision.status === 'rejected') return { ok: false, reason: decision.reason };
  const ev = decision.events[0]!;
  if (ev.type !== 'LoanIssued') return { ok: false, reason: 'unexpected-firm-loan-decision' };
  const bank = input.state.world.bank!;
  const facts: { type: string; payload: unknown }[] = [
    {
      type: 'LoanIssued',
      payload: {
        loanId: ev.loanId,
        borrowerAgentId: ev.borrowerAgentId,
        principal: ev.principal,
        dailyInterestRate: ev.dailyInterestRate,
        termDays: ev.termDays,
        issuedAt: ev.issuedAt,
        borrowerPreviousBalance: input.firm.balance,
        borrowerNextBalance: input.firm.balance + ev.principal,
        bankPreviousBalance: bank.balance,
        bankNextBalance: bank.balance - ev.principal,
        policyVersion: policy.policyVersion,
        ...(ev.collateral === undefined ? {} : { collateral: ev.collateral }),
        ...(ev.guarantorId === undefined ? {} : { guarantorId: ev.guarantorId }),
        ...(ev.rateBreakdown === undefined ? {} : { rateBreakdown: ev.rateBreakdown }),
      },
    },
  ];
  if (ev.collateral?.kind === 'property') {
    const lien = handlePropertyLien({
      projection: input.state.world,
      propertyId: ev.collateral.propertyId,
      lienId: mortgageLienIdFor(ev.loanId),
      kind: 'mortgage',
      holderId: TOWN_BANK_ACCOUNT_OWNER_ID,
      amount: ev.principal,
      at,
    });
    if (!lien.accepted) return { ok: false, reason: lien.reason };
    facts.push(...lien.facts.map((fact) => ({ type: fact.type, payload: fact.payload })));
  }
  return {
    ok: true,
    loanId: ev.loanId,
    principalCents: ev.principal,
    dailyInterestRate: ev.dailyInterestRate,
    termDays: ev.termDays,
    ...(ev.collateral === undefined ? {} : { collateral: ev.collateral }),
    ...(ev.guarantorId === undefined ? {} : { guarantorId: ev.guarantorId }),
    collateralValueCents: resolved.collateralValueCents,
    events: wrapWorld(input.manifest, input.requestId, input.nextSequence, at, facts),
  };
}

export type FirmLoanRepayPlan =
  | {
      readonly ok: true;
      readonly loanId: string;
      readonly paidCents: number;
      readonly interestPaidCents: number;
      readonly principalPaidCents: number;
      readonly remainingDebtCents: number;
      readonly status: 'active' | 'repaid';
      readonly events: readonly WorldEvent[];
    }
  | { readonly ok: false; readonly reason: RefusalReason };

export function planFirmLoanRepay(
  input: Ctx & {
    readonly firm: NonNullable<ReturnType<typeof firmById>>;
    readonly loanId?: string;
    readonly amountCents: number;
    readonly requestId: string;
    readonly nextSequence: number;
  },
): FirmLoanRepayPlan {
  const bank = input.state.world.bank;
  const policy = input.policies.credit;
  if (bank === undefined || policy === undefined)
    return { ok: false, reason: refusal('bank-unavailable') };
  const firmParty = firmBorrowerId(input.firm.enterpriseId);
  const myLoans = Object.values(bank.loans)
    .filter(
      (l) =>
        l.borrowerAgentId === firmParty &&
        (l.status === 'active' || isUnresolvedDefault(l)) &&
        outstandingLoanDebt(l) > 0,
    )
    .sort((a, b) => {
      const aD = isUnresolvedDefault(a) ? 0 : 1;
      const bD = isUnresolvedDefault(b) ? 0 : 1;
      return aD - bD || a.issuedAt - b.issuedAt || a.loanId.localeCompare(b.loanId, 'en');
    });
  const target =
    input.loanId === undefined
      ? myLoans[0]
      : bank.loans[input.loanId]?.borrowerAgentId === firmParty
        ? bank.loans[input.loanId]
        : undefined;
  if (target === undefined) return { ok: false, reason: refusal('loan-not-found') };
  const owed = Math.ceil(outstandingLoanDebt(target));
  if (owed <= 0) return { ok: false, reason: refusal('loan-not-found') };
  const payAmount = Math.min(owed, Math.round(input.amountCents));
  if (payAmount <= 0 || input.firm.balance < payAmount)
    return {
      ok: false,
      reason: refusal('balance-short', {
        requiredCents: payAmount,
        availableCents: Math.floor(input.firm.balance),
      }),
    };
  const at = input.state.world.clock.now;
  const events: WorldEvent[] = [];
  let paidCents = 0,
    interestPaidCents = 0,
    principalPaidCents = 0,
    remainingDebtCents = owed,
    status: 'active' | 'repaid' = 'active';
  if (isUnresolvedDefault(target)) {
    const decision = decideRecoverDefaultedLoan({
      bank,
      loanId: target.loanId,
      amount: payAmount,
      recoveredAt: at,
      riskPolicy: CREDIT_RISK_POLICY,
    });
    if (decision.status === 'rejected') return { ok: false, reason: decision.reason };
    const ev = decision.events[0]!;
    if (ev.type !== 'DefaultedLoanRecovered')
      return { ok: false, reason: 'unexpected-repay-decision' };
    paidCents = ev.paidAmount;
    interestPaidCents = ev.interestPaid;
    principalPaidCents = ev.principalPaid;
    remainingDebtCents = Math.max(0, owed - paidCents);
    status = remainingDebtCents <= 0 ? 'repaid' : 'active';
    events.push(
      ...wrapWorld(input.manifest, `${input.requestId}:rec`, input.nextSequence, at, [
        {
          type: 'DefaultedLoanRecovered',
          payload: {
            loanId: ev.loanId,
            borrowerAgentId: ev.borrowerAgentId,
            recoveredAt: ev.recoveredAt,
            paidAmount: ev.paidAmount,
            interestPaid: ev.interestPaid,
            principalPaid: ev.principalPaid,
            borrowerPreviousBalance: input.firm.balance,
            borrowerNextBalance: input.firm.balance - ev.paidAmount,
            bankPreviousBalance: bank.balance,
            bankNextBalance: bank.balance + ev.paidAmount,
            riskPolicyVersion: CREDIT_RISK_POLICY.version,
          },
        },
      ]),
    );
  } else {
    const decision = decideRepayLoan({
      bank,
      loanId: target.loanId,
      amount: payAmount,
      repaidAt: at,
    });
    if (decision.status === 'rejected') return { ok: false, reason: decision.reason };
    const ev = decision.events[0]!;
    if (ev.type !== 'LoanRepaid') return { ok: false, reason: 'unexpected-repay-decision' };
    paidCents = ev.paidAmount;
    interestPaidCents = ev.interestPaid;
    principalPaidCents = ev.principalPaid;
    status = ev.status;
    remainingDebtCents = status === 'repaid' ? 0 : Math.max(0, owed - paidCents);
    events.push(
      ...wrapWorld(input.manifest, `${input.requestId}:rep`, input.nextSequence, at, [
        {
          type: 'LoanRepaid',
          payload: {
            loanId: ev.loanId,
            borrowerAgentId: ev.borrowerAgentId,
            settledAt: ev.settledAt,
            interestAccrued: ev.interestAccrued,
            paidAmount: ev.paidAmount,
            interestPaid: ev.interestPaid,
            principalPaid: ev.principalPaid,
            missedPayments: ev.missedPayments,
            status: ev.status,
            borrowerPreviousBalance: input.firm.balance,
            borrowerNextBalance: input.firm.balance - ev.paidAmount,
            bankPreviousBalance: bank.balance,
            bankNextBalance: bank.balance + ev.paidAmount,
            policyVersion: policy.policyVersion,
          },
        },
      ]),
    );
  }
  if (remainingDebtCents <= 0) {
    const lien = findMortgageLienForLoan(input.state.world, target.loanId);
    if (lien !== undefined) {
      const release = handlePropertyLienRelease({
        projection: input.state.world,
        propertyId: lien.propertyId,
        lienId: lien.lienId,
        actorId: TOWN_BANK_ACCOUNT_OWNER_ID,
        at,
      });
      if (release.accepted)
        events.push(
          ...wrapWorld(
            input.manifest,
            `${input.requestId}:rel`,
            input.nextSequence + events.length,
            at,
            release.facts.map((f) => ({ type: f.type, payload: f.payload })),
          ),
        );
    }
  }
  return {
    ok: true,
    loanId: target.loanId,
    paidCents,
    interestPaidCents,
    principalPaidCents,
    remainingDebtCents,
    status,
    events,
  };
}

/** Bank cadence for firm loans: lien cleanup on payoff, daily firm installments, default collateral/guarantor. */
export function settleFirmBankLoansNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { manifest, policies } = input;
  const policy = policies.credit;
  const terms = manifest.townDefinition?.credit.firm;
  if (input.state.world.bank === undefined || policy === undefined || terms === undefined)
    return undefined;
  const at = input.state.world.clock.now;
  let running = input.state;
  let effects: OpenSocietyEffects = {};
  let idSeq = 0;
  const step = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  const stepFacts = (facts: readonly { readonly type: string; readonly payload: unknown }[]) => {
    if (facts.length === 0) return;
    const events = facts.map(
      (fact, index) =>
        createEventEnvelope({
          id: `${input.requestId}:firm-${++idSeq}-${index}`,
          simulationId: manifest.simulationId,
          type: fact.type,
          occurredAt: at,
          sequence: running.worldSequence + 1 + index,
          payload: fact.payload,
        }) as unknown as WorldEvent,
    );
    step({ worldEvents: events });
  };

  // Liens of loans that no longer carry debt leave the registry.
  const registry = propertyRegistryOf(running.world);
  const releaseFacts: { type: string; payload: unknown }[] = [];
  for (const record of Object.values(registry.records)) {
    for (const lien of record.liens) {
      if (lien.holderId !== TOWN_BANK_ACCOUNT_OWNER_ID) continue;
      const loan = Object.values(running.world.bank!.loans).find(
        (one) => mortgageLienIdFor(one.loanId) === lien.lienId,
      );
      if (loan === undefined || firmIdOfBorrower(loan.borrowerAgentId) === undefined) continue;
      if (loan.status !== 'active' && !isUnresolvedDefault(loan)) {
        const rel = handlePropertyLienRelease({
          projection: running.world,
          propertyId: record.propertyId,
          lienId: lien.lienId,
          actorId: TOWN_BANK_ACCOUNT_OWNER_ID,
          at,
        });
        if (rel.accepted)
          for (const f of rel.facts) releaseFacts.push({ type: f.type, payload: f.payload });
      }
    }
  }
  stepFacts(releaseFacts);

  // Daily firm installments from firm cash, each crossed loan day one by one.
  const accrual = evaluateFirmLoanAccrual({
    bank: running.world.bank!,
    now: at,
    policy,
    riskPolicy: CREDIT_RISK_POLICY,
    firmCashOf: (party) => {
      const fid = firmIdOfBorrower(party);
      return fid === undefined ? undefined : running.world.enterprises[fid]?.balance;
    },
  });
  if (accrual.events.length > 0) {
    let localBank = running.world.bank!;
    const localCash = new Map<string, number>();
    const facts: { type: string; payload: unknown }[] = [];
    for (const domainEvent of accrual.events) {
      if (domainEvent.type !== 'LoanInstallmentCollected') continue;
      const firmId = firmIdOfBorrower(domainEvent.borrowerAgentId)!;
      const firmPrev =
        localCash.get(domainEvent.borrowerAgentId) ?? running.world.enterprises[firmId]!.balance;
      const firmNext = firmPrev - domainEvent.cashPaid;
      const bankPrev = localBank.balance;
      localBank = applyCreditEvent(localBank, domainEvent);
      localCash.set(domainEvent.borrowerAgentId, firmNext);
      facts.push({
        type: 'LoanInstallmentCollected',
        payload: {
          loanId: domainEvent.loanId,
          borrowerAgentId: domainEvent.borrowerAgentId,
          settledAt: domainEvent.settledAt,
          interestAccrued: domainEvent.interestAccrued,
          cashPaid: domainEvent.cashPaid,
          depositSetOff: domainEvent.depositSetOff,
          interestPaid: domainEvent.interestPaid,
          principalPaid: domainEvent.principalPaid,
          missedPayments: domainEvent.missedPayments,
          status: domainEvent.status,
          borrowerPreviousBalance: firmPrev,
          borrowerNextBalance: firmNext,
          bankPreviousBalance: bankPrev,
          bankNextBalance: localBank.balance,
          policyVersion: policy.policyVersion,
          riskPolicyVersion: CREDIT_RISK_POLICY.version,
        },
      });
    }
    stepFacts(facts);
  }

  // Defaulted firm loans: enforce collateral once, then a signed guarantor.
  const defaultedIds = Object.values(running.world.bank!.loans)
    .filter(
      (loan) =>
        firmIdOfBorrower(loan.borrowerAgentId) !== undefined &&
        isUnresolvedDefault(loan) &&
        loan.collateral !== undefined &&
        loan.collateralEnforcedAt === undefined,
    )
    .map((loan) => loan.loanId)
    .sort();

  for (const id of defaultedIds) {
    const loan = running.world.bank!.loans[id];
    if (loan === undefined || !isUnresolvedDefault(loan)) continue;
    const firmId = firmIdOfBorrower(loan.borrowerAgentId);
    if (firmId === undefined) continue;
    const firm = running.world.enterprises[firmId];
    if (firm === undefined) continue;
    const collateral = loan.collateral!;
    const owed = () => Math.ceil(outstandingLoanDebt(running.world.bank!.loans[id]!));

    if (collateral.kind === 'property') {
      const record: PropertyRecord | undefined = propertyRegistryOf(running.world).records[
        collateral.propertyId
      ];
      const lien = record === undefined ? undefined : findMortgageLienForLoan(running.world, id);
      if (record !== undefined && lien !== undefined) {
        const worthCents = estimateCollateralValueCents({
          state: running,
          manifest,
          policies,
          actorId: record.holderId,
          record,
          asItStands: true,
        });
        const title = handlePropertySecurityForeclosure({
          projection: running.world,
          propertyId: record.propertyId,
          lienId: lien.lienId,
          holderId: BUILDERS_PARTY,
          transferId: `${input.requestId}:foreclose:${id}`,
          at,
          soldForCents: worthCents,
        });
        if (title.accepted) {
          step(propertyFacts(running, manifest, `${input.requestId}:title:${id}`, [title]));
          const paid = agreementSettlementEvent({
            projection: running.world,
            ref: id,
            reason: 'security',
            transfers: [
              { from: BUILDERS_PARTY, to: enterprisePartyId(firmId), amount: worthCents },
            ],
            requestId: `${input.requestId}:proceeds:${id}`,
            simulationId: manifest.simulationId,
            nextSequence: running.worldSequence + 1,
          });
          if (paid.accepted) {
            step({ worldEvents: [paid.event] });
            const currentOwed = owed();
            const fromProceeds = Math.min(currentOwed, worthCents);
            if (fromProceeds > 0) {
              const repaid = planFirmLoanRepay({
                state: running,
                manifest,
                policies,
                firm: running.world.enterprises[firmId]!,
                loanId: id,
                amountCents: fromProceeds,
                requestId: `${input.requestId}:collrepay:${id}`,
                nextSequence: running.worldSequence + 1,
              });
              if (repaid.ok) step({ worldEvents: repaid.events });
            }
          }
        }
      }
    } else if (collateral.kind === 'goods') {
      const firmNow = running.world.enterprises[firmId]!;
      const held = Math.floor(firmNow.inventory[collateral.commodity] ?? 0);
      const quantity = Math.min(collateral.quantity, held);
      if (quantity > 0) {
        const price = referenceUnitPriceCents(
          running,
          manifest,
          policies,
          String(firmNow.ownerAgentId),
          collateral.commodity,
        );
        const proceeds = price === undefined ? 0 : Math.floor(quantity * price);
        if (proceeds > 0) {
          const sold = agreementSettlementEvent({
            projection: running.world,
            ref: id,
            reason: 'security',
            transfers: [{ from: BUILDERS_PARTY, to: enterprisePartyId(firmId), amount: proceeds }],
            goods: [
              {
                from: enterprisePartyId(firmId),
                to: BUILDERS_PARTY,
                commodity: collateral.commodity,
                quantity,
              },
            ],
            requestId: `${input.requestId}:goods:${id}`,
            simulationId: manifest.simulationId,
            nextSequence: running.worldSequence + 1,
          });
          if (sold.accepted) {
            step({ worldEvents: [sold.event] });
            const fromProceeds = Math.min(owed(), proceeds);
            if (fromProceeds > 0) {
              const repaid = planFirmLoanRepay({
                state: running,
                manifest,
                policies,
                firm: running.world.enterprises[firmId]!,
                loanId: id,
                amountCents: fromProceeds,
                requestId: `${input.requestId}:goodrepay:${id}`,
                nextSequence: running.worldSequence + 1,
              });
              if (repaid.ok) step({ worldEvents: repaid.events });
            }
          }
        }
      }
    } else {
      const valueCents = Math.min(collateral.valueCents, Math.floor(firm.equipmentValue ?? 0));
      const currentOwed = owed();
      if (valueCents > 0 && currentOwed > 0) {
        const saleValue = valueCents;
        const disposal = planFirmEquipmentDisposal({
          enterpriseId: firmId,
          equipmentValueCents: running.world.enterprises[firmId]!.equipmentValue ?? 0,
          valueCents: saleValue,
          proceedsCents: saleValue,
          reason: 'loan-collateral',
          at,
          transactionId: `${input.requestId}:eq:${id}:asset`,
        });
        if (disposal.accepted) {
          stepFacts([
            {
              type: 'FirmEquipmentDisposed',
              payload: disposal.payload,
            },
          ]);
          const fromProceeds = Math.min(owed(), saleValue);
          if (fromProceeds > 0) {
            const repaid = planFirmLoanRepay({
              state: running,
              manifest,
              policies,
              firm: running.world.enterprises[firmId]!,
              loanId: id,
              amountCents: fromProceeds,
              requestId: `${input.requestId}:eqrepay:${id}`,
              nextSequence: running.worldSequence + 1,
            });
            if (repaid.ok) step({ worldEvents: repaid.events });
          }
        }
      }
    }

    const afterCollateral = running.world.bank!.loans[id];
    if (afterCollateral === undefined || !isUnresolvedDefault(afterCollateral)) continue;
    // A co-signing guarantor takes over the unpaid balance and answers with their own cash.
    if (loan.guarantorId !== undefined && running.world.agents[loan.guarantorId] !== undefined) {
      stepFacts([
        {
          type: 'LoanAssumed',
          payload: {
            loanId: id,
            borrowerAgentId: afterCollateral.borrowerAgentId,
            heirAgentId: loan.guarantorId,
            assumedAt: at,
          },
        },
      ]);
      const assumed = running.world.bank!.loans[id]!;
      const guarantor = running.world.agents[loan.guarantorId]!;
      const pay = Math.min(Math.floor(guarantor.balance), Math.ceil(outstandingLoanDebt(assumed)));
      if (pay > 0) {
        const rec = decideRecoverDefaultedLoan({
          bank: running.world.bank,
          loanId: assumed.loanId as LoanId,
          amount: pay,
          recoveredAt: at,
          riskPolicy: CREDIT_RISK_POLICY,
        });
        if (rec.status === 'accepted' && rec.events[0]?.type === 'DefaultedLoanRecovered') {
          const ev = rec.events[0];
          stepFacts([
            {
              type: 'DefaultedLoanRecovered',
              payload: {
                ...ev,
                borrowerPreviousBalance: guarantor.balance,
                borrowerNextBalance: guarantor.balance - ev.paidAmount,
                bankPreviousBalance: running.world.bank!.balance,
                bankNextBalance: running.world.bank!.balance + ev.paidAmount,
                riskPolicyVersion: CREDIT_RISK_POLICY.version,
              },
            },
          ]);
        }
      }
      continue;
    }

    // Still an unresolved firm default without a guarantor: mark collateral spent once.
    const current = running.world.bank!.loans[id]!;
    stepFacts([
      {
        type: 'LoanDebtAdjusted',
        payload: {
          loanId: current.loanId,
          borrowerAgentId: current.borrowerAgentId,
          adjustedAt: at,
          principalAfter: current.principal,
          interestAfter: current.accruedInterest,
          termDaysAfter: current.termDays,
          missedPaymentsAfter: current.missedPayments,
          statusAfter: 'defaulted',
          reason: 'collateral-enforced',
          collateralEnforcedAt: at,
        },
      },
    ]);
  }
  return Object.keys(effects).length === 0 ? undefined : effects;
}
