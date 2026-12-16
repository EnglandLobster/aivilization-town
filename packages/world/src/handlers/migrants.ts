/**
 * `migrant-labor-v1` world handlers (W3 block Ⅲ, RFC W3 §4 D13).
 *
 * A migrant is an in-town non-resident (the `visitors-v1` identity): a boundary wallet outside
 * domestic circulation, no vote and no population count. The handlers build the facts of a
 * consideration (the light session's answer, under the definition's daily cap), an arrival, an
 * employment, a wage, a rent and a remittance. A wage paid by a domestic employer leaves circulation
 * for the wallet; a rent paid from the wallet enters circulation for the landlord; a remittance
 * moves wallet money abroad and touches no domestic account. Code never moves anyone in or out.
 */
import { createMoneyTransfer, economicAccount, roundCents } from '@aivilization/economy';
import {
  decideMigrantConsideration,
  migrantAccessFor,
  type MigrantPotentialCohort,
} from '@aivilization/society';
import type { WorldProjection } from '../projection';
import type {
  MigrantAccessGrantedPayload,
  MigrantConsideredPayload,
  MigrantEmployedPayload,
  MigrantHousedPayload,
  MigrantRemittedPayload,
  MigrantWagePaidPayload,
} from '../w3Events';
import { readW3CityProjection, type CityMigrant } from './districts';

const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;

export type MigrantPlan<T> =
  | { readonly accepted: true; readonly payload: T }
  | { readonly accepted: false; readonly reason: string };

/** The in-town non-resident record, when the visitor is one. */
export function cityMigrantOf(
  projection: WorldProjection,
  visitorId: string,
): CityMigrant | undefined {
  const migrant = readW3CityProjection(projection)?.migrants?.[visitorId];
  return migrant === undefined || migrant.residentId !== undefined ? undefined : migrant;
}

/** One consideration and, when the candidate came, the access they receive. */
export function planMigrantConsideration(input: {
  readonly projection: WorldProjection;
  readonly cohort: MigrantPotentialCohort;
  readonly visitorId: string;
  readonly came: boolean;
  readonly arrivalPlaceId: string;
}): MigrantPlan<{
  readonly considered: MigrantConsideredPayload;
  readonly access?: MigrantAccessGrantedPayload;
}> {
  const city = readW3CityProjection(input.projection);
  const now = input.projection.clock.now;
  const day = Math.floor(now / DAY_MS);
  const decision = decideMigrantConsideration({
    cohort: input.cohort,
    visitorId: input.visitorId,
    consideredToday: city?.considerations?.day === day ? city.considerations.visitorIds : [],
    inTown: city?.migrants?.[input.visitorId] !== undefined,
  });
  if (!decision.accepted) return decision;
  const candidate = decision.candidate;
  const considered: MigrantConsideredPayload = {
    cohortId: input.cohort.cohortId,
    visitorId: candidate.visitorId,
    at: now,
    came: input.came,
  };
  if (!input.came) return { accepted: true, payload: { considered } };
  return {
    accepted: true,
    payload: {
      considered,
      access: {
        access: migrantAccessFor(candidate),
        walletBalance: candidate.savings,
        placeId: input.arrivalPlaceId,
        occupation: candidate.occupation,
        at: now,
      },
    },
  };
}

/** An employment both parties consented to; the employer is a domestic account holder. */
export function planMigrantEmployment(input: {
  readonly projection: WorldProjection;
  readonly visitorId: string;
  readonly employerId: string;
  readonly contractId: string;
  readonly wagePerDay: number;
}): MigrantPlan<MigrantEmployedPayload> {
  const migrant = cityMigrantOf(input.projection, input.visitorId);
  if (migrant === undefined) return { accepted: false, reason: 'migrant:not-in-town' };
  if (input.projection.agents[input.employerId] === undefined)
    return { accepted: false, reason: 'migrant:unknown-employer' };
  if (!(input.wagePerDay > 0) || !Number.isFinite(input.wagePerDay))
    return { accepted: false, reason: 'migrant:wage' };
  if (migrant.employments.some((employment) => employment.to === undefined))
    return { accepted: false, reason: 'migrant:already-employed' };
  return {
    accepted: true,
    payload: {
      visitorId: input.visitorId,
      employerId: input.employerId,
      contractId: input.contractId,
      wagePerDay: input.wagePerDay,
      at: input.projection.clock.now,
    },
  };
}

