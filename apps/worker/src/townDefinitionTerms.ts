import type { OutsideTraderPolicy } from '@aivilization/economy';
import type { OpenLaborPolicy } from '@aivilization/society';
import type { InstitutionTerms, TownDefinition } from '@aivilization/world';

/**
 * Optional terms of a town definition, read where a town enables what they calibrate. A definition
 * without them cannot enable it: the refusal names the missing path
 * (`town-definition-lacks-terms:<part>.<entry>`), before anything is founded or resolved.
 */
export function lacksTerms(path: string): never {
  throw new Error(`town-definition-lacks-terms:${path}`);
}

/** The founding terms of one of the town's public institutions. */
export function requireInstitutionTerms<K extends keyof InstitutionTerms>(
  definition: Pick<TownDefinition, 'institutions'>,
  key: K,
): NonNullable<InstitutionTerms[K]> {
  return definition.institutions[key] ?? lacksTerms(`institutions.${key}`);
}

/** The outside trader's calibration (outside-market-trader-v1). */
export function requireOutsideTraderTerms(
  definition: Pick<TownDefinition, 'economy'>,
): OutsideTraderPolicy {
  return definition.economy.outsideTrader ?? lacksTerms('economy.outsideTrader');
}

/** Open labor's calibration (open-labor-v1). */
export function requireOpenLaborTerms(
  definition: Pick<TownDefinition, 'society'>,
): OpenLaborPolicy {
  return definition.society.openLabor ?? lacksTerms('society.openLabor');
}
