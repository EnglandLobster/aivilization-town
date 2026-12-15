/**
 * `service-orders-v1` world facts: the four-effect service order, its time-limited use rights,
 * shipment escrow and class occupancy. The order envelope itself lives in `@aivilization/services`;
 * events carry the full committed record so replay never decides again.
 */
import type {
  ServiceOrder,
  ServiceOrderChange,
  ServiceUseRightGrant,
  ServiceUseRecord,
  ServiceOccupancyRecord,
  ServiceOffer,
} from '@aivilization/services';

export const SERVICE_EVENT_VERSION = 'service-orders-v1' as const;

export type ServiceOfferPublishedPayload = {
  readonly offer: ServiceOffer;
};

export type ServiceOrderChangedPayload = {
  readonly order: ServiceOrder;
  readonly change: ServiceOrderChange;
  readonly agreementId?: string;
  readonly evidenceFactId?: string;
};

export type ServiceUseRightGrantedPayload = {
  readonly grant: ServiceUseRightGrant;
};

export type ServiceUseRightExpiredPayload = {
  readonly grantId: string;
  readonly at: number;
};

export type ServiceUseRecordedPayload = {
  readonly use: ServiceUseRecord;
};

export type ServiceOccupancyRecordedPayload = {
  readonly occupancy: ServiceOccupancyRecord;
};

export type ServiceShipment = {
  readonly shipmentId: string;
  readonly orderId: string;
  readonly customerId: string;
  readonly carrierId: string;
  readonly recipientId: string;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly goods: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly vehicleId: string;
  readonly fuel: { readonly commodity: string; readonly quantity: number };
  readonly departAt: number;
  readonly arrivalAt: number;
  readonly distanceKm: number;
  readonly status: 'in-transit' | 'delivered';
  readonly deliveredAt?: number;
};

export type ServiceShipmentStartedPayload = {
  readonly shipment: ServiceShipment;
};

export type ServiceShipmentDeliveredPayload = {
  readonly shipmentId: string;
  readonly at: number;
};

export type ServiceEquipmentRestoredPayload = {
  readonly batchId: string;
  readonly restored: number;
  readonly durability: number;
  readonly at: number;
};

export type ServiceEquipmentWornPayload = {
  readonly batchId: string;
  readonly wear: number;
  readonly durability: number;
  readonly orderId?: string;
  readonly at: number;
};

export const SERVICE_EVENT_TYPES = [
  'ServiceOfferPublished',
  'ServiceOrderChanged',
  'ServiceUseRightGranted',
  'ServiceUseRightExpired',
  'ServiceUseRecorded',
  'ServiceOccupancyRecorded',
  'ServiceShipmentStarted',
  'ServiceShipmentDelivered',
  'ServiceEquipmentRestored',
  'ServiceEquipmentWorn',
] as const;
export type ServiceEventType = (typeof SERVICE_EVENT_TYPES)[number];

export type ServiceEventPayloadByType = {
  readonly ServiceOfferPublished: ServiceOfferPublishedPayload;
  readonly ServiceOrderChanged: ServiceOrderChangedPayload;
  readonly ServiceUseRightGranted: ServiceUseRightGrantedPayload;
  readonly ServiceUseRightExpired: ServiceUseRightExpiredPayload;
  readonly ServiceUseRecorded: ServiceUseRecordedPayload;
  readonly ServiceOccupancyRecorded: ServiceOccupancyRecordedPayload;
  readonly ServiceShipmentStarted: ServiceShipmentStartedPayload;
  readonly ServiceShipmentDelivered: ServiceShipmentDeliveredPayload;
  readonly ServiceEquipmentRestored: ServiceEquipmentRestoredPayload;
  readonly ServiceEquipmentWorn: ServiceEquipmentWornPayload;
};
