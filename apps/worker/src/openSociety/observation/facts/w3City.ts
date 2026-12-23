/**
 * W3 block Ⅲ's observation translator (RFC W3 §4 D11–D14, invariant 15).
 *
 * Districts, transit, diffusion, carriage, moving in and subscriptions become
 * neutral facts in the v5 stream: who, where, how much, never a score. A subscriber-only item is
 * reported without its body (the read side never widens a visibility). Read side only: nothing
 * here flows back into a resident's context, a tool, a condition or a notice.
 */
import type { W3FactInput, W3TranslateInput, W3TranslateResult } from './w3Types';

const W3_CITY_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'DistrictSeriesPublished',
  'TransitRideBooked',
  'TransitDeparted',
  'FieldDiffused',
  'OutsiderAnswered',
  'ResidentMovedIn',
  'VotingStandingsCounted',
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
    case 'OutsiderAnswered':
      facts.push(
        fact(input, {
          kind: 'moving',
          change: p['came'] === true ? 'comes' : 'stays-away',
          subjectId: str(p['candidateId']),
        }),
      );
      break;
    case 'ResidentMovedIn':
      facts.push(
        fact(input, {
          kind: 'moving',
          change: 'moved-in',
          residentId: str(p['residentId']),
          placeId: str(p['placeId']),
        }),
      );
      break;
    case 'VotingStandingsCounted':
      for (const standing of p['standings'] as readonly unknown[])
        if (rec(standing)['votes'] === true)
          facts.push(
            fact(input, {
              kind: 'moving',
              change: 'has-the-vote',
              residentId: str(rec(standing)['residentId']),
            }),
          );
      break;
    default:
      return { recognized: false, facts: [] };
  }
  return { recognized: true, facts };
}
