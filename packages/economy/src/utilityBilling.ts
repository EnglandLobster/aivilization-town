/**
 * `utility-network-v1` metered bills (Track U, RFC §4 D11/D16).
 *
 * A network good is billed two ways: a metered connection pays its meter reading times the one
 * published unit price, a flat-rate connection pays the one published monthly price. The tariff is
 * per carrier and per mode, never per customer kind: a firm and a household on the same network pay
 * the same price, so no hidden subsidy can be written into a bill.
 *
 * Domestic collection is a balanced transfer (the caller moves the amount from the payer to a
 * domestic account); an outside purchase is a balanced transfer to the external sector, so the
 * circulating supply falls by exactly its amount (AGENTS.md §5). This file is arithmetic only: no
 * clock, no ledger, no I/O.
 */
import { roundCents } from '@aivilization/sim-core';
import {
  calculateCirculatingMoneyDelta,
  createAccountingTransaction,
  economicAccount,
  type AccountingTransaction,
} from './accounting';

export const UTILITY_BILLING_VERSION = 'utility-billing-v1' as const;
export type UtilityBillingVersion = typeof UTILITY_BILLING_VERSION;

/** The two published prices of one carrier. Both apply to every customer kind. */
export type UtilityCarrierTariff = {
  readonly carrier: string;
  /** Money per metered unit; the same for a household and a firm. */
  readonly meteredUnitPrice: number;
  /** Money per flat-rate connection for one period; the same for every customer kind. */
  readonly flatMonthlyPrice: number;
  /** The outside fallback price per unit; strictly above the domestic price. */
  readonly outsideUnitPrice: number;
};

export type UtilityCustomerKind = 'household' | 'enterprise';

export type UtilityBillRequest = {
  readonly connectionId: string;
  readonly accountId: string;
  readonly customerKind: UtilityCustomerKind;
  readonly carrier: string;
  readonly mode: 'metered' | 'flat-rate';
  readonly periodId: string;
  readonly at: number;
  /** Metered only: the difference between the current and previous reading. */
  readonly usage?: number;
  /** Flat-rate only: the connection's written monthly price, checked against the tariff. */
  readonly monthlyPrice?: number;
};

/** One billed line: what was used, at which price, and what is owed. */
export type UtilityBillLine = {
  readonly version: UtilityBillingVersion;
  readonly connectionId: string;
  readonly accountId: string;
  readonly customerKind: UtilityCustomerKind;
  readonly carrier: string;
  readonly mode: 'metered' | 'flat-rate';
  readonly periodId: string;
  readonly at: number;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly amount: number;
};

