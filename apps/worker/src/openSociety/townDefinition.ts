import { MONEY_UNIT } from '@aivilization/economy';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  assertTownDefinition,
  industryCatalogFreezeMatches,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import type { OpenSocietyManifest } from './types';

/**
 * The definition a town runs on: the one its manifest records, else v0 (every town founded
 * without one). Assumes the manifest was verified on open (`verifiedTownDefinition`).
 */
export function townDefinitionOf(
  manifest: Pick<OpenSocietyManifest, 'townDefinition'>,
): TownDefinition {
  return manifest.townDefinition ?? COUNTY_TOWN_2024_G2_DEFINITION;
}

/**
 * Resolves a town's definition on open and fails closed: a recorded definition must match the
 * `<id>@<digest>` its provenance records (`town-definition-digest-mismatch`) and be valid
 * (`invalid-town-definition:...`); a provenance reference without a definition is refused
 * (`town-definition-missing`). A canonical continuation is a v0 town by construction and may not
 * record another (`canonical-policy-town-definition-unsupported`).
 */
export function verifiedTownDefinition(
  manifest: Pick<
    OpenSocietyManifest,
    'townDefinition' | 'provenance' | 'canonicalPolicyContinuation' | 'industryCatalog'
  >,
): TownDefinition {
  // money-cents-v1: a town founded before every amount was whole cents replays at the
  // `society-gen1` tag; reading its yuan as cents here would be silently wrong.
  if (manifest.provenance.money !== MONEY_UNIT) throw new Error('town-predates-money-cents-v1');
  const recorded = manifest.townDefinition;
  const reference = manifest.provenance.townDefinition;
  if (recorded === undefined) {
    if (reference !== undefined) throw new Error('town-definition-missing');
    return COUNTY_TOWN_2024_G2_DEFINITION;
  }
  if (manifest.canonicalPolicyContinuation)
    throw new Error('canonical-policy-town-definition-unsupported');
  let actual: string;
  try {
    actual = townDefinitionReference(recorded);
  } catch {
    throw new Error('town-definition-digest-mismatch');
  }
  if (reference !== actual) throw new Error('town-definition-digest-mismatch');
  assertTownDefinition(recorded);
  if (recorded.industry !== undefined) {
    if (manifest.industryCatalog === undefined) throw new Error('industry-catalog-freeze-missing');
    if (!industryCatalogFreezeMatches(recorded, manifest.industryCatalog))
      throw new Error('industry-catalog-freeze-mismatch');
  }
  return recorded;
}
