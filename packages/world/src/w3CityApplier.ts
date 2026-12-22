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

function moveStock(
  projection: WorldProjection,
  holderId: string,
  lines: readonly { readonly commodity: string; readonly quantity: number }[],
  sign: 1 | -1,
  eventType: string,
): WorldProjection {
  const agent = projection.agents[holderId];
  if (agent !== undefined) {
    const inventory: Record<string, number> = { ...agent.inventory };
    for (const line of lines) {
      const rawNext = (inventory[line.commodity] ?? 0) + sign * line.quantity;
      if (rawNext < -1e-9) throw new Error(`w3-city-stock-short:${eventType}:${holderId}`);
      const next = normalizeInventoryQuantity(rawNext);
      if (next === 0) delete inventory[line.commodity];
      else inventory[line.commodity] = next;
    }
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, holderId, { ...agent, inventory }),
    };
  }
  const enterprise = projection.enterprises[holderId];
  if (enterprise !== undefined) {
    const inventory: Record<string, number> = { ...enterprise.inventory };
    for (const line of lines) {
      const rawNext = (inventory[line.commodity] ?? 0) + sign * line.quantity;
      if (rawNext < -1e-9) throw new Error(`w3-city-stock-short:${eventType}:${holderId}`);
      const next = normalizeInventoryQuantity(rawNext);
      if (next === 0) delete inventory[line.commodity];
      else inventory[line.commodity] = next;
    }
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, holderId, {
        ...enterprise,
        inventory,
      }),
    };
  }
  throw new Error(`w3-city-unknown-holder:${eventType}:${holderId}`);
}

export function applyW3CityEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!(W3_CITY_EVENT_TYPES as readonly string[]).includes(event.type)) return undefined;
  const city = readW3CityProjection(projection) ?? {};
  const type = event.type;
  switch (event.type) {
    case 'DistrictPlanAdopted':
      // The founding slice holds the plan; a re-adoption only restates the same district ids.
      return writeW3CityProjection(projection, city);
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
    case 'TransitLineOpened': {
      const transit = city.transit ?? { lines: {}, rides: {} };
      const line = event.payload.line;
      return writeW3CityProjection(projection, {
        ...city,
        transit: {
          ...transit,
          lines: { ...transit.lines, [line.lineId]: { ...line, publishedAt: event.payload.at } },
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
    case 'UtilityNetworkExpanded': {
      const payload = event.payload;
      const key = `${payload.districtId}/${payload.carrier}`;
      const current = city.networks?.[key];
      if (current === undefined || current.capacityPerDay !== payload.capacityBefore)
        throw new Error(`w3-city-network-capacity-mismatch:${key}`);
      let next = moveStock(projection, payload.contractorId, payload.materials, -1, type);
      if (payload.transaction !== undefined)
        next = applyCityTransaction(next, payload.transaction, type);
      return writeW3CityProjection(next, {
        ...city,
        networks: { ...(city.networks ?? {}), [key]: { capacityPerDay: payload.capacityAfter } },
      });
    }
    case 'CarrierQuotePosted': {
      const payload = event.payload;
      const carriage = city.carriage ?? { vehicles: {}, quotes: {}, consignments: {} };
      if (carriage.quotes[payload.quote.quoteId] !== undefined)
        throw new Error(`w3-city-duplicate-quote:${payload.quote.quoteId}`);
      return writeW3CityProjection(projection, {
        ...city,
        carriage: {
          ...carriage,
          quotes: {
            ...carriage.quotes,
            [payload.quote.quoteId]: {
              quote: payload.quote,
              vehicleId: payload.vehicleId ?? '',
              departAt: payload.departAt ?? payload.quote.validUntil,
              distanceM: payload.distanceM ?? 0,
            },
          },
        },
      });
    }
    case 'CarriageAgreed': {
      const payload = event.payload;
      const carriage = city.carriage ?? { vehicles: {}, quotes: {}, consignments: {} };
      const agreement = payload.agreement;
      if (carriage.consignments[agreement.agreementId] !== undefined)
        throw new Error(`w3-city-duplicate-consignment:${agreement.agreementId}`);
      const cargo = payload.cargo ?? [];
      let next = moveStock(projection, agreement.shipperId, cargo, -1, type);
      next = applyCityTransaction(next, payload.transaction, type);
      return writeW3CityProjection(next, {
        ...city,
        carriage: {
          ...carriage,
          consignments: {
            ...carriage.consignments,
            [agreement.agreementId]: {
              agreement,
              cargo,
              consigneeId: payload.consigneeId ?? agreement.shipperId,
            },
          },
        },
      });
    }
    case 'CarriageDelivered': {
      const payload = event.payload;
      const carriage = city.carriage;
      const quote = carriage?.quotes[payload.quoteId];
      const vehicle = carriage?.vehicles[payload.vehicleId];
      if (carriage === undefined || quote === undefined || vehicle === undefined)
        throw new Error(`w3-city-unknown-trip:${payload.quoteId}`);
      if (quote.deliveredAt !== undefined)
        throw new Error(`w3-city-trip-already-delivered:${payload.quoteId}`);
      let next = moveStock(projection, payload.carrierId, [payload.fuel], -1, type);
      const consignments = { ...carriage.consignments };
      for (const delivery of payload.deliveries) {
        const consignment = consignments[delivery.agreementId];
        if (consignment === undefined || consignment.deliveredAt !== undefined)
          throw new Error(`w3-city-consignment-not-in-transit:${delivery.agreementId}`);
        next = moveStock(next, delivery.consigneeId, delivery.cargo, 1, type);
        consignments[delivery.agreementId] = { ...consignment, deliveredAt: payload.at };
      }
      return writeW3CityProjection(next, {
        ...city,
        carriage: {
          vehicles: {
            ...carriage.vehicles,
            [vehicle.vehicleId]: {
              ...vehicle,
              odometerKm: Math.round((vehicle.odometerKm + payload.distanceKm) * 1000) / 1000,
            },
          },
          quotes: { ...carriage.quotes, [payload.quoteId]: { ...quote, deliveredAt: payload.at } },
          consignments,
        },
      });
    }
    case 'OutsiderAnswered':
      return applyOutsiderAnswered(projection, event.payload);
    case 'ResidentMovedIn':
      return applyResidentMovedIn(projection, event.payload);
    case 'VotingStandingsCounted':
      return applyVotingStandingsCounted(projection, event.payload);
    case 'SubscriptionOpened': {
      const payload = event.payload;
      const next =
        payload.transaction === undefined
          ? projection
          : applyCityTransaction(projection, payload.transaction, type);
      return next === projection ? { ...projection } : next;
    }
    case 'SubscriptionEnded':
    case 'SubscriberPostPublished':
      // The read right is folded by the information side; the world only keeps the money.
      return { ...projection };
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW3CityEvent);
