/**
 * W3 block Ⅲ's world-event family: districts, cross-district transit, diffusion, private carriage,
 * migrant labour, naturalization and subscriptions (RFC W3 §4 D11–D14).
 *
 * The applier folds the committed facts into the optional `w3City` sidecar and moves exactly the
 * money and goods each fact carries: a fare, a freight share, a wage, a rent, a remittance, a
 * subscription fee or a naturalization's capital transfer. It never decides: the handlers ran the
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
  naturalizedAgentState,
  readW3CityProjection,
  writeW3CityProjection,
  type CityMigrant,
  type W3CityProjectionState,
} from './handlers/districts';
import { W3_CITY_EVENT_TYPES } from './handlers/cityEvents';

const DAY_MS = 86_400_000;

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

function migrantOf(city: W3CityProjectionState, visitorId: string, eventType: string): CityMigrant {
  const migrant = city.migrants?.[visitorId];
  if (migrant === undefined) throw new Error(`w3-city-unknown-migrant:${eventType}:${visitorId}`);
  return migrant;
}

function withMigrant(city: W3CityProjectionState, migrant: CityMigrant): W3CityProjectionState {
  return { ...city, migrants: { ...(city.migrants ?? {}), [migrant.visitorId]: migrant } };
}

/** The wallet side of a boundary transaction: the external entry on the migrant's wallet. */
function walletDelta(
  transaction: {
    readonly entries: readonly {
      readonly account: { readonly accountId: string };
      readonly amount: number;
    }[];
  },
  walletId: string,
): number {
  return transaction.entries
    .filter((entry) => entry.account.accountId === `external:${walletId}`)
    .reduce((sum, entry) => sum + entry.amount, 0);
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
    case 'MigrantConsidered': {
      const payload = event.payload;
      const day = Math.floor(payload.at / DAY_MS);
      const prior = city.considerations?.day === day ? city.considerations.visitorIds : [];
      return writeW3CityProjection(projection, {
        ...city,
        considerations: { day, visitorIds: [...prior, payload.visitorId] },
      });
    }
    case 'MigrantAccessGranted': {
      const payload = event.payload;
      const access = payload.access;
      if (city.migrants?.[access.visitorId] !== undefined)
        throw new Error(`w3-city-migrant-already-in-town:${access.visitorId}`);
      return writeW3CityProjection(
        projection,
        withMigrant(city, {
          visitorId: access.visitorId,
          walletId: access.walletId,
          walletBalance: payload.walletBalance ?? 0,
          occupation: payload.occupation ?? '',
          arrivedAt: payload.at ?? event.occurredAt,
          placeId: payload.placeId ?? '',
          employments: [],
          factRefs: [event.id],
        }),
      );
    }
    case 'MigrantEmployed': {
      const payload = event.payload;
      const migrant = migrantOf(city, payload.visitorId, type);
      return writeW3CityProjection(
        projection,
        withMigrant(city, {
          ...migrant,
          employments: [
            ...migrant.employments,
            {
              contractId: payload.contractId,
              employerId: payload.employerId,
              wagePerDay: payload.wagePerDay ?? 0,
              from: payload.at,
            },
          ],
          factRefs: [...migrant.factRefs, event.id],
        }),
      );
    }
    case 'MigrantWagePaid': {
      const payload = event.payload;
      const migrant = migrantOf(city, payload.visitorId, type);
      const next = applyCityTransaction(projection, payload.transaction, type);
      // Older events predate the optional `days` field and the settled-days counter; the old
      // applier left them untracked, so replay must not invent days from the amount (that changed
      // old archive snapshots). Every new payment carries `days` explicitly.
      const days =
        payload.days !== undefined && Number.isSafeInteger(payload.days) && payload.days >= 1
          ? payload.days
          : undefined;
      const employments =
        days === undefined
          ? migrant.employments
          : migrant.employments.map((employment) =>
              employment.contractId === payload.contractId
                ? { ...employment, settledDays: (employment.settledDays ?? 0) + days }
                : employment,
            );
      return writeW3CityProjection(
        next,
        withMigrant(city, {
          ...migrant,
          employments,
          walletBalance: migrant.walletBalance + walletDelta(payload.transaction, migrant.walletId),
        }),
      );
    }
    case 'MigrantWageArrearsRecorded': {
      const payload = event.payload;
      const migrant = migrantOf(city, payload.visitorId, type);
      const employment = migrant.employments.find(
        (entry) => entry.contractId === payload.contractId,
      );
      if (employment === undefined) throw new Error(`w3-city-unknown-employment:${type}`);
      const arrearsBefore = employment.arrearsCents ?? 0;
      if (
        !Number.isSafeInteger(payload.days) ||
        payload.days < 1 ||
        !Number.isSafeInteger(payload.amountCents) ||
        payload.amountCents <= 0 ||
        payload.totalArrearsCents !== arrearsBefore + payload.amountCents
      )
        throw new Error(`w3-city-migrant-arrears-mismatch:${type}`);
      const employments = migrant.employments.map((entry) =>
        entry.contractId === payload.contractId
          ? {
              ...entry,
              settledDays: (entry.settledDays ?? 0) + payload.days,
              unpaidDays: (entry.unpaidDays ?? 0) + payload.days,
              arrearsCents: payload.totalArrearsCents,
            }
          : entry,
      );
      return writeW3CityProjection(
        projection,
        withMigrant(city, {
          ...migrant,
          employments,
          factRefs: [...migrant.factRefs, event.id],
        }),
      );
    }
    case 'MigrantHoused': {
      const payload = event.payload;
      const migrant = migrantOf(city, payload.visitorId, type);
      const balance = migrant.walletBalance + walletDelta(payload.transaction, migrant.walletId);
      if (balance < -1e-9) throw new Error(`w3-city-wallet-overdrawn:${payload.visitorId}`);
      const next = applyCityTransaction(projection, payload.transaction, type);
      return writeW3CityProjection(next, {
        ...withMigrant(city, {
          ...migrant,
          walletBalance: balance,
          housing: {
            landlordId: payload.landlordId,
            placeId: payload.placeId,
            districtId: payload.districtId,
            since:
              migrant.housing?.landlordId === payload.landlordId
                ? migrant.housing.since
                : payload.at,
            paidThrough: payload.paidThrough,
          },
          factRefs: [...migrant.factRefs, event.id],
        }),
        rents: {
          ...(city.rents ?? {}),
          [event.id]: {
            factId: event.id,
            districtId: payload.districtId,
            placeId: payload.placeId,
            monthlyRent: payload.monthlyRent,
            floorAreaM2: payload.floorAreaM2,
            at: payload.at,
            source: 'committed',
          },
        },
      });
    }
    case 'MigrantRemitted': {
      const payload = event.payload;
      const migrant = migrantOf(city, payload.visitorId, type);
      const balance = migrant.walletBalance - payload.amount;
      if (balance < -1e-9) throw new Error(`w3-city-wallet-overdrawn:${payload.visitorId}`);
      // Both legs are outside: the wallet pays the outside world and domestic money is untouched.
      const next = applyCityTransaction(projection, payload.transaction, type);
      return writeW3CityProjection(next, withMigrant(city, { ...migrant, walletBalance: balance }));
    }
    case 'NaturalizationClaimed':
      return writeW3CityProjection(projection, city);
    case 'NaturalizationRegistered': {
      const payload = event.payload;
      const visitorId = Object.values(city.migrants ?? {}).find(
        (candidate) =>
          candidate.residentId === undefined && candidate.visitorId === payload.residentId,
      )?.visitorId;
      if (visitorId === undefined)
        throw new Error(`w3-city-unknown-applicant:${payload.residentId}`);
      const migrant = migrantOf(city, visitorId, type);
      if (projection.agents[payload.residentId] !== undefined)
        throw new Error(`w3-city-resident-id-taken:${payload.residentId}`);
      const home = payload.residenceLocationId ?? migrant.housing?.placeId ?? migrant.placeId;
      let next: WorldProjection = {
        ...projection,
        agents: cowSet(
          'agents',
          projection.agents,
          payload.residentId,
          naturalizedAgentState({
            residentId: payload.residentId,
            locationId: home,
            residenceLocationId: home,
            at: payload.at,
            ...(projection.educationAuthority === undefined
              ? {}
              : {
                  institutionPolicyVersion: projection.educationAuthority.institution.policyVersion,
                }),
          }),
        ),
      };
      // The boundary wallet becomes a domestic account: a capital transfer in, by exactly its balance.
      next = applyCityTransaction(next, payload.transaction, type);
      return writeW3CityProjection(next, {
        ...withMigrant(city, {
          ...migrant,
          walletBalance: migrant.walletBalance + walletDelta(payload.transaction, migrant.walletId),
          naturalizedAt: payload.at,
          residentId: payload.residentId,
        }),
        naturalizations: {
          ...(city.naturalizations ?? {}),
          [payload.claimId]: { residentId: payload.residentId, at: payload.at },
        },
      });
    }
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
