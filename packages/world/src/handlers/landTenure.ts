/**
 * `land-tenure-v1` world handler (W1 Track E): the application edge around the pure land-tenure
 * decisions. It parses a command, asks the owning context's lien port whether a pledged lease may
 * move, delegates every rule to `@aivilization/premises`, and attaches the one balanced money
 * movement a grant premium or a paid rent needs. It decides nothing about land, rent or breach
 * itself.
 */
import { reasonOfError, type RefusalReason, refusalCodeOf } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { DueSchedule } from '@aivilization/authority';
import {
  applyLandLeaseEvent,
  decideLeaseRentDue,
  decideLeaseTransfer,
  decidePublicLandGrant,
  decideSublease,
  type LandGrantPolicy,
  type LandLeaseEvent,
  type LandTenureLedger,
  type LeaseLienVerdict,
} from '@aivilization/premises';
import type { LienPort } from '../ports';
import {
  assertPublicLandTenureTerms,
  publicParameterRevision,
  type PublicLandTenureTerms,
  type PublicParameterDecision,
  type PublicParameterWorld,
  type PublicProposal,
} from '@aivilization/governance';

export type LandTenureCommand = {
  readonly id: string;
  readonly issuedAt: number;
  readonly payload: unknown;
};

export type LandTenureHandlerResult =
  | {
      readonly accepted: true;
      readonly events: readonly LandLeaseEvent[];
      readonly next: LandTenureLedger;
      readonly transaction?: AccountingTransaction;
    }
  | { readonly accepted: false; readonly reason: RefusalReason };

