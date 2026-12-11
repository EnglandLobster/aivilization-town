/**
 * Block Ⅱ's assembled `metro-town-2024-v4` definition (RFC W4 §9, D14): the Wave 0 skeleton for one
 * (N, seed) plus block Ⅱ's W3 adaptation and its `w4.metro` clauses (tax, tiered services, branches,
 * district offices) and the opening sector, all generated from data for that size.
 *
 * The skeleton (`metroTownV4DefinitionFor`) stays unchanged so the Wave 0 seam (the metro profile
 * founds with every W3/W4 key off) holds until W4.F; W4.F mounts these clauses in the canonical
 * definition next to block Ⅰ's and Ⅲ's and pins the slice's digest. Until then this assembly is
 * what block Ⅱ's tests found, audit and replay. The id is the skeleton's own, so the W4.F mount is
 * byte-for-byte this object when the other blocks' clauses are absent.
 */
import type { TownDefinition, W4MetroTerms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { metroV4BranchesClause } from '../clauses/branches';
import { metroV4DistrictAdminClause } from '../clauses/districtAdmin';
import { metroV4FiscalClause } from '../clauses/fiscal';
import { METRO_V4_SERVICES_CLAUSE } from '../clauses/services';
import { metroV4W3Clause } from '../clauses/w3Adapt';
import { metroTownV4DefinitionFor } from '../definition';
import { METRO_V4_DEFAULT_SEED } from '../opening';
import type { MetroV4Size } from '../scale';
import { metroV4OpeningSector, type MetroV4OpeningSector } from './openingSector';

/** Block Ⅱ's `w4.metro` part for one opening sector. */
export function metroV4MetroTerms(sector: MetroV4OpeningSector): W4MetroTerms {
  return {
    ...metroV4FiscalClause(sector),
    ...METRO_V4_SERVICES_CLAUSE,
    ...metroV4BranchesClause(sector),
    ...metroV4DistrictAdminClause(sector),
    openingSector: { version: 'metro-opening-sector-v1', enterprises: sector.enterprises },
  };
}

/** The metro definition with block Ⅱ's clauses for one (N, seed). */
export function metroTownV4BlockIIDefinitionFor(
  n: MetroV4Size,
  seed: string = METRO_V4_DEFAULT_SEED,
): TownDefinition {
  const skeleton = metroTownV4DefinitionFor(n, seed);
  const sector = metroV4OpeningSector(n, seed);
  const metro = metroV4MetroTerms(sector);
  return deepFreeze({
    ...skeleton,
    w3: metroV4W3Clause(n, sector, metro.tax!.openingAnnualRevenue),
    w4: { ...(skeleton.w4 ?? {}), metro },
  } satisfies TownDefinition);
}
