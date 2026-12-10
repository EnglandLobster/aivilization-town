/**
 * The W3 operation catalog (W3.F): every block's operation names, the key that enables each, and
 * the help a resident reads through `town feature`, `town find` and `features.md`.
 *
 * A leaf module: it imports types only, so the shared entry (`featureCommandTool.ts`) can list the
 * W3 operations without importing any block's handlers. Each block's runner imports its own key
 * table from here, so the dispatch gate and the help are one table, never two.
 */
import type { FeatureOperation } from './featureCommandTool';
import type { W3FeatureKey } from './featureRegistry';

/**
 * Every operation this block knows, with the feature key that enables it. The ledger is a W2a base
 * debt with no key of its own: its operations ride on `insolvency-procedure-v1` (the procedure
 * reads its inventory from the ledger) and also need the definition's `w3.enterpriseLedger` clause.
 */
export const W3_INSTITUTION_FEATURE_OPERATION_KEYS = {
  'custody.read': 'court-custody-v1',
  'custody.release': 'court-custody-v1',
  'auction.buy': 'court-custody-v1',
  'insolvency.file': 'insolvency-procedure-v1',
  'insolvency.accept': 'insolvency-procedure-v1',
  'insolvency.dismiss': 'insolvency-procedure-v1',
  'insolvency.claim': 'insolvency-procedure-v1',
  'insolvency.review': 'insolvency-procedure-v1',
  'insolvency.rule': 'insolvency-procedure-v1',
  'insolvency.plan': 'insolvency-procedure-v1',
  'insolvency.vote': 'insolvency-procedure-v1',
  'insolvency.tally': 'insolvency-procedure-v1',
  'insolvency.liquidate': 'insolvency-procedure-v1',
  'insolvency.distribute': 'insolvency-procedure-v1',
  'insolvency.read': 'insolvency-procedure-v1',
  'claim.assign': 'transferable-claims-v1',
  'claim.read': 'transferable-claims-v1',
  'covenant.register': 'restrictive-covenants-v1',
  'covenant.breach': 'restrictive-covenants-v1',
  'covenant.relief': 'restrictive-covenants-v1',
  'covenant.enforce': 'restrictive-covenants-v1',
  'covenant.read': 'restrictive-covenants-v1',
  'constitution.propose': 'constitution-grammar-v1',
  'constitution.vote': 'constitution-grammar-v1',
  'constitution.decide': 'constitution-grammar-v1',
  'constitution.read': 'constitution-grammar-v1',
  'debt.propose': 'public-debt-v1',
  'debt.issue': 'public-debt-v1',
  'debt.subscribe': 'public-debt-v1',
  'debt.place-outside': 'public-debt-v1',
  'debt.read': 'public-debt-v1',
  'public.spend': 'public-debt-v1',
  'ledger.post': 'insolvency-procedure-v1',
  'ledger.statement': 'insolvency-procedure-v1',
} as const satisfies Readonly<Record<string, W3FeatureKey>>;

/** Every operation this block knows, with the W3 key that enables it. */
export const W3_PROPERTY_FEATURE_OPERATION_KEYS = {
  'composite.register': 'composite-invention-v1',
  'composite.produce': 'composite-invention-v1',
  'composite.read': 'composite-invention-v1',
  'patent.file': 'patents-v1',
  'patent.license': 'patents-v1',
  'patent.sue': 'patents-v1',
  'patent.rule': 'patents-v1',
  'patent.read': 'patents-v1',
  'format.register': 'franchise-v1',
  'franchise.agree': 'franchise-v1',
  'franchise.sign': 'franchise-v1',
  'franchise.royalty': 'franchise-v1',
  'permit.apply': 'development-permit-v1',
  'permit.decide': 'development-permit-v1',
  'build.start': 'development-permit-v1',
  'build.complete': 'development-permit-v1',
  'land.grant': 'development-permit-v1',
  'land.read': 'development-permit-v1',
  'property.sell': 'property-transfer-v1',
  'property.lien': 'property-transfer-v1',
  'property.release': 'property-transfer-v1',
  'property.read': 'property-transfer-v1',
  'mortgage.issue': 'mortgage-v1',
  'mortgage.enforce': 'mortgage-v1',
  'mortgage.buy': 'mortgage-v1',
  'mortgage.read': 'mortgage-v1',
} as const satisfies Readonly<Record<string, W3FeatureKey>>;

