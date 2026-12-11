/**
 * `metro-town-2024-v4`: the W4 five-district metro definition (W4 Wave 0 skeleton, RFC W4 §9 D14).
 *
 * One immutable definition per (N, seed); the canonical slice is N = 500 with the default seed and
 * its digest is pinned only at W4.F. The skeleton reuses the county v2 catalogue (goods, recipes,
 * occupations, institutions and feature terms: "复用 v3 目录"), lays out the five districts
 * (`spatial.ts`) and founds the seeded opening (`opening.ts`). It mounts `w3` and `w4` only when a
 * block clause is set, so in Wave 0 every W3 and W4 key is off and the metro founds as a plain
 * town. The county definitions are untouched, so their digests, manifests and tool tables do not
 * move.
 */
import type { TownDefinition, W4BankingTerms, W4MetroTerms, W4Terms } from '@aivilization/world';
import { countyTownV2DefinitionFor } from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';
import { METRO_V4_BANKING } from './clauses/banking';
import { METRO_V4_INSOLVENCY } from './clauses/insolvency';
import { METRO_V4_FISCAL } from './clauses/fiscal';
import { METRO_V4_SERVICES } from './clauses/services';
import { METRO_V4_BRANCHES } from './clauses/branches';
import { METRO_V4_DISTRICT_ADMIN } from './clauses/districtAdmin';
import { METRO_V4_W3 } from './clauses/w3Adapt';
import { METRO_V4_BRAIN } from './clauses/brainTiers';
import { METRO_V4_DEFAULT_SEED, metroV4DefinitionId, metroV4Opening } from './opening';
import type { MetroV4Size } from './scale';
import { metroV4Spatial } from './spatial';

const defined = <T extends object>(...parts: readonly (T | undefined)[]): T | undefined => {
  const present = parts.filter((part): part is T => part !== undefined);
  return present.length === 0 ? undefined : (Object.assign({}, ...present) as T);
};

/** The assembled W4 part, or `undefined` while every block clause is empty (Wave 0). */
export function metroV4W4Terms(): W4Terms | undefined {
  const banking = defined<W4BankingTerms>(METRO_V4_BANKING, METRO_V4_INSOLVENCY);
  const metro = defined<W4MetroTerms>(
    METRO_V4_FISCAL,
    METRO_V4_SERVICES,
    METRO_V4_BRANCHES,
    METRO_V4_DISTRICT_ADMIN,
  );
  const brain = METRO_V4_BRAIN;
  if (banking === undefined && metro === undefined && brain === undefined) return undefined;
  return {
    ...(banking === undefined ? {} : { banking }),
    ...(metro === undefined ? {} : { metro }),
    ...(brain === undefined ? {} : { brain }),
  };
}

/** The metro definition for one (N, seed). */
export function metroTownV4DefinitionFor(
  n: MetroV4Size,
  seed: string = METRO_V4_DEFAULT_SEED,
): TownDefinition {
  const opening = metroV4Opening(n, seed);
  // The county v2 catalogue: its goods, recipes, occupations, institutions and feature terms. Its
  // W1/W2 parts describe the county's own parcels, leases and firms, so the metro does not mount them.
  const { w1: _w1, w2: _w2, ...catalogue } = countyTownV2DefinitionFor(150);
  void _w1;
  void _w2;
  const w3 = METRO_V4_W3;
  const w4 = metroV4W4Terms();
  return deepFreeze({
    ...catalogue,
    id: metroV4DefinitionId(n, seed),
    spatial: metroV4Spatial(n),
    founding: {
      ...catalogue.founding,
      endowment: {
        ...catalogue.founding.endowment,
        treasury: Math.round(n * 9_000),
        bankReserves: Math.round(n * 2_400),
      },
      population: {
        kind: 'explicit',
        residents: opening.residents.map(({ districtId: _districtId, ...resident }) => {
          void _districtId;
          return resident;
        }),
        households: [],
      },
    },
    scale: { capacity: { districtMaxResidents: n, townMaxResidents: n } },
    ...(w3 === undefined ? {} : { w3 }),
    ...(w4 === undefined ? {} : { w4 }),
  } satisfies TownDefinition);
}
