import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyPublicReliefChange,
  applyPublicReliefSettlement,
  decidePublicReliefSettlement,
  enactPublicRelief,
  type PublicReliefChanged,
  type PublicReliefSettlement,
} from '@aivilization/society';
import type { WorldCommandPolicies } from './agentActions';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/** One boundary's relief: who qualified and each whole treasury-to-resident transfer it made. */
export type PublicReliefSettledPayload = {
  readonly settlement: PublicReliefSettlement;
  readonly transactions: readonly AccountingTransaction[];
};

/**
 * resident-driven-provision-v1: with public relief in the town, nothing feeds a body for free; the
 * only relief is the one residents enact. The free-food safety net is dropped from the policies.
 */
export function publicReliefWorldPolicies(
  w: WorldProjection,
  policies: WorldCommandPolicies,
): WorldCommandPolicies {
  if (!w.publicRelief || !policies.physiologicalSafetyNet) return policies;
  const { physiologicalSafetyNet: _free, ...rest } = policies;
  void _free;
  return rest;
}

export function decideReliefAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
): { accepted: true; change: PublicReliefChanged } | { accepted: false; reason: string } {
  const a = p.action;
  if (a.kind !== 'set-relief' || !w.publicRelief)
    return { accepted: false, reason: 'public-relief-not-enabled' };
  try {
    return {
      accepted: true,
      change: enactPublicRelief({
        state: w.publicRelief,
        at: w.clock.now,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        source: {
          kind: 'public-decision',
          proposalId: p.id,
          actorId,
          procedureRevision: p.procedureRevision,
        },
      }),
    };
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : 'invalid-public-relief-change',
    };
  }
}
export function applyReliefAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: PublicReliefChanged,
): WorldProjection {
  const expected = decideReliefAction(w, p, actorId);
  if (!expected.accepted || !publicEqual(expected.change, recorded))
    throw Error('public-relief-effect-mismatch');
  return { ...w, publicRelief: applyPublicReliefChange(w.publicRelief!, recorded) };
}

/** The next relief boundary while relief is on; advances end there. */
export function nextPublicReliefBoundary(w: WorldProjection): number | undefined {
  return w.publicRelief?.nextAt;
}
function facts(w: WorldProjection) {
  return {
    bodies: Object.fromEntries(Object.entries(w.agents).map(([id, a]) => [id, a.physiology])),
    treasury: w.treasury ?? 0,
  };
}
function reliefTransactions(eventId: string, s: PublicReliefSettlement): AccountingTransaction[] {
  return s.payments
    .filter((p) => p.paid > 0)
    .map((p) =>
      createMoneyTransfer({
        transactionId: `${eventId}:relief:${p.residentId}`,
        reason: 'public-relief',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount('agent', p.residentId),
        amount: p.paid,
      }),
    );
}
/** Due exactly at the boundary while relief is on; undefined otherwise. */
export function publicReliefSettledEvent(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent | undefined {
  const w = input.projection;
  if (!w.publicRelief) return undefined;
  const settlement = decidePublicReliefSettlement(w.publicRelief, w.clock.now, facts(w));
  if (!settlement) return undefined;
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'PublicReliefSettled' as const,
    payload: {
      settlement,
      transactions: reliefTransactions(input.requestId, settlement),
    } satisfies PublicReliefSettledPayload,
  });
}
/** Re-decides the boundary on the pre-state as proof; then moves exactly the payments it made. */
export function applyPublicReliefSettledProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PublicReliefSettled') return undefined;
  if (!w.publicRelief || e.occurredAt !== w.clock.now)
    throw Error('invalid-public-relief-settlement');
  const expected = decidePublicReliefSettlement(w.publicRelief, w.clock.now, facts(w));
  if (
    !expected ||
    !publicEqual(expected, e.payload.settlement) ||
    !publicEqual(reliefTransactions(e.id, expected), e.payload.transactions)
  )
    throw Error('public-relief-settlement-proof-mismatch');
  let treasury = w.treasury ?? 0;
  const agents = { ...w.agents };
  for (const p of expected.payments) {
    if (p.paid <= 0) continue;
    const agent = agents[p.residentId];
    if (!agent || treasury < p.paid) throw Error('public-relief-settlement-proof-mismatch');
    treasury -= p.paid;
    agents[p.residentId] = { ...agent, balance: agent.balance + p.paid };
  }
  return {
    ...w,
    agents,
    ...(w.treasury === undefined ? {} : { treasury }),
    publicRelief: applyPublicReliefSettlement(w.publicRelief, expected),
  };
}
