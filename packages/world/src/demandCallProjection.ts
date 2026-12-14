/**
 * Optional demand-call projection slice (Industry S4): committed calls, offers and publication
 * notices. Absent on towns that never committed a demand-call fact, so their snapshots and bytes
 * stay unchanged.
 */
import type { DemandCallState } from '@aivilization/commerce';
import type { WorldProjection } from './projection';
import type { DemandCallNotice } from './demandCallEvents';

export type DemandCallProjectionState = DemandCallState & {
  readonly notices: Readonly<Record<string, DemandCallNotice>>;
};

export const emptyDemandCallProjectionState = (): DemandCallProjectionState => ({
  calls: {},
  offers: {},
  notices: {},
});

export function readDemandCallProjection(
  projection: WorldProjection,
): DemandCallProjectionState | undefined {
  return projection.demandCalls;
}

export function demandCallStateOf(projection: WorldProjection): DemandCallProjectionState {
  return readDemandCallProjection(projection) ?? emptyDemandCallProjectionState();
}

export function writeDemandCallProjection(
  projection: WorldProjection,
  state: DemandCallProjectionState,
): WorldProjection {
  return { ...projection, demandCalls: state };
}
