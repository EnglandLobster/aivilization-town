import {
  applyEnterpriseDomainEvent,
  decideEnableEarnedPayroll,
  decideStartEarnedLabor,
  decideAccrueEarnedLabor,
  decidePayEarnedWage,
  type EarnedPayrollEvent,
  type EnterpriseState,
} from '@aivilization/enterprise';
import {
  earnedLaborWithholding,
  socialPaymentDelta,
  type EarnedLaborCompensation,
} from '@aivilization/society';
import { asAgentId } from '@aivilization/sim-core';
import { laborPaymentTransaction } from './residentLaborAccounting';
import { assertMoneySupplyDelta, type AccountingTransaction } from '@aivilization/economy';

export type EarnedWorkFact = {
  readonly actorId: string;
  readonly startedAt: number;
  readonly plannedMs: number;
  readonly settledAt: number;
  readonly elapsedMs: number;
  readonly ended: boolean;
};
export type EarnedCompensationSocial = {
  readonly employeeCents: number;
  readonly employerPaidCents: number;
  readonly employerOwedCents: number;
};

export type EarnedCompensationPayload = {
  readonly payroll: readonly EarnedPayrollEvent[];
  readonly withheldCents: number;
  readonly transactions: readonly AccountingTransaction[];
  readonly social?: EarnedCompensationSocial;
};

function computeSocial(input: {
  readonly terms: EarnedLaborCompensation;
  readonly claimPaidCents: number;
  readonly paidCents: number;
  readonly taxCents: number;
  readonly enterpriseCashCents: number;
  readonly paySocial: boolean;
}): EarnedCompensationSocial | undefined {
  if ((input.terms.employeeSocialCents ?? 0) === 0 && (input.terms.employerSocialCents ?? 0) === 0)
    return undefined;
  if (!input.paySocial || input.paidCents === 0)
    return { employeeCents: 0, employerPaidCents: 0, employerOwedCents: 0 };
  const delta = socialPaymentDelta({
    terms: input.terms,
    previousPaidCents: input.claimPaidCents - input.paidCents,
    paymentGrossCents: input.paidCents,
    paymentTaxCents: input.taxCents,
  });
  const employerPaidCents = Math.min(
    delta.employerCents,
    Math.max(0, Math.floor(input.enterpriseCashCents)),
  );
  return {
    employeeCents: delta.employeeCents,
    employerPaidCents,
    employerOwedCents: delta.employerCents - employerPaidCents,
  };
}

function socialEqual(
  a: EarnedCompensationSocial | undefined,
  b: EarnedCompensationSocial | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.employeeCents === b.employeeCents &&
    a.employerPaidCents === b.employerPaidCents &&
    a.employerOwedCents === b.employerOwedCents
  );
}

