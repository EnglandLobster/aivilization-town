import type { FeatureOperation } from './featureCommandTool';

export const SERVICE_FEATURE_OPERATION_KEYS = {
  'service.offer': 'service-orders-v1',
  'service.order': 'service-orders-v1',
  'service.start': 'service-orders-v1',
  'service.complete': 'service-orders-v1',
  'service.confirm': 'service-orders-v1',
  'service.dispute': 'service-orders-v1',
  'service.use': 'service-orders-v1',
  'service.read': 'service-orders-v1',
} as const;
export type ServiceFeatureOperation = keyof typeof SERVICE_FEATURE_OPERATION_KEYS;

export const SERVICE_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'service.offer',
    feature: 'service-orders-v1',
    description:
      'Publish a service offer (a time-limited use right or another service effect) with its price and deadline.',
    payload:
      '{"effect": {"kind": "use-right"|"transform-state"|"relocate"|"knowledge-access", ...}, "price": yuan, "notes"?: text}',
  },
  {
    name: 'service.order',
    feature: 'service-orders-v1',
    description:
      'Propose or perform a service order under agreements-v1: acceptance of the agreement performs this act and creates the order; payment travels in the same agreement.',
    payload:
      '{"offerId"?: text, "counterpartyId"?: text, "as"?: "customer"|"provider", "effect"?: object, "price"?: yuan, "settlement"?: "on-acceptance"|"on-completion"|"scheduled", "dueAt"?: time, "deadline"?: time, "note"?: text}',
  },
  {
    name: 'service.start',
    feature: 'service-orders-v1',
    description:
      'Start an accepted order: begin contract construction, escrow goods for transport, or occupy teacher and venue time for a class.',
    payload: '{"orderId": text}',
  },
  {
    name: 'service.complete',
    feature: 'service-orders-v1',
    description:
      'Fulfil an order by producing the real owning-context fact: repair durability, complete construction and title to the customer, deliver goods, or finish teaching.',
    payload: '{"orderId": text}',
  },
  {
    name: 'service.confirm',
    feature: 'service-orders-v1',
    description: 'As the customer, confirm a fulfilled service order.',
    payload: '{"orderId": text}',
  },
  {
    name: 'service.dispute',
    feature: 'service-orders-v1',
    description:
      'Mark a service order disputed; disputes are then heard by cases over its agreements-v1 agreement.',
    payload: '{"orderId": text}',
  },
  {
    name: 'service.use',
    feature: 'service-orders-v1',
    description: 'Record one use of an asset covered by your active, unexpired use right.',
    payload: '{"grantId"?: text, "asset"?: {"kind": text, "id": text}}',
  },
  {
    name: 'service.read',
    feature: 'service-orders-v1',
    description: 'Read service offers, your orders, use rights, shipments and class occupancies.',
    payload: '{"orderId"?: text}',
  },
];
