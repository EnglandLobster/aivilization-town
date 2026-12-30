/**
 * Block Ⅱ's land operations: development permits, public land grants and
 * the property registry (W3 block Ⅱ, RFC W3 §4 D10; base debts `built-stock-process-not-committed`
 * and `lease:grant-policy-required`).
 *
 * Public-law checks read only committed facts and published parameters: the registered use-right
 * holder, the parcel's published area and district, the definition's ceilings, and who holds a
 * named office right now. Two-party acts (a sale, a pledge, a negotiated lease) use the consent
 * gate: each side's call records its consent to the exact terms and the second performs the act.
 */
import { refusal } from '@aivilization/sim-core';
import {
  doesNotFit,
  handleLandGrant,
  handlePermitApply,
  handlePermitDecide,
  handlePropertyLien,
  handlePropertyLienRelease,
  handlePropertySale,
  handleSaleConsent,
  handleShareSale,
  landAuctionSettings,
  listedParcels,
  permitParcelFacts,
  permitsOf,
  propertyRegistryOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import { propertyShareOf, landAuctionAsk, houseFits, houseUse } from '@aivilization/premises';
import {
  consentGate,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
  withOffer,
} from '../featureOperations';
import {
  actsFor,
  factsCommit,
  holdsOffice,
  idFrom,
  isName,
  isPositive,
  nowOf,
  officeHolder,
  partyExists,
  refuse,
} from './context';
import { houseTypeNamed } from './houseTypes';
import { publishedParcel } from './parcels';

/** A storey with its slab, in metres. */
const STOREY_M = 3.3;

// --- permits ---------------------------------------------------------------------------------

export function permitApply(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.permits;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['parcelId'])) return refuse('permit:parcelId');
  const parcel = publishedParcel(context.definition, p['parcelId']);
  if (parcel === undefined) return refuse(refusal('permit:unknown-parcel'));
  if (!isName(p['houseType'])) return refuse(refusal('house-type:missing'));
  const asked = houseTypeNamed(context.definition, p['houseType']);
  if (!asked.ok) return refuse(asked.reason);
  const { type } = asked;
  if (!houseFits(type, parcel)) return refuse(doesNotFit(type, parcel));
  const handled = handlePermitApply({
    projection: context.state.world,
    terms,
    parcel: permitParcelFacts(context.state.world, parcel),
    permitId: idFrom(context, 'permitId', 'permit'),
    applicantId: context.actorId,
    workKind: 'new-build',
    use: houseUse(type),
    houseTypeId: type.houseTypeId,
    floorAreaSqm: type.areaSqm,
    heightM: type.uses.length * STOREY_M,
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.permit-apply', handled.facts, handled.data);
}

export function permitDecide(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.permits;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['permitId'])) return refuse('permit:permitId');
  const decision = p['decision'];
  if (decision !== 'grant' && decision !== 'refuse') return refuse('permit:decision');
  const permit = permitsOf(context.state.world)[p['permitId']];
  if (permit === undefined) return refuse(refusal('permit:unknown-permit'));
  const parcel = publishedParcel(context.definition, permit.parcelId);
  if (parcel === undefined) return refuse(refusal('permit:unknown-parcel'));
  const reason = p['reason'];
  if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500))
    return refuse('permit:reason');
  const handled = handlePermitDecide({
    projection: context.state.world,
    terms,
    parcel: permitParcelFacts(context.state.world, parcel),
    permitId: p['permitId'],
    authorityId: context.actorId,
    competent: holdsOffice(context.state.world, context.actorId, terms.authorityOfficeIds),
    decision,
    ...(typeof reason === 'string' && reason.trim() === reason && reason.length > 0
      ? { reason }
      : {}),
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.permit-decide', handled.facts, handled.data);
}

// --- public land grants ----------------------------------------------------------------------

/**
 * One grant. Auction and listed parcels need only the grantee's call; a negotiated lease and a
 * homestead allocation need the grantee and the holder of a competent office to consent (the
 * homestead fee is the published small fee, not a negotiated market price).
 */
export function landGrant(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.landGrant;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['parcelId'])) return refuse('land-grant:parcelId');
  const parcel = listedParcels(context.state.world, terms).find(
    (entry) => entry.parcelId === p['parcelId'],
  );
  if (parcel === undefined) return refuse(refusal('land-grant:unknown-parcel'));
  const offer =
    parcel.method === 'homestead-allocation'
      ? parcel.floorPrice
      : isPositive(p['offer'])
        ? p['offer']
        : undefined;
  if (offer === undefined) return refuse('land-grant:offer');
  const world = context.state.world;
  if (parcel.method !== 'negotiated-lease' && parcel.method !== 'homestead-allocation') {
    const granteeId = p['granteeId'] ?? context.actorId;
    if (!partyExists(world, granteeId)) return refuse(refusal('land-grant:unknown-grantee'));
    if (!actsFor(context, granteeId)) return refuse(refusal('land-grant:grantee-must-be-caller'));
    const handled = handleLandGrant({
      projection: world,
      terms,
      grantId: idFrom(context, 'grantId', 'land-grant'),
      parcelId: parcel.parcelId,
      granteeId,
      offer,
      at: nowOf(context),
    });
    if (!handled.accepted) return refuse(handled.reason);
    return factsCommit(context, 'feature.land-grant', handled.facts, handled.data);
  }
  // Negotiated lease / homestead allocation: the office holder names the grantee, the grantee
  // names the office holder; acceptance carries the grant.
  const office = officeHolder(world, terms.grantOfficeIds);
  if (office === undefined) return refuse(refusal('land-grant:no-competent-office'));
  const asOffice = holdsOffice(world, context.actorId, terms.grantOfficeIds);
  const granteeId = asOffice ? p['granteeId'] : context.actorId;
  if (!partyExists(world, granteeId)) return refuse(refusal('land-grant:unknown-grantee'));
  if (parcel.method === 'homestead-allocation' && world.agents[granteeId] === undefined)
    return refuse(refusal('land-grant:homestead-local-household-only'));
  if (granteeId === office) return refuse(refusal('land-grant:office-holder-cannot-grant-to-self'));
  const counterpartyId = asOffice ? granteeId : office;
  const grantId = isName(p['grantId']) ? p['grantId'] : `land-grant:${parcel.parcelId}`;
  const gate = consentGate(context, 'land.grant', counterpartyId, {
    grantId,
    parcelId: parcel.parcelId,
    granteeId,
    offer,
  });
  if (!gate.ready) return gate.outcome;
  const handled = handleLandGrant({
    projection: world,
    terms,
    grantId,
    parcelId: parcel.parcelId,
    granteeId,
    offer,
    negotiatedConsent: true,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.land-grant', handled.facts, handled.data, {});
}

// --- the property registry -------------------------------------------------------------------

export function propertySell(asked: FeatureOperationContext): FeatureOperationOutcome {
  const context = withOffer(asked);
  const terms = context.definition.w3?.property;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['propertyId'])) return refuse('property:propertyId');
  if (!isPositive(p['price'])) return refuse('property:price');
  const world = context.state.world;
  const record = propertyRegistryOf(world).records[p['propertyId']];
  if (record === undefined) return refuse(refusal('property:unknown-property'));
  // A co-owner's own consent to a sale of the whole (no other party acts).
  if (p['coOwnerConsent'] === true) return propertyCoConsent(context);
  const counterpartyId = p['counterpartyId'];
  if (!partyExists(world, counterpartyId)) return refuse(refusal('property:unknown-counterparty'));
  // Held in shares (按份共有): the seller is a co-owner (the caller, or the one a buyer names);
  // `share` sells that co-owner's share alone, else the whole is sold with every co-owner's
  // consent and its price split by shares.
  const coOwned = record.shares !== undefined;
  const share = p['share'] === true;
  if (share && !coOwned) return refuse(refusal('property:not-held-in-shares'));
  const sellerId = !coOwned
    ? record.holderId
    : isName(p['sellerId'])
      ? p['sellerId']
      : propertyShareOf(record, context.actorId) > 0
        ? context.actorId
        : counterpartyId;
  if (coOwned && propertyShareOf(record, sellerId) === 0)
    return refuse(refusal('property:seller-not-a-co-owner'));
  const asSeller = actsFor(context, sellerId);
  // A firm of theirs may be the one that buys.
  const asFirm = p['buyerId'];
  if (asFirm !== undefined && !(isName(asFirm) && actsFor(context, asFirm)))
    return refuse(refusal('property:unknown-buyer'));
  if (!asSeller && counterpartyId !== sellerId)
    return refuse(refusal('property:seller-not-a-party'));
  const buyerId = asSeller ? counterpartyId : (asFirm ?? context.actorId);
  if (!share && record.liens.length > 0) return refuse(refusal('property:lien-blocks-transfer'));
  const transferId = isName(p['transferId'])
    ? p['transferId']
    : `property-${share ? 'share' : 'sale'}:${record.propertyId}:${sellerId}:${buyerId}`;
  const counterpartyActor = actingCounterparty(world, asSeller ? buyerId : sellerId);
  // A second-hand sale as it is done: the price paid and the title transferred when the buyer
  // accepts, the seller's household out of the house by `vacateBy` (their promise to the buyer;
  // not kept, the buyer can take it to the judge). A share alone hands over no house.
  const vacateBy = p['vacateBy'];
  if (vacateBy !== undefined && !(typeof vacateBy === 'number' && vacateBy > nowOf(context)))
    return refuse('property:vacate-by');
  const handover =
    typeof vacateBy === 'number' && !share
      ? [
          {
            kind: 'deed' as const,
            from: sellerId,
            to: buyerId,
            text: `卖家一家在约定日前搬出 ${record.propertyId} 的房子，把房子交给买家`,
            due: vacateBy,
          },
        ]
      : [];
  const gate = consentGate(
    context,
    'property.sell',
    counterpartyActor,
    {
      transferId,
      propertyId: record.propertyId,
      sellerId,
      buyerId,
      price: p['price'],
      ...(share ? { share: true } : {}),
      ...(typeof vacateBy === 'number' ? { vacateBy } : {}),
    },
    world.agents[sellerId] === undefined ? [] : handover,
  );
  if (!gate.ready) return gate.outcome;
  const handled = share
    ? handleShareSale({
        projection: world,
        transferId,
        propertyId: record.propertyId,
        sellerId,
        buyerId,
        price: p['price'],
        at: nowOf(context),
      })
    : handlePropertySale({
        projection: world,
        transferId,
        propertyId: record.propertyId,
        sellerId,
        buyerId,
        price: p['price'],
        transferFeeBps: terms.transferFeeBps,
        at: nowOf(context),
      });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.property-sell', handled.facts, handled.data, {});
}

