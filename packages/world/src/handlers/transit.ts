/**
 * `cross-district-transit-v1` world handlers (W3 block Ⅲ, RFC W3 §4 D12).
 *
 * A rider books a seat on a line's next departure from the stop of the district they stand in; the
 * fare goes to the public treasury as an ordinary balanced transfer. A departure is driven by the
 * cadence: at each departure instant the riders standing at the stop board and start a real
 * journey (`AgentTravelStarted`), arriving as any journey does; a rider who is elsewhere misses the
 * bus. The headway and fare are public parameters published by the governing body's staff.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  changeCrossDistrictLine,
  decideCrossDistrictRide,
  decideDepartureOperatingCost,
  type PublishedCrossDistrictLine,
} from '@aivilization/society';
import type { AccountingTransaction } from '@aivilization/economy';
import { publicServiceBalance } from '../publicServices';
import {
  asAgentId,
  asLocationId,
  reasonOfError,
  type RefusalReason,
  refusal,
} from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import type {
  TransitDepartedPayload,
  TransitLineOpenedPayload,
  TransitRideBookedPayload,
} from '../w3Events';
import { readW3CityProjection, type CityRide } from './districts';

export type TransitPlan<T> =
  | { readonly accepted: true; readonly payload: T }
  | { readonly accepted: false; readonly reason: RefusalReason };

/** The line as published now, or undefined. */
export function cityLineOf(
  projection: WorldProjection,
  lineId: string,
): PublishedCrossDistrictLine | undefined {
  return readW3CityProjection(projection)?.transit?.lines[lineId];
}

/** Book one seat: the rider must stand at the stop of one of the line's two districts. */
export function planCrossDistrictRide(input: {
  readonly projection: WorldProjection;
  readonly lineId: string;
  readonly riderId: string;
  readonly rideId: string;
}): TransitPlan<TransitRideBookedPayload> {
  const city = readW3CityProjection(input.projection);
  const plan = city?.districts;
  const line = city?.transit?.lines[input.lineId];
  if (plan === undefined || line === undefined)
    return { accepted: false, reason: refusal('transit:unknown-line') };
  const agent = input.projection.agents[input.riderId];
  if (agent === undefined) return { accepted: false, reason: refusal('transit:unknown-rider') };
  if (input.projection.transitByAgent?.[input.riderId] !== undefined)
    return { accepted: false, reason: refusal('transit:rider-travelling') };
  if (input.projection.residentRest?.activeByActor[input.riderId] !== undefined)
    return { accepted: false, reason: refusal('transit:rider-resting') };
  const riderDistrict =
    agent.locationId === null ? undefined : plan.placeDistricts[agent.locationId];
  const riderAreaId = Object.entries(plan.areaDistricts).find(
    ([, districtId]) => districtId === riderDistrict,
  )?.[0];
  if (riderDistrict !== undefined && plan.gateways[riderDistrict] !== agent.locationId)
    return { accepted: false, reason: refusal('transit:rider-not-at-stop') };
  const rides = Object.values(city?.transit?.rides ?? {});
  const decision = decideCrossDistrictRide({
    line,
    riderAreaId,
    at: input.projection.clock.now,
    seatsTaken: (departureAt) =>
      rides.filter(
        (ride) =>
          ride.lineId === line.lineId &&
          ride.departureAt === departureAt &&
          ride.status === 'booked',
      ).length,
    riderBalance: agent.balance,
  });
  if (!decision.accepted) return decision;
  if (rides.some((ride) => ride.riderId === input.riderId && ride.status === 'booked'))
    return { accepted: false, reason: refusal('transit:ride-already-booked') };
  const toDistrictId = plan.areaDistricts[decision.direction.toAreaId];
  if (riderDistrict === undefined || toDistrictId === undefined)
    return { accepted: false, reason: refusal('transit:line-end-not-a-district') };
  return {
    accepted: true,
    payload: {
      rideId: input.rideId,
      lineId: line.lineId,
      riderId: input.riderId,
      fromDistrictId: riderDistrict,
      toDistrictId,
      departureAt: decision.departureAt,
      fare: decision.fare,
      ...(decision.fare > 0
        ? {
            transaction: createMoneyTransfer({
              transactionId: `${input.rideId}:fare`,
              reason: 'cross-district-transit-fare',
              from: economicAccount('agent', input.riderId),
              to: economicAccount('treasury', 'public-treasury'),
              amount: decision.fare,
            }),
          }
        : {}),
      at: input.projection.clock.now,
    },
  };
}

/** Publish a changed headway or fare; the caller has checked the publisher's public office. */
export function planCrossDistrictLineChange(input: {
  readonly projection: WorldProjection;
  readonly lineId: string;
  readonly publishedBy: string;
  readonly headwayMs?: number;
  readonly farePerSegment?: number;
}): TransitPlan<TransitLineOpenedPayload> {
  const line = cityLineOf(input.projection, input.lineId);
  if (line === undefined) return { accepted: false, reason: refusal('transit:unknown-line') };
  if (input.headwayMs === undefined && input.farePerSegment === undefined)
    return { accepted: false, reason: 'transit:no-change' };
  let changed: PublishedCrossDistrictLine;
  try {
    changed = changeCrossDistrictLine(
      line,
      {
        ...(input.headwayMs === undefined ? {} : { headwayMs: input.headwayMs }),
        ...(input.farePerSegment === undefined ? {} : { farePerSegment: input.farePerSegment }),
      },
      input.projection.clock.now,
    );
  } catch (error) {
    return { accepted: false, reason: reasonOfError(error) };
  }
  const { publishedAt, ...published } = changed;
  return {
    accepted: true,
    payload: { line: published, at: publishedAt, publishedBy: input.publishedBy },
  };
}

