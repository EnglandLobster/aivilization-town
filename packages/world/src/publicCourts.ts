import { decideCourtEscrowDivision, type CommerceState } from '@aivilization/commerce';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { TownCourtsVersion } from '@aivilization/governance';
import {
  applyCourtEvent,
  applyCourtTermsChange,
  applyCourtsSettlement,
  decideCourtAnswer,
  decideCourtFiling,
  decideCourtRuling,
  decideCourtTermsChange,
  decideCourtsSettlement,
  nextCourtsBoundary,
  publicEqual,
  type CourtEvent,
  type CourtRecordFacts,
  type CourtRecordRef,
  type CourtTermsChanged,
  type CourtsSettlement,
  type PublicProposal,
} from '@aivilization/governance';
import { createEventEnvelope, type RefusalReason, reasonOfError } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { applyResidentCommerceProjection } from './projectionReducers/residentCommerce';
import type { ResidentCommercePayload } from './residentCommerce';

/**
 * town-courts-v1 at the world boundary: filing and answering (a resident's commit), the court's
 * parameters and a judge's ruling (effects of a public decision or office act), and lapses at the
 * pending limit (a system commit). Every recorded fact is re-decided on the pre-state as proof.
 */
const no = (reason: RefusalReason) => ({ accepted: false as const, reason });
const alive = (w: WorldProjection) => (id: string) => Object.hasOwn(w.agents, id);

/**
 * The other parties of a commerce record as the actor may name them: the other side of an order or
 * deposit; for a payment request, its payers (the requester filing) or the requester (a payer
 * filing). Empty when the actor is not a party; undefined when there is no such record.
 */
export function courtCounterparties(
  w: WorldProjection,
  actorId: string,
  record: CourtRecordRef,
): readonly string[] | undefined {
  const c = w.residentCommerce;
  if (!c) return undefined;
  const own = <T>(table: Readonly<Record<string, T>>) =>
    Object.hasOwn(table, record.id) ? table[record.id] : undefined;
  if (record.kind === 'order') {
    const o = own(c.orders);
    if (!o) return undefined;
    return actorId === o.buyerId ? [o.sellerId] : actorId === o.sellerId ? [o.buyerId] : [];
  }
  if (record.kind === 'deposit') {
    const d = own(c.deposits);
    if (!d) return undefined;
    return actorId === d.payerId
      ? [d.beneficiaryId]
      : actorId === d.beneficiaryId
        ? [d.payerId]
        : [];
  }
  const r = own(c.requests);
  if (!r) return undefined;
  return actorId === r.requesterId ? r.payers : r.payers.includes(actorId) ? [r.requesterId] : [];
}

export type ResidentCourtCommand =
  | {
      readonly type: 'file';
      readonly record: CourtRecordRef;
      readonly respondentId?: string;
      readonly claim: string;
      readonly remedySought: string;
    }
  | { readonly type: 'answer'; readonly caseId: string; readonly text: string };