/** A wage for whole days worked under an open contract, paid by the employer to the wallet. */
export function planMigrantWage(input: {
  readonly projection: WorldProjection;
  readonly visitorId: string;
  readonly employerId: string;
  readonly days: number;
  readonly paymentId: string;
  /** Settle this exact contract (daily cadence may pay a contract whose term has closed). */
  readonly contractId?: string;
}): MigrantPlan<MigrantWagePaidPayload> {
  const migrant = cityMigrantOf(input.projection, input.visitorId);
  if (migrant === undefined) return { accepted: false, reason: 'migrant:not-in-town' };
  const employment =
    input.contractId === undefined
      ? migrant.employments.find(
          (entry) => entry.employerId === input.employerId && entry.to === undefined,
        )
      : migrant.employments.find(
          (entry) => entry.contractId === input.contractId && entry.employerId === input.employerId,
        );
  if (employment === undefined) return { accepted: false, reason: 'migrant:not-your-employee' };
  if (!Number.isSafeInteger(input.days) || input.days < 1)
    return { accepted: false, reason: 'migrant:days' };
  const amount = roundCents(employment.wagePerDay * input.days);
  const employer = input.projection.agents[input.employerId];
  if (employer === undefined || employer.balance + 1e-9 < amount)
    return { accepted: false, reason: 'migrant:wage-unaffordable' };
  return {
    accepted: true,
    payload: {
      visitorId: input.visitorId,
      employerId: input.employerId,
      contractId: employment.contractId,
      amount,
      days: input.days,
      transaction: createMoneyTransfer({
        transactionId: `${input.paymentId}:wage`,
        reason: 'nonresident-compensation',
        from: economicAccount('agent', input.employerId),
        to: economicAccount('external', migrant.walletId),
        amount,
      }),
      at: input.projection.clock.now,
    },
  };
}

/** A month of rent both parties agreed, paid from the wallet; it extends lawful housing. */
export function planMigrantHousing(input: {
  readonly projection: WorldProjection;
  readonly visitorId: string;
  readonly landlordId: string;
  readonly placeId: string;
  readonly monthlyRent: number;
  readonly floorAreaM2: number;
  readonly paymentId: string;
}): MigrantPlan<MigrantHousedPayload> {
  const city = readW3CityProjection(input.projection);
  const migrant = cityMigrantOf(input.projection, input.visitorId);
  if (migrant === undefined) return { accepted: false, reason: 'migrant:not-in-town' };
  const landlord = input.projection.agents[input.landlordId];
  if (landlord === undefined) return { accepted: false, reason: 'migrant:unknown-landlord' };
  const districtId = city?.districts?.placeDistricts[input.placeId];
  if (districtId === undefined)
    return { accepted: false, reason: 'migrant:place-not-in-a-district' };
  if (input.projection.locations[input.placeId]?.kind !== 'residence')
    return { accepted: false, reason: 'migrant:place-not-a-residence' };
  if (!(input.monthlyRent > 0) || !(input.floorAreaM2 > 0))
    return { accepted: false, reason: 'migrant:rent-terms' };
  if (migrant.walletBalance + 1e-9 < input.monthlyRent)
    return { accepted: false, reason: 'migrant:rent-unaffordable' };
  const now = input.projection.clock.now;
  const paidFrom =
    migrant.housing !== undefined && migrant.housing.paidThrough > now
      ? migrant.housing.paidThrough
      : now;
  return {
    accepted: true,
    payload: {
      visitorId: input.visitorId,
      landlordId: input.landlordId,
      placeId: input.placeId,
      districtId,
      monthlyRent: input.monthlyRent,
      floorAreaM2: input.floorAreaM2,
      paidThrough: paidFrom + MONTH_MS,
      transaction: createMoneyTransfer({
        transactionId: `${input.paymentId}:rent`,
        reason: 'nonresident-rent',
        from: economicAccount('external', migrant.walletId),
        to: economicAccount('agent', input.landlordId),
        amount: input.monthlyRent,
      }),
      at: now,
    },
  };
}

/** A remittance from the wallet to someone outside the town. */
export function planMigrantRemittance(input: {
  readonly projection: WorldProjection;
  readonly visitorId: string;
  readonly amount: number;
  readonly paymentId: string;
}): MigrantPlan<MigrantRemittedPayload> {
  const migrant = cityMigrantOf(input.projection, input.visitorId);
  if (migrant === undefined) return { accepted: false, reason: 'migrant:not-in-town' };
  if (!(input.amount > 0) || !Number.isFinite(input.amount))
    return { accepted: false, reason: 'migrant:amount' };
  if (migrant.walletBalance + 1e-9 < input.amount)
    return { accepted: false, reason: 'migrant:remittance-above-wallet' };
  return {
    accepted: true,
    payload: {
      visitorId: input.visitorId,
      amount: input.amount,
      transaction: createMoneyTransfer({
        transactionId: `${input.paymentId}:remittance`,
        reason: 'nonresident-remittance-abroad',
        from: economicAccount('external', migrant.walletId),
        to: economicAccount('external', 'outside-household-transfers'),
        amount: input.amount,
      }),
      at: input.projection.clock.now,
    },
  };
}
