import { AGREEMENT_CADENCE_MS, type BilateralLoanLedger } from '@aivilization/credit';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  handleBilateralLoanDueCommand,
  withoutProjectionDraft,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { securedCreditV1PolicyOf } from '../securedCreditV1';
import type { OpenSocietyState } from '../types';

/**
 * `loan-due-settlement-v1`: every bilateral loan settles at its due instants. The credit aggregate
 * already decides a due instant (`decideBilateralLoanDue`: paid from the borrower's cash when it
 * covers interest plus any principal due, else a breach fact, and after the contract's misses its
 * default clause); before gen2 nothing ever asked it, so a due date had no consequence. Due
 * instants in `(from, now]` are settled in time order, loans in contract-id order, each on the
 * projection the previous settlement left.
 */
export function loanDueEvents(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition;
  readonly simulationId: string;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
}): readonly WorldEvent[] {
  const w1 = input.state.w1;
  if (input.definition.gen2?.loanDues === undefined || w1 === undefined) return [];
  const policy = securedCreditV1PolicyOf(input.definition);
  if (policy === undefined) return [];
  const due: { readonly at: number; readonly contractId: string }[] = [];
  for (const [contractId, loan] of Object.entries(w1.loans.loans)) {
    if (loan.status !== 'active') continue;
    const schedule = loan.terms.due;
    const step = AGREEMENT_CADENCE_MS[schedule.cadence];
    const start = Math.max(input.from, loan.lastSettledAt);
    if (step === undefined) {
      if (
        schedule.cadence === 'one-off' &&
        schedule.firstDueAt > start &&
        schedule.firstDueAt <= input.now
      )
        due.push({ at: schedule.firstDueAt, contractId });
      continue;
    }
    for (let at = schedule.firstDueAt; at <= input.now; at += step)
      if (at > start) due.push({ at, contractId });
  }
  if (due.length === 0) return [];
  due.sort((a, b) => a.at - b.at || a.contractId.localeCompare(b.contractId));
  let ledger: BilateralLoanLedger = w1.loans;
  let pledges = w1.pledges;
  let projection: WorldProjection = input.state.world;
  let sequence = input.state.worldSequence + 1;
  const events: WorldEvent[] = [];
  const emit = (type: string, payload: unknown, at: number) => {
    const event = createEventEnvelope({
      id: `${input.requestId}:loan-due-${sequence}`,
      simulationId: input.simulationId,
      type,
      occurredAt: at,
      sequence,
      payload,
    }) as WorldEvent;
    projection = withoutProjectionDraft(() => applyWorldEvent(projection, event));
    events.push(event);
    sequence += 1;
  };
  for (const { at, contractId } of due) {
    const loan = ledger.loans[contractId];
    if (loan === undefined || loan.status !== 'active') continue;
    const result = handleBilateralLoanDueCommand({
      ledger,
      pledges,
      contractId,
      at,
      payerBalance: projection.agents[loan.terms.contract.borrowerId]?.balance ?? 0,
      policy,
      transactionId: `${input.requestId}:loan-due:${contractId}:${at}`,
    });
    if (!result.accepted) continue;
    for (const event of result.events) {
      if (event.type === 'BilateralLoanPaid')
        emit(
          'BilateralLoanPaid',
          {
            contractId: event.contractId,
            at: event.at,
            amount: event.amount,
            interestPaid: event.interestPaid,
            principalPaid: event.principalPaid,
            status: event.status,
            releasedPledgeIds: event.releasedPledgeIds,
            ...(result.transaction === undefined ? {} : { transaction: result.transaction }),
          },
          at,
        );
      else if (event.type === 'BilateralLoanBreached')
        emit(
          'BilateralLoanBreached',
          {
            contractId: event.contractId,
            breach: event.breach,
            missedMovements: event.missedMovements,
            accruedInterest: event.accruedInterest,
          },
          at,
        );
      else if (event.type === 'BilateralLoanDefaulted') {
        // The default clause moves exactly the pledged assets: one fact per transfer, then the
        // default itself, as the pledge register and the loan book fold them.
        const transfers = result.pledgeEvents.flatMap((pledge) =>
          pledge.type === 'PledgeDefaultTransferred' ? [pledge] : [],
        );
        for (const pledge of transfers)
          emit('PledgeDefaultTransferred', { ...pledge.transfer, assetKind: pledge.assetKind }, at);
        emit(
          'BilateralLoanDefaulted',
          {
            contractId: event.contractId,
            at: event.at,
            missedMovements: event.missedMovements,
            transfers: transfers.map((pledge) => pledge.transfer),
          },
          at,
        );
      }
    }
    ledger = result.next;
    pledges = result.nextPledges;
  }
  return events;
}

/** The next due instant after now of any active loan (an advance stops there to settle it). */
export function nextLoanDueBoundary(
  state: OpenSocietyState,
  definition: TownDefinition,
): number | undefined {
  const w1 = state.w1;
  if (definition.gen2?.loanDues === undefined || w1 === undefined) return undefined;
  const now = state.world.clock.now;
  let next: number | undefined;
  for (const loan of Object.values(w1.loans.loans)) {
    if (loan.status !== 'active') continue;
    const schedule = loan.terms.due;
    const step = AGREEMENT_CADENCE_MS[schedule.cadence];
    let at = schedule.firstDueAt;
    if (step === undefined) {
      if (schedule.cadence !== 'one-off') continue;
    } else if (at <= now) at += Math.ceil((now - at + 1) / step) * step;
    if (at > now && (next === undefined || at < next)) next = at;
  }
  return next;
}
