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
import type { JudicialAuctionTerms } from '@aivilization/authority';
import { insolvencyStayActive } from '@aivilization/credit';
import {
  decideEnforcedTransfer,
  PROPERTY_TRANSFER_VERSION,
  type PropertyRecord,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import type { CourtCustodyTerms } from '../w3Terms';
import { readW3InstitutionState } from '../w3InstitutionSidecar';
import {
  auctionListFact,
  custodyOpenFacts,
  custodyReleaseFact,
  eventBuilder,
  handleAuctionBuyCommand,
  rejected,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { propertyRegistryOf, round2 } from './property';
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
    const toLender = Math.min(price, round2(lien.amount));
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
        shortfall: round2(Math.max(0, lien.amount - price)),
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
