/**
 * `enterprise-pnl-v1` / `household-ledger-v1` world handler (W1 Track B): reporting periods.
 *
 * The statement is the owning aggregate's deterministic fold over its committed entries (see
 * `@aivilization/enterprise` and `@aivilization/society`); this handler only selects the period,
 * checks who may read it, folds and records the closed period as a fact. It never judges a
 * household or an enterprise and never writes a second ledger.
 */
import {
  foldEnterprisePnl,
  type EnterpriseLedgerEntry,
  type EnterprisePnl,
} from '@aivilization/enterprise';
import {
  foldHouseholdLedger,
  type HouseholdLedger,
  type HouseholdLedgerEntry,
} from '@aivilization/society';
import { createEventEnvelope, reasonOfError, type RefusalReason } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import type { W1EventOf } from '../w1Events';

export type ReportPeriodCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: unknown;
};

/**
 * Who may read one owner's statement: the owner, a manager authorised by the owner, or an
 * accountant authorised by the owner. Roles are facts supplied by the application edge; this
 * module never infers them from a title or a relationship.
 */
export type ReportAuthorization = {
  readonly ownerId: string;
  readonly managerIds?: readonly string[];
  readonly accountantIds?: readonly string[];
};

/** True only for the owner and the explicitly authorised manager or accountant. */
export function reportVisibleTo(authorization: ReportAuthorization, viewerId: string): boolean {
  if (authorization.ownerId === viewerId) return true;
  return (
    (authorization.managerIds ?? []).includes(viewerId) ||
    (authorization.accountantIds ?? []).includes(viewerId)
  );
}

export type ReportPeriodPayload = {
  readonly period: string;
  readonly from: number;
  readonly to: number;
  readonly enterpriseIds?: readonly string[];
  readonly householdIds?: readonly string[];
};

export type ReportPeriodHandlerResult =
  | {
      readonly accepted: true;
      readonly enterprisePnl: readonly EnterprisePnl[];
      readonly householdLedger: readonly HouseholdLedger[];
      readonly event: W1EventOf<'ReportPeriodClosed'>;
    }
  | { readonly accepted: false; readonly reason: RefusalReason };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const idList = (value: unknown, field: string): readonly string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(isName)) throw new Error(`report-period:${field}`);
  return value;
};

function parsePayload(payload: unknown): ReportPeriodPayload {
  if (!isRecord(payload)) throw new Error('report-period:shape');
  if (!isName(payload.period)) throw new Error('report-period:period');
  if (!isTime(payload.from) || !isTime(payload.to) || payload.to < payload.from)
    throw new Error('report-period:window');
  const enterpriseIds = idList(payload.enterpriseIds, 'enterprise-ids');
  const householdIds = idList(payload.householdIds, 'household-ids');
  return {
    period: payload.period,
    from: payload.from,
    to: payload.to,
    ...(enterpriseIds === undefined ? {} : { enterpriseIds }),
    ...(householdIds === undefined ? {} : { householdIds }),
  };
}

/**
 * Close one reporting period for the enterprises and households the caller names. Every named
 * owner must authorise the caller; one unauthorised owner refuses the whole period, so a partial
 * statement set can never leak. Deterministic: ids are folded in sorted order.
 */
export function handleAgentCloseReportPeriodCommand(input: {
  readonly command: ReportPeriodCommand;
  readonly currency: string;
  readonly enterpriseEntries: readonly EnterpriseLedgerEntry[];
  readonly householdEntries: readonly HouseholdLedgerEntry[];
  readonly enterpriseAuthorizationOf: (enterpriseId: string) => ReportAuthorization | undefined;
  readonly householdAuthorizationOf: (householdId: string) => ReportAuthorization | undefined;
  readonly nextSequence: number;
}): ReportPeriodHandlerResult {
  let payload: ReportPeriodPayload;
  try {
    payload = parsePayload(input.command.payload);
  } catch (error) {
    return { accepted: false, reason: reasonOfError(error) };
  }
  const viewerId = input.command.actorId;
  const enterpriseIds = [...(payload.enterpriseIds ?? [])].sort((a, b) => a.localeCompare(b));
  const householdIds = [...(payload.householdIds ?? [])].sort((a, b) => a.localeCompare(b));
  for (const id of enterpriseIds) {
    const authorization = input.enterpriseAuthorizationOf(id);
    if (authorization === undefined || !reportVisibleTo(authorization, viewerId))
      return { accepted: false, reason: `report-not-authorized:enterprise:${id}` };
  }
  for (const id of householdIds) {
    const authorization = input.householdAuthorizationOf(id);
    if (authorization === undefined || !reportVisibleTo(authorization, viewerId))
      return { accepted: false, reason: `report-not-authorized:household:${id}` };
  }
  const enterprisePnl = enterpriseIds.map((enterpriseId) =>
    foldEnterprisePnl(input.enterpriseEntries, {
      enterpriseId,
      from: payload.from,
      to: payload.to,
      currency: input.currency,
    }),
  );
  const householdLedger = householdIds.map((householdId) =>
    foldHouseholdLedger(input.householdEntries, {
      householdId,
      from: payload.from,
      to: payload.to,
      currency: input.currency,
    }),
  );
  const event = createEventEnvelope({
    id: `${input.command.id}:report`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'ReportPeriodClosed',
    occurredAt: input.command.issuedAt,
    sequence: input.nextSequence,
    payload: {
      period: payload.period,
      from: payload.from,
      to: payload.to,
      ...(enterpriseIds.length === 0 ? {} : { enterpriseIds }),
      ...(householdIds.length === 0 ? {} : { householdIds }),
    },
  });
  return { accepted: true, enterprisePnl, householdLedger, event };
}

/**
 * The closed period is a marker fact: the statements themselves are recomputed from committed
 * entries by the owning aggregates. The applier validates the window and returns the projection
 * unchanged, so replay adds no second ledger.
 */
export function applyReportPeriodClosed(
  projection: WorldProjection,
  event: W1EventOf<'ReportPeriodClosed'>,
): WorldProjection {
  const payload = event.payload;
  if (payload.period.trim().length === 0) throw new Error('report-period:empty-period');
  if (!isTime(payload.from) || !isTime(payload.to) || payload.to < payload.from)
    throw new Error('report-period:window');
  return projection;
}