/**
 * A co-owner's consent to selling the whole property they hold in shares to this buyer at this
 * price (按份共有): the sale goes through only when every co-owner has consented to the same terms.
 */
function propertyCoConsent(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.property === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['propertyId'])) return refuse('property:propertyId');
  if (!isPositive(p['price'])) return refuse('property:price');
  if (!partyExists(context.state.world, p['counterpartyId']))
    return refuse(refusal('property:unknown-buyer'));
  const handled = handleSaleConsent({
    projection: context.state.world,
    propertyId: p['propertyId'],
    holderId: context.actorId,
    buyerId: p['counterpartyId'],
    price: p['price'],
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.property-co-consent', handled.facts, handled.data, {});
}

function actingCounterparty(
  world: FeatureOperationContext['state']['world'],
  partyId: string,
): string {
  return world.enterprises[partyId]?.ownerAgentId ?? partyId;
}

/** A pledge lien: the holder and the lien holder agree the same terms. */
export function propertyLien(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.property === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['propertyId'])) return refuse('property:propertyId');
  if (!isPositive(p['amount'])) return refuse('property:amount');
  const world = context.state.world;
  const record = propertyRegistryOf(world).records[p['propertyId']];
  if (record === undefined) return refuse(refusal('property:unknown-property'));
  const counterpartyId = p['counterpartyId'];
  if (!partyExists(world, counterpartyId)) return refuse(refusal('property:unknown-counterparty'));
  const asHolder = actsFor(context, record.holderId);
  if (!asHolder && counterpartyId !== record.holderId)
    return refuse(refusal('property:holder-not-a-party'));
  const lienHolderId = asHolder ? counterpartyId : context.actorId;
  const lienId = isName(p['lienId'])
    ? p['lienId']
    : `lien:pledge:${record.propertyId}:${lienHolderId}`;
  const counterpartyActor = actingCounterparty(world, asHolder ? lienHolderId : record.holderId);
  const gate = consentGate(context, 'property.lien', counterpartyActor, {
    lienId,
    propertyId: record.propertyId,
    lienHolderId,
    amount: p['amount'],
  });
  if (!gate.ready) return gate.outcome;
  const handled = handlePropertyLien({
    projection: world,
    propertyId: record.propertyId,
    lienId,
    kind: 'pledge',
    holderId: lienHolderId,
    amount: p['amount'],
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.property-lien', handled.facts, handled.data, {});
}

export function propertyRelease(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.property === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['propertyId'])) return refuse('property:propertyId');
  if (!isName(p['lienId'])) return refuse('property:lienId');
  const handled = handlePropertyLienRelease({
    projection: context.state.world,
    propertyId: p['propertyId'],
    lienId: p['lienId'],
    actorId: context.actorId,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.property-release', handled.facts, handled.data);
}
