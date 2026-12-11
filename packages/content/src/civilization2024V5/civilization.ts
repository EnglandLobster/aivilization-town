/**
 * The `civilization-2024-v5` skeleton (W5 Wave 0, RFC W5 §9): the civilization id, its clock, the
 * federation terms each member embeds, and the civilization definition over member definitions.
 *
 * The three member definitions are block Ⅱ's (`towns/**`, derived from `county-town-2024-v3`); in
 * Wave 0 this module composes whatever members it is given, so the founding checks (CF1–CF6) can run
 * against test towns before the real ones exist. Data and composition only.
 */
import {
  CIVILIZATION_DEFINITION_VERSION,
  CIVILIZATION_FEDERATION_VERSION,
  townDefinitionDigest,
  type CivFederationTerms,
  type CivilizationDefinition,
  type TownDefinition,
} from '@aivilization/world';
import { CIV_V5_TOWNS, civV5Prefix, namespacedId, type CivV5TownId } from './namespace';
import { CIV_V5_ROUTES, civV5RoutesOf } from './routes';

export const CIVILIZATION_2024_V5_ID = 'civilization-2024-v5' as const;
export const CIV_V5_EPOCH_MS = 3_600_000;
export const CIV_V5_DAY_MS = 86_400_000;
export const CIV_V5_STARTS_AT = 0;

/** The `civ.trade.federation` clause a member town embeds. */
export function civV5FederationTerms(townId: CivV5TownId): CivFederationTerms {
  const prefix = civV5Prefix(townId);
  return {
    version: CIVILIZATION_FEDERATION_VERSION,
    civilizationId: CIVILIZATION_2024_V5_ID,
    townId,
    namespacePrefix: prefix,
    epochMs: CIV_V5_EPOCH_MS,
    dayLengthMs: CIV_V5_DAY_MS,
    startsAt: CIV_V5_STARTS_AT,
    passengerStationId: namespacedId(prefix, 'passenger-station'),
    freightStationId: namespacedId(prefix, 'freight-station'),
    routes: civV5RoutesOf(townId),
  };
}

/** The civilization definition over the given member definitions, keyed by town id. */
export function civilization2024V5Definition(
  members: Readonly<Record<CivV5TownId, TownDefinition>>,
): CivilizationDefinition {
  return {
    version: CIVILIZATION_DEFINITION_VERSION,
    id: CIVILIZATION_2024_V5_ID,
    epochMs: CIV_V5_EPOCH_MS,
    dayLengthMs: CIV_V5_DAY_MS,
    startsAt: CIV_V5_STARTS_AT,
    towns: CIV_V5_TOWNS.map((town) => ({
      townId: town.townId,
      namespacePrefix: town.namespacePrefix,
      definitionId: members[town.townId].id,
      definitionDigest: townDefinitionDigest(members[town.townId]),
    })),
    routes: CIV_V5_ROUTES,
  };
}
