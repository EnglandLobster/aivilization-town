/**
 * Judicial sales of real property (W3.F cross-block orchestration, RFC W3 §4 D4, D5, D10).
 *
 * Block Ⅰ owns custody and the judicial auction ladder; block Ⅱ owns the property registry and the
 * mortgage ledger. Neither knows the other. This module is the one place a judicial auction whose
 * asset is a registered property moves the title, in the same commit as the sale:
 *
 * - `auction.buy` on a property lot: the buyer pays the ask into the auction's custody account
 *   (block Ⅰ's sale fact), and the title moves from the recorded holder to the buyer (block Ⅱ's
 *   transfer fact, whose own transaction is empty because the money already moved into custody).
 * - A mortgage's enforcement lists the property on block Ⅰ's real ladder with its own custody
 *   account; its sale releases the enforcing lien, splits the custody balance between the lender
 *   and the owner by the mortgage's own split, closes the account and leaves any shortfall as an
 *   ordinary claim. An insolvency lot leaves the price in the case's custody for the waterfall.
 *
 * Money is conserved at every fact: buyer to custody, custody to lender and owner; nothing is
 * minted and no value is assumed. A debtor under an accepted insolvency case is protected by the
 * stay: a mortgage enforcement against it is refused by name.
 */
import type { JudicialAuctionTerms } from '@aivilization/authority';
import { insolvencyStayActive, mortgageEnforcementSplit } from '@aivilization/credit';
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
import { handleMortgageEnforce, mortgagesOf } from './mortgage';
import { propertyRegistryOf, round2 } from './property';
import { lienedPropertyInEstate } from './insolvency';

/** The releaser of a mortgage auction's custody: the sitting judge (the split is procedural). */
const MORTGAGE_CUSTODY_RELEASERS = ['role:judge'] as const;

/** The custody subject of a mortgage auction (one account per auction). */
export const mortgageAuctionCustodyId = (auctionId: string): string =>
  `custody:procedure:${auctionId}`;

/** True while the party is the debtor of an accepted, still open insolvency case. */
export function debtorUnderStay(projection: WorldProjection, partyId: string): boolean {
  const cases = readW3InstitutionState(projection)?.insolvency ?? {};
  return Object.values(cases).some(
    (entry) => entry.record.debtorId === partyId && insolvencyStayActive(entry),
  );
}

/** The ladder a mortgage's property is listed on: the last committed price or the debt. */
export function mortgageJudicialAuctionTerms(input: {
  readonly projection: WorldProjection;
  readonly mortgageId: string;
  readonly auctionId: string;
  readonly custody: Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'>;
}): JudicialAuctionTerms | undefined {
  const record = mortgagesOf(input.projection).mortgages[input.mortgageId];
  if (record === undefined) return undefined;
  const last = propertyRegistryOf(input.projection).lastPrice[record.terms.collateralId]?.price;
  const start = round2(Math.max(last ?? 0, record.outstandingPrincipal, 1));
  return {
    version: 'court-custody-v1',
    auctionId: input.auctionId,
    custodyId: mortgageAuctionCustodyId(input.auctionId),
    assetKind: 'property',
    assetId: record.terms.collateralId,
    startingPrice: start,
    floorPrice: Math.max(0.01, round2(start / 10)),
    stepBps: input.custody.auctionStepBps,
    listingWindowMs: input.custody.minimumListingWindowMs,
  };
}

/**
 * `mortgage.enforce` on the real ladder: the enforcement fact, the auction's custody account and
 * the listing, in one commit. Refused while the borrower is under an insolvency stay.
 */
