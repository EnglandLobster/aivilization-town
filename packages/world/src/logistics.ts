/**
 * `parcel-logistics-v1`: reusable local parcel logistics primitives (line 1 general capability).
 *
 * These are pure data shapes and calculations shared by any mechanism that moves goods from one
 * place to another with a carrier, fee and real-map travel time: online shopping arriving at a
 * pickup point, courier home delivery, food takeaway, building-material hauling or moving house.
 * They do not keep a ledger of their own; the owning mechanism records its facts and calls these
 * functions for quotes, pickup-point terms and delivery timings.
 */
import { roundCents } from '@aivilization/economy';

export const PARCEL_LOGISTICS_VERSION = 'parcel-logistics-v1' as const;

/** One staffed or unstaffed pickup point's per-piece service terms. */
export type ParcelHubTerms = {
  readonly enterpriseId: string;
  /** Per-piece fee paid by the recipient for counter pickup. */
  readonly pickupFeeCents: number;
  /** Per-piece fee paid by the recipient for home delivery. */
  readonly deliveryFeeCents: number;
  /** Per-piece wage the hub pays its couriers on a completed delivery. */
  readonly courierPieceWageCents: number;
  /** Open courier job slots; 0 when the hub is not hiring. */
  readonly courierOpenSlots: number;
  readonly updatedAt: number;
};

/** One home-delivery task for a parcel waiting at a hub. */
export type ParcelDeliveryTask = {
  readonly requestedAt: number;
  readonly destinationLocationId: string;
  readonly feeCents: number;
  readonly status: 'requested' | 'in-transit' | 'delivered';
  readonly courierId?: string;
  readonly startedAt?: number;
  readonly arrivesAt?: number;
  readonly completedAt?: number;
  readonly wageCents?: number;
};

/** Quote shipping for `quantity` units by base fee plus the good's kilogram weight. */
export function quoteParcelShipping(input: {
  readonly baseFeeCents: number;
  readonly perKgFeeCents: number;
  readonly unitWeightKg: number;
  readonly quantity: number;
}): number {
  return roundCents(input.baseFeeCents + input.perKgFeeCents * input.unitWeightKg * input.quantity);
}

/**
 * Where and for how much a parcel waits after arrival. A configured, active hub keeps it at the
 * hub place at the hub's per-piece pickup fee; otherwise it waits at the county pickup place free.
 */
export function parcelPickupTerms(input: {
  readonly countyPickupLocationId: string;
  readonly pickupFeeCents: number;
  readonly hub?: {
    readonly locationId: string;
    readonly enterpriseId?: string;
    readonly active: boolean;
  };
}): {
  readonly locationId: string;
  readonly feeCents: number;
  readonly stationEnterpriseId?: string;
} {
  if (input.hub === undefined || !input.hub.active)
    return { locationId: input.countyPickupLocationId, feeCents: 0 };
  return {
    locationId: input.hub.locationId,
    // A hub that is supplied is active and uses its configured per-piece fee.
    feeCents: input.pickupFeeCents,
    ...(input.hub.enterpriseId === undefined
      ? {}
      : { stationEnterpriseId: input.hub.enterpriseId }),
  };
}

/** Real-map walking seconds become a delivery arrival instant, with a one-second floor. */
export function parcelDeliveryArrivalAt(now: number, travelSeconds: number): number {
  return now + Math.max(1000, Math.round(travelSeconds * 1000));
}
