import type { FeatureOperation } from './featureCommandTool';

export const DEMAND_CALL_FEATURE_OPERATION_KEYS = {
  'demand.publish': 'demand-calls-v1',
  'demand.offer': 'demand-calls-v1',
  'demand.accept': 'demand-calls-v1',
  'demand.decline': 'demand-calls-v1',
  'demand.withdraw': 'demand-calls-v1',
  'demand.cancel': 'demand-calls-v1',
  'demand.list': 'demand-calls-v1',
} as const;
export type DemandCallFeatureOperation = keyof typeof DEMAND_CALL_FEATURE_OPERATION_KEYS;

export const DEMAND_CALL_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'demand.publish',
    feature: 'demand-calls-v1',
    description:
      'Publish a structured, non-addressed demand call by use requirement, quantity, place, deadline and budget (as yourself, or with asEnterpriseId / asPublic for an authorized firm or the town institution). Only objectively able or related residents are notified at their next wake.',
    payload:
      '{"requirement": Requirement, "quantity": number, "deadline": time, "locationId"?: text, "budget": {"maxTotalCents"?: integer, "maxUnitCents"?: integer}, "acceptance"?: {"kind": "attribute-check", "note"?: text}, "note"?: text, "asEnterpriseId"?: text, "asPublic"?: true}',
  },
  {
    name: 'demand.offer',
    feature: 'demand-calls-v1',
    description:
      'Submit a supplier offer to an open demand call: quantity, unit price, delivery time and the promised goods definition/profile (checked against the use requirement).',
    payload:
      '{"demandCallId": text, "quantity": number, "unitPriceCents": integer, "deliverBy": time, "commitment": {"kind": "goods", "definitionId": text, "coordinates"?: object}, "asEnterpriseId"?: text}',
  },
  {
    name: 'demand.accept',
    feature: 'demand-calls-v1',
    description:
      'As the demand publisher, accept a supplier offer: checks the batch profile against the requirement, fills the call (partial fills allowed) and creates an ordinary agreements-v1 agreement with delivery and payment obligations.',
    payload: '{"offerId": text}',
  },
  {
    name: 'demand.decline',
    feature: 'demand-calls-v1',
    description: 'As the demand publisher, decline an open supplier offer.',
    payload: '{"offerId": text}',
  },
  {
    name: 'demand.withdraw',
    feature: 'demand-calls-v1',
    description: 'As the supplier, withdraw your open offer.',
    payload: '{"offerId": text}',
  },
  {
    name: 'demand.cancel',
    feature: 'demand-calls-v1',
    description: 'As the demand publisher, cancel an open demand call.',
    payload: '{"demandCallId": text}',
  },
  {
    name: 'demand.list',
    feature: 'demand-calls-v1',
    description:
      'Read demand calls and their offers, in publication order (not ranked), with the one-sentence brief line.',
    payload: '{"demandCallId"?: text, "all"?: boolean}',
  },
];