export function handleMortgageJudicialEnforce(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly mortgageId: string;
  readonly lenderId: string;
  readonly auctionId: string;
  readonly custody: Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'>;
}): W3HandlerResult {
  const record = mortgagesOf(input.projection).mortgages[input.mortgageId];
  if (record !== undefined && debtorUnderStay(input.projection, record.terms.borrowerId))
    return rejected('insolvency:stay');
  const decided = handleMortgageEnforce({
    projection: input.projection,
    mortgageId: input.mortgageId,
    lenderId: input.lenderId,
    auctionId: input.auctionId,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const terms = mortgageJudicialAuctionTerms(input);
  if (terms === undefined) return rejected('mortgage:unknown-mortgage');
  const builder = eventBuilder(input.command);
  for (const fact of decided.facts) builder.push(fact.type, fact.payload);
  const opened = custodyOpenFacts(input.projection, builder, {
    command: input.command,
    subjectKind: 'procedure',
    subjectId: input.auctionId,
    releaserIds: MORTGAGE_CUSTODY_RELEASERS,
  });
  if (!opened.accepted) return rejected(opened.reason);
  const listed = auctionListFact(builder, { terms, at: input.command.issuedAt });
  if (!listed.accepted) return rejected(listed.reason);
  return {
    status: 'accepted',
    events: builder.events,
    data: { mortgageId: input.mortgageId, auctionId: input.auctionId, terms },
  };
}

/** The mortgage a judicial auction enforces, if any. */
function mortgageOfAuction(projection: WorldProjection, auctionId: string) {
  return Object.values(mortgagesOf(projection).mortgages).find(
    (record) => record.status === 'enforced' && record.enforcement?.auctionId === auctionId,
  );
}

/**
 * `auction.buy` for every judicial auction: block Ⅰ's sale, then (for a property) the title and,
 * for a mortgage auction, the custody split, as one commit's facts.
 */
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
  const mortgage = mortgageOfAuction(input.projection, input.auctionId);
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
  if (mortgage !== undefined) {
    const enforced = decideEnforcedTransfer({
      state: propertyRegistryOf(input.projection),
      propertyId: property.propertyId,
      enforcingLienId: mortgage.lienId,
      buyerId,
      at,
    });
    if (!enforced.accepted) return rejected(enforced.reason);
    const lien = property.liens.find((entry) => entry.lienId === mortgage.lienId)!;
    const split = mortgageEnforcementSplit({ record: mortgage, salePrice: price, at });
    builder.push('PropertyLienReleased', {
      propertyId: property.propertyId,
      lienId: lien.lienId,
      kind: lien.kind,
      holderId: lien.holderId,
      amount: lien.amount,
      at,
    });
    builder.push('PropertyTransferred', {
      transfer,
      record: enforced.value,
      transaction: noMoney,
      enforcement: {
        mortgageId: mortgage.terms.mortgageId,
        lienId: mortgage.lienId,
        toLender: split.toLender,
        toOwner: split.toOwner,
        shortfall: split.shortfall,
      },
    });
    const allocation = [
      { partyId: mortgage.terms.lenderId, amount: split.toLender },
      { partyId: property.holderId, amount: split.toOwner },
    ].filter((line) => line.amount > 0);
    const released = custodyReleaseFact(input.projection, builder, {
      command: { ...input.command, id: `${input.command.id}:property` },
      custodyId: auction.terms.custodyId,
      by: 'procedure:mortgage-enforcement',
      allocation,
      procedural: true,
      close: true,
      balanceOverride: price,
    });
    if (!released.accepted) return rejected(released.reason);
    return {
      status: 'accepted',
      events: [...sold.events, ...builder.events],
      data: { auctionId: input.auctionId, price, propertyId: property.propertyId, ...split },
    };
  }
  // An insolvency (or court) lot: lien-free by listing; the price stays in custody. The title is
  // still the debtor's (the stay froze it); anything else is refused, never a third party's sale.
  const debtorId =
    auction.caseId === undefined
      ? undefined
      : readW3InstitutionState(input.projection)?.insolvency?.[auction.caseId]?.record.debtorId;
  if (debtorId !== undefined && property.holderId !== debtorId)
    return rejected('auction:property-no-longer-held');
  if (property.liens.length > 0) {
    // `insolvency-procedure-v2` (W4 block Ⅰ, D8): a liened property sold inside the procedure.
    // The lien is released, the mortgage settles in this commit and the price stays in the case's
    // custody, where the lender's secured claim takes it up to the realisation by the waterfall.
    if (debtorId === undefined || !lienedPropertyInEstate(input.projection, property))
      return rejected('auction:property-lien-outstanding');
    const lien = property.liens[0]!;
    const settled = Object.values(mortgagesOf(input.projection).mortgages).find(
      (entry) => entry.lienId === lien.lienId,
    )!;
    const toLender = Math.min(price, round2(settled.outstandingPrincipal));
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
        mortgageId: settled.terms.mortgageId,
        lienId: lien.lienId,
        toLender,
        toOwner: 0,
        shortfall: round2(Math.max(0, settled.outstandingPrincipal - price)),
      },
    });
    return {
      status: 'accepted',
      events: [...sold.events, ...builder.events],
      data: {
        auctionId: input.auctionId,
        price,
        propertyId: property.propertyId,
        mortgageId: settled.terms.mortgageId,
        priorityVersion: 'v2',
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
