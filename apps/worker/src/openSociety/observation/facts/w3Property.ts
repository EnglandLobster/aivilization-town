/**
 * W3 block Ⅱ's observation translator (observation-facts-v5).
 *
 * Composite artifacts, patents, formats and franchise, permits and construction, land grants,
 * property and mortgages become neutral v5 facts: who, what, which parcel or property, how much,
 * which change. The translator reads committed payloads only; it never decides, never feeds a
 * resident's context and never counts toward a gate (invariant 15). Every recognized event yields
 * at least one fact, so nothing block Ⅱ commits is left untranslated.
 */
import type { W3FactInput, W3TranslateInput, W3TranslateResult } from './w3Institution';

export const W3_PROPERTY_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'CompositeInventionRegistered',
  'CompositeInventionRefused',
  'PatentGranted',
  'PatentExpired',
  'PatentLicensed',
  'FormatTemplateRegistered',
  'FranchiseAgreed',
  'FranchiseSignPosted',
  'FranchiseSignWithdrawn',
  'DevelopmentPermitApplied',
  'DevelopmentPermitDecided',
  'LandGranted',
  'PropertyRegistered',
  'PropertyTransferred',
  'PropertyLienRegistered',
  'PropertyLienReleased',
  'MortgageIssued',
  'MortgageInstallmentPaid',
  'MortgageDefaulted',
  'MortgageEnforced',
  // Block Ⅱ's additive vocabulary (`w3PropertyEvents.ts`).
  'CompositeProduced',
  'PatentRoyaltyPaid',
  'PatentSuitFiled',
  'PatentSuitRuled',
  'FranchiseRoyaltyPaid',
  'ConstructionStarted',
  'ConstructionCompleted',
]);

export function isW3PropertyObservedType(type: string): boolean {
  return W3_PROPERTY_OBSERVED_EVENT_TYPES.has(type);
}

type Payload = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const rec = (value: unknown): Payload =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Payload) : {};

/** Drops undefined detail fields so a fact serializes the same on every replay. */
function fact(input: Record<string, unknown>): W3FactInput {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as unknown as W3FactInput;
}

