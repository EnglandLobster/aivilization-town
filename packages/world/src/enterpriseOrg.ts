/**
 * Pure world-layer sidecar events, readers, and replay applier for Batch B2 (`enterprise-org-v1`):
 *   1. `EnterpriseDelegatedActionRecorded`: bounded audit trail of delegated manager actions.
 *   2. `EnterprisePieceBonusPaid`: balanced double-entry piecework/output bonus payout from an
 *      enterprise's cash account to a worker's household account (`moneySupplyDelta === 0`).
 *
 * All sidecar fields are optional on `WorldProjection`; legacy snapshots stay 100% byte-identical.
 */
import { createAccountingTransaction, type AccountingTransaction } from '@aivilization/economy';
import type { DelegatedManagerActionEntry } from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import { cowSet } from './projectionDraft';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export const ENTERPRISE_DELEGATED_AUDIT_LIMIT = 50;
export const PIECE_BONUS_SETTLED_LIMIT = 500;

export type EnterpriseDelegatedActionRecordedPayload = {
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly action: string;
  readonly detail: string;
  readonly at: number;
};

export type EnterprisePieceBonusPaidPayload = {
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly sourceType: 'factory-batch' | 'labor-shift';
  readonly sourceId: string;
  readonly completedBatches: number;
  readonly bonusCents: number;
  readonly enterprisePreviousBalance: number;
  readonly enterpriseNextBalance: number;
  readonly workerPreviousBalance: number;
  readonly workerNextBalance: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

type WorldProjectionWithEnterpriseOrg = WorldProjection & {
  readonly enterpriseDelegatedAudit?: Readonly<
    Record<string, readonly DelegatedManagerActionEntry[]>
  >;
  readonly enterprisePieceBonusSettled?: readonly string[];
};

export function readEnterpriseDelegatedAudit(
  projection: WorldProjection,
  enterpriseId?: string,
): Readonly<Record<string, readonly DelegatedManagerActionEntry[]>> {
  const all = (projection as WorldProjectionWithEnterpriseOrg).enterpriseDelegatedAudit ?? {};
  if (enterpriseId === undefined) return all;
  return all[enterpriseId] === undefined ? {} : { [enterpriseId]: all[enterpriseId] };
}

export function readEnterpriseDelegatedAuditFor(
  projection: WorldProjection,
  enterpriseId: string,
): readonly DelegatedManagerActionEntry[] {
  return (
    (projection as WorldProjectionWithEnterpriseOrg).enterpriseDelegatedAudit?.[enterpriseId] ?? []
  );
}

export function readEnterprisePieceBonusSettled(projection: WorldProjection): readonly string[] {
  return (projection as WorldProjectionWithEnterpriseOrg).enterprisePieceBonusSettled ?? [];
}

export function makeEnterpriseOrgEvent<T extends Record<string, unknown>>(input: {
  readonly id: string;
  readonly simulationId: string;
  readonly commandId: string;
  readonly type: 'EnterpriseDelegatedActionRecorded' | 'EnterprisePieceBonusPaid';
  readonly payload: T;
  readonly occurredAt: number;
  readonly sequence: number;
}): WorldEvent {
  // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event envelope boundary.
  return createEventEnvelope({
    id: input.id,
    simulationId: input.simulationId,
    commandId: input.commandId,
    type: input.type,
    payload: input.payload,
    occurredAt: input.occurredAt,
    sequence: input.sequence,
  }) as unknown as WorldEvent;
}

/** Sidecar projection applier for `enterprise-org-v1` events. */
export function applyEnterpriseOrgEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const kind = (event as { readonly type: string }).type;
  if (kind === 'EnterpriseDelegatedActionRecorded') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: EnterpriseDelegatedActionRecordedPayload })
      .payload;
    const prevAll = (projection as WorldProjectionWithEnterpriseOrg).enterpriseDelegatedAudit ?? {};
    const prevList = prevAll[p.enterpriseId] ?? [];
    const nextList = [
      ...prevList,
      { at: p.at, actorId: p.actorId, action: p.action, detail: p.detail },
    ].slice(-ENTERPRISE_DELEGATED_AUDIT_LIMIT);
    return {
      ...projection,
      enterpriseDelegatedAudit: { ...prevAll, [p.enterpriseId]: nextList },
    } as WorldProjectionWithEnterpriseOrg;
  }

  if (kind === 'EnterprisePieceBonusPaid') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: EnterprisePieceBonusPaidPayload }).payload;
    createAccountingTransaction(p.transaction);
    const enterprise = projection.enterprises[p.enterpriseId];
    const worker = projection.agents[p.workerId];
    if (enterprise === undefined)
      throw new Error(`piece-bonus-unknown-enterprise:${p.enterpriseId}`);
    if (worker === undefined) throw new Error(`piece-bonus-unknown-worker:${p.workerId}`);
    if (!Number.isSafeInteger(p.bonusCents) || p.bonusCents <= 0)
      throw new Error('piece-bonus-invalid-amount');
    if (enterprise.balance !== p.enterprisePreviousBalance || enterprise.balance < p.bonusCents)
      throw new Error('piece-bonus-enterprise-balance-mismatch');
    if (worker.balance !== p.workerPreviousBalance)
      throw new Error('piece-bonus-worker-balance-mismatch');
    const prevSettled = readEnterprisePieceBonusSettled(projection);
    const nextSettled = prevSettled.includes(p.sourceId)
      ? prevSettled
      : [...prevSettled, p.sourceId].slice(-PIECE_BONUS_SETTLED_LIMIT);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, p.enterpriseId, {
        ...enterprise,
        balance: p.enterpriseNextBalance,
        cumulativeWages: enterprise.cumulativeWages + p.bonusCents,
        retainedEarnings: (enterprise.retainedEarnings ?? 0) - p.bonusCents,
      }),
      agents: cowSet('agents', projection.agents, p.workerId, {
        ...worker,
        balance: p.workerNextBalance,
      }),
      enterprisePieceBonusSettled: nextSettled,
    } as WorldProjectionWithEnterpriseOrg;
  }

  return undefined;
}