/** Check persisted facts against the caller's source proof; never requote historical wages or tax. */
export function applyEarnedCompensationProof(input: {
  readonly enterprise: EnterpriseState;
  readonly claimId: string;
  readonly actorId: string;
  readonly terms: EarnedLaborCompensation;
  readonly previousWithheldCents: number;
  readonly payload: EarnedCompensationPayload;
  readonly transactionId: string;
  readonly work?: EarnedWorkFact;
  readonly paySocial?: boolean;
}) {
  let enterprise = input.enterprise,
    paidCents = 0,
    recorded = 0;
  const existing = enterprise.earnedPayroll?.claims[input.claimId];
  if (!input.payload.payroll.length || input.payload.payroll.length > 3)
    throw Error('invalid-earned-compensation-events');
  for (const event of input.payload.payroll) {
    if (event.type === 'EnterpriseEarnedPayrollEnabled') {
      if (existing || enterprise.earnedPayroll || !input.work)
        throw Error('labor-payroll-activation-mismatch');
    } else if (event.type === 'EnterpriseEarnedWageRecorded') {
      recorded++;
      const c = event.claim,
        w = input.work;
      if (
        !w ||
        c.id !== input.claimId ||
        c.actorId !== input.actorId ||
        c.actorId !== w.actorId ||
        c.laborId !== input.claimId ||
        c.startedAt !== w.startedAt ||
        c.plannedMs !== w.plannedMs ||
        c.totalWageCents !== input.terms.grossCents ||
        c.elapsedMs !== w.elapsedMs ||
        c.settledAt !== w.settledAt ||
        c.status !== (w.ended ? 'ended' : 'active')
      )
        throw Error('labor-earned-claim-proof-mismatch');
    } else {
      if (event.claimId !== input.claimId || event.actorId !== input.actorId || !existing)
        throw Error('labor-creditor-proof-mismatch');
      paidCents += event.amountCents;
    }
    enterprise = applyEnterpriseDomainEvent(enterprise, event);
  }
  if (recorded !== (input.work ? 1 : 0)) throw Error('labor-earned-progress-required');
  const claim = enterprise.earnedPayroll!.claims[input.claimId];
  if (!claim || claim.actorId !== input.actorId) throw Error('labor-creditor-proof-mismatch');
  const withheld = earnedLaborWithholding(input.terms, claim.paidCents);
  if (input.payload.withheldCents !== withheld || withheld < input.previousWithheldCents)
    throw Error('labor-withholding-proof-mismatch');
  const tax = withheld - input.previousWithheldCents;
  const social = computeSocial({
    terms: input.terms,
    claimPaidCents: claim.paidCents,
    paidCents,
    taxCents: tax,
    enterpriseCashCents: enterprise.balance,
    paySocial: input.paySocial !== false,
  });
  if (!socialEqual(input.payload.social, social)) throw Error('labor-social-proof-mismatch');
  const expected = laborPaymentTransaction({
    transactionId: input.transactionId,
    enterpriseId: enterprise.enterpriseId,
    actorId: input.actorId,
    paidCents,
    taxCents: tax,
    ...(social === undefined
      ? {}
      : {
          social: {
            employeeCents: social.employeeCents,
            employerPaidCents: social.employerPaidCents,
          },
        }),
  });
  const actual = input.payload.transactions;
  if (
    actual.length !== expected.length ||
    actual.some((t, i) => {
      const x = expected[i]!;
      return (
        t.transactionId !== x.transactionId ||
        t.reason !== x.reason ||
        t.entries.length !== x.entries.length ||
        t.entries.some(
          (entry, j) =>
            entry.amount !== x.entries[j]!.amount ||
            entry.account.accountId !== x.entries[j]!.account.accountId ||
            entry.account.sector !== x.entries[j]!.account.sector,
        )
      );
    })
  )
    throw Error('labor-accounting-proof-mismatch');
  for (const transaction of actual) assertMoneySupplyDelta({ transaction, moneySupplyDelta: 0 });
  return { enterprise, paidCents, withheld, tax, social };
}
/** Shared financial orchestration; each caller must supply its own authoritative body/source proof. */
export function decideEarnedCompensation(input: {
  readonly enterprise: EnterpriseState;
  readonly claimId: string;
  readonly terms: EarnedLaborCompensation;
  readonly previouslyWithheldCents: number;
  readonly pay: boolean;
  readonly transactionId: string;
  readonly work?: EarnedWorkFact;
  readonly paySocial?: boolean;
}) {
  let enterprise = input.enterprise;
  const payroll: EarnedPayrollEvent[] = [];
  const apply = (d: ReturnType<typeof decideEnableEarnedPayroll>) => {
    if (!d.accepted) throw Error(d.reason);
    enterprise = applyEnterpriseDomainEvent(enterprise, d.event);
    payroll.push(d.event);
  };
  if (!enterprise.earnedPayroll) apply(decideEnableEarnedPayroll(enterprise));
  if (input.work) {
    const c = enterprise.earnedPayroll!.claims[input.claimId],
      w = input.work;
    apply(
      c
        ? decideAccrueEarnedLabor({
            enterprise,
            claimId: c.id,
            expectedRevision: c.revision,
            through: w.settledAt,
            elapsedMs: w.elapsedMs,
            ended: w.ended,
          })
        : decideStartEarnedLabor({
            enterprise,
            actorId: asAgentId(w.actorId),
            id: input.claimId,
            laborId: input.claimId,
            at: w.startedAt,
            plannedMs: w.plannedMs,
            totalWageCents: input.terms.grossCents,
          }),
    );
  }
  let paidCents = 0;
  if (input.pay) {
    const c = enterprise.earnedPayroll!.claims[input.claimId];
    if (!c) throw Error('earned-wage-claim-missing');
    const paid = decidePayEarnedWage({
      enterprise,
      actorId: c.actorId,
      claimId: c.id,
      expectedRevision: c.revision,
    });
    if (paid.accepted) {
      if (paid.event.type !== 'EnterpriseEarnedWagePaid') throw Error('invalid-payroll-decision');
      paidCents = paid.event.amountCents;
      apply(paid);
    } else if (!input.work || paid.reason !== 'no-payable-earned-wage') throw Error(paid.reason);
  }
  const claim = enterprise.earnedPayroll!.claims[input.claimId];
  if (!claim) throw Error('earned-wage-claim-missing');
  const withheldCents = earnedLaborWithholding(input.terms, claim.paidCents);
  const taxCents = withheldCents - input.previouslyWithheldCents;
  const social = computeSocial({
    terms: input.terms,
    claimPaidCents: claim.paidCents,
    paidCents,
    taxCents,
    enterpriseCashCents: enterprise.balance,
    paySocial: input.paySocial !== false,
  });
  return {
    payroll,
    withheldCents,
    ...(social === undefined ? {} : { social }),
    transactions: laborPaymentTransaction({
      transactionId: input.transactionId,
      enterpriseId: enterprise.enterpriseId,
      actorId: claim.actorId,
      paidCents,
      taxCents,
      ...(social === undefined
        ? {}
        : {
            social: {
              employeeCents: social.employeeCents,
              employerPaidCents: social.employerPaidCents,
            },
          }),
    }),
  };
}
