/**
 * W3 block Ⅱ's `feature.invoke` operations: composite artifacts, patents, formats and franchise,
 * permits and the construction ledger, land grants, property and mortgages (RFC W3 §4 D9–D10).
 *
 * Each operation names the W3 key that enables it; a town whose manifest did not enable the key is
 * refused by name before any argument is read. No operation is a direct function tool: they are
 * reached only through `feature.invoke` / `town feature`. Every refusal names its reason and commits
 * nothing; every commit is the facts of one ordinary commit.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { refuse, w3KeyEnabled } from './property/context';
import {
  compositeProduce,
  compositeRead,
  compositeRegister,
  formatRegister,
  franchiseAgree,
  franchiseRoyalty,
  franchiseSign,
  patentFile,
  patentLicense,
  patentRead,
  patentRule,
  patentSue,
} from './property/invention';
import {
  constructionComplete,
  constructionStart,
  landGrant,
  landRead,
  permitApply,
  permitDecide,
  propertyLien,
  propertyRead,
  propertyRelease,
  propertySell,
} from './property/land';
import { mortgageBuy, mortgageEnforce, mortgageIssue, mortgageRead } from './property/mortgage';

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
} as const;
export type W3PropertyFeatureOperation = keyof typeof W3_PROPERTY_FEATURE_OPERATION_KEYS;

export const W3_PROPERTY_OPERATION_NAMES: readonly string[] = Object.keys(
  W3_PROPERTY_FEATURE_OPERATION_KEYS,
);

/** One line per operation for the resident's `town feature` help (payload as a resident writes it). */
export const W3_PROPERTY_OPERATION_HELP: Readonly<Record<W3PropertyFeatureOperation, string>> = {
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

export function isW3PropertyFeatureOperation(name: string): name is W3PropertyFeatureOperation {
  return Object.hasOwn(W3_PROPERTY_FEATURE_OPERATION_KEYS, name);
}

const OPERATIONS: Readonly<
  Record<W3PropertyFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'composite.register': compositeRegister,
  'composite.produce': compositeProduce,
  'composite.read': compositeRead,
  'patent.file': patentFile,
  'patent.license': patentLicense,
  'patent.sue': patentSue,
  'patent.rule': patentRule,
  'patent.read': patentRead,
  'format.register': formatRegister,
  'franchise.agree': franchiseAgree,
  'franchise.sign': franchiseSign,
  'franchise.royalty': franchiseRoyalty,
  'permit.apply': permitApply,
  'permit.decide': permitDecide,
  'build.start': constructionStart,
  'build.complete': constructionComplete,
  'land.grant': landGrant,
  'land.read': landRead,
  'property.sell': propertySell,
  'property.lien': propertyLien,
  'property.release': propertyRelease,
  'property.read': propertyRead,
  'mortgage.issue': mortgageIssue,
  'mortgage.enforce': mortgageEnforce,
  'mortgage.buy': mortgageBuy,
  'mortgage.read': mortgageRead,
};

/**
 * Runs one block-Ⅱ operation, or `undefined` when the name is not this block's. A town without the
 * key is refused by name; a thrown domain validation becomes a named refusal, never a commit.
 */
export function runW3PropertyFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW3PropertyFeatureOperation(operation)) return undefined;
  if (!w3KeyEnabled(context, W3_PROPERTY_FEATURE_OPERATION_KEYS[operation]))
    return refuse('feature-not-enabled');
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : `${operation}:failed`);
  }
}
