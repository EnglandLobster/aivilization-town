/**
 * Pure world-layer sidecar events, readers, and replay applier for Batch B2 (`enterprise-org-v1`):
 *   1. `EnterpriseDelegatedActionRecorded`: bounded audit trail of delegated manager actions.
 *   2. `EnterprisePieceBonusPaid`: balanced double-entry piecework/output bonus payout from an
 *      enterprise's cash account to a worker's household account (`moneySupplyDelta === 0`).
 *   3. `StandingSupplyContractUpdated` / `StandingSupplyContractSettled` /
 *      `StandingSupplyContractAlerted`: bilateral periodic B2B supply contracts with exact
 *      double-entry cash + inventory transfers and breach alerts.
 *
 * All sidecar fields are optional on `WorldProjection`; legacy snapshots stay 100% byte-identical.
 */
import { createAccountingTransaction, type AccountingTransaction } from '@aivilization/economy';
import {
  assertValidStandingSupplyContract,
  type DelegatedManagerActionEntry,
  type EnterpriseState,
  type StandingSupplyAlertEntry,
  type StandingSupplyAlertReason,
  type StandingSupplyContract,
} from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import { cowSet } from './projectionDraft';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export const ENTERPRISE_DELEGATED_AUDIT_LIMIT = 50;
export const STANDING_SUPPLY_ALERT_LIMIT = 50;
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
  readonly baseAmountCents: number;
  readonly bonusCents: number;
  readonly enterprisePreviousBalance: number;
  readonly enterpriseNextBalance: number;
  readonly workerPreviousBalance: number;
  readonly workerNextBalance: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

export type StandingSupplyContractUpdatedPayload = {
  readonly contract: StandingSupplyContract;
  readonly actorId: string;
  readonly at: number;
};

