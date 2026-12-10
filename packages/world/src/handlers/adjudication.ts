/**
 * `escrow-adjudicator-v1` world handlers (Track E1).
 *
 * The application edge turns a command into the one fact the authority aggregate decided. It never
 * re-derives a decision: `authority` owns the windows, the allocation sum, the consent cap and the
 * court freeze; `world` only creates the event envelope and the applier moves the money the
 * decision already settled. Escrow funding is the existing escrow order, organisation deposit or
 * access deposit; the code does not mint a second escrow.
 */
import {
  appealAdjudication,
  courtTakesOverAdjudication,
  decideAdjudication,
  defendAdjudication,
  enforceAdjudication,
  notifyAdjudication,
  openAdjudication,
  type AdjudicationLedger,
} from '@aivilization/authority';
import type {
  AdjudicationDecision,
  AdjudicationTerms,
  EscrowAdjudicatorTerms,
} from '@aivilization/authority';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { W2BEventOf } from '../w2bEvents';

export const ADJUDICATION_HANDLER_VERSION = 'adjudication-handler-v1' as const;

export type AdjudicationHandlerResult =
  | {
      readonly status: 'accepted';
      readonly event: W2BEventOf<
        | 'AdjudicationOpened'
        | 'AdjudicationNotified'
        | 'AdjudicationDecided'
        | 'AdjudicationAppealed'
        | 'AdjudicationSuperseded'
        | 'AdjudicationEnforced'
      >;
    }
  | { readonly status: 'rejected'; readonly reason: string };

export type AdjudicationCommandBase = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly nextSequence: number;
  readonly adjudicationId: string;
};

function envelope<
  TType extends
    | 'AdjudicationOpened'
    | 'AdjudicationNotified'
    | 'AdjudicationDecided'
    | 'AdjudicationAppealed'
    | 'AdjudicationSuperseded'
    | 'AdjudicationEnforced',
>(
  command: AdjudicationCommandBase,
  type: TType,
  payload: W2BEventOf<TType>['payload'],
): W2BEventOf<TType> {
  return createEventEnvelope({
    id: `${command.id}:${type}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    occurredAt: command.issuedAt,
    sequence: command.nextSequence,
    payload,
  });
}

/** Open a procedure under exactly consented terms; the definition floor is checked when present. */
export function handleAdjudicationOpenCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly terms: AdjudicationTerms;
  readonly ledger: AdjudicationLedger;
  readonly clause?: EscrowAdjudicatorTerms;
}): AdjudicationHandlerResult {
  const decided = openAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    terms: input.terms,
    ...(input.clause === undefined ? {} : { clause: input.clause }),
    openedBy: input.command.actorId,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationOpened', {
      adjudicationId: input.command.adjudicationId,
      termsId: input.terms.termsId,
      adjudicatorId: input.terms.adjudicatorId,
      at: input.command.issuedAt,
      status: 'opened',
    }),
  };
}

export function handleAdjudicationNotifyCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
}): AdjudicationHandlerResult {
  const decided = notifyAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    by: input.command.actorId,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationNotified', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'notified',
    }),
  };
}

export function handleAdjudicationDefendCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
  readonly hearingWindowMs: number;
}): AdjudicationHandlerResult {
  const decided = defendAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    by: input.command.actorId,
    at: input.command.issuedAt,
    hearingWindowMs: input.hearingWindowMs,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationNotified', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'defended',
    }),
  };
}

/** Decide inside the terms. The decision itself is supplied by the adjudicator, not computed here. */
export function handleAdjudicationDecideCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
  readonly decision: AdjudicationDecision;
  readonly hearingWindowMs: number;
}): AdjudicationHandlerResult {
  const decided = decideAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    decision: input.decision,
    hearingWindowMs: input.hearingWindowMs,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationDecided', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'decided',
      decision: decided.value.decision,
    }),
  };
}

export function handleAdjudicationAppealCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
  readonly appealWindowMs: number;
}): AdjudicationHandlerResult {
  const decided = appealAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    by: input.command.actorId,
    at: input.command.issuedAt,
    appealWindowMs: input.appealWindowMs,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationAppealed', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'appealed',
      ...(decided.value.record.courtCaseId === undefined
        ? {}
        : { courtCaseId: decided.value.record.courtCaseId }),
    }),
  };
}

/** A public court takes the case and freezes the escrow until judgment. */
export function handleAdjudicationCourtTakeoverCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
  readonly courtCaseId: string;
  readonly appealWindowMs: number;
}): AdjudicationHandlerResult {
  const decided = courtTakesOverAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    courtCaseId: input.courtCaseId,
    at: input.command.issuedAt,
    appealWindowMs: input.appealWindowMs,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationSuperseded', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'superseded',
      courtCaseId: input.courtCaseId,
      reason: 'court-takeover',
    }),
  };
}

/** Enforce after the appeal window; the applier pays the settlement the decision already fixed. */
export function handleAdjudicationEnforceCommand(input: {
  readonly command: AdjudicationCommandBase;
  readonly ledger: AdjudicationLedger;
  readonly appealWindowMs: number;
}): AdjudicationHandlerResult {
  const decided = enforceAdjudication(input.ledger, {
    adjudicationId: input.command.adjudicationId,
    at: input.command.issuedAt,
    appealWindowMs: input.appealWindowMs,
  });
  if (!decided.accepted) return { status: 'rejected', reason: decided.reason };
  return {
    status: 'accepted',
    event: envelope(input.command, 'AdjudicationEnforced', {
      adjudicationId: input.command.adjudicationId,
      termsId: decided.value.record.termsId,
      adjudicatorId: decided.value.record.adjudicatorId,
      at: input.command.issuedAt,
      status: 'enforced',
      ...(decided.value.record.decision === undefined
        ? {}
        : { decision: decided.value.record.decision }),
    }),
  };
}
