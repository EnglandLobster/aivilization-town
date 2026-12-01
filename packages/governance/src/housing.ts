import {
  PUBLIC_HOUSING_GRANT,
  PUBLIC_LOGISTICS_GRANT,
  PUBLIC_RELIEF_GRANT,
  PUBLIC_SERVICES_GRANT,
  PUBLIC_TRANSIT_GRANT,
  type PublicGovernanceState,
} from './model';
import { assertPublicGrant } from './validation';
/** A resident vote cannot expand the jurisdiction granted by the simulation. */
export function enablePublicHousingAuthority(state: PublicGovernanceState): PublicGovernanceState {
  if (state.grant.housing) throw Error('public-housing-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'set-housing' as const],
    housing: PUBLIC_HOUSING_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
/** resident-driven-provision-v1: the electorate may set public relief terms (`set-relief`). */
export function enablePublicReliefAuthority(state: PublicGovernanceState): PublicGovernanceState {
  if (state.grant.relief) throw Error('public-relief-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'set-relief' as const],
    relief: PUBLIC_RELIEF_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
/** town-transit-v1: the electorate may set the transit network's terms (`set-transit`). */
export function enablePublicTransitAuthority(state: PublicGovernanceState): PublicGovernanceState {
  if (state.grant.transit) throw Error('public-transit-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'set-transit' as const],
    transit: PUBLIC_TRANSIT_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
/** public-services-v1: the electorate may set public wages and the hospital's terms (`set-services`). */
export function enablePublicServicesAuthority(state: PublicGovernanceState): PublicGovernanceState {
  if (state.grant.services) throw Error('public-services-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'set-services' as const],
    services: PUBLIC_SERVICES_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
/** town-logistics-v1: the electorate may set the parcel network's terms (`set-logistics`). */
export function enablePublicLogisticsAuthority(
  state: PublicGovernanceState,
): PublicGovernanceState {
  if (state.grant.logistics) throw Error('public-logistics-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'set-logistics' as const],
    logistics: PUBLIC_LOGISTICS_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