function translateOne(input: W3TranslateInput): W3FactInput[] {
  const p = input.payload;
  const origin = { eventIndex: input.eventIndex, eventType: input.type };
  switch (input.type) {
    case 'CompositeInventionRegistered': {
      const spec = rec(p['specification']);
      return [
        fact({
          kind: 'composite-invention',
          origin,
          residentId: str(p['registrantId']),
          artifactId: str(spec['specificationId']),
          change: 'registered',
          quantity: num(rec(p['reading'])['outputQuantity']),
          status: str(spec['outputCommodity']),
        }),
      ];
    }
    case 'CompositeInventionRefused':
      return [
        fact({
          kind: 'composite-invention',
          origin,
          residentId: str(p['registrantId']),
          artifactId: str(p['specificationId']),
          change: 'refused',
          status: str(p['ruleId']),
        }),
      ];
    case 'CompositeProduced':
      return [
        fact({
          kind: 'composite-invention',
          origin,
          residentId: str(p['producerId']),
          artifactId: str(p['specificationId']),
          change: str(p['licenseId']) === undefined ? 'produced' : 'produced-under-licence',
          quantity: num(p['quantity']),
          amount: num(p['outputValue']),
        }),
      ];
    case 'PatentGranted': {
      const grant = rec(p['grant']);
      return [
        fact({
          kind: 'patent',
          origin,
          residentId: str(grant['holderId']),
          entityId: str(grant['patentId']),
          artifactId: str(grant['artifactId']),
          change: 'granted',
          amount: num(grant['fee']),
        }),
      ];
    }
    case 'PatentExpired':
      return [
        fact({ kind: 'patent', origin, entityId: str(p['patentId']), change: 'public-domain' }),
      ];
    case 'PatentLicensed': {
      const license = rec(p['license']);
      return [
        fact({
          kind: 'patent',
          origin,
          residentId: str(license['licenseeId']),
          subjectId: str(license['licensorId']),
          entityId: str(license['patentId']),
          change: 'licensed',
          status: str(license['feeKind']),
          amount: num(license['fee']),
        }),
      ];
    }
    case 'PatentRoyaltyPaid':
      return [
        fact({
          kind: 'patent',
          origin,
          entityId: str(p['patentId']),
          change: 'royalty-paid',
          quantity: num(p['units']),
          amount: num(p['amount']),
        }),
      ];
    case 'PatentSuitFiled':
    case 'PatentSuitRuled': {
      const suit = rec(p['suit']);
      return [
        fact({
          kind: 'patent',
          origin,
          caseId: str(suit['suitId']),
          entityId: str(suit['patentId']),
          residentId: str(suit['defendantId']),
          subjectId: str(suit['holderId']),
          change: input.type === 'PatentSuitFiled' ? 'suit-filed' : 'suit-ruled',
          amount: num(suit['award']),
        }),
      ];
    }
    case 'FormatTemplateRegistered':
      return [
        fact({
          kind: 'franchise',
          origin,
          residentId: str(p['registrantId']),
          entityId: str(rec(p['template'])['templateId']),
          change: 'format-registered',
        }),
      ];
    case 'FranchiseAgreed': {
      const agreement = rec(p['agreement']);
      return [
        fact({
          kind: 'franchise',
          origin,
          residentId: str(agreement['franchiseeId']),
          subjectId: str(agreement['franchisorId']),
          entityId: str(agreement['agreementId']),
          change: 'agreed',
          amount: num(agreement['franchiseFee']),
        }),
      ];
    }
    case 'FranchiseRoyaltyPaid':
      return [
        fact({
          kind: 'franchise',
          origin,
          entityId: str(p['agreementId']),
          change: 'royalty-paid',
          amount: num(p['royalty']),
        }),
      ];
    case 'FranchiseSignPosted': {
      const sign = rec(p['sign']);
      return [
        fact({
          kind: 'franchise',
          origin,
          residentId: str(sign['franchiseeId']),
          placeId: str(sign['outletId']),
          entityId: str(sign['agreementId']),
          change: 'sign-posted',
        }),
      ];
    }
    case 'FranchiseSignWithdrawn':
      return [
        fact({ kind: 'franchise', origin, entityId: str(p['signId']), change: 'sign-withdrawn' }),
      ];
    case 'DevelopmentPermitApplied':
    case 'DevelopmentPermitDecided': {
      const permit = rec(p['permit']);
      return [
        fact({
          kind: 'development-permit',
          origin,
          residentId: str(permit['applicantId']),
          entityId: str(permit['permitId']),
          parcelId: str(permit['parcelId']),
          change: str(permit['status']),
          quantity: num(permit['floorAreaSqm']),
        }),
      ];
    }
    case 'ConstructionStarted':
      return [
        fact({
          kind: 'development-permit',
          origin,
          residentId: str(p['builderId']),
          entityId: str(p['processId']),
          parcelId: str(p['parcelId']),
          change: 'construction-started',
        }),
      ];
    case 'ConstructionCompleted': {
      const ledger = rec(p['ledger']);
      const built = Object.values(rec(ledger['materialToBuiltByCommodity'])).reduce<number>(
        (sum, value) => sum + (num(value) ?? 0),
        0,
      );
      return [
        fact({
          kind: 'development-permit',
          origin,
          residentId: str(p['builderId']),
          entityId: str(ledger['processId']),
          parcelId: str(ledger['parcelId']),
          change: 'construction-completed',
          quantity: built,
        }),
      ];
    }
    case 'LandGranted': {
      const grant = rec(p['grant']);
      return [
        fact({
          kind: 'land-grant',
          origin,
          residentId: str(grant['granteeId']),
          parcelId: str(grant['parcelId']),
          districtId: str(rec(p['parcel'])['districtId']),
          change: str(grant['method']),
          amount: num(grant['price']),
        }),
      ];
    }
    case 'PropertyRegistered': {
      const record = rec(p['record']);
      return [
        fact({
          kind: 'property',
          origin,
          residentId: str(record['holderId']),
          propertyId: str(record['propertyId']),
          parcelId: str(record['parcelId']),
          change: 'registered',
          status: str(record['rightKind']),
        }),
      ];
    }
    case 'PropertyTransferred': {
      const transfer = rec(p['transfer']);
      // Anonymous price: the sale price is public, the parties are the registry's own facts.
      return [
        fact({
          kind: 'property',
          origin,
          propertyId: str(transfer['propertyId']),
          residentId: str(transfer['buyerId']),
          subjectId: str(transfer['sellerId']),
          change: p['enforcement'] === undefined ? 'sold' : 'sold-by-auction',
          amount: num(transfer['price']),
        }),
      ];
    }
    case 'PropertyLienRegistered':
    case 'PropertyLienReleased':
      return [
        fact({
          kind: 'property',
          origin,
          propertyId: str(p['propertyId']),
          subjectId: str(p['holderId']),
          entityId: str(p['lienId']),
          change: input.type === 'PropertyLienRegistered' ? 'lien-registered' : 'lien-released',
          status: str(p['kind']),
          amount: num(p['amount']),
        }),
      ];
    case 'MortgageIssued': {
      const terms = rec(p['terms']);
      return [
        fact({
          kind: 'mortgage',
          origin,
          residentId: str(terms['borrowerId']),
          subjectId: str(terms['lenderId']),
          entityId: str(terms['mortgageId']),
          propertyId: str(terms['collateralId']),
          change: 'issued',
          amount: num(terms['principal']),
        }),
      ];
    }
    case 'MortgageInstallmentPaid': {
      const installment = rec(p['installment']);
      const principal = num(installment['principal']) ?? 0;
      const interest = num(installment['interest']) ?? 0;
      return [
        fact({
          kind: 'mortgage',
          origin,
          entityId: str(installment['mortgageId']),
          change: 'installment-paid',
          period: String(num(installment['index']) ?? 0),
          amount: Math.round((principal + interest) * 100) / 100,
        }),
      ];
    }
    case 'MortgageDefaulted':
      return [
        fact({ kind: 'mortgage', origin, entityId: str(p['mortgageId']), change: 'defaulted' }),
      ];
    case 'MortgageEnforced':
      return [
        fact({
          kind: 'mortgage',
          origin,
          entityId: str(p['mortgageId']),
          caseId: str(p['auctionId']),
          change: 'enforced',
        }),
      ];
    default:
      return [];
  }
}

/** Translates one block Ⅱ event; an unknown type is not recognized. */
export function translateW3PropertyFact(input: W3TranslateInput): W3TranslateResult {
  if (!isW3PropertyObservedType(input.type)) return { recognized: false, facts: [] };
  const facts = translateOne(input);
  return facts.length === 0
    ? { recognized: true, facts, untranslated: true }
    : { recognized: true, facts };
}