/** One departure's facts: who boards (standing at the stop, not travelling) and who missed it. */
export function planCrossDistrictDeparture(input: {
  readonly projection: WorldProjection;
  readonly lineId: string;
  readonly departureAt: number;
}): {
  readonly departed: TransitDepartedPayload;
  readonly journeys: readonly {
    readonly agentId: ReturnType<typeof asAgentId>;
    readonly fromLocationId: ReturnType<typeof asLocationId>;
    readonly toLocationId: ReturnType<typeof asLocationId>;
    readonly rideSeconds: number;
    readonly arrivesAt: number;
  }[];
} {
  const city = readW3CityProjection(input.projection);
  const plan = city?.districts;
  const line = city?.transit?.lines[input.lineId];
  const due: CityRide[] = Object.values(city?.transit?.rides ?? {})
    .filter(
      (ride) =>
        ride.lineId === input.lineId &&
        ride.departureAt === input.departureAt &&
        ride.status === 'booked',
    )
    .sort((left, right) => left.rideId.localeCompare(right.rideId, 'en'));
  const rideSeconds = line?.rideSeconds ?? 0;
  const riders: NonNullable<TransitDepartedPayload['riders']>[number][] = [];
  const missed: string[] = [];
  const journeys = [];
  for (const ride of due) {
    const from = plan?.gateways[ride.fromDistrictId];
    const to = plan?.gateways[ride.toDistrictId];
    const agent = input.projection.agents[ride.riderId];
    const boards =
      from !== undefined &&
      to !== undefined &&
      agent !== undefined &&
      agent.locationId === from &&
      input.projection.transitByAgent?.[ride.riderId] === undefined &&
      input.projection.residentRest?.activeByActor[ride.riderId] === undefined &&
      rideSeconds > 0;
    if (!boards) {
      missed.push(ride.rideId);
      continue;
    }
    const arrivesAt = input.departureAt + rideSeconds * 1000;
    riders.push({
      rideId: ride.rideId,
      riderId: ride.riderId,
      fromPlaceId: from,
      toPlaceId: to,
      arrivesAt,
    });
    journeys.push({
      agentId: asAgentId(ride.riderId),
      fromLocationId: asLocationId(from),
      toLocationId: asLocationId(to),
      rideSeconds,
      arrivesAt,
    });
  }
  return {
    departed: {
      lineId: input.lineId,
      at: input.departureAt,
      seatsTaken: riders.length,
      riders,
      missedRideIds: missed,
    },
    journeys,
  };
}

/** Every `(lineId, departureAt)` with booked riders due in `(from, to]`, in time order. */
export function dueCrossDistrictDepartures(
  projection: WorldProjection,
  from: number,
  to: number,
): readonly { readonly lineId: string; readonly departureAt: number }[] {
  const seen = new Set<string>();
  const out: { lineId: string; departureAt: number }[] = [];
  for (const ride of Object.values(readW3CityProjection(projection)?.transit?.rides ?? {})) {
    if (ride.status !== 'booked' || ride.departureAt <= from || ride.departureAt > to) continue;
    const key = `${ride.departureAt}/${ride.lineId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ lineId: ride.lineId, departureAt: ride.departureAt });
  }
  return out.sort(
    (left, right) =>
      left.departureAt - right.departureAt || left.lineId.localeCompare(right.lineId, 'en'),
  );
}

/**
 * A departure's operating cost (W4 block Ⅱ, RFC W4 §7 债: 跨区线路没有运营成本). With
 * `tiered-public-services-v1` terms naming `transitDepartureCost`, each departure pays the cost out
 * of the line's public budget account (`publicBudget`, inside the money supply) to the operator; an
 * account that cannot cover it stops the departure, and the stop is the caller's fact, never an
 * overdraft. Without the cost every departure is free, exactly as before. The W3 departure cadence
 * that would call this is outside block Ⅱ's files (wired at W4.F).
 */
export function planCrossDistrictDepartureCost(input: {
  readonly projection: WorldProjection;
  readonly lineId: string;
  readonly departureAt: number;
  readonly operatingCost: number | undefined;
  /** The public budget account the line runs on (e.g. `transit`). */
  readonly budgetService: string;
  /** Who is paid for running the departure (the operator's account). */
  readonly operatorAccount: ReturnType<typeof economicAccount>;
}):
  | { readonly kind: 'free' }
  | {
      readonly kind: 'charge';
      readonly amount: number;
      readonly transaction: AccountingTransaction;
    }
  | { readonly kind: 'stop'; readonly shortfall: number } {
  const decided = decideDepartureOperatingCost({
    cost: input.operatingCost,
    budgetBalance: publicServiceBalance(input.projection, input.budgetService),
  });
  if (decided.kind !== 'charge') return decided;
  return {
    kind: 'charge',
    amount: decided.amount,
    transaction: createMoneyTransfer({
      transactionId: `transit-operating:${input.lineId}:${input.departureAt}`,
      reason: 'transit-operating-cost',
      from: economicAccount('public-service', input.budgetService),
      to: input.operatorAccount,
      amount: decided.amount,
    }),
  };
}
