/**
 * W3 block Ⅲ's observation translator (RFC W3 §4 D11–D14, invariant 15).
 *
 * Districts, transit, diffusion, carriage, migrant labour, naturalization and subscriptions become
 * neutral facts in the v5 stream: who, where, how much, never a score. A subscriber-only item is
 * reported without its body (the read side never widens a visibility). Read side only: nothing
 * here flows back into a resident's context, a tool, a condition or a notice.
 */
import type { W3FactInput, W3TranslateInput, W3TranslateResult } from './w3Institution';

const W3_CITY_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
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
]);

export function isW3CityObservedType(type: string): boolean {
  return W3_CITY_OBSERVED_EVENT_TYPES.has(type);
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const rec = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Drops undefined optional fields so the fact parses under the v5 reader. */
function fact(input: W3TranslateInput, fields: Record<string, unknown>): W3FactInput {
  const clean = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
  return {
    ...clean,
    origin: { eventIndex: input.eventIndex, eventType: input.type },
  } as W3FactInput;
}

export function translateW3CityFact(input: W3TranslateInput): W3TranslateResult {
  const p = input.payload;
  const facts: W3FactInput[] = [];
  switch (input.type) {
    case 'DistrictPlanAdopted':
      facts.push(
        fact(input, {
          kind: 'district',
          change: 'plan-adopted',
          quantity: num((p['districtIds'] as unknown[] | undefined)?.length),
        }),
      );
      break;
    case 'DistrictSeriesPublished': {
      const publication = rec(p['publication']);
      const frames = publication['frames'];
      for (const frame of Array.isArray(frames) ? (frames as unknown[]) : []) {
        const f = rec(frame);
        facts.push(
          fact(input, {
            kind: 'district',
            change: 'series-published',
            districtId: str(f['districtId']),
            period: str(f['period']),
            status: f['suppressed'] === true ? 'suppressed' : str(f['seriesId']),
            ...(f['suppressed'] === true ? {} : { amount: num(f['value']) }),
            quantity: num(f['sampleSize']),
          }),
        );
      }
      break;
    }
    case 'TransitLineOpened': {
      const line = rec(p['line']);
      facts.push(
        fact(input, {
          kind: 'cross-district-transit',
          change: p['publishedBy'] === undefined ? 'line-opened' : 'line-parameters-published',
          entityId: str(line['lineId']),
          residentId: str(p['publishedBy']),
          amount: num(line['farePerSegment']),
          quantity: num(line['headwayMs']),
        }),
      );
      break;
    }
    case 'TransitRideBooked':
      facts.push(
        fact(input, {
          kind: 'cross-district-transit',
          change: 'ride-booked',
          entityId: str(p['lineId']),
          residentId: str(p['riderId']),
          districtId: str(p['fromDistrictId']),
          amount: num(p['fare']),
        }),
      );
      break;
    case 'TransitDeparted':
      facts.push(
        fact(input, {
          kind: 'cross-district-transit',
          change: 'departed',
          entityId: str(p['lineId']),
          quantity: num(p['seatsTaken']),
        }),
      );
      break;
    case 'FieldDiffused':
      facts.push(
        fact(input, {
          kind: 'field-diffusion',
          change: 'settled',
          quantity: num(p['steps']),
        }),
      );
      break;
    case 'UtilityNetworkExpanded':
      facts.push(
        fact(input, {
          kind: 'district',
          change: 'network-expanded',
          districtId: str(p['districtId']),
          entityId: str(p['carrier']),
          residentId: str(p['contractorId']),
          quantity: num(p['capacityAfter']),
          amount: num(
            listOf(rec(p['transaction'])['entries'])
              .map(rec)
              .find((entry) => typeof entry['amount'] === 'number' && entry['amount'] > 0)?.[
              'amount'
            ],
          ),
        }),
      );
      break;
    case 'CarrierQuotePosted': {
      const quote = rec(p['quote']);
      facts.push(
        fact(input, {
          kind: 'private-carriage',
          change: 'quote-posted',
          entityId: str(quote['quoteId']),
          residentId: str(quote['carrierId']),
          amount: num(quote['pricePerTrip']),
          quantity: num(quote['capacityKg']),
        }),
      );
      break;
    }
    case 'CarriageAgreed': {
      const agreement = rec(p['agreement']);
      facts.push(
        fact(input, {
          kind: 'private-carriage',
          change: 'consignment-agreed',
          entityId: str(agreement['quoteId']),
          residentId: str(agreement['shipperId']),
          amount: num(agreement['price']),
          quantity: num(agreement['weightKg']),
        }),
      );
      break;
    }
    case 'CarriageDelivered':
      facts.push(
        fact(input, {
          kind: 'private-carriage',
          change: 'delivered',
          entityId: str(p['quoteId']),
          residentId: str(p['carrierId']),
          quantity: num((p['deliveries'] as unknown[] | undefined)?.length),
        }),
      );
      break;
    case 'MigrantConsidered':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: p['came'] === true ? 'came' : 'stayed-away',
          subjectId: str(p['visitorId']),
        }),
      );
      break;
    case 'MigrantAccessGranted':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'access-granted',
          subjectId: str(rec(p['access'])['visitorId']),
          placeId: str(p['placeId']),
        }),
      );
      break;
    case 'MigrantEmployed':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'employed',
          subjectId: str(p['visitorId']),
          residentId: str(p['employerId']),
          amount: num(p['wagePerDay']),
        }),
      );
      break;
    case 'MigrantWagePaid':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'wage-paid',
          subjectId: str(p['visitorId']),
          residentId: str(p['employerId']),
          amount: num(p['amount']),
        }),
      );
      break;
    case 'MigrantWageArrearsRecorded':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'wage-arrears',
          subjectId: str(p['visitorId']),
          residentId: str(p['employerId']),
          amount: num(p['amountCents']),
          quantity: num(p['days']),
          status: num(p['totalArrearsCents'])?.toString(),
        }),
      );
      break;
    case 'MigrantHoused':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'housed',
          subjectId: str(p['visitorId']),
          residentId: str(p['landlordId']),
          placeId: str(p['placeId']),
          districtId: str(p['districtId']),
          amount: num(p['monthlyRent']),
        }),
      );
      break;
    case 'MigrantRemitted':
      facts.push(
        fact(input, {
          kind: 'migrant-labour',
          change: 'remitted',
          subjectId: str(p['visitorId']),
          amount: num(p['amount']),
        }),
      );
      break;
    case 'NaturalizationClaimed': {
      const claim = rec(p['claim']);
      facts.push(
        fact(input, {
          kind: 'naturalization',
          change: 'claimed',
          caseId: str(claim['claimId']),
          subjectId: str(claim['applicantId']),
        }),
      );
      break;
    }
    case 'NaturalizationRegistered':
      facts.push(
        fact(input, {
          kind: 'naturalization',
          change: 'registered',
          caseId: str(p['claimId']),
          residentId: str(p['residentId']),
          placeId: str(p['residenceLocationId']),
        }),
      );
      break;
    case 'SubscriptionOpened': {
      const terms = rec(p['terms']);
      facts.push(
        fact(input, {
          kind: 'subscription',
          change: 'opened',
          entityId: str(terms['subscriptionId']),
          subjectId: str(terms['publisherId']),
          residentId: str(terms['subscriberId']),
          amount: num(terms['feePerPeriod']),
        }),
      );
      break;
    }
    case 'SubscriptionEnded':
      facts.push(
        fact(input, {
          kind: 'subscription',
          change: 'ended',
          entityId: str(p['subscriptionId']),
          residentId: str(p['endedBy']),
        }),
      );
      break;
    case 'SubscriberPostPublished':
      facts.push(
        fact(input, {
          kind: 'subscription',
          change: 'subscriber-item-published',
          entityId: str(p['postId']),
          subjectId: str(p['authorId']),
          status: 'agreed-counterparty',
        }),
      );
      break;
    default:
      return { recognized: false, facts: [] };
  }
  return { recognized: true, facts };
}