/** One filing (with its fee, filer to treasury) or one answer. */
export type ResidentCourtPayload = {
  readonly policyVersion: TownCourtsVersion;
  readonly event: Extract<CourtEvent, { type: 'CourtCaseFiled' | 'CourtCaseAnswered' }>;
  readonly feeTransaction?: AccountingTransaction;
};
function feeTransaction(eventId: string, filerId: string, fee: number) {
  return fee > 0
    ? createMoneyTransfer({
        transactionId: `${eventId}:filing-fee`,
        reason: 'court-filing-fee',
        from: economicAccount('agent', filerId),
        to: economicAccount('treasury', 'public-treasury'),
        amount: fee,
      })
    : undefined;
}
function decideResidentCourt(
  w: WorldProjection,
  actorId: string,
  command: ResidentCourtCommand,
  eventId: string,
): { accepted: true; payload: ResidentCourtPayload } | { accepted: false; reason: RefusalReason } {
  const s = w.publicCourts;
  if (!s) return no('courts-not-enabled');
  if (!w.agents[actorId]) return no('court-living-resident-required');
  const at = w.clock.now;
  if (command.type === 'answer') {
    const d = decideCourtAnswer(s, { actorId, at, caseId: command.caseId, text: command.text });
    if (!d.accepted) return d;
    if (d.event.type !== 'CourtCaseAnswered') return no('invalid-court-answer');
    return { accepted: true, payload: { policyVersion: s.policy.version, event: d.event } };
  }
  const counterparties = courtCounterparties(w, actorId, command.record);
  if (counterparties === undefined) return no('court-record-not-found');
  if (w.treasury === undefined) return no('court-treasury-missing');
  const d = decideCourtFiling(s, {
    actorId,
    at,
    record: command.record,
    counterparties,
    ...(command.respondentId === undefined ? {} : { respondentId: command.respondentId }),
    claim: command.claim,
    remedySought: command.remedySought,
    balance: w.agents[actorId].balance,
    alive: alive(w),
  });
  if (!d.accepted) return d;
  if (d.event.type !== 'CourtCaseFiled') return no('invalid-court-filing');
  const fee = feeTransaction(eventId, actorId, d.event.case.fee);
  return {
    accepted: true,
    payload: {
      policyVersion: s.policy.version,
      event: d.event,
      ...(fee ? { feeTransaction: fee } : {}),
    },
  };
}
export function residentCourtCommand(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly command: ResidentCourtCommand;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}): { accepted: true; events: readonly WorldEvent[] } | { accepted: false; reason: RefusalReason } {
  const eventId = `${input.requestId}:court`;
  const d = decideResidentCourt(input.projection, input.actorId, input.command, eventId);
  if (!d.accepted) return d;
  return {
    accepted: true,
    events: [
      createEventEnvelope({
        id: eventId,
        simulationId: input.simulationId,
        type: 'ResidentCourtCommitted' as const,
        sequence: input.nextSequence,
        occurredAt: input.projection.clock.now,
        payload: d.payload,
      }),
    ],
  };
}
/** Re-decides the recorded filing or answer on the pre-state; then moves exactly the fee. */
export function applyResidentCourtProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentCourtCommitted') return undefined;
  const p = e.payload;
  if (!w.publicCourts || p.policyVersion !== w.publicCourts.policy.version)
    throw Error('invalid-court-commit');
  if (e.occurredAt !== w.clock.now) throw Error('invalid-court-commit');
  const r = p.event;
  const command: ResidentCourtCommand =
    r.type === 'CourtCaseFiled'
      ? {
          type: 'file',
          record: r.case.record,
          respondentId: r.case.respondentId,
          claim: r.case.claim,
          remedySought: r.case.remedySought,
        }
      : { type: 'answer', caseId: r.caseId, text: r.text };
  const actorId = r.type === 'CourtCaseFiled' ? r.case.filerId : r.actorId;
  const expected = decideResidentCourt(w, actorId, command, e.id);
  if (!expected.accepted || !publicEqual(expected.payload, p))
    throw Error('court-commit-proof-mismatch');
  let next: WorldProjection = { ...w, publicCourts: applyCourtEvent(w.publicCourts, r) };
  const t = p.feeTransaction;
  if (t) {
    assertMoneySupplyDelta({ transaction: t, moneySupplyDelta: 0 });
    const fee = r.type === 'CourtCaseFiled' ? r.case.fee : 0;
    const agent = next.agents[actorId]!;
    if (agent.balance < fee || next.treasury === undefined)
      throw Error('court-commit-proof-mismatch');
    next = {
      ...next,
      agents: { ...next.agents, [actorId]: { ...agent, balance: agent.balance - fee } },
      treasury: next.treasury + fee,
    };
  }
  return next;
}

