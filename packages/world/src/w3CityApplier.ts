/**
 * W3 block Ⅲ's world-event family: districts, cross-district transit, diffusion, private carriage,
 * who moves in and subscriptions (RFC W3 §4 D11–D14).
 *
 * The applier folds the committed facts into the optional `w3City` sidecar and moves exactly the
 * money and goods each fact carries: a fare, a freight share, a
 * subscription fee or the savings somebody moves in with. It never decides: the handlers ran the
 * domain decisions and the facts carry their results, so a replay applies the same bytes. Goods on
 * a vehicle leave the shipper's stock at agreement and reach the consignee at delivery; fuel burned
 * leaves the carrier's stock; nothing is created.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { normalizeInventoryQuantity } from '@aivilization/economy';
import { cowSet } from './projectionDraft';
import {
  applyCityTransaction,
  readW3CityProjection,
  writeW3CityProjection,
} from './handlers/districts';
import {
  applyOutsiderAnswered,
  applyResidentMovedIn,
  applyVotingStandingsCounted,
} from './handlers/townArrival';
import { W3_CITY_EVENT_TYPES } from './handlers/cityEvents';

export function applyW3CityEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!(W3_CITY_EVENT_TYPES as readonly string[]).includes(event.type)) return undefined;
  const city = readW3CityProjection(projection) ?? {};
  const type = event.type;
  switch (event.type) {
    case 'DistrictSeriesPublished': {
      const publication = event.payload.publication;
      return writeW3CityProjection(projection, {
        ...city,
        seriesPublished: {
          ...(city.seriesPublished ?? {}),
          [publication.period]: publication.publicationId,
        },
      });
    }
    case 'TransitRideBooked': {
      const payload = event.payload;
      const transit = city.transit ?? { lines: {}, rides: {} };
      if (transit.rides[payload.rideId] !== undefined)
        throw new Error(`w3-city-duplicate-ride:${payload.rideId}`);
      const paid =
        payload.transaction === undefined
          ? projection
          : applyCityTransaction(projection, payload.transaction, type);
      return writeW3CityProjection(paid, {
        ...city,
        transit: {
          ...transit,
          rides: {
            ...transit.rides,
            [payload.rideId]: {
              rideId: payload.rideId,
              lineId: payload.lineId,
              riderId: payload.riderId,
              fromDistrictId: payload.fromDistrictId,
              toDistrictId: payload.toDistrictId,
              departureAt: payload.departureAt,
              fare: payload.fare,
              bookedAt: payload.at,
              status: 'booked',
            },
          },
        },
      });
    }
    case 'TransitDeparted': {
      const transit = city.transit ?? { lines: {}, rides: {} };
      const rides = { ...transit.rides };
      for (const rider of event.payload.riders ?? []) {
        const ride = rides[rider.rideId];
        if (ride === undefined) throw new Error(`w3-city-unknown-ride:${rider.rideId}`);
        rides[rider.rideId] = { ...ride, status: 'departed' };
      }
      for (const rideId of event.payload.missedRideIds ?? []) {
        const ride = rides[rideId];
        if (ride === undefined) throw new Error(`w3-city-unknown-ride:${rideId}`);
        rides[rideId] = { ...ride, status: 'missed' };
      }
      const paid =
        event.payload.operatingCost === undefined
          ? projection
          : applyCityTransaction(projection, event.payload.operatingCost.transaction, type);
      return writeW3CityProjection(paid, { ...city, transit: { ...transit, rides } });
    }
    case 'FieldDiffused': {
      const payload = event.payload;
      if (payload.readings === undefined || payload.settledThrough === undefined)
        return writeW3CityProjection(projection, city);
      return writeW3CityProjection(projection, {
        ...city,
        diffusion: {
          readings: payload.readings,
          daySources: payload.daySources ?? {},
          settledThrough: payload.settledThrough,
        },
      });
    }
    case 'OutsiderAnswered':
      return applyOutsiderAnswered(projection, event.payload);
    case 'ResidentMovedIn':
      return applyResidentMovedIn(projection, event.payload);
    case 'VotingStandingsCounted':
      return applyVotingStandingsCounted(projection, event.payload);
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW3CityEvent);
