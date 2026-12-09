/**
 * The observer's own sector vocabulary for one party id.
 *
 * This is the only place the read side decides "is this id a household, an enterprise or
 * neither". It never asks the write side to classify; it reads the committed projection the ACL
 * has already replayed, and an explicit enterprise record wins over an id prefix because
 * enterprise ids may legally be `resident-*` strings.
 */
import type { ObservationParty, ObservationSector } from '@aivilization/observability';
import type { OpenSocietyState } from '../../types';

export function sectorOfId(state: OpenSocietyState, id: string | undefined): ObservationSector {
  if (id === undefined) return 'unknown';
  if (state.world.enterprises[id] !== undefined || id.startsWith('enterprise-'))
    return 'enterprise';
  if (state.world.agents[id] !== undefined || id.startsWith('resident-')) return 'household';
  return 'unknown';
}

export function partyOf(state: OpenSocietyState, id: string | undefined): ObservationParty {
  const sector = sectorOfId(state, id);
  return { sector, ...(id === undefined ? {} : { id }) };
}