/** Every operation this block knows, with the feature key that enables it. */
export const W3_CITY_FEATURE_OPERATION_KEYS = {
  'district.map': 'functional-districts-v1',
  'utility.ration': 'functional-districts-v1',
  'utility.expand': 'functional-districts-v1',
  'transit-line.list': 'cross-district-transit-v1',
  'transit-line.board': 'cross-district-transit-v1',
  'transit-line.set': 'cross-district-transit-v1',
  'diffusion.read': 'field-diffusion-v1',
  'carriage.fleet': 'private-carriage-v1',
  'carriage.quote': 'private-carriage-v1',
  'carriage.agree': 'private-carriage-v1',
  'carriage.deliver': 'private-carriage-v1',
  'migrant.brief': 'migrant-labor-v1',
  'migrant.consider': 'migrant-labor-v1',
  'migrant.hire': 'migrant-labor-v1',
  'migrant.pay': 'migrant-labor-v1',
  'migrant.rent': 'migrant-labor-v1',
  'migrant.remit': 'migrant-labor-v1',
  'naturalization.claim': 'naturalization-v1',
  'subscription.open': 'subscriptions-v1',
  'subscription.post': 'subscriptions-v1',
  'subscription.read': 'subscriptions-v1',
  'subscription.end': 'subscriptions-v1',
} as const satisfies Readonly<Record<string, W3FeatureKey>>;

/** One line per block Ⅰ operation: what it does, then its payload as a resident writes it. */
export const W3_INSTITUTION_OPERATION_HELP: Readonly<
  Record<keyof typeof W3_INSTITUTION_FEATURE_OPERATION_KEYS, readonly [string, string]>