const sourceOf = (p: PublicProposal, actorId: string) => ({
  kind: 'public-decision' as const,
  proposalId: p.id,
  actorId,
  procedureRevision: p.procedureRevision,
});
/** `set-courts`: new terms, for cases filed from now on. */
export function decideCourtsAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
): { accepted: true; change: CourtTermsChanged } | { accepted: false; reason: RefusalReason } {
  const a = p.action;
  if (a.kind !== 'set-courts' || !w.publicCourts) return no('courts-not-enabled');
  try {
    return {
      accepted: true,
      change: decideCourtTermsChange({
        state: w.publicCourts,
        at: w.clock.now,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        source: sourceOf(p, actorId),
      }),
    };
  } catch (error) {
    return no(reasonOfError(error));
  }
}
export function applyCourtsAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: CourtTermsChanged,
): WorldProjection {
  const expected = decideCourtsAction(w, p, actorId);
  if (!expected.accepted || !publicEqual(expected.change, recorded))
    throw Error('public-courts-effect-mismatch');
  return { ...w, publicCourts: applyCourtTermsChange(w.publicCourts!, recorded) };
}

/** A ruling's recorded effects: the court fact, and the money and goods it moved. */
export type CourtRulingCommit = {
  readonly policyVersion: TownCourtsVersion;
  readonly event: Extract<CourtEvent, { type: 'CourtCaseRuled' }>;
  readonly commerce?: ResidentCommercePayload;
};
/**
 * `rule-case`, decided on current facts: what the record holds in escrow now and each party's
 * balance. The escrow is divided through commerce (the claimant's share to their side of the
 * record); an ordered payment moves what the payer has, payer to payee.
 */
export function decideCourtRulingEffect(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  eventId: string,
): { accepted: true; commit: CourtRulingCommit } | { accepted: false; reason: RefusalReason } {
  const a = p.action,
    s = w.publicCourts,
    commerce = w.residentCommerce;
  if (a.kind !== 'rule-case' || !s || !commerce) return no('courts-not-enabled');
  const c = Object.hasOwn(s.cases, a.caseId) ? s.cases[a.caseId] : undefined;
  const ref = c?.record;
  const held =
    ref?.kind === 'order'
      ? commerce.orders[ref.id]?.escrow
      : ref?.kind === 'deposit'
        ? commerce.deposits[ref.id]?.status === 'held'
          ? commerce.deposits[ref.id]!.held
          : 0
        : undefined;
  const record = c ? courtRecordFacts(commerce, c.record, c.respondentId) : undefined;
  const d = decideCourtRuling(s, {
    judgeId: actorId,
    at: w.clock.now,
    actId: p.id,
    action: a,
    held,
    balance: (id) => w.agents[id]?.balance ?? 0,
    alive: alive(w),
    // town-courts-v3: a ruling is bounded by the record itself (ignored before v3).
    ...(record ? { record } : {}),
  });
  if (!d.accepted) return d;
  if (d.event.type !== 'CourtCaseRuled' || !c) return no('invalid-court-ruling');
  const ruling = d.event.ruling;
  let payload: ResidentCommercePayload | undefined;
  if (ruling.escrow && (c.record.kind === 'order' || c.record.kind === 'deposit')) {
    // The claimant's share goes to their side: buyer or seller, payer or beneficiary.
    const first =
      c.record.kind === 'order'
        ? commerce.orders[c.record.id]!.buyerId
        : commerce.deposits[c.record.id]!.payerId;
    const division = decideCourtEscrowDivision(commerce, {
      record: { kind: c.record.kind, id: c.record.id },
      toFirst: c.filerId === first ? ruling.escrow.toClaimant : ruling.escrow.toRespondent,
      caseId: c.id,
      judgeId: actorId,
      at: w.clock.now,
      transactionId: `${eventId}:court`,
    });
    if (!division.accepted) return division;
    payload = {
      policyVersion: 'resident-commerce-v1',
      events: division.events,
      transactions: division.transactions,
      stockTransfers: division.stockTransfers,
    };
  } else if (ruling.payment && ruling.payment.paid > 0)
    payload = {
      policyVersion: 'resident-commerce-v1',
      events: [],
      transactions: [
        createMoneyTransfer({
          transactionId: `${eventId}:court-payment`,
          reason: 'court-ordered-payment',
          from: economicAccount('agent', ruling.payment.payerId),
          to: economicAccount('agent', ruling.payment.payeeId),
          amount: ruling.payment.paid,
        }),
      ],
      stockTransfers: [],
    };
  return {
    accepted: true,
    commit: {
      policyVersion: s.policy.version,
      event: d.event,
      ...(payload ? { commerce: payload } : {}),
    },
  };
}
export function applyCourtRulingEffect(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: CourtRulingCommit,
  e: WorldEvent,
): WorldProjection {
  const expected = decideCourtRulingEffect(w, p, actorId, e.id);
  if (!expected.accepted || !publicEqual(expected.commit, recorded))
    throw Error('court-ruling-proof-mismatch');
  const moved = recorded.commerce
    ? applyResidentCommerceProjection(
        w,
        {
          ...e,
          type: 'ResidentCommerceCommitted',
          payload: recorded.commerce,
        },
        { verifiedCourtRuling: true },
      )
    : w;
  if (!moved) throw Error('court-ruling-proof-mismatch');
  return { ...moved, publicCourts: applyCourtEvent(moved.publicCourts!, recorded.event) };
}

