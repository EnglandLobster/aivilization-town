/**
 * `private-carriage-v1` and the franchise sign (RFC W3 §4 D9, D12).
 *
 * A vehicle is a durable batch (capacity, wear, fuel inputs); transport is a process (driving
 * qualification, budgeted hours, real duration by segment distance). A carrier posts freight rates
 * and standing carriage offers in the market, and a trip's fixed cost is shared by the goods on the
 * same vehicle, so consolidating, trunk lines and wholesalers become profitable on their own. The
 * code dispatches nothing and matches nobody; the public postal network stays as the fallback.
 *
 * A "加盟 X" sign is a public fact only while the franchise agreement is valid.
 *
 * Wave 0 freezes the quote, the agreement and the sign with structural validators only.
 */
import { roundCents } from '@aivilization/economy';

export const PRIVATE_CARRIAGE_VERSION = 'private-carriage-v1' as const;

export type CarrierQuote = {
  readonly version: typeof PRIVATE_CARRIAGE_VERSION;
  readonly quoteId: string;
  readonly carrierId: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
  readonly pricePerTrip: number;
  readonly capacityKg: number;
  readonly validUntil: number;
  readonly standingOffer: boolean;
};

export type CarriageAgreement = {
  readonly version: typeof PRIVATE_CARRIAGE_VERSION;
  readonly agreementId: string;
  readonly quoteId: string;
  readonly shipperId: string;
  readonly carrierId: string;
  readonly weightKg: number;
  readonly price: number;
  readonly agreedAt: number;
};

export const FRANCHISE_SIGN_VERSION = 'franchise-v1' as const;

export type FranchiseSign = {
  readonly version: typeof FRANCHISE_SIGN_VERSION;
  readonly signId: string;
  readonly outletId: string;
  readonly franchiseeId: string;
  readonly templateId: string;
  readonly agreementId: string;
  readonly validFrom: number;
  readonly validTo: number;
};

/** A vehicle: a durable batch with a load capacity, a speed and a fuel input per kilometre. */
export type CarriageVehicle = {
  readonly vehicleId: string;
  readonly ownerId: string;
  readonly capacityKg: number;
  readonly speedKmh: number;
  readonly fuelCommodity: string;
  readonly fuelPerKm: number;
  /** Kilometres driven, the wear the batch carries. */
  readonly odometerKm: number;
};