export type UtilityBillBatch = {
  readonly version: UtilityBillingVersion;
  readonly periodId: string;
  readonly lines: readonly UtilityBillLine[];
  readonly total: number;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-utility-billing:<detail>`. */
export function assertUtilityCarrierTariff(tariff: UtilityCarrierTariff): void {
  if (!isName(tariff.carrier)) throw new Error('invalid-utility-billing:carrier');
  if (!isAmount(tariff.meteredUnitPrice))
    throw new Error('invalid-utility-billing:metered-unit-price');
  if (!isAmount(tariff.flatMonthlyPrice))
    throw new Error('invalid-utility-billing:flat-monthly-price');
  if (!isAmount(tariff.outsideUnitPrice) || tariff.outsideUnitPrice <= tariff.meteredUnitPrice)
    throw new Error('invalid-utility-billing:outside-price');
}

/** The metered usage is a non-negative reading difference, never a re-derived estimate. */
export function meteredUsage(previousReading: number, currentReading: number): number {
  if (!isAmount(previousReading) || !isAmount(currentReading))
    throw new Error('invalid-utility-billing:reading');
  if (currentReading < previousReading) throw new Error('invalid-utility-billing:negative-usage');
  return currentReading - previousReading;
}

/**
 * One bill line. A flat-rate connection must carry exactly the published monthly price, so a
 * different price for a firm cannot pass; a metered line uses the published unit price.
 */
export function createUtilityBillLine(
  tariff: UtilityCarrierTariff,
  request: UtilityBillRequest,
): UtilityBillLine {
  assertUtilityCarrierTariff(tariff);
  if (!isName(request.connectionId) || !isName(request.accountId) || !isName(request.periodId))
    throw new Error('invalid-utility-billing:id');
  if (!Number.isSafeInteger(request.at) || request.at < 0)
    throw new Error('invalid-utility-billing:at');
  if (request.carrier !== tariff.carrier)
    throw new Error('invalid-utility-billing:carrier-mismatch');
  if (request.customerKind !== 'household' && request.customerKind !== 'enterprise')
    throw new Error('invalid-utility-billing:customer-kind');

  if (request.mode === 'metered') {
    if (!isAmount(request.usage)) throw new Error('invalid-utility-billing:usage');
    if (request.usage === 0)
      return {
        version: UTILITY_BILLING_VERSION,
        connectionId: request.connectionId,
        accountId: request.accountId,
        customerKind: request.customerKind,
        carrier: request.carrier,
        mode: request.mode,
        periodId: request.periodId,
        at: request.at,
        quantity: 0,
        unitPrice: tariff.meteredUnitPrice,
        amount: 0,
      };
    return {
      version: UTILITY_BILLING_VERSION,
      connectionId: request.connectionId,
      accountId: request.accountId,
      customerKind: request.customerKind,
      carrier: request.carrier,
      mode: request.mode,
      periodId: request.periodId,
      at: request.at,
      quantity: request.usage,
      unitPrice: tariff.meteredUnitPrice,
      amount: roundCents(tariff.meteredUnitPrice * request.usage),
    };
  }

  if (request.usage !== undefined) throw new Error('invalid-utility-billing:flat-rate-usage');
  if (request.monthlyPrice !== tariff.flatMonthlyPrice)
    throw new Error('invalid-utility-billing:flat-rate-price-mismatch');
  return {
    version: UTILITY_BILLING_VERSION,
    connectionId: request.connectionId,
    accountId: request.accountId,
    customerKind: request.customerKind,
    carrier: request.carrier,
    mode: request.mode,
    periodId: request.periodId,
    at: request.at,
    quantity: 0,
    unitPrice: tariff.flatMonthlyPrice,
    amount: tariff.flatMonthlyPrice,
  };
}

/** A period's lines, refusing mixed prices for one carrier and mode (D16). */
export function createUtilityBillBatch(
  tariffs: readonly UtilityCarrierTariff[],
  requests: readonly UtilityBillRequest[],
): UtilityBillBatch {
  const byCarrier = new Map<string, UtilityCarrierTariff>();
  for (const tariff of tariffs) {
    assertUtilityCarrierTariff(tariff);
    if (byCarrier.has(tariff.carrier))
      throw new Error(`invalid-utility-billing:duplicate-tariff:${tariff.carrier}`);
    byCarrier.set(tariff.carrier, tariff);
  }
  const periodIds = new Set(requests.map((request) => request.periodId));
  if (periodIds.size !== 1) throw new Error('invalid-utility-billing:period');
  const lines = requests.map((request) => {
    const tariff = byCarrier.get(request.carrier);
    if (tariff === undefined)
      throw new Error(`invalid-utility-billing:unknown-carrier:${request.carrier}`);
    return createUtilityBillLine(tariff, request);
  });
  for (const mode of ['metered', 'flat-rate'] as const) {
    for (const carrier of byCarrier.keys()) {
      const prices = new Set(
        lines
          .filter((line) => line.carrier === carrier && line.mode === mode)
          .map((line) => line.unitPrice),
      );
      if (prices.size > 1) throw new Error('invalid-utility-billing:customer-price-differs');
    }
  }
  return {
    version: UTILITY_BILLING_VERSION,
    periodId: requests[0]?.periodId ?? '',
    lines,
    total: lines.reduce((sum, line) => sum + line.amount, 0),
  };
}

/**
 * An outside purchase as a balanced boundary transaction: the town pays an external counterpart, so
 * circulating supply falls by exactly `amount` and the books balance. It never mints.
 */
export function createUtilityOutsidePurchase(input: {
  readonly transactionId: string;
  readonly periodId: string;
  readonly carrier: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly fromTreasuryId: string;
}): AccountingTransaction {
  if (!isName(input.transactionId) || !isName(input.periodId) || !isName(input.carrier))
    throw new Error('invalid-utility-outside-purchase:id');
  if (!isAmount(input.quantity) || !isAmount(input.unitPrice))
    throw new Error('invalid-utility-outside-purchase:quantity');
  const amount = input.quantity * input.unitPrice;
  const transaction = createAccountingTransaction({
    transactionId: input.transactionId,
    reason: `utility-outside-purchase:${input.carrier}:${input.periodId}`,
    entries: [
      {
        account: economicAccount('treasury', input.fromTreasuryId),
        amount: -amount,
      },
      { account: economicAccount('external', 'utility-network'), amount },
    ],
  });
  if (calculateCirculatingMoneyDelta(transaction) !== -amount)
    throw new Error('invalid-utility-outside-purchase:not-boundary');
  return transaction;
}