> = {
  'custody.read': [
    'Read the custody accounts and judicial auctions, or one account.',
    '{"custodyId"?: text}',
  ],
  'custody.release': [
    'As a named releaser (or the sitting judge of a public deposit), divide a custody balance.',
    '{"custodyId": text, "allocation": [{"partyId": text, "amount": number}], "close"?: true}',
  ],
  'auction.buy': [
    'Buy a judicial auction lot (goods or a property) at its current ask; the price goes into custody.',
    '{"auctionId": text, "bid": number}',
  ],
  'insolvency.file': [
    'As a creditor with a committed default fact, or as the debtor, file for insolvency.',
    '{"debtorId": text, "factRefs": [text]}',
  ],
  'insolvency.accept': [
    'As the sitting judge, accept a filing and appoint the administrator: recovery is stayed, grants suspended, cash moves into custody.',
    '{"caseId": text, "administratorId": text}',
  ],
  'insolvency.dismiss': ['As the sitting judge, dismiss a filing.', '{"caseId": text}'],
  'insolvency.claim': [
    'Lodge a claim in an accepted case with its facts.',
    '{"caseId": text, "tier": "secured"|"wages"|"tax"|"ordinary"|"subordinated", "amount": integer, "factRefs": [text], "collateralLotIds"?: [text]}',
  ],
  'insolvency.review': [
    'As the administrator, admit or dispute a lodged claim.',
    '{"caseId": text, "claimId": text, "verdict": "admit"|"dispute", "admittedAmount"?: integer}',
  ],
  'insolvency.rule': [
    'As the sitting judge, rule on a disputed claim.',
    '{"caseId": text, "claimId": text, "admittedAmount": integer}',
  ],
  'insolvency.plan': [
    'As the administrator, put a liquidation or reorganization plan to the vote.',
    '{"caseId": text, "kind": "liquidation"|"reorganization", "reorganizationLines"?: [{"creditorId": text, "treatment": "reduce"|"extend"|"equity", "amount": integer}]}',
  ],
  'insolvency.vote': [
    'As an admitted creditor, vote on the plan.',
    '{"caseId": text, "approve": boolean}',
  ],
  'insolvency.tally': [
    'Close the vote once its window ended: every class must approve, else liquidation.',
    '{"caseId": text}',
  ],
  'insolvency.liquidate': [
    'As the administrator, list the debtor’s goods or lien-free properties on the judicial auction ladder.',
    '{"caseId": text, "lots": [{"commodity": text, "quantity": number, "startingPrice": number, "floorPrice": number} | {"propertyId": text, "startingPrice": number, "floorPrice": number}]}',
  ],
  'insolvency.distribute': [
    'As the administrator, distribute the estate in priority order and close the case.',
    '{"caseId": text, "fee"?: number}',
  ],
  'insolvency.read': ['Read one case, or the cases you are part of.', '{"caseId"?: text}'],
  'claim.assign': [
    'Assign a claim you hold, or take one (both sides call with the same terms); payments then go to the registered holder.',
    '{"claimId": text, "price": number, "assigneeId"?: text, "assignorId"?: text}',
  ],
  'claim.read': ['Read one registered claim, or the claims you hold or owe.', '{"claimId"?: text}'],
  'covenant.register': [
    'Agree a restrictive covenant (both sides call with the same terms); the beneficiary pays any consideration.',
    '{"kind": "non-compete"|"confidentiality"|"exclusivity"|"non-solicitation"|"transfer-restriction", "counterpartyId": text, "restrictedPartyId": text, "adjudicatorId": text, "damagesCap": number, "termDays": integer, "scope"?: {"occupationTags"?: [text], "districtIds"?: [text], "productFamilies"?: [text]}, "subjectId"?: text, "compensationPerMonth"?: number}',
  ],
  'covenant.breach': [
    'Record a breach with the committed facts that show it; nothing is blocked or fined.',
    '{"covenantId": text, "factRefs": [text]}',
  ],
  'covenant.relief': [
    'As the agreed adjudicator (or a judge not a party), award relief within the agreed cap; it waits in custody.',
    '{"covenantId": text, "breachId": text, "amount": number}',
  ],
  'covenant.enforce': [
    'Pay out a relief award once its appeal window has passed.',
    '{"covenantId": text, "breachId": text}',
  ],
  'covenant.read': ['Read the covenants you are a party to or adjudicate.', '{}'],
  'constitution.propose': [
    'Propose a constitutional amendment from the closed component kinds; it is checked against the higher law.',
    '{"components": [object], "repeals"?: [text], "publicNoticeDays"?: integer, "supermajorityBps"?: integer}',
  ],
  'constitution.vote': [
    'Vote on an amendment during its public notice.',
    '{"measureId": text, "approve": boolean}',
  ],
  'constitution.decide': [
    'Decide an amendment once its notice ended; it takes effect only with the required supermajority.',
    '{"measureId": text}',
  ],
  'constitution.read': [
    'Read the constitution in force, or one amendment.',
    '{"measureId"?: text}',
  ],
  'debt.propose': [
    'Propose a public bond issue; the constitution’s procedure decides it.',
    '{"principal": number, "couponBps": integer, "termDays": integer, "purpose": [text]}',
  ],
  'debt.issue': [
    'Issue a bond under an adopted resolution, within the published caps.',
    '{"resolutionId": text}',
  ],
  'debt.subscribe': [
    'Subscribe real money to an open bond issue (yourself or an enterprise you own).',
    '{"issuanceId": text, "amount": number, "enterpriseId"?: text}',
  ],
  'debt.place-outside': [
    'Place part of an issue with outside investors at the external rate law.',
    '{"issuanceId": text, "amount": number}',
  ],
  'debt.read': [
    'Read the public debt: issues, holders, caps, schedule, default and receivership state.',
    '{}',
  ],
  'public.spend': [
    'Spend public money on a service; refused while a default tightens spending, unless the service is essential.',
    '{"service": text, "payeeId": text, "amount": number, "institutionId"?: text}',
  ],
  'ledger.post': [
    'As the owner or the administrator, post a double-entry journal entry citing committed facts.',
    '{"enterpriseId": text, "factRefs": [text], "lines": [{"accountId": text, "side": "debit"|"credit", "amount": number}]}',
  ],
  'ledger.statement': [
    'Read an enterprise’s statement folded from its journal.',
    '{"enterpriseId": text, "from"?: number, "to"?: number}',
  ],
};

/** One line per operation for the resident's `town feature` help (payload as a resident writes it). */
export const W3_PROPERTY_OPERATION_HELP: Readonly<
  Record<keyof typeof W3_PROPERTY_FEATURE_OPERATION_KEYS, string>
