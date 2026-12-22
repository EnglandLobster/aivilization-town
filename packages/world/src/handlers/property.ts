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
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  createAccountingTransaction,
  economicAccount,
  roundCents,
  type AccountingEntry,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  decideLienRegistration,
  decidePropertyTransfer,
  emptyPropertyRegistry,
  PROPERTY_TRANSFER_VERSION,
  propertyHolders,
  propertyShareOf,
  withShareMoved,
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
  | { readonly accepted: false; readonly reason: RefusalReason };

export const w3Refused = (reason: RefusalReason): W3PropertyHandlerResult => ({
  accepted: false,
  reason,
});

export const w3Accepted = (
  facts: readonly W3PropertyFact[],
  data?: unknown,
): W3PropertyHandlerResult => ({ accepted: true, facts, ...(data === undefined ? {} : { data }) });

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
    const amount = roundCents(entry.amount);
    if (amount === 0) continue;
    const before = merged.get(entry.account.accountId);
    merged.set(entry.account.accountId, {
      account: entry.account,
      amount: roundCents((before?.amount ?? 0) + amount),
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
  return roundCents((price * transferFeeBps) / 10_000);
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
  if (buyerBalance === undefined) return w3Refused(refusal('property:unknown-buyer'));
  if (propertyPartyBalance(projection, input.sellerId) === undefined)
    return w3Refused('property:unknown-seller');
  const price = roundCents(input.price);
  if (buyerBalance + 1e-9 < price)
    return w3Refused(refusal('property:buyer-cannot-pay', { priceCents: price }));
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
  const registry = propertyRegistryOf(projection);
  const before = registry.records[input.propertyId];
  // A property held in shares is sold whole only with every co-owner's consent to these exact
  // terms (the one who sells consents by selling); the price is split by shares.
  if (before?.shares !== undefined) {
    if (propertyShareOf(before, input.sellerId) === 0)
      return w3Refused(refusal('property:seller-not-a-co-owner'));
    const missing = before.shares.filter(
      (share) =>
        share.holderId !== input.sellerId &&
        !(before.saleConsents ?? []).some(
          (c) => c.holderId === share.holderId && c.buyerId === input.buyerId && c.price === price,
        ),
    );
    if (missing.length > 0)
      return w3Refused(
        `property:co-owners-not-consenting:${missing.map((share) => share.holderId).join(',')}`,
      );
    if (before.shares.some((share) => share.holderId === input.buyerId))
      return w3Refused('property:buyer-is-a-co-owner-buy-the-shares');
  }
  const decision = decidePropertyTransfer({
    state: registry,
    transfer: before?.shares === undefined ? transfer : { ...transfer, sellerId: before.holderId },
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const fee = propertyTransferFee(price, input.transferFeeBps);
  const holders = before === undefined ? [] : propertyHolders(before);
  // Each holder's part of the price after the fee, by share; the first takes the leftover cents.
  const net = price - fee;
  const parts = holders.map((share) => Math.floor((net * share.bps) / 10_000));
  if (parts.length > 0) parts[0]! += net - parts.reduce((sum, part) => sum + part, 0);
  const transaction = balancedTransaction(input.transferId, 'property-sale', [
    { account: propertyPartyAccount(projection, input.buyerId), amount: -price },
    ...holders.map((share, index) => ({
      account: propertyPartyAccount(projection, share.holderId),
      amount: parts[index]!,
    })),
    { account: TREASURY_ACCOUNT, amount: fee },
  ]);
  if (transaction === undefined) return w3Refused('property:price');
  return w3Accepted(
    [
      {
        type: 'PropertyTransferred',
        payload: {
          transfer:
            before?.shares === undefined ? transfer : { ...transfer, sellerId: before.holderId },
          record: decision.value,
          transaction,
        },
      },
    ],
    {
      transferId: input.transferId,
      propertyId: input.propertyId,
      price,
      fee,
      ...(before?.shares === undefined
        ? {}
        : {
            split: holders.map((share, index) => ({
              holderId: share.holderId,
              amount: parts[index]!,
            })),
          }),
    },
  );
}

/**
 * One co-owner's share sold (按份共有): to another co-owner (buying them out) or to someone new,
 * who becomes a co-owner. The price moves from buyer to seller in the same commit as the share. A
 * lien on that share blocks it.
 */
export function handleShareSale(input: {
  readonly projection: WorldProjection;
  readonly transferId: string;
  readonly propertyId: string;
  readonly sellerId: string;
  readonly buyerId: string;
  readonly price: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const record = propertyRegistryOf(input.projection).records[input.propertyId];
  if (record === undefined) return w3Refused(refusal('property:unknown-property'));
  if (record.shares === undefined) return w3Refused(refusal('property:not-held-in-shares'));
  if (propertyShareOf(record, input.sellerId) === 0) return w3Refused('property:share-not-held');
  if (input.sellerId === input.buyerId) return w3Refused('property:share-to-yourself');
  if (record.liens.some((lien) => lien.shareOf === input.sellerId || lien.shareOf === undefined))
    return w3Refused('property:lien-blocks-share');
  const price = roundCents(input.price);
  if (!(price > 0)) return w3Refused('property:price');
  const balance = propertyPartyBalance(input.projection, input.buyerId);
  if (balance === undefined) return w3Refused(refusal('property:unknown-buyer'));
  if (balance + 1e-9 < price)
    return w3Refused(refusal('property:buyer-cannot-pay', { priceCents: price }));
  const after = withShareMoved(record, input.sellerId, [input.buyerId], input.at);
  const transaction = balancedTransaction(input.transferId, 'property-share-sale', [
    { account: propertyPartyAccount(input.projection, input.buyerId), amount: -price },
    { account: propertyPartyAccount(input.projection, input.sellerId), amount: price },
  ]);
  return w3Accepted(
    [
      {
        type: 'PropertySharesChanged',
        payload: {
          propertyId: input.propertyId,
          reason: 'share-sale',
          record: after,
          fromId: input.sellerId,
          toId: input.buyerId,
          price,
          ...(transaction === undefined ? {} : { transaction }),
          at: input.at,
        },
      },
    ],
    {
      propertyId: input.propertyId,
      share: propertyShareOf(record, input.sellerId),
      price,
      shares: propertyHolders(after),
    },
  );
}

/** A co-owner's consent to selling the whole to this buyer at this price (replaces their last). */
export function handleSaleConsent(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly holderId: string;
  readonly buyerId: string;
  readonly price: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const record = propertyRegistryOf(input.projection).records[input.propertyId];
  if (record === undefined) return w3Refused(refusal('property:unknown-property'));
  if (record.shares === undefined) return w3Refused(refusal('property:not-held-in-shares'));
  if (propertyShareOf(record, input.holderId) === 0) return w3Refused('property:share-not-held');
  const price = roundCents(input.price);
  if (!(price > 0)) return w3Refused('property:price');
  const after = {
    ...record,
    saleConsents: [
      ...(record.saleConsents ?? []).filter((c) => c.holderId !== input.holderId),
      { holderId: input.holderId, buyerId: input.buyerId, price, at: input.at },
    ],
  };
  return w3Accepted(
    [
      {
        type: 'PropertySharesChanged',
        payload: {
          propertyId: input.propertyId,
          reason: 'sale-consent',
          record: after,
          fromId: input.holderId,
          toId: input.buyerId,
          price,
          at: input.at,
        },
      },
    ],
    { propertyId: input.propertyId, consented: { buyerId: input.buyerId, price } },
  );
}

/** A share the court ordered moved from one co-owner to another (its price paid by the ruling). */
export function courtShareTransferFact(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const record = propertyRegistryOf(input.projection).records[input.propertyId];
  if (record === undefined) return w3Refused(refusal('property:unknown-property'));
  if (record.shares === undefined) return w3Refused(refusal('property:not-held-in-shares'));
  if (propertyShareOf(record, input.fromId) === 0) return w3Refused('property:share-not-held');
  if (record.liens.some((lien) => lien.shareOf === input.fromId))
    return w3Refused('property:lien-blocks-share');
  return w3Accepted([
    {
      type: 'PropertySharesChanged',
      payload: {
        propertyId: input.propertyId,
        reason: 'court',
        record: withShareMoved(record, input.fromId, [input.toId], input.at),
        fromId: input.fromId,
        toId: input.toId,
        at: input.at,
      },
    },
  ]);
}

/** A lien the holder grants (a pledge, or the security an agreement or a bank mortgage registers). */
export function handlePropertyLien(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly lienId: string;
  readonly kind: PropertyLienKind;
  readonly holderId: string;
  readonly amount: number;
  readonly at: number;
  /** A property held in shares: the co-owner whose share is pledged. */
  readonly shareOf?: string;
}): W3PropertyHandlerResult {
  const decision = decideLienRegistration({
    state: propertyRegistryOf(input.projection),
    propertyId: input.propertyId,
    lien: {
      lienId: input.lienId,
      kind: input.kind,
      holderId: input.holderId,
      amount: roundCents(input.amount),
      ...(input.shareOf === undefined ? {} : { shareOf: input.shareOf }),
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
        amount: roundCents(input.amount),
        ...(input.shareOf === undefined ? {} : { shareOf: input.shareOf }),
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
  if (record === undefined) return w3Refused(refusal('property:unknown-property'));
  const lien = record.liens.find((entry) => entry.lienId === input.lienId);
  if (lien === undefined) return w3Refused(refusal('property:unknown-lien'));
  if (lien.holderId !== input.actorId) return w3Refused('property:not-lien-holder');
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
