/**
 * Optional service-order projection slice. Absent on towns that never committed a service fact,
 * so generation-1 and non-service towns keep their snapshot bytes unchanged.
 */
import type {
  ServiceOffer,
  ServiceOrder,
  ServiceOccupancyRecord,
  ServiceUseRecord,
  ServiceUseRightGrant,
} from '@aivilization/services';
import type { ServiceShipment } from './serviceEvents';
import type { WorldProjection } from './projection';

export type ServiceProjectionState = {
  readonly offers: Readonly<Record<string, ServiceOffer>>;
  readonly orders: Readonly<Record<string, ServiceOrder>>;
  readonly useRights: Readonly<Record<string, ServiceUseRightGrant>>;
  readonly uses: Readonly<Record<string, ServiceUseRecord>>;
  readonly occupancies: Readonly<Record<string, ServiceOccupancyRecord>>;
  readonly shipments: Readonly<Record<string, ServiceShipment>>;
};

type WorldProjectionWithServices = WorldProjection & {
  readonly services?: ServiceProjectionState;
};

export const emptyServiceProjectionState = (): ServiceProjectionState => ({
  offers: {},
  orders: {},
  useRights: {},
  uses: {},
  occupancies: {},
  shipments: {},
});

export function readServiceProjection(
  projection: WorldProjection,
): ServiceProjectionState | undefined {
  return (projection as WorldProjectionWithServices).services;
}

export function serviceStateOf(projection: WorldProjection): ServiceProjectionState {
  return readServiceProjection(projection) ?? emptyServiceProjectionState();
}

export function writeServiceProjection(
  projection: WorldProjection,
  state: ServiceProjectionState,
): WorldProjection {
  return { ...projection, services: state } as WorldProjectionWithServices;
}
