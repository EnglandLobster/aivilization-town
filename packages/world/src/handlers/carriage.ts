/**
 * `private-carriage-v1` world handlers (W3 block Ⅲ, RFC W3 §4 D12).
 *
 * A carrier posts a trip (a quote on one of its vehicles, between two districts, departing at a
 * stated instant); shippers consign goods to it under the consent gate. A consignment's goods leave
 * the shipper's stock the moment it is agreed, so goods in transit can be neither sold nor shipped
 * again; its price is the weight share of the trip price, so a fuller vehicle is cheaper for each
 * shipper. Delivery is the carrier's act once the trip's real duration has passed: the fuel the trip
 * burns leaves the carrier's stock and every consignment reaches its consignee. Code dispatches
 * nothing and matches nobody.
 */
import {
  assertCarrierQuote,
  cargoWeightKg,
  decideCarriageAgreement,
  PRIVATE_CARRIAGE_VERSION,
  type CarriageCargoLine,
  type CarrierQuote,
} from '@aivilization/commerce';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { planTransportTrip } from '@aivilization/materials';
import type { WorldProjection } from '../projection';
import type {
  CarriageAgreedPayload,
  CarriageDeliveredPayload,
  CarrierQuotePostedPayload,
} from '../w3Events';
import type { DistrictMapPort } from '../w3Ports';
import { readW3CityProjection } from './districts';

export type CarriagePlan<T> =
  | { readonly accepted: true; readonly payload: T }
  | { readonly accepted: false; readonly reason: string };

