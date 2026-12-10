/**
 * W3 block Ⅲ's observation translator (empty Wave 0 module).
 *
 * Districts, transit, diffusion, carriage, migrant labour, naturalization and subscriptions become
 * neutral facts in the v5 stream. Wave 0 recognizes its event types but emits no fact yet.
 */
import type { W3TranslateInput, W3TranslateResult } from './w3Institution';

export const W3_CITY_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'DistrictPlanAdopted',
  'DistrictSeriesPublished',
  'TransitLineOpened',
  'TransitDeparted',
  'FieldDiffused',
  'CarrierQuotePosted',
  'CarriageAgreed',
  'MigrantConsidered',
  'MigrantAccessGranted',
  'MigrantEmployed',
  'MigrantRemitted',
  'NaturalizationClaimed',
  'NaturalizationRegistered',
  'SubscriptionOpened',
  'SubscriptionEnded',
]);

export function isW3CityObservedType(type: string): boolean {
  return W3_CITY_OBSERVED_EVENT_TYPES.has(type);
}

/** Wave 0: recognized but not yet translated; the block fills the fact mapping. */
export function translateW3CityFact(input: W3TranslateInput): W3TranslateResult {
  void input;
  return { recognized: true, facts: [], untranslated: true };
}
