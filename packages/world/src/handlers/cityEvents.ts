/**
 * The W3 block Ⅲ (city) event types: the facts `w3CityApplier.ts` owns and the observation side
 * translates. One list so the applier, the handlers and the translator never disagree.
 */
import type { W3EventType } from '../w3Events';

export const W3_CITY_EVENT_TYPES = [
  'DistrictPlanAdopted',
  'DistrictSeriesPublished',
  'TransitLineOpened',
  'TransitRideBooked',
  'TransitDeparted',
  'FieldDiffused',
  'UtilityNetworkExpanded',
  'CarrierQuotePosted',
  'CarriageAgreed',
  'CarriageDelivered',
  'MigrantConsidered',
  'MigrantAccessGranted',
  'MigrantEmployed',
  'MigrantWagePaid',
  'MigrantWageArrearsRecorded',
  'MigrantHoused',
  'MigrantRemitted',
  'NaturalizationClaimed',
  'NaturalizationRegistered',
  'SubscriptionOpened',
  'SubscriptionEnded',
  'SubscriberPostPublished',
] as const satisfies readonly W3EventType[];
export type W3CityEventType = (typeof W3_CITY_EVENT_TYPES)[number];
