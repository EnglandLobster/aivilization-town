/**
 * The W2b adjudication family (Track E1).
 *
 * The applier folds the procedure's committed facts into the optional sidecar and, on enforcement,
 * pays exactly the settlement `authority` fixed: each allocation to its party and the agreed fee to
 * the adjudicator, carved from the same escrow. The escrow left the payer's balance when the
 * escrow order, organisation deposit or access deposit was funded, so this step never mints money.
 * A court takeover freezes the escrow and no enforcement is applied.
 */
import { settleAdjudication } from '@aivilization/authority';
import type { AdjudicationDecision } from '@aivilization/authority';
import { registerWorldEventApplier } from './applierRegistry';
// A1's information-side events are world facts whose state the worker folds; this applier makes
// the projection recognise them without storing a second copy.
import './w2bInformationApplier';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import {
  readW2bProjection,
  writeW2bProjection,
  type W2bAdjudicationState,
  type W2bProjectionState,
} from './w2bSidecar';

function creditParty(
  projection: WorldProjection,
  partyId: string,
  amount: number,
): WorldProjection {
  if (amount === 0) return projection;
  const agent = projection.agents[partyId];
  if (agent !== undefined)
    return {
      ...projection,
      agents: { ...projection.agents, [partyId]: { ...agent, balance: agent.balance + amount } },
    };
  const enterprise = projection.enterprises[partyId];
  if (enterprise !== undefined)
    return {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [partyId]: { ...enterprise, balance: enterprise.balance + amount },
      },
    };
  throw new Error(`w2b-adjudication-unknown-party:${partyId}`);
}

function paySettlement(
  projection: WorldProjection,
  decision: AdjudicationDecision,
  adjudicatorId: string | undefined,
): WorldProjection {
  const settlement = settleAdjudication({ decision });
  let next = projection;
  for (const line of settlement.payouts) next = creditParty(next, line.partyId, line.amount);
  if (settlement.feeToAdjudicator > 0) {
    if (adjudicatorId === undefined) throw new Error('w2b-adjudication-fee-without-adjudicator');
    next = creditParty(next, adjudicatorId, settlement.feeToAdjudicator);
  }
  // The escrow was funded out of circulation before this fact; returning it restores the supply.
  return { ...next, moneySupply: next.moneySupply + settlement.total };
}

export function applyW2bAdjudicationEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (
    event.type !== 'AdjudicationOpened' &&
    event.type !== 'AdjudicationNotified' &&
    event.type !== 'AdjudicationDecided' &&
    event.type !== 'AdjudicationAppealed' &&
    event.type !== 'AdjudicationSuperseded' &&
    event.type !== 'AdjudicationEnforced'
  )
    return undefined;
  const payload = event.payload;
  const sidecar = readW2bProjection(projection) ?? {};
  const adjudications: Record<string, W2bAdjudicationState> = { ...(sidecar.adjudications ?? {}) };
  const current = adjudications[payload.adjudicationId];
  const base: W2bAdjudicationState = current ?? {
    termsId: payload.termsId,
    ...(payload.adjudicatorId === undefined ? {} : { adjudicatorId: payload.adjudicatorId }),
    status: 'opened',
    frozen: false,
    enforced: false,
  };
  let nextState: W2bAdjudicationState;
  let nextProjection = projection;
  switch (event.type) {
    case 'AdjudicationOpened':
      // The escrow leaves circulation here when the opening fact funds it (it returns once, at
      // enforcement); an opening without funding refers to an escrow funded before this fact.
      for (const line of payload.escrowFunding ?? []) {
        if (!(line.amount > 0)) throw new Error('w2b-adjudication-escrow-amount');
        nextProjection = creditParty(nextProjection, line.partyId, -line.amount);
        if ((nextProjection.agents[line.partyId]?.balance ?? 0) < -1e-9)
          throw new Error(`w2b-adjudication-escrow-overdrawn:${line.partyId}`);
        nextProjection = {
          ...nextProjection,
          moneySupply: nextProjection.moneySupply - line.amount,
        };
      }
      nextState = {
        ...base,
        termsId: payload.termsId,
        ...(payload.adjudicatorId === undefined ? {} : { adjudicatorId: payload.adjudicatorId }),
        status: 'opened',
      };
      break;
    case 'AdjudicationNotified':
      nextState = {
        ...base,
        status: payload.status === 'defended' ? 'defended' : 'notified',
      };
      break;
    case 'AdjudicationDecided':
      nextState = {
        ...base,
        status: 'decided',
        ...(payload.decision === undefined ? {} : { decision: payload.decision }),
      };
      break;
    case 'AdjudicationAppealed':
      nextState = { ...base, status: 'appealed', frozen: true };
      break;
    case 'AdjudicationSuperseded':
      nextState = {
        ...base,
        status: 'superseded',
        frozen: true,
        ...(payload.courtCaseId === undefined ? {} : { courtCaseId: payload.courtCaseId }),
      };
      break;
    case 'AdjudicationEnforced': {
      if (base.enforced || base.frozen) {
        nextState = base;
        break;
      }
      const decision = payload.decision ?? base.decision;
      // A custody town paid the settlement out of custody in the same commit (W3 D4).
      if (decision !== undefined && payload.settledByCustody !== true)
        nextProjection = paySettlement(
          projection,
          decision,
          base.adjudicatorId ?? payload.adjudicatorId,
        );
      nextState = {
        ...base,
        status: 'enforced',
        enforced: true,
        ...(decision === undefined ? {} : { decision }),
      };
      break;
    }
    default:
      return undefined;
  }
  adjudications[payload.adjudicationId] = nextState;
  const state: W2bProjectionState = {
    ...sidecar,
    adjudications,
    ...(payload.record === undefined
      ? {}
      : {
          adjudicationLedger: {
            ...(sidecar.adjudicationLedger ?? {}),
            [payload.adjudicationId]: structuredClone(payload.record),
          },
        }),
  };
  return writeW2bProjection(nextProjection, state);
}

registerWorldEventApplier(applyW2bAdjudicationEvent);