> = {
  'composite.register':
    'Register a new product combining registered artifacts you hold from at least two different product families; its attributes come only from the combination law. {"parents": [{"artifactId": text, "quantity"?: number}], "outputCommodity": text, "label"?: text}',
  'composite.produce':
    'Make a registered composite from real inputs in your inventory; a licensed run pays its royalty. {"specificationId": text, "batches"?: integer}',
  'composite.read': 'Read the composites you hold and every patented one. {}',
  'patent.file':
    'Patent an artifact you registered: it becomes public and expires. {"artifactId": text, "termDays"?: number}',
  'patent.license':
    'Agree a patent licence (both sides call with the same terms). {"patentId": text, "counterpartyId": text, "termDays": number, "feeKind"?: "per-unit"|"fixed", "fee"?: number, "exclusive"?: boolean, "districtIds"?: [text]}',
  'patent.sue':
    'As the holder, sue over committed unlicensed production runs. {"patentId": text, "defendantId": text, "runIds": [text]}',
  'patent.rule': 'As the sitting judge, rule on a patent suit. {"suitId": text, "award": number}',
  'patent.read': 'Read every patent, its specification and the live licences. {}',
  'format.register':
    'Register a business format of your own design. {"name": text, "venueFormat": text, "priceTable": [{"itemId": text, "price": number}], "bundleIds"?: [text]}',
  'franchise.agree':
    'Agree a franchise (both sides call with the same terms). {"templateId": text, "counterpartyId": text, "termDays": number, "franchiseFee"?: number, "royaltyBps"?: integer}',
  'franchise.sign':
    'As the franchisee, put the franchise name up on your own venue. {"agreementId": text, "outletId": text}',
  'franchise.royalty':
    'Pay the royalty on the outlet takings not yet covered. {"agreementId": text}',
  'permit.apply':
    'Apply for a development permit on a parcel whose use right you hold. {"parcelId": text, "floorAreaSqm": number, "heightM": number, "use"?: text, "workKind"?: text}',
  'permit.decide':
    'As the competent office, grant or refuse (with a reason) an application. {"permitId": text, "decision": "grant"|"refuse", "reason"?: text}',
  'build.start':
    'Start building on your parcel; the materials leave your inventory. {"parcelId": text, "specId": text, "floors": [{"level": integer, "areaM2": number, "use": text}], "permitId"?: text, "durationDays"?: number, "laborHours"?: number}',
  'build.complete':
    'Complete your construction once its duration has passed; the title is registered to you. {"processId": text}',
  'land.grant':
    'Take a public parcel by its published method (auction ask, listed floor, or a negotiated price agreed with the office). {"parcelId": text, "offer": number, "granteeId"?: text}',
  'land.read': 'Read the public parcels on offer, the current auction asks and the land fund. {}',
  'property.sell':
    'Sell or buy a property (both sides call with the same terms); money and title move together. {"propertyId": text, "counterpartyId": text, "price": number}',
  'property.lien':
    'Register a pledge on a property (holder and lien holder call with the same terms). {"propertyId": text, "counterpartyId": text, "amount": number}',
  'property.release': 'As the lien holder, release a lien. {"propertyId": text, "lienId": text}',
  'property.read': 'Read a property, or the properties you hold. {"propertyId"?: text}',
  'mortgage.issue':
    'Agree a mortgage on a registered property (holder and lender call with the same terms). {"propertyId": text, "counterpartyId": text, "principal": number, "annualRateBps"?: integer, "installmentCount"?: integer, "termMonths"?: integer}',
  'mortgage.enforce':
    'As the lender of a mortgage in default, ask for a judicial auction. {"mortgageId": text}',
  'mortgage.buy': 'Buy an enforced property at the auction’s current ask. {"mortgageId": text}',
  'mortgage.read': 'Read your mortgages as lender or borrower. {}',
};

/** The payload each operation reads, as a resident writes it (for `list` and the Skill page). */
export const W3_CITY_OPERATION_PAYLOADS: Readonly<
  Record<keyof typeof W3_CITY_FEATURE_OPERATION_KEYS, string>
> = {
  'district.map': '{"placeId"?: text}',
  'utility.ration': '{"districtId": text, "carrier": text}',
  'utility.expand': '{"districtId": text, "carrier": text, "contractorId": text}',
  'transit-line.list': '{}',
  'transit-line.board': '{"lineId": text}',
  'transit-line.set': '{"lineId": text, "headwayMs"?: number, "farePerSegment"?: number}',
  'diffusion.read': '{}',
  'carriage.fleet': '{}',
  'carriage.quote':
    '{"quoteId": text, "vehicleId": text, "fromDistrictId": text, "toDistrictId": text, "pricePerTrip": number, "capacityKg": number, "departAt": number, "standingOffer"?: boolean}',
  'carriage.agree':
    '{"quoteId": text, "shipperId": text, "consigneeId": text, "cargo": [{"commodity": text, "quantity": number}]}',
  'carriage.deliver': '{"quoteId": text}',
  'migrant.brief': '{"visitorId"?: text}',
  'migrant.consider': '{"decision": "come" | "stay-away"}',
  'migrant.hire': '{"visitorId": text, "employerId": text, "wagePerDay": number}',
  'migrant.pay': '{"visitorId": text, "days": number}',
  'migrant.rent':
    '{"visitorId": text, "landlordId": text, "placeId": text, "monthlyRent": number, "floorAreaM2": number}',
  'migrant.remit': '{"amount": number}',
  'naturalization.claim': '{}',
  'subscription.open':
    '{"publisherId": text, "subscriberId": text, "feePerPeriod": number, "periodMs": number, "periods": number}',
  'subscription.post': '{"body": text}',
  'subscription.read': '{"publisherId": text}',
  'subscription.end': '{"subscriptionId": text}',
};

