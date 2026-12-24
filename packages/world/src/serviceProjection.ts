/** The rights to use a place that were let. Absent until the first one. */
import type { ServiceUseRightGrant } from '@aivilization/services';
import type { WorldProjection } from './projection';

export type ServiceProjectionState = {
  readonly useRights: Readonly<Record<string, ServiceUseRightGrant>>;
};

type WorldProjectionWithServices = WorldProjection & {
  readonly services?: ServiceProjectionState;
};

const NOTHING_LET: ServiceProjectionState = { useRights: {} };

export const serviceStateOf = (projection: WorldProjection): ServiceProjectionState =>
  (projection as WorldProjectionWithServices).services ?? NOTHING_LET;

export const writeServiceProjection = (
  projection: WorldProjection,
  services: ServiceProjectionState,
): WorldProjection => ({ ...projection, services }) as WorldProjectionWithServices;
