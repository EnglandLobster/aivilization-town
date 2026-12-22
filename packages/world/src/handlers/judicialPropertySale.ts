/**
 * Judicial sales of real property (W3.F cross-block orchestration, RFC W3 §4 D4, D5, D10).
 *
 * Block Ⅰ owns custody and the judicial auction ladder; block Ⅱ owns the property registry. Neither
 * knows the other. This module is the one place a judicial auction whose asset is a registered
 * property moves the title, in the same commit as the sale: the buyer pays the ask into the
 * auction's custody account (block Ⅰ's sale fact) and the title moves from the recorded holder to
 * the buyer (block Ⅱ's transfer fact, whose own transaction is empty because the money already
 * moved into custody). An insolvency lot leaves the price in the case's custody for the waterfall;
 * a liened property sold inside the procedure releases its lien in the same commit, and the lien
 * holder is paid as a secured claim up to the price.
 *
 * Money is conserved at every fact: buyer to custody, custody to creditors; nothing is minted and
 * no value is assumed.
 */
import { refusal } from '@aivilization/sim-core';
import { roundCents } from '@aivilization/economy';
import { insolvencyStayActive } from '@aivilization/credit';
import {
  decideEnforcedTransfer,
  PROPERTY_TRANSFER_VERSION,
  withShareMoved,
  type PropertyRecord,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import { readW3InstitutionState } from '../w3InstitutionSidecar';
import {
  eventBuilder,
  handleAuctionBuyCommand,
  rejected,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { propertyRegistryOf } from './property';
import { lienedPropertyInEstate } from './insolvency';

/** True while the party is the debtor of an accepted, still open insolvency case. */
export function debtorUnderStay(projection: WorldProjection, partyId: string): boolean {
  const cases = readW3InstitutionState(projection)?.insolvency ?? {};
  return Object.values(cases).some(
    (entry) => entry.record.debtorId === partyId && insolvencyStayActive(entry),
  );
}

/** `auction.buy` for every judicial auction: block Ⅰ's sale, then (for a property) the title. */
export function handleJudicialAuctionBuy(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly auctionId: string;
  readonly bid: number;
}): W3HandlerResult {
  const auction = readW3InstitutionState(input.projection)?.auctions?.[input.auctionId];
  if (auction === undefined) return rejected('auction:unknown');
  if (auction.terms.assetKind !== 'property') return handleAuctionBuyCommand(input);
  const buyerId = input.command.actorId;
  const property = propertyRegistryOf(input.projection).records[auction.terms.assetId];
  if (property === undefined) return rejected('auction:unknown-property');
  if (property.holderId === buyerId) return rejected('auction:holder-cannot-buy');
  const sold = handleAuctionBuyCommand(input);
  if (sold.status === 'rejected') return sold;
  const price = (sold.data as { readonly price: number }).price;
  const builder = eventBuilder({
    ...input.command,
    id: `${input.command.id}:property`,
    nextSequence: input.command.nextSequence + sold.events.length,
  });
  const at = input.command.issuedAt;
  const transferId = `judicial-sale:${input.command.id}`;
  const transfer = {
    version: PROPERTY_TRANSFER_VERSION,
    transferId,
    propertyId: property.propertyId,
    sellerId: property.holderId,
    buyerId,
    price,
    custodyId: auction.terms.custodyId,
    at,
  };
  // The money moved into custody with the sale fact; the title fact moves no money.
  const noMoney = { transactionId: `${transferId}:title`, reason: 'judicial-title', entries: [] };
  // An insolvency (or court) lot: lien-free by listing; the price stays in custody. The title is
  // still the debtor's (the stay froze it); anything else is refused, never a third party's sale.
  const debtorId =
    auction.caseId === undefined
      ? undefined
      : readW3InstitutionState(input.projection)?.insolvency?.[auction.caseId]?.record.debtorId;
  if (debtorId !== undefined && property.holderId !== debtorId)
    return rejected('auction:property-no-longer-held');
  if (property.liens.length > 0) {
    // A liened property sold inside the procedure: the lien is released in this commit and the
    // price stays in the case's custody, where the lien holder's secured claim takes it up to the
    // realisation by the waterfall.
    if (debtorId === undefined || !lienedPropertyInEstate(property))
      return rejected('auction:property-lien-outstanding');
    const lien = property.liens[0]!;
    const toLender = Math.min(price, roundCents(lien.amount));
    builder.push('PropertyLienReleased', {
      propertyId: property.propertyId,
      lienId: lien.lienId,
      kind: lien.kind,
      holderId: lien.holderId,
      amount: lien.amount,
      at,
    });
    const record: PropertyRecord = { ...property, liens: [], holderId: buyerId, registeredAt: at };
    builder.push('PropertyTransferred', {
      transfer,
      record,
      transaction: noMoney,
      enforcement: {
        lienId: lien.lienId,
        toLender,
        toOwner: 0,
        shortfall: roundCents(Math.max(0, lien.amount - price)),
      },
    });
    return {
      status: 'accepted',
      events: [...sold.events, ...builder.events],
      data: {
        auctionId: input.auctionId,
        price,
        propertyId: property.propertyId,
        lienId: lien.lienId,
      },
    };
  }
  const record: PropertyRecord = { ...property, holderId: buyerId, registeredAt: at };
  builder.push('PropertyTransferred', { transfer, record, transaction: noMoney });
  return {
    status: 'accepted',
    events: [...sold.events, ...builder.events],
    data: { auctionId: input.auctionId, price, propertyId: property.propertyId },
  };
}

/**
 * A security right's foreclosure (agreements-v1): after a default the lien holder takes the title
 * in full satisfaction of what the right secured. The lien is released in the same fact; no money
 * moves and no price is recorded. Refused while the holder is under an insolvency stay (the estate
 * sells a liened property instead) or when another lien is on it.
 */
export function handlePropertySecurityForeclosure(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly lienId: string;
  /** Who takes the title: the security right's holder now (a claim may have been assigned). */
  readonly holderId: string;
  readonly transferId: string;
  readonly at: number;
}):
  | {
      readonly accepted: true;
      readonly type: 'PropertyTransferred' | 'PropertySharesChanged';
      readonly payload: unknown;
    }
  | { readonly accepted: false; readonly reason: string } {
  const registry = propertyRegistryOf(input.projection);
  const property = registry.records[input.propertyId];
  if (property === undefined)
    return { accepted: false, reason: refusal('property:unknown-property') };
  const lien = property.liens.find((entry) => entry.lienId === input.lienId);
  if (lien === undefined) return { accepted: false, reason: 'property:enforcing-lien-missing' };
  if (debtorUnderStay(input.projection, lien.shareOf ?? property.holderId))
    return { accepted: false, reason: 'insolvency:stay' };
  // A pledged share (按份共有): only that share goes to the lien holder, the lien with it.
  if (lien.shareOf !== undefined) {
    const moved = withShareMoved(property, lien.shareOf, [input.holderId], input.at);
    return {
      accepted: true,
      type: 'PropertySharesChanged',
      payload: {
        propertyId: input.propertyId,
        reason: 'foreclosure',
        record: { ...moved, liens: moved.liens.filter((entry) => entry.lienId !== lien.lienId) },
        fromId: lien.shareOf,
        toId: input.holderId,
        at: input.at,
      },
    };
  }
  const enforced = decideEnforcedTransfer({
    state: registry,
    propertyId: input.propertyId,
    enforcingLienId: input.lienId,
    buyerId: input.holderId,
    at: input.at,
  });
  if (!enforced.accepted) return { accepted: false, reason: enforced.reason };
  return {
    accepted: true,
    type: 'PropertyTransferred',
    payload: {
      transfer: {
        version: PROPERTY_TRANSFER_VERSION,
        transferId: input.transferId,
        propertyId: input.propertyId,
        sellerId: property.holderId,
        buyerId: input.holderId,
        price: 0,
        custodyId: `custody:foreclosure:${input.transferId}`,
        at: input.at,
      },
      record: enforced.value,
      transaction: {
        transactionId: `${input.transferId}:title`,
        reason: 'foreclosure',
        entries: [],
      },
      enforcement: {
        lienId: input.lienId,
        toLender: 0,
        toOwner: 0,
        shortfall: 0,
        foreclosure: true,
      },
    },
  };
}
