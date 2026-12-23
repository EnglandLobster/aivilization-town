import {
  PUBLIC_HOUSING_GRANT,
  PUBLIC_LOGISTICS_GRANT,
  PUBLIC_RELIEF_GRANT,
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
