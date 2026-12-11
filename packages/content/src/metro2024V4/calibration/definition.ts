/**
 * Block Ⅱ's assembled `metro-town-2024-v4` derivation (RFC W4 §9, D14): the skeleton for one
 * (N, seed) plus block Ⅱ's W3 adaptation and its `w4.metro` clauses only (tax, tiered services,
 * branches, district offices) and the opening sector, all generated from data for that size.
 *
 * W4.F published the canonical definition (`../definition.ts`, every block's clauses mounted); this
 * derivation stays for the tests that exercise block Ⅱ alone (no banks, no brain tiers). It keeps
 * the canonical id, so it is a test definition, never a town profile.
 */
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { metroV4W3Clause } from '../clauses/w3Adapt';
import { metroTownV4SkeletonFor, metroV4MetroTerms } from '../definition';
import { METRO_V4_DEFAULT_SEED } from '../opening';
import type { MetroV4Size } from '../scale';
import { metroV4OpeningSector } from './openingSector';

export { metroV4MetroTerms } from '../definition';

/** The metro definition with block Ⅱ's clauses only, for one (N, seed). */
export function metroTownV4BlockIIDefinitionFor(
  n: MetroV4Size,
  seed: string = METRO_V4_DEFAULT_SEED,
): TownDefinition {
  const skeleton = metroTownV4SkeletonFor(n, seed);
  const sector = metroV4OpeningSector(n, seed);
  const metro = metroV4MetroTerms(sector);
  return deepFreeze({
    ...skeleton,
    w3: metroV4W3Clause(n, sector, metro.tax!.openingAnnualRevenue),
    w4: { metro },
  } satisfies TownDefinition);
}
