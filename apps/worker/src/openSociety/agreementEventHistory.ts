/**
 * Compact, replayable history of committed agreements-v1 raw events (`AgreementChanged`,
 * `ObligationChanged`, `CaseChanged`).
 *
 * The agreements state itself keeps only the latest record of each agreement/obligation/case. The
 * memory read side needs the changes (a rejection, expiry, fulfilment, extension or ruling) as
 * facts, so the state reducer appends one small entry per raw event. Only towns that receive such
 * events gain the slice; old states and states without agreement events stay byte-identical.
 */
import type {
  AgreementChange,
  AgreementEnding,
  AgreementEvent,
  AgreementStatus,
  Case,
  CaseChange,
  Obligation,
  ObligationChange,
  ObligationStatus,
} from '@aivilization/agreements';

export type AgreementChangedHistoryEntry = {
  readonly type: 'AgreementChanged';
  readonly id: string;
  readonly change: AgreementChange;
  readonly status: AgreementStatus;
  readonly at: number;
  readonly proposerId: string;
  readonly counterpartyIds: readonly string[];
  /** Whose doing it was, where it is one person's: they signed, or said no. */
  readonly byId?: string;
  /** With `ended`: how. */
  readonly ended?: AgreementEnding;
  readonly text: string;
};

export type ObligationChangedHistoryEntry = {
  readonly type: 'ObligationChanged';
  readonly id: string;
  readonly change: ObligationChange;
  readonly status: ObligationStatus;
  readonly at: number;
  readonly debtorId: string;
  readonly creditorId: string;
  readonly content: Obligation['content'];
  readonly dueAt: number;
  readonly createdAt: number;
  readonly source: Obligation['source'];
  readonly by?: Extract<AgreementEvent, { type: 'ObligationChanged' }>['by'];
  readonly defaultedAt?: number;
  readonly closedAt?: number;
};

export type CaseChangedHistoryEntry = {
  readonly type: 'CaseChanged';
  readonly id: string;
  readonly change: CaseChange;
  readonly status: Case['status'];
  readonly at: number;
  readonly filerId: string;
  readonly respondentId: string;
  readonly judgeId?: string;
  readonly claim: string;
  readonly ruling?: Case['ruling'];
};

export type AgreementEventHistoryEntry =
  | AgreementChangedHistoryEntry
  | ObligationChangedHistoryEntry
  | CaseChangedHistoryEntry;

export type AgreementEventHistoryState = {
  readonly entries: readonly AgreementEventHistoryEntry[];
};

function finiteAt(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function historyEntryOfEvent(
  event: AgreementEvent,
  fallbackAt: number,
): AgreementEventHistoryEntry | undefined {
  switch (event.type) {
    case 'AgreementChanged': {
      const agreement = event.agreement;
      return {
        type: 'AgreementChanged',
        id: agreement.id,
        change: event.change,
        status: agreement.status,
        at: finiteAt(
          agreement.ended?.at ??
            agreement.decidedAt ??
            (event.change === 'proposed' ? agreement.proposedAt : undefined),
          fallbackAt,
        ),
        proposerId: agreement.proposerId,
        counterpartyIds: agreement.counterpartyIds,
        ...(event.change === 'signed' ? { byId: agreement.signedIds!.at(-1)! } : {}),
        ...(agreement.declinedBy === undefined ? {} : { byId: agreement.declinedBy }),
        ...(agreement.ended === undefined ? {} : { ended: agreement.ended }),
        text: agreement.text,
      };
    }
    case 'ObligationChanged': {
      const obligation = event.obligation;
      const at =
        event.change === 'created'
          ? obligation.createdAt
          : event.change === 'defaulted'
            ? (obligation.defaultedAt ?? fallbackAt)
            : event.change === 'fulfilled' ||
                event.change === 'forgiven' ||
                event.change === 'discharged'
              ? (obligation.closedAt ?? fallbackAt)
              : fallbackAt;
      return {
        type: 'ObligationChanged',
        id: obligation.id,
        change: event.change,
        status: obligation.status,
        at: finiteAt(at, fallbackAt),
        debtorId: obligation.debtorId,
        creditorId: obligation.creditorId,
        content: obligation.content,
        dueAt: obligation.dueAt,
        createdAt: obligation.createdAt,
        source: obligation.source,
        ...(event.by === undefined ? {} : { by: event.by }),
        ...(obligation.defaultedAt === undefined ? {} : { defaultedAt: obligation.defaultedAt }),
        ...(obligation.closedAt === undefined ? {} : { closedAt: obligation.closedAt }),
      };
    }
    case 'CaseChanged': {
      const courtCase = event.case;
      const at =
        event.change === 'filed'
          ? courtCase.filedAt
          : event.change === 'ruled'
            ? (courtCase.ruling?.at ?? fallbackAt)
            : fallbackAt;
      return {
        type: 'CaseChanged',
        id: courtCase.id,
        change: event.change,
        status: courtCase.status,
        at: finiteAt(at, fallbackAt),
        filerId: courtCase.filerId,
        respondentId: courtCase.respondentId,
        ...(courtCase.judgeId === undefined ? {} : { judgeId: courtCase.judgeId }),
        claim: courtCase.claim,
        ...(courtCase.ruling === undefined ? {} : { ruling: courtCase.ruling }),
      };
    }
    default:
      return undefined;
  }
}

/** Append raw agreement events to the compact history; returns the same slice when none apply. */
export function appendAgreementEventHistory(
  current: AgreementEventHistoryState | undefined,
  events: readonly AgreementEvent[],
  fallbackAt: number,
): AgreementEventHistoryState | undefined {
  const added: AgreementEventHistoryEntry[] = [];
  for (const event of events) {
    const entry = historyEntryOfEvent(event, fallbackAt);
    if (entry !== undefined) added.push(entry);
  }
  if (added.length === 0) return current;
  return {
    entries: current === undefined ? added : [...current.entries, ...added],
  };
}
