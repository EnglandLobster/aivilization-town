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