/** The next lapse while cases are pending; advances end there. */
export function nextPublicCourtsBoundary(w: WorldProjection): number | undefined {
  return nextCourtsBoundary(w.publicCourts);
}
export type PublicCourtsSettledPayload = { readonly settlement: CourtsSettlement };
/** Cases whose pending limit has passed now; undefined when none. Moves no money. */
export function publicCourtsSettledEvent(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent | undefined {
  const w = input.projection;
  if (!w.publicCourts) return undefined;
  const settlement = decideCourtsSettlement(w.publicCourts, w.clock.now);
  if (!settlement) return undefined;
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'PublicCourtsSettled' as const,
    payload: { settlement } satisfies PublicCourtsSettledPayload,
  });
}
export function applyPublicCourtsSettledProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PublicCourtsSettled') return undefined;
  if (!w.publicCourts || e.occurredAt !== w.clock.now) throw Error('invalid-courts-settlement');
  const expected = decideCourtsSettlement(w.publicCourts, w.clock.now);
  if (!expected || !publicEqual(expected, e.payload.settlement))
    throw Error('courts-settlement-proof-mismatch');
  return { ...w, publicCourts: applyCourtsSettlement(w.publicCourts, expected) };
}

/**
 * town-courts-v3: what the record a case is about says now. An order binds both parties to its
 * total; a deposit to its amount; a payment request binds its requester, and a payer only once
 * they paid on it (a request alone is one party's claim). `paidAmount` is what the respondent paid
 * on the record. Undefined when the record is gone.
 */
export function courtRecordFacts(
  commerce: CommerceState,
  ref: CourtRecordRef,
  respondentId: string,
): CourtRecordFacts | undefined {
  if (ref.kind === 'order') {
    const o = Object.hasOwn(commerce.orders, ref.id) ? commerce.orders[ref.id] : undefined;
    if (!o) return undefined;
    return {
      principalAmount: o.total,
      respondentAcknowledged: true,
      paidAmount: respondentId === o.buyerId ? Math.max(0, o.paid - o.refunded) : 0,
    };
  }
  if (ref.kind === 'deposit') {
    const d = Object.hasOwn(commerce.deposits, ref.id) ? commerce.deposits[ref.id] : undefined;
    if (!d) return undefined;
    return {
      principalAmount: d.amount,
      respondentAcknowledged: true,
      paidAmount: respondentId === d.payerId ? d.amount : 0,
    };
  }
  const r = Object.hasOwn(commerce.requests, ref.id) ? commerce.requests[ref.id] : undefined;
  if (!r) return undefined;
  const paid = r.paidBy.includes(respondentId);
  return {
    principalAmount: r.amountEach,
    respondentAcknowledged: respondentId === r.requesterId || paid,
    paidAmount: paid ? r.amountEach : 0,
  };
}
