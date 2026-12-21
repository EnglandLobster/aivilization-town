import { MONEY_UNIT } from '@aivilization/economy';
import {
  assertTownDefinition,
  industryCatalogFreezeMatches,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import type { OpenSocietyManifest } from './types';

/**
 * The definition a town runs on: the one its manifest records. Fails closed if absent.
 */
export function townDefinitionOf(
  manifest: Pick<OpenSocietyManifest, 'townDefinition'>,
): TownDefinition {
  if (manifest.townDefinition === undefined) throw new Error('town-definition-missing');
  return manifest.townDefinition;
}

/**
 * Resolves a town's definition on open and fails closed: a recorded definition must match the
 * `<id>@<digest>` its provenance records (`town-definition-digest-mismatch`) and be valid
 * (`invalid-town-definition:...`); a missing definition is refused (`town-definition-missing`).
 */
export function verifiedTownDefinition(
  manifest: Pick<OpenSocietyManifest, 'townDefinition' | 'provenance' | 'industryCatalog'>,
): TownDefinition {
  // money-cents-v1: a town founded before every amount was whole cents replays at the
  // `society-gen1` tag; reading its yuan as cents here would be silently wrong.
  if (manifest.provenance.money !== MONEY_UNIT) throw new Error('town-predates-money-cents-v1');
  const recorded = manifest.townDefinition;
  const reference = manifest.provenance.townDefinition;
  if (recorded === undefined) throw new Error('town-definition-missing');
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
