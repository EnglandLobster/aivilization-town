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

export const SERVICE_EVENT_TYPES = [
  'ServiceOrderChanged',
  'ServiceUseRightGranted',
  'ServiceUseRightExpired',
  'ServiceOccupancyRecorded',
  'ServiceShipmentStarted',
  'ServiceShipmentDelivered',
  'ServiceEquipmentRestored',
] as const;

export type ServiceEventPayloadByType = {
  readonly ServiceOrderChanged: ServiceOrderChangedPayload;
  readonly ServiceUseRightGranted: ServiceUseRightGrantedPayload;
  readonly ServiceUseRightExpired: ServiceUseRightExpiredPayload;
  readonly ServiceOccupancyRecorded: ServiceOccupancyRecordedPayload;
  readonly ServiceShipmentStarted: ServiceShipmentStartedPayload;
  readonly ServiceShipmentDelivered: ServiceShipmentDeliveredPayload;
  readonly ServiceEquipmentRestored: ServiceEquipmentRestoredPayload;
};