export type StandingSupplyContractSettledPayload = {
  readonly contractId: string;
  readonly sellerEnterpriseId: string;
  readonly buyerEnterpriseId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly amountCents: number;
  readonly cycleIndex: number;
  readonly sellerPreviousBalance: number;
  readonly sellerNextBalance: number;
  readonly buyerPreviousBalance: number;
  readonly buyerNextBalance: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

export type StandingSupplyContractAlertedPayload = {
  readonly contractId: string;
  readonly sellerEnterpriseId: string;
  readonly buyerEnterpriseId: string;
  readonly sellerActorId: string;
  readonly buyerActorId: string;
  readonly commodity: string;
  readonly reason: StandingSupplyAlertReason;
  readonly neededQty: number;
  readonly availableQty: number;
  readonly neededCents: number;
  readonly availableCents: number;
  readonly cycleIndex: number;
  readonly at: number;
};

type WorldProjectionWithEnterpriseOrg = WorldProjection & {
  readonly enterpriseDelegatedAudit?: Readonly<
    Record<string, readonly DelegatedManagerActionEntry[]>
  >;
  readonly enterprisePieceBonusSettled?: readonly string[];
  readonly standingSupplyContracts?: Readonly<Record<string, StandingSupplyContract>>;
  readonly standingSupplyAlerts?: readonly StandingSupplyAlertEntry[];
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

export function readStandingSupplyContracts(
  projection: WorldProjection,
): Readonly<Record<string, StandingSupplyContract>> {
  return (projection as WorldProjectionWithEnterpriseOrg).standingSupplyContracts ?? {};
}

export function readStandingSupplyAlerts(
  projection: WorldProjection,
): readonly StandingSupplyAlertEntry[] {
  return (projection as WorldProjectionWithEnterpriseOrg).standingSupplyAlerts ?? [];
}

export function makeEnterpriseOrgEvent<T extends Record<string, unknown>>(input: {
  readonly id: string;
  readonly simulationId: string;
  readonly commandId: string;
  readonly type:
    | 'EnterpriseDelegatedActionRecorded'
    | 'EnterprisePieceBonusPaid'
    | 'StandingSupplyContractUpdated'
    | 'StandingSupplyContractSettled'
    | 'StandingSupplyContractAlerted';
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

  if (kind === 'StandingSupplyContractUpdated') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: StandingSupplyContractUpdatedPayload })
      .payload;
    assertValidStandingSupplyContract(p.contract);
    const prev = readStandingSupplyContracts(projection);
    return {
      ...projection,
      standingSupplyContracts: {
        ...prev,
        [p.contract.contractId]: structuredClone(p.contract),
      },
    } as WorldProjectionWithEnterpriseOrg;
  }

  if (kind === 'StandingSupplyContractSettled') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: StandingSupplyContractSettledPayload })
      .payload;
    createAccountingTransaction(p.transaction);
    const contracts = readStandingSupplyContracts(projection);
    const contract = contracts[p.contractId];
    if (contract === undefined) throw new Error(`supply-contract-unknown:${p.contractId}`);
    const seller = projection.enterprises[p.sellerEnterpriseId];
    const buyer = projection.enterprises[p.buyerEnterpriseId];
    if (seller === undefined || buyer === undefined)
      throw new Error(`supply-contract-enterprise-missing:${p.contractId}`);
    if (!Number.isFinite(p.quantity) || p.quantity <= 0)
      throw new Error('supply-contract-invalid-quantity');
    if (!Number.isSafeInteger(p.amountCents) || p.amountCents <= 0)
      throw new Error('supply-contract-invalid-amount');
    const sellerStock = seller.inventory[p.commodity] ?? 0;
    if (sellerStock < p.quantity) throw new Error(`supply-contract-seller-short:${p.contractId}`);
    if (buyer.balance !== p.buyerPreviousBalance || buyer.balance < p.amountCents)
      throw new Error(`supply-contract-buyer-balance-mismatch:${p.contractId}`);
    if (seller.balance !== p.sellerPreviousBalance)
      throw new Error(`supply-contract-seller-balance-mismatch:${p.contractId}`);
    const nextSellerInventory = { ...seller.inventory };
    const remainingSellerQty = sellerStock - p.quantity;
    if (remainingSellerQty <= 0) delete nextSellerInventory[p.commodity];
    else nextSellerInventory[p.commodity] = remainingSellerQty;
    const nextBuyerInventory = {
      ...buyer.inventory,
      [p.commodity]: (buyer.inventory[p.commodity] ?? 0) + p.quantity,
    };
    const nextRemaining =
      contract.remainingCycles === undefined
        ? undefined
        : Math.max(0, contract.remainingCycles - 1);
    const nextStatus =
      nextRemaining !== undefined && nextRemaining <= 0 ? 'completed' : contract.status;
    const nextContract: StandingSupplyContract = {
      ...contract,
      completedCycles: contract.completedCycles + 1,
      nextDueAt: contract.nextDueAt + contract.everyMs,
      lastSettledAt: p.at,
      updatedAt: p.at,
      status: nextStatus,
      ...(nextRemaining === undefined ? {} : { remainingCycles: nextRemaining }),
    };
    let nextEnterprises: Readonly<Record<string, EnterpriseState>> = cowSet(
      'enterprises',
      projection.enterprises,
      p.sellerEnterpriseId,
      {
        ...seller,
        balance: p.sellerNextBalance,
        cumulativeSales: seller.cumulativeSales + p.amountCents,
        retainedEarnings: (seller.retainedEarnings ?? 0) + p.amountCents,
        inventory: nextSellerInventory,
      },
    );
    nextEnterprises = cowSet('enterprises', nextEnterprises, p.buyerEnterpriseId, {
      ...buyer,
      balance: p.buyerNextBalance,
      cumulativePurchases: buyer.cumulativePurchases + p.amountCents,
      retainedEarnings: (buyer.retainedEarnings ?? 0) - p.amountCents,
      inventory: nextBuyerInventory,
    });
    return {
      ...projection,
      enterprises: nextEnterprises,
      standingSupplyContracts: { ...contracts, [p.contractId]: nextContract },
    } as WorldProjectionWithEnterpriseOrg;
  }

  if (kind === 'StandingSupplyContractAlerted') {
    // eslint-disable-next-line no-restricted-syntax -- validated enterprise-org sidecar event payload boundary.
    const p = (event as unknown as { readonly payload: StandingSupplyContractAlertedPayload })
      .payload;
    const contracts = readStandingSupplyContracts(projection);
    const contract = contracts[p.contractId];
    if (contract === undefined) throw new Error(`supply-contract-unknown:${p.contractId}`);
    const prevAlerts = readStandingSupplyAlerts(projection);
    const alertEntry: StandingSupplyAlertEntry = {
      contractId: p.contractId,
      sellerEnterpriseId: p.sellerEnterpriseId,
      buyerEnterpriseId: p.buyerEnterpriseId,
      sellerActorId: p.sellerActorId,
      buyerActorId: p.buyerActorId,
      commodity: p.commodity,
      reason: p.reason,
      neededQty: p.neededQty,
      availableQty: p.availableQty,
      neededCents: p.neededCents,
      availableCents: p.availableCents,
      cycleIndex: p.cycleIndex,
      at: p.at,
    };
    const nextAlerts = [...prevAlerts, alertEntry].slice(-STANDING_SUPPLY_ALERT_LIMIT);
    const nextContract: StandingSupplyContract = {
      ...contract,
      defaultedCycles: contract.defaultedCycles + 1,
      nextDueAt: contract.nextDueAt + contract.everyMs,
      lastAlertAt: p.at,
      lastAlertReason: p.reason,
      updatedAt: p.at,
    };
    return {
      ...projection,
      standingSupplyContracts: { ...contracts, [p.contractId]: nextContract },
      standingSupplyAlerts: nextAlerts,
    } as WorldProjectionWithEnterpriseOrg;
  }

  return undefined;
}
