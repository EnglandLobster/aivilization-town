/**
 * The body's view of the town's cross-district bus lines (`cross-district-transit-v1`, W3): a line
 * runs between two areas' gateway stops, on a published headway, at a fare per ride; a booked
 * rider at the gateway at departure rides to the other end (`AgentTravelStarted`, reason
 * `cross-district-transit`). A town with these lines and no town-transit network rides them; before
 * this `go` with transit failed in every such town (`transit-not-in-this-town`, loop audit
 * GAP-CONSUMER-NO-TRANSIT). Read only: booking is the line's own `transit-line.board`.
 */
import { readW3CityProjection, type WorldProjection } from '@aivilization/world';

export const CITY_RIDE_REASON = 'cross-district-transit';

/** Whether the town has bus lines the body can ride (and no town-transit network). */
export function hasCityLines(world: WorldProjection): boolean {
  if (world.publicTransit) return false;
  const city = readW3CityProjection(world);
  return city?.districts !== undefined && Object.keys(city.transit?.lines ?? {}).length > 0;
}

const districtOf = (world: WorldProjection, placeId: string | null | undefined) =>
  placeId === null || placeId === undefined
    ? undefined
    : readW3CityProjection(world)?.districts?.placeDistricts[placeId];

function areaOf(world: WorldProjection, districtId: string): string | undefined {
  const plan = readW3CityProjection(world)?.districts;
  return Object.entries(plan?.areaDistricts ?? {}).find(([, id]) => id === districtId)?.[0];
}

/** The line between two gateway stops (either direction), or undefined. */
export function cityLineBetween(world: WorldProjection, fromStopId: string, toStopId: string) {
  const city = readW3CityProjection(world);
  const plan = city?.districts;
  const from = districtOf(world, fromStopId);
  const to = districtOf(world, toStopId);
  if (plan === undefined || from === undefined || to === undefined || from === to) return undefined;
  if (plan.gateways[from] !== fromStopId || plan.gateways[to] !== toStopId) return undefined;
  const a = areaOf(world, from);
  const b = areaOf(world, to);
  return Object.values(city?.transit?.lines ?? {})
    .filter(
      (line) =>
        (line.fromAreaId === a && line.toAreaId === b) ||
        (line.fromAreaId === b && line.toAreaId === a),
    )
    .sort((x, y) => x.lineId.localeCompare(y.lineId, 'en'))[0];
}

/**
 * The ride for a trip: from the rider's district stop on the line whose other end leaves the
 * shortest walk to the destination (the destination's own stop when a line goes there; else the
 * nearest line end, walking the rest), or why there is none.
 */
export function cityLineFor(
  world: WorldProjection,
  here: string | null | undefined,
  destination: string,
  walkMs: (from: string, to: string) => number | undefined = () => 0,
):
  | {
      readonly fromStopId: string;
      readonly toStopId: string;
      readonly line: NonNullable<ReturnType<typeof cityLineBetween>>;
    }
  | { readonly facts: Readonly<Record<string, unknown>> } {
  const plan = readW3CityProjection(world)?.districts;
  const from = districtOf(world, here);
  const to = districtOf(world, destination);
  if (plan === undefined || from === undefined || to === undefined)
    return { facts: { transit: 'place-not-in-a-district', to: destination } };
  if (from === to) return { facts: { transit: 'same-district-walk', to: destination } };
  const fromStopId = plan.gateways[from];
  if (fromStopId === undefined) return { facts: { transit: 'no-stop-in-this-district', from } };
  let best:
    | {
        fromStopId: string;
        toStopId: string;
        line: NonNullable<ReturnType<typeof cityLineBetween>>;
        rest: number;
      }
    | undefined;
  for (const [district, stop] of Object.entries(plan.gateways).sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    if (district === from) continue;
    const line = cityLineBetween(world, fromStopId, stop);
    if (line === undefined) continue;
    const rest = walkMs(stop, destination);
    if (rest === undefined) continue;
    if (best === undefined || rest < best.rest) best = { fromStopId, toStopId: stop, line, rest };
  }
  if (best === undefined) return { facts: { transit: 'no-line-from-this-district', from, to } };
  return { fromStopId: best.fromStopId, toStopId: best.toStopId, line: best.line };
}

/** The rider's booked bus, with its stops and arrival, or undefined. */
export function bookedCityRide(world: WorldProjection, riderId: string) {
  const city = readW3CityProjection(world);
  const ride = Object.values(city?.transit?.rides ?? {})
    .filter((r) => r.riderId === riderId && r.status === 'booked')
    .sort((a, b) => a.departureAt - b.departureAt || a.rideId.localeCompare(b.rideId, 'en'))[0];
  if (ride === undefined) return undefined;
  const plan = city?.districts;
  const line = city?.transit?.lines[ride.lineId];
  const fromStopId = plan?.gateways[ride.fromDistrictId];
  const toStopId = plan?.gateways[ride.toDistrictId];
  if (line === undefined || fromStopId === undefined || toStopId === undefined) return undefined;
  return {
    id: ride.rideId,
    departureAt: ride.departureAt,
    arrivesAt: ride.departureAt + (line.rideSeconds ?? 0) * 1000,
    fromStopId,
    toStopId,
    bookedAt: ride.bookedAt,
  };
}
