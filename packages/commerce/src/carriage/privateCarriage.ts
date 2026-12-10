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

export const PRIVATE_CARRIAGE_VERSION = 'private-carriage-v1' as const;
export type PrivateCarriageVersion = typeof PRIVATE_CARRIAGE_VERSION;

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
export type FranchiseSignVersion = typeof FRANCHISE_SIGN_VERSION;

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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-carrier-quote:<detail>`. */
export function assertCarrierQuote(quote: CarrierQuote): void {
  if (!isRecord(quote)) throw new Error('invalid-carrier-quote:shape');
  if (quote.version !== PRIVATE_CARRIAGE_VERSION) throw new Error('invalid-carrier-quote:version');
  if (!isName(quote.quoteId) || !isName(quote.carrierId))
    throw new Error('invalid-carrier-quote:identity');
  if (!isName(quote.fromAreaId) || !isName(quote.toAreaId))
    throw new Error('invalid-carrier-quote:areas');
  if (quote.fromAreaId === quote.toAreaId) throw new Error('invalid-carrier-quote:self');
  if (!isAmount(quote.pricePerTrip) || !isAmount(quote.capacityKg))
    throw new Error('invalid-carrier-quote:price');
  if (quote.capacityKg <= 0) throw new Error('invalid-carrier-quote:capacity');
  if (!isTime(quote.validUntil)) throw new Error('invalid-carrier-quote:valid-until');
  if (typeof quote.standingOffer !== 'boolean') throw new Error('invalid-carrier-quote:standing');
}

/** Throws `invalid-carriage-agreement:<detail>`. */
export function assertCarriageAgreement(agreement: CarriageAgreement): void {
  if (!isRecord(agreement)) throw new Error('invalid-carriage-agreement:shape');
  if (agreement.version !== PRIVATE_CARRIAGE_VERSION)
    throw new Error('invalid-carriage-agreement:version');
  if (!isName(agreement.agreementId) || !isName(agreement.quoteId))
    throw new Error('invalid-carriage-agreement:identity');
  if (!isName(agreement.shipperId) || !isName(agreement.carrierId))
    throw new Error('invalid-carriage-agreement:parties');
  if (agreement.shipperId === agreement.carrierId)
    throw new Error('invalid-carriage-agreement:self');
  if (!isAmount(agreement.weightKg) || agreement.weightKg <= 0)
    throw new Error('invalid-carriage-agreement:weight');
  if (!isAmount(agreement.price)) throw new Error('invalid-carriage-agreement:price');
  if (!isTime(agreement.agreedAt)) throw new Error('invalid-carriage-agreement:at');
}

/** Throws `invalid-franchise-sign:<detail>`; the sign exists only inside the agreement window. */
export function assertFranchiseSign(sign: FranchiseSign): void {
  if (!isRecord(sign)) throw new Error('invalid-franchise-sign:shape');
  if (sign.version !== FRANCHISE_SIGN_VERSION) throw new Error('invalid-franchise-sign:version');
  if (!isName(sign.signId) || !isName(sign.outletId) || !isName(sign.franchiseeId))
    throw new Error('invalid-franchise-sign:identity');
  if (!isName(sign.templateId) || !isName(sign.agreementId))
    throw new Error('invalid-franchise-sign:agreement');
  if (!isTime(sign.validFrom) || !isTime(sign.validTo))
    throw new Error('invalid-franchise-sign:window');
  if (sign.validTo <= sign.validFrom) throw new Error('invalid-franchise-sign:order');
}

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

/** One line of goods on a vehicle. */
export type CarriageCargoLine = {
  readonly commodity: string;
  readonly quantity: number;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

/** Throws `invalid-carriage-vehicle:<detail>`. */
export function assertCarriageVehicle(vehicle: CarriageVehicle): void {
  if (!isRecord(vehicle)) throw new Error('invalid-carriage-vehicle:shape');
  if (!isName(vehicle.vehicleId) || !isName(vehicle.ownerId))
    throw new Error('invalid-carriage-vehicle:identity');
  if (!isAmount(vehicle.capacityKg) || vehicle.capacityKg <= 0)
    throw new Error('invalid-carriage-vehicle:capacity');
  if (!isAmount(vehicle.speedKmh) || vehicle.speedKmh <= 0)
    throw new Error('invalid-carriage-vehicle:speed');
  if (!isName(vehicle.fuelCommodity) || !isAmount(vehicle.fuelPerKm))
    throw new Error('invalid-carriage-vehicle:fuel');
  if (!isAmount(vehicle.odometerKm)) throw new Error('invalid-carriage-vehicle:odometer');
}

/**
 * The share of a trip's price one consignment pays: the trip price split by weight. A full vehicle
 * pays the whole quoted trip price, so consolidating goods on one trip lowers each shipper's cost
 * without any matching by code.
 */
export function carriageShare(quote: CarrierQuote, weightKg: number): number {
  if (!isAmount(weightKg) || weightKg <= 0) throw new Error('carriage-share:weight');
  return roundMoney((quote.pricePerTrip * weightKg) / quote.capacityKg);
}

/** The cargo weight from unit weights; an unknown unit weight refuses rather than guessing. */
export function cargoWeightKg(
  cargo: readonly CarriageCargoLine[],
  unitWeightKg: (commodity: string) => number | undefined,
): number | undefined {
  let total = 0;
  for (const line of cargo) {
    const unit = unitWeightKg(line.commodity);
    if (unit === undefined) return undefined;
    total += unit * line.quantity;
  }
  return Math.round(total * 1000) / 1000;
}

export type CarriageAgreementDecision =
  | { readonly accepted: true; readonly weightKg: number; readonly price: number }
  | { readonly accepted: false; readonly reason: string };

/**
 * One consignment on a posted trip: the quote must still be open, the shipper must hold every line
 * of the cargo (goods on a vehicle already left the shipper's stock, so they cannot be sold or
 * shipped twice), and the trip's booked weight plus this cargo must fit the quoted capacity.
 */
export function decideCarriageAgreement(input: {
  readonly quote: CarrierQuote;
  readonly at: number;
  readonly departed: boolean;
  readonly cargo: readonly CarriageCargoLine[];
  readonly weightKg: number | undefined;
  readonly bookedKg: number;
  readonly shipperStock: Readonly<Record<string, number>>;
  readonly shipperBalance: number;
}): CarriageAgreementDecision {
  if (input.departed) return { accepted: false, reason: 'carriage:trip-departed' };
  if (input.at > input.quote.validUntil)
    return { accepted: false, reason: 'carriage:quote-expired' };
  if (input.cargo.length === 0) return { accepted: false, reason: 'carriage:cargo-empty' };
  for (const line of input.cargo) {
    if (!isName(line.commodity) || !isAmount(line.quantity) || line.quantity <= 0)
      return { accepted: false, reason: 'carriage:cargo-line' };
    if ((input.shipperStock[line.commodity] ?? 0) + 1e-9 < line.quantity)
      return { accepted: false, reason: `carriage:cargo-not-held:${line.commodity}` };
  }
  if (input.weightKg === undefined)
    return { accepted: false, reason: 'carriage:unit-weight-unknown' };
  if (input.weightKg <= 0) return { accepted: false, reason: 'carriage:cargo-weightless' };
  if (input.bookedKg + input.weightKg > input.quote.capacityKg + 1e-9)
    return { accepted: false, reason: 'carriage:trip-capacity-exceeded' };
  const price = carriageShare(input.quote, input.weightKg);
  if (input.shipperBalance + 1e-9 < price)
    return { accepted: false, reason: 'carriage:price-unaffordable' };
  return { accepted: true, weightKg: input.weightKg, price };
}
