/**
 * World facts shared by firm bank-loan collateral enforcement and firm liquidation:
 * selling a firm's book-valued equipment to an outside buyer. Cash comes in from the outside
 * buyer (`BUILDERS_OUTSIDE`) in one balanced transaction and the firm's equipment book value
 * drops by the disposed value, so neither money nor asset value is invented inside the town.
 */
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { RefusalReason } from '@aivilization/sim-core';
import { registerWorldEventApplier } from './applierRegistry';
import { BUILDERS_OUTSIDE } from './goodsAccounts';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

export const FIRM_ASSET_SALE_VERSION = 'firm-asset-sale-v1' as const;

export type FirmEquipmentDisposedPayload = {
  readonly version: typeof FIRM_ASSET_SALE_VERSION;
  readonly enterpriseId: string;
  /** Book value of equipment removed. */
  readonly valueCents: number;
  /** Cash the outside buyer pays for it. */
  readonly proceedsCents: number;
  readonly reason: 'loan-collateral' | 'bankruptcy-liquidation';
  readonly at: number;
  readonly transaction?: AccountingTransaction;
};

export function planFirmEquipmentDisposal(input: {
  readonly enterpriseId: string;
  readonly equipmentValueCents: number;
  readonly valueCents: number;
  readonly proceedsCents: number;
  readonly reason: FirmEquipmentDisposedPayload['reason'];
  readonly at: number;
  readonly transactionId: string;
}):
  | { readonly accepted: true; readonly payload: FirmEquipmentDisposedPayload }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { valueCents, proceedsCents } = input;
  if (
    !Number.isSafeInteger(valueCents) ||
    valueCents <= 0 ||
    valueCents > input.equipmentValueCents ||
    !Number.isSafeInteger(proceedsCents) ||
    proceedsCents < 0
  )
    return { accepted: false, reason: 'equipment disposal amounts invalid' };
  const transaction =
    proceedsCents > 0
      ? createMoneyTransfer({
          transactionId: input.transactionId,
          reason: 'external-trade-equipment-sale',
          from: economicAccount('external', 'house-builders'),
          to: economicAccount('enterprise', input.enterpriseId),
          amount: proceedsCents,
        })
      : undefined;
  const payload: FirmEquipmentDisposedPayload = {
    version: FIRM_ASSET_SALE_VERSION,
    enterpriseId: input.enterpriseId,
    valueCents,
    proceedsCents,
    reason: input.reason,
    at: input.at,
    ...(transaction === undefined ? {} : { transaction }),
  };
  return { accepted: true, payload };
}

function applyFirmEquipmentDisposed(
  w: WorldProjection,
  p: FirmEquipmentDisposedPayload,
): WorldProjection {
  const firm = w.enterprises[p.enterpriseId];
  if (firm === undefined) throw new Error('equipment-disposal-firm-missing');
  const before = firm.equipmentValue ?? 0;
  if (p.version !== FIRM_ASSET_SALE_VERSION || p.valueCents > before)
    throw new Error('equipment-disposal-value-mismatch');
  if (p.proceedsCents > 0) {
    if (p.transaction === undefined) throw new Error('equipment-disposal-transaction-missing');
    assertMoneySupplyDelta({ transaction: p.transaction, moneySupplyDelta: p.proceedsCents });
    if (p.transaction.entries[0]?.account.accountId !== BUILDERS_OUTSIDE)
      throw new Error('equipment-disposal-account-mismatch');
  }
  const updated = {
    ...firm,
    equipmentValue: before - p.valueCents,
    balance: firm.balance + p.proceedsCents,
  };
  return {
    ...w,
    enterprises: cowSet('enterprises', w.enterprises, p.enterpriseId, updated),
    moneySupply: w.moneySupply + p.proceedsCents,
  };
}

export function applyFirmCreditProjection(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'FirmEquipmentDisposed')
    return applyFirmEquipmentDisposed(projection, event.payload);
  return undefined;
}

registerWorldEventApplier(applyFirmCreditProjection);
