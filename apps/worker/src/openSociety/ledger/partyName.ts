import {
  BUILDERS_FUND,
  BUILDERS_OUTSIDE,
  BUILDERS_PARTY,
  HOUSEHOLDS_OUTSIDE,
  parseEnterprisePartyId,
  TOWN_PARTY,
} from '@aivilization/world';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import type { LedgerParty } from './ledger';

/** Somebody one deals with, by the name and the ID one can call them by. */
export function partyNameOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  id: string,
): string {
  const firmId = parseEnterprisePartyId(id);
  if (firmId !== undefined) {
    const firm = state.world.enterprises[firmId];
    return firm === undefined ? id : `${firm.name}（${id}）`;
  }
  if (id === TOWN_PARTY || id === 'public') return '镇公共账户';
  if (id === 'social-insurance' || id === 'social-insurance:town') return '社保账户';
  if (id === BUILDERS_PARTY) return '开发商';
  const display = residentIdentity(state, manifest, id)?.displayName;
  return display === undefined || display === id ? id : `${display}（${id}）`;
}

const OUTSIDE: Readonly<Record<string, string>> = {
  [HOUSEHOLDS_OUTSIDE]: '镇上的普通住户',
  [BUILDERS_OUTSIDE]: '盖楼的开发商',
  [`public-service:${BUILDERS_FUND}`]: '盖楼的开发商',
};

/** The other side of a payment in the books. */
export function ledgerPartyName(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  party: LedgerParty,
): string {
  switch (party.kind) {
    case 'resident':
      return partyNameOf(state, manifest, party.id);
    case 'enterprise':
      return partyNameOf(state, manifest, `enterprise:${party.id}`);
    case 'public':
      return party.id === 'social-insurance' ? '社保账户' : '镇公共账户';
    case 'service':
      return OUTSIDE[party.id] ?? '镇上的公共服务';
    case 'other':
      return OUTSIDE[party.id] ?? '镇外';
  }
}