/** One line per block Ⅲ operation: what it does (its payload is `W3_CITY_OPERATION_PAYLOADS`). */
export const W3_CITY_OPERATION_DESCRIPTIONS: Readonly<
  Record<keyof typeof W3_CITY_FEATURE_OPERATION_KEYS, string>
> = {
  'district.map': 'Read the districts, their gateways and distances, or the district of a place.',
  'utility.ration': 'Read the public rationing of a district network for a carrier.',
  'utility.expand': 'As the office, commission a network expansion from a consenting contractor.',
  'transit-line.list': 'Read the cross-district lines, their headways, seats and fares.',
  'transit-line.board':
    'Book a seat on the next departure of a cross-district line; the fare goes to the treasury.',
  'transit-line.set': 'As the governing office, set a line’s headway or fare.',
  'diffusion.read': 'Read the diffused environmental field readings.',
  'carriage.fleet': 'Read the vehicles you can quote with.',
  'carriage.quote': 'As a carrier, post a freight quote for one trip of one of your vehicles.',
  'carriage.agree':
    'Consign goods on a posted trip (carrier and shipper call with the same terms); the goods go in transit.',
  'carriage.deliver':
    'As the carrier, deliver a trip that has arrived; fuel is burnt and the goods reach the consignees.',
  'migrant.brief':
    'Read what a prospective migrant can know: rents by district, published series and today’s cap.',
  'migrant.consider': 'As a candidate on your light session, decide to come or stay away.',
  'migrant.hire': 'Hire a migrant (employer and migrant call with the same terms).',
  'migrant.pay': 'As the employer, pay a migrant’s wages for days worked.',
  'migrant.rent': 'Rent housing to a migrant (landlord and migrant call with the same terms).',
  'migrant.remit': 'As a migrant, send money home.',
  'naturalization.claim':
    'As a migrant meeting every published objective condition, register as a resident.',
  'subscription.open': 'Open a subscription (publisher and subscriber call with the same terms).',
  'subscription.post': 'As a publisher, post to your subscribers only.',
  'subscription.read': 'Read a publisher’s subscriber posts while your subscription is live.',
  'subscription.end': 'End a subscription.',
};

/** Splits a block Ⅱ help line into its description and its trailing JSON payload. */
function splitHelp(line: string): readonly [string, string] {
  const at = line.lastIndexOf(' {');
  return at < 0 ? [line, '{}'] : [line.slice(0, at), line.slice(at + 1)];
}

/**
 * Every W3 operation as a shared-entry row, in block order. `featureCommandTool.ts` appends these
 * to its table, so a county-v3 town lists exactly the W3 operations its manifest enabled and an
 * older town lists none of them.
 */
export const W3_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  ...Object.entries(W3_INSTITUTION_FEATURE_OPERATION_KEYS).map(([name, feature]) => {
    const [description, payload] =
      W3_INSTITUTION_OPERATION_HELP[name as keyof typeof W3_INSTITUTION_OPERATION_HELP];
    return { name, feature, description, payload };
  }),
  ...Object.entries(W3_PROPERTY_FEATURE_OPERATION_KEYS).map(([name, feature]) => {
    const [description, payload] = splitHelp(
      W3_PROPERTY_OPERATION_HELP[name as keyof typeof W3_PROPERTY_OPERATION_HELP],
    );
    return { name, feature, description, payload };
  }),
  ...Object.entries(W3_CITY_FEATURE_OPERATION_KEYS).map(([name, feature]) => ({
    name,
    feature,
    description:
      W3_CITY_OPERATION_DESCRIPTIONS[name as keyof typeof W3_CITY_OPERATION_DESCRIPTIONS],
    payload: W3_CITY_OPERATION_PAYLOADS[name as keyof typeof W3_CITY_OPERATION_PAYLOADS],
  })),
];
