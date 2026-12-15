/**
 * S6: a migrant's room rent is also a `service-orders-v1` use-right order. The monthly wallet
 * payment (`MigrantHoused`) stays the owning fact for the migrant's housing and monthly obligation
 * cadence; the service order and its room use right record the same accepted stay as a
 * time-limited right, so observation, expiry and the unified service ledger see one room rent.
 */
export type MigrantRoomServiceFact = {
  readonly type: 'ServiceOrderChanged' | 'ServiceUseRightGranted';
  readonly payload: unknown;
};

export function migrantRoomServiceFacts(input: {
  readonly visitorId: string;
  readonly landlordId: string;
  readonly placeId: string;
  readonly monthlyRent: number;
  readonly from: number;
  readonly to: number;
  readonly at: number;
  readonly orderId: string;
  readonly agreementId?: string;
  readonly evidenceFactId?: string;
}): readonly MigrantRoomServiceFact[] {
  const effect = {
    kind: 'use-right' as const,
    asset: { kind: 'room' as const, id: input.placeId },
    from: input.from,
    to: input.to,
    capacityUnits: 1,
  };
  const order = {
    version: 'service-orders-v1' as const,
    orderId: input.orderId,
    customerId: input.visitorId,
    providerId: input.landlordId,
    effect,
    priceTerms: { priceCents: input.monthlyRent, settlement: 'on-acceptance' as const },
    status: 'fulfilled' as const,
    ...(input.agreementId === undefined ? {} : { agreementId: input.agreementId }),
    createdAt: input.at,
    acceptedAt: input.at,
    fulfilledAt: input.at,
    ...(input.evidenceFactId === undefined
      ? {}
      : { acceptanceEvidenceFactId: input.evidenceFactId }),
    revision: 1,
  };
  const grant = {
    grantId: `${input.orderId}:use-right`,
    orderId: input.orderId,
    asset: effect.asset,
    customerId: input.visitorId,
    providerId: input.landlordId,
    from: input.from,
    to: input.to,
    capacityUnits: 1,
    grantedAt: input.at,
    status: 'active' as const,
    locationId: input.placeId,
  };
  return [
    {
      type: 'ServiceOrderChanged',
      payload: {
        order,
        change: 'fulfilled',
        ...(input.agreementId === undefined ? {} : { agreementId: input.agreementId }),
        ...(input.evidenceFactId === undefined ? {} : { evidenceFactId: input.evidenceFactId }),
      },
    },
    { type: 'ServiceUseRightGranted', payload: { grant } },
  ];
}
