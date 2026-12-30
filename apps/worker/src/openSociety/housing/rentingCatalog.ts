/** What letting and giving back a place is called, and what each takes. */
import type { FeatureOperation } from '../featureCommandTool';

export const RENT_A_PLACE = 'place.rent';
export const END_A_LEASE = 'place.give_back';
export const RENTING_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: RENT_A_PLACE,
    feature: 'service-orders-v1',
    description:
      'Let your place, or some beds of a home, to somebody, or rent theirs; each period is paid for as it begins.',
    payload:
      '{"counterpartyId": text, "tenantId": text, "asset": {"kind": "space"|"property", "id": text}, "from": time, "to": time, "everyMs": number, "price": yuan, "beds"?: number, "deposit"?: yuan, "note"?: text, "offer"?: {"replaces"?: text, "expiresAt"?: time}}',
  },
  {
    name: END_A_LEASE,
    feature: 'service-orders-v1',
    description:
      'End a lease between you and somebody before its time, and settle its deposit; both sign.',
    payload: '{"counterpartyId": text, "leaseId": text, "deposit": yuan, "note"?: text}',
  },
];
