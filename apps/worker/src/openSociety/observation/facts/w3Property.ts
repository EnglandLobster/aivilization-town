/**
 * W3 block Ⅱ's observation translator (empty Wave 0 module).
 *
 * Composite artifacts, patents, formats, permits, land grants, property and mortgages become
 * neutral facts in the v5 stream. Wave 0 recognizes its event types but emits no fact yet.
 */
import type { W3TranslateInput, W3TranslateResult } from './w3Institution';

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
]);

export function isW3PropertyObservedType(type: string): boolean {
  return W3_PROPERTY_OBSERVED_EVENT_TYPES.has(type);
}

/** Wave 0: recognized but not yet translated; the block fills the fact mapping. */
export function translateW3PropertyFact(input: W3TranslateInput): W3TranslateResult {
  void input;
  return { recognized: true, facts: [], untranslated: true };
}
