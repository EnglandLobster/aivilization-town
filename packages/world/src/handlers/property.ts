/**
 * `property-transfer-v1` world handlers: registration reads, consensual atomic sales and liens
 * (RFC W3 §4 D10, invariants 2–3, 8).
 *
 * A sale is one commit: the buyer's payment, the seller's proceeds, any transfer fee to the
 * treasury and the new title are a single balanced transaction beside the transferred record, so
 * the money and the right swap atomically and nothing is minted. The settlement runs through a
 * per-sale court custody id (opened and closed inside the same commit), which is why the
 * transaction never rests in an intermediate account. Both parties consented to the exact terms
 * before this is called; the application layer owns the consent gate.
 *
 * Also the shared result and money helpers of the other block Ⅱ handlers.
 */
import {
  createAccountingTransaction,
  economicAccount,
  type AccountingEntry,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  decideLienRegistration,
  decidePropertyTransfer,
  emptyPropertyRegistry,
  PROPERTY_TRANSFER_VERSION,
  type PropertyLienKind,
  type PropertyRecord,
  type PropertyRegistryState,
  type PropertyTransfer,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import type { W3PropertyFact } from '../w3PropertyEvents';

export type W3PropertyHandlerResult =
  | { readonly accepted: true; readonly facts: readonly W3PropertyFact[]; readonly data?: unknown }
  | { readonly accepted: false; readonly reason: string };

export const w3Refused = (reason: string): W3PropertyHandlerResult => ({
  accepted: false,
  reason,
});

export const w3Accepted = (
  facts: readonly W3PropertyFact[],
  data?: unknown,
): W3PropertyHandlerResult => ({ accepted: true, facts, ...(data === undefined ? {} : { data }) });

export const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The account a party holds: an enterprise's own account, else the resident's. */
export function propertyPartyAccount(
  projection: WorldProjection,
  partyId: string,
): EconomicAccount {
  return projection.enterprises[partyId] !== undefined
    ? economicAccount('enterprise', partyId)
    : economicAccount('agent', partyId);
}

/** The spendable balance of a party, or undefined when no such party exists. */
export function propertyPartyBalance(
  projection: WorldProjection,
  partyId: string,
): number | undefined {
  return projection.enterprises[partyId]?.balance ?? projection.agents[partyId]?.balance;
}

export const TREASURY_ACCOUNT: EconomicAccount = economicAccount('treasury', 'town');

/**
 * One balanced transaction from signed entries. Zero entries are dropped and entries on the same
 * account are merged; undefined when nothing moves.
 */
export function balancedTransaction(
  transactionId: string,
  reason: string,
  entries: readonly AccountingEntry[],
): AccountingTransaction | undefined {
  const merged = new Map<string, AccountingEntry>();
  for (const entry of entries) {
    const amount = round2(entry.amount);
    if (amount === 0) continue;
    const before = merged.get(entry.account.accountId);
    merged.set(entry.account.accountId, {
      account: entry.account,
      amount: round2((before?.amount ?? 0) + amount),
    });
  }
  const kept = [...merged.values()].filter((entry) => entry.amount !== 0);
  if (kept.length < 2) return undefined;
  return createAccountingTransaction({ transactionId, reason, entries: kept });
}

export function propertyRegistryOf(projection: WorldProjection): PropertyRegistryState {
  return w3PropertyStateOf(projection).property ?? emptyPropertyRegistry();
}

/** The fee a sale pays the treasury, from the definition's basis points. */
export function propertyTransferFee(price: number, transferFeeBps: number): number {
  return round2((price * transferFeeBps) / 10_000);
}

/** A consensual sale, decided and built as one commit's facts. */
export function handlePropertySale(input: {
  readonly projection: WorldProjection;
  readonly transferId: string;
  readonly propertyId: string;
  readonly sellerId: string;
  readonly buyerId: string;
  readonly price: number;
  readonly transferFeeBps: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection } = input;
  if (!(input.price > 0) || !Number.isFinite(input.price)) return w3Refused('property:price');
  const buyerBalance = propertyPartyBalance(projection, input.buyerId);
  if (buyerBalance === undefined) return w3Refused('property:unknown-buyer');
  if (propertyPartyBalance(projection, input.sellerId) === undefined)
    return w3Refused('property:unknown-seller');
  const price = round2(input.price);
  if (buyerBalance + 1e-9 < price) return w3Refused('property:buyer-cannot-pay');
  const transfer: PropertyTransfer = {
    version: PROPERTY_TRANSFER_VERSION,
    transferId: input.transferId,
    propertyId: input.propertyId,
    sellerId: input.sellerId,
    buyerId: input.buyerId,
    price,
    custodyId: `custody:property-sale:${input.transferId}`,
    at: input.at,
  };
  const decision = decidePropertyTransfer({ state: propertyRegistryOf(projection), transfer });
  if (!decision.accepted) return w3Refused(decision.reason);
  const fee = propertyTransferFee(price, input.transferFeeBps);
  const transaction = balancedTransaction(input.transferId, 'property-sale', [
    { account: propertyPartyAccount(projection, input.buyerId), amount: -price },
    { account: propertyPartyAccount(projection, input.sellerId), amount: price - fee },
    { account: TREASURY_ACCOUNT, amount: fee },
  ]);
  if (transaction === undefined) return w3Refused('property:price');
  return w3Accepted(
    [{ type: 'PropertyTransferred', payload: { transfer, record: decision.value, transaction } }],
    { transferId: input.transferId, propertyId: input.propertyId, price, fee },
  );
}

/** A lien the holder grants (a pledge or the lien a mortgage commit registers). */
export function handlePropertyLien(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly lienId: string;
  readonly kind: PropertyLienKind;
  readonly holderId: string;
  readonly amount: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const decision = decideLienRegistration({
    state: propertyRegistryOf(input.projection),
    propertyId: input.propertyId,
    lien: {
      lienId: input.lienId,
      kind: input.kind,
      holderId: input.holderId,
      amount: round2(input.amount),
    },
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted([
    {
      type: 'PropertyLienRegistered',
      payload: {
        propertyId: input.propertyId,
        lienId: input.lienId,
        kind: input.kind,
        holderId: input.holderId,
        amount: round2(input.amount),
        at: input.at,
      },
    },
  ]);
}

/** A lien release: only the lien holder may give it up. */
export function handlePropertyLienRelease(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly lienId: string;
  readonly actorId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const record = propertyRegistryOf(input.projection).records[input.propertyId];
  if (record === undefined) return w3Refused('property:unknown-property');
  const lien = record.liens.find((entry) => entry.lienId === input.lienId);
  if (lien === undefined) return w3Refused('property:unknown-lien');
  if (lien.holderId !== input.actorId) return w3Refused('property:not-lien-holder');
  // A mortgage's lien ends with the mortgage, never by hand while it is outstanding.
  const mortgage = Object.values(
    w3PropertyStateOf(input.projection).mortgages?.mortgages ?? {},
  ).find((entry) => entry.lienId === input.lienId);
  if (mortgage !== undefined && mortgage.status !== 'settled')
    return w3Refused('property:mortgage-lien-outstanding');
  return w3Accepted([
    {
      type: 'PropertyLienReleased',
      payload: {
        propertyId: input.propertyId,
        lienId: input.lienId,
        kind: lien.kind,
        holderId: lien.holderId,
        amount: lien.amount,
        at: input.at,
      },
    },
  ]);
}

/** One property's public view: holder, liens and last committed price (never an appraisal). */
export function propertyView(
  projection: WorldProjection,
  propertyId: string,
): (PropertyRecord & { readonly lastPrice?: number }) | undefined {
  const registry = propertyRegistryOf(projection);
  const record = registry.records[propertyId];
  if (record === undefined) return undefined;
  const last = registry.lastPrice[propertyId];
  return last === undefined ? record : { ...record, lastPrice: last.price };
}