/** Post one trip on the carrier's own vehicle. */
export function planCarrierQuote(input: {
  readonly projection: WorldProjection;
  readonly districts: DistrictMapPort;
  readonly maximumTripDistanceM: number;
  readonly carrierId: string;
  readonly quoteId: string;
  readonly vehicleId: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
  readonly pricePerTrip: number;
  readonly capacityKg: number;
  readonly departAt: number;
  readonly standingOffer: boolean;
}): CarriagePlan<CarrierQuotePostedPayload> {
  const carriage = readW3CityProjection(input.projection)?.carriage;
  const vehicle = carriage?.vehicles[input.vehicleId];
  if (vehicle === undefined) return { accepted: false, reason: 'carriage:unknown-vehicle' };
  if (vehicle.ownerId !== input.carrierId)
    return { accepted: false, reason: 'carriage:vehicle-not-yours' };
  if (input.capacityKg > vehicle.capacityKg)
    return { accepted: false, reason: 'carriage:capacity-above-vehicle' };
  if (carriage?.quotes[input.quoteId] !== undefined)
    return { accepted: false, reason: 'carriage:quote-exists' };
  const now = input.projection.clock.now;
  if (input.departAt < now) return { accepted: false, reason: 'carriage:departure-in-past' };
  const busy = Object.values(carriage?.quotes ?? {}).some(
    (entry) => entry.vehicleId === input.vehicleId && entry.deliveredAt === undefined,
  );
  if (busy) return { accepted: false, reason: 'carriage:vehicle-booked' };
  const distanceM = input.districts.distanceM({
    fromLocationId: input.fromAreaId,
    toLocationId: input.toAreaId,
  });
  if (distanceM === undefined || distanceM <= 0)
    return { accepted: false, reason: 'carriage:no-route' };
  if (distanceM > input.maximumTripDistanceM)
    return { accepted: false, reason: 'carriage:beyond-maximum-distance' };
  const quote: CarrierQuote = {
    version: PRIVATE_CARRIAGE_VERSION,
    quoteId: input.quoteId,
    carrierId: input.carrierId,
    fromAreaId: input.fromAreaId,
    toAreaId: input.toAreaId,
    pricePerTrip: input.pricePerTrip,
    capacityKg: input.capacityKg,
    validUntil: input.departAt,
    standingOffer: input.standingOffer,
  };
  try {
    assertCarrierQuote(quote);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return {
    accepted: true,
    payload: { quote, vehicleId: input.vehicleId, departAt: input.departAt, distanceM },
  };
}

/** Consign goods to a posted trip; both parties consented to the same terms beforehand. */
export function planCarriageAgreement(input: {
  readonly projection: WorldProjection;
  readonly agreementId: string;
  readonly quoteId: string;
  readonly shipperId: string;
  readonly consigneeId: string;
  readonly cargo: readonly CarriageCargoLine[];
  readonly unitWeightKg: (commodity: string) => number | undefined;
}): CarriagePlan<CarriageAgreedPayload> {
  const carriage = readW3CityProjection(input.projection)?.carriage;
  const trip = carriage?.quotes[input.quoteId];
  if (carriage === undefined || trip === undefined)
    return { accepted: false, reason: `carriage:unknown-quote:${input.quoteId}` };
  if (input.shipperId === trip.quote.carrierId) return { accepted: false, reason: 'carriage:self' };
  const shipper = input.projection.agents[input.shipperId];
  if (shipper === undefined) return { accepted: false, reason: 'carriage:unknown-shipper' };
  if (input.projection.agents[input.consigneeId] === undefined)
    return { accepted: false, reason: 'carriage:unknown-consignee' };
  if (carriage.consignments[input.agreementId] !== undefined)
    return { accepted: false, reason: 'carriage:agreement-exists' };
  const now = input.projection.clock.now;
  const bookedKg = Object.values(carriage.consignments)
    .filter((entry) => entry.agreement.quoteId === input.quoteId)
    .reduce((sum, entry) => sum + entry.agreement.weightKg, 0);
  const weightKg = cargoWeightKg(input.cargo, input.unitWeightKg);
  const decision = decideCarriageAgreement({
    quote: trip.quote,
    at: now,
    departed: trip.deliveredAt !== undefined || now > trip.departAt,
    cargo: input.cargo,
    weightKg,
    bookedKg,
    shipperStock: shipper.inventory,
    shipperBalance: shipper.balance,
  });
  if (!decision.accepted) return decision;
  return {
    accepted: true,
    payload: {
      agreement: {
        version: PRIVATE_CARRIAGE_VERSION,
        agreementId: input.agreementId,
        quoteId: input.quoteId,
        shipperId: input.shipperId,
        carrierId: trip.quote.carrierId,
        weightKg: decision.weightKg,
        price: decision.price,
        agreedAt: now,
      },
      transaction: createMoneyTransfer({
        transactionId: `${input.agreementId}:freight`,
        reason: 'private-carriage-freight',
        from: economicAccount('agent', input.shipperId),
        to: economicAccount('agent', trip.quote.carrierId),
        amount: decision.price,
      }),
      cargo: input.cargo.map((line) => ({ commodity: line.commodity, quantity: line.quantity })),
      consigneeId: input.consigneeId,
    },
  };
}

/** Deliver a trip once its real duration has passed; the carrier burns the trip's fuel. */
export function planCarriageDelivery(input: {
  readonly projection: WorldProjection;
  readonly quoteId: string;
  readonly carrierId: string;
  readonly maximumTripDistanceM: number;
}): CarriagePlan<CarriageDeliveredPayload> {
  const carriage = readW3CityProjection(input.projection)?.carriage;
  const trip = carriage?.quotes[input.quoteId];
  if (carriage === undefined || trip === undefined)
    return { accepted: false, reason: `carriage:unknown-quote:${input.quoteId}` };
  if (trip.quote.carrierId !== input.carrierId)
    return { accepted: false, reason: 'carriage:not-the-carrier' };
  if (trip.deliveredAt !== undefined)
    return { accepted: false, reason: 'carriage:already-delivered' };
  const vehicle = carriage.vehicles[trip.vehicleId];
  const carrier = input.projection.agents[input.carrierId];
  if (vehicle === undefined || carrier === undefined)
    return { accepted: false, reason: 'carriage:unknown-vehicle' };
  const plan = planTransportTrip({
    distanceM: trip.distanceM,
    maximumDistanceM: input.maximumTripDistanceM,
    speedKmh: vehicle.speedKmh,
    fuelPerKm: vehicle.fuelPerKm,
    fuelStock: carrier.inventory[vehicle.fuelCommodity] ?? 0,
  });
  if (!plan.accepted) return plan;
  const now = input.projection.clock.now;
  if (now < trip.departAt + plan.durationMs)
    return { accepted: false, reason: 'carriage:trip-not-arrived' };
  const deliveries = Object.values(carriage.consignments)
    .filter((entry) => entry.agreement.quoteId === input.quoteId && entry.deliveredAt === undefined)
    .sort((left, right) =>
      left.agreement.agreementId.localeCompare(right.agreement.agreementId, 'en'),
    )
    .map((entry) => ({
      agreementId: entry.agreement.agreementId,
      consigneeId: entry.consigneeId,
      cargo: entry.cargo,
    }));
  if (deliveries.length === 0) return { accepted: false, reason: 'carriage:nothing-on-board' };
  return {
    accepted: true,
    payload: {
      quoteId: input.quoteId,
      carrierId: input.carrierId,
      vehicleId: vehicle.vehicleId,
      deliveries,
      fuel: { commodity: vehicle.fuelCommodity, quantity: plan.fuelUsed },
      distanceKm: plan.distanceKm,
      at: now,
    },
  };
}