type LeasePayload = {
  readonly leaseId: string;
  readonly parcelId: string;
  readonly lessorId: string;
  readonly lesseeId: string;
  readonly use: string;
  readonly from: number;
  readonly to: number;
  readonly rentPerPeriod: number;
  readonly due: DueSchedule;
  readonly transferable?: boolean;
  readonly subleaseAllowed?: boolean;
  readonly parentLeaseId?: string;
  /** The public grant premium, present only when the public body grants the use right. */
  readonly premium?: number;
  /** When set, the grantee or lessee acts as this enterprise's account. */
  readonly asEnterpriseId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function parseLeasePayload(payload: unknown): LeasePayload {
  if (!isRecord(payload)) throw new Error('lease:shape');
  const strings = ['leaseId', 'parcelId', 'lessorId', 'lesseeId', 'use'] as const;
  for (const key of strings) if (!isName(payload[key])) throw new Error(`lease:${key}`);
  if (!isTime(payload.from) || !isTime(payload.to) || payload.to <= payload.from)
    throw new Error('lease:term');
  if (!isPositive(payload.rentPerPeriod)) throw new Error('lease:rent');
  if (!isRecord(payload.due)) throw new Error('lease:due');
  if (payload.transferable !== undefined && typeof payload.transferable !== 'boolean')
    throw new Error('lease:transferable');
  if (payload.subleaseAllowed !== undefined && typeof payload.subleaseAllowed !== 'boolean')
    throw new Error('lease:sublease');
  if (payload.parentLeaseId !== undefined && !isName(payload.parentLeaseId))
    throw new Error('lease:parent');
  if (payload.premium !== undefined && !isNonNegative(payload.premium))
    throw new Error('lease:premium');
  if (payload.asEnterpriseId !== undefined && !isName(payload.asEnterpriseId))
    throw new Error('lease:enterprise');
  return payload as LeasePayload;
}

function lienVerdict(lien: LienPort | undefined, assetId: string): LeaseLienVerdict | undefined {
  if (lien === undefined) return undefined;
  const decision = lien.mayMove(assetId);
  return decision.allowed ? { allowed: true } : { allowed: false, pledgeId: decision.pledgeId };
}

function payerAccount(payer: { readonly kind: 'agent' | 'enterprise'; readonly id: string }) {
  return economicAccount(payer.kind, payer.id);
}

/**
 * Signing a lease is one of three acts: the public body grants a parcel's use right under the
 * public grant policy, the current holder subleases inside its lease, or nothing else — a
 * non-holder cannot invent a lease on a parcel it does not hold.
 */
export function handleAgentSignLeaseCommand(input: {
  readonly command: LandTenureCommand;
  readonly ledger: LandTenureLedger;
  readonly grantPolicy?: LandGrantPolicy;
  readonly lien?: LienPort;
  /** The premium payer's spendable balance, checked before any grant premium moves. */
  readonly payerBalance?: number;
  readonly treasuryAccountId: string;
}): LandTenureHandlerResult {
  let payload: LeasePayload;
  try {
    payload = parseLeasePayload(input.command.payload);
  } catch (error) {
    return { accepted: false, reason: reasonOfError(error) };
  }
  const at = input.command.issuedAt;
  const decision =
    payload.parentLeaseId !== undefined
      ? decideSublease({
          ledger: input.ledger,
          parentLeaseId: payload.parentLeaseId,
          child: leaseOf(payload),
          at,
          ...(lienVerdict(input.lien, payload.parentLeaseId) === undefined
            ? {}
            : { lien: lienVerdict(input.lien, payload.parentLeaseId)! }),
        })
      : payload.lessorId === 'public'
        ? input.grantPolicy === undefined
          ? { accepted: false as const, reason: 'lease:grant-policy-required' }
          : decidePublicLandGrant({
              ledger: input.ledger,
              parcelId: payload.parcelId,
              policy: input.grantPolicy,
              at,
              leaseId: payload.leaseId,
              granteeId: payload.lesseeId,
              premium: payload.premium ?? 0,
              rentPerPeriod: payload.rentPerPeriod,
              due: payload.due,
              ...(payload.transferable === undefined ? {} : { transferable: payload.transferable }),
              ...(payload.subleaseAllowed === undefined
                ? {}
                : { subleaseAllowed: payload.subleaseAllowed }),
            })
        : { accepted: false as const, reason: 'lease:not-current-holder' };
  if (!decision.accepted) return decision;
  if (payload.lessorId === 'public' && payload.premium !== undefined && payload.premium > 0) {
    const balance = input.payerBalance ?? 0;
    if (balance < payload.premium) return { accepted: false, reason: 'lease:insufficient-premium' };
    const transaction = createMoneyTransfer({
      transactionId: `${input.command.id}:premium`,
      reason: 'land-grant-premium',
      from: payerAccount({
        kind: payload.asEnterpriseId === undefined ? 'agent' : 'enterprise',
        id: payload.asEnterpriseId ?? payload.lesseeId,
      }),
      to: economicAccount('treasury', input.treasuryAccountId),
      amount: payload.premium,
    });
    return { accepted: true, events: decision.events, next: decision.next, transaction };
  }
  return { accepted: true, events: decision.events, next: decision.next };
}

function leaseOf(payload: LeasePayload) {
  return {
    version: 'land-tenure-v1' as const,
    leaseId: payload.leaseId,
    parcelId: payload.parcelId,
    lessorId: payload.lessorId,
    lesseeId: payload.lesseeId,
    use: payload.use,
    from: payload.from,
    to: payload.to,
    rentPerPeriod: payload.rentPerPeriod,
    due: structuredClone(payload.due),
    transferable: payload.transferable ?? true,
    subleaseAllowed: payload.subleaseAllowed ?? true,
    ...(payload.parentLeaseId === undefined ? {} : { parentLeaseId: payload.parentLeaseId }),
  };
}

/** Transfer one lease to a new holder; a pledge on it blocks the move until released. */
export function handleLeaseTransferCommand(input: {
  readonly ledger: LandTenureLedger;
  readonly leaseId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly at: number;
  readonly lien?: LienPort;
}): LandTenureHandlerResult {
  const lien = lienVerdict(input.lien, input.leaseId);
  const decision = decideLeaseTransfer({
    ledger: input.ledger,
    leaseId: input.leaseId,
    fromId: input.fromId,
    toId: input.toId,
    at: input.at,
    ...(lien === undefined ? {} : { lien }),
  });
  if (!decision.accepted) return decision;
  return { accepted: true, events: decision.events, next: decision.next };
}

/**
 * Rent due at one checkpoint. The payer's balance is the world's number; when it covers the rent
 * one transfer to the lessor's account (or the treasury for a public lessor) is returned with the
 * fact. When it does not, the decision is the breach fact and there is no transaction.
 */
export function handleLeaseRentDueCommand(input: {
  readonly ledger: LandTenureLedger;
  readonly leaseId: string;
  readonly at: number;
  readonly payerBalance: number;
  readonly lessor: { readonly kind: 'agent' | 'enterprise' | 'public'; readonly id: string };
  readonly treasuryAccountId: string;
  readonly transactionId: string;
}): LandTenureHandlerResult {
  const lease = input.ledger.leases[input.leaseId];
  if (lease === undefined) return { accepted: false, reason: 'lease:unknown-lease' };
  const decision = decideLeaseRentDue({
    ledger: input.ledger,
    lease,
    at: input.at,
    payerBalance: input.payerBalance,
  });
  if (!decision.accepted) return decision;
  const paid = decision.events[0];
  if (paid?.type !== 'LeaseRentDue')
    return { accepted: true, events: decision.events, next: decision.next };
  const transaction = createMoneyTransfer({
    transactionId: input.transactionId,
    reason: 'land-lease-rent',
    from: economicAccount('agent', lease.lesseeId),
    to:
      input.lessor.kind === 'public'
        ? economicAccount('treasury', input.treasuryAccountId)
        : economicAccount(input.lessor.kind, input.lessor.id),
    amount: paid.amount,
  });
  return {
    accepted: true,
    events: decision.events,
    next: decision.next,
    transaction,
  };
}

/** A committed event folded into a ledger, exposed so replay and a live handler share one path. */
export function applyCommittedLeaseEvent(
  ledger: LandTenureLedger,
  event: LandLeaseEvent,
): LandTenureLedger {
  return applyLandLeaseEvent(ledger, event);
}

/** A public decision's land-grant policy must still be inside the code bounds when it executes. */
export function decideLandTenureAction(
  world: PublicParameterWorld,
  proposal: PublicProposal,
): PublicParameterDecision<PublicLandTenureTerms> {
  const action = proposal.action;
  if (action.kind !== 'set-land-tenure')
    return { accepted: false, reason: 'public-action-kind-mismatch' };
  const expected = publicParameterRevision(
    world.publicGovernance?.authority.proposals ?? {},
    'set-land-tenure',
  );
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'public-parameter-revision-conflict' };
  try {
    assertPublicLandTenureTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: refusalCodeOf(reasonOfError(error)),
    };
  }
  return { accepted: true, action: structuredClone(action.terms) };
}
