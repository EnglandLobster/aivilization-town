/**
 * Shelf life in simulation milliseconds for every v2 good that spoils. A good without an entry
 * keeps indefinitely. Data only.
 */
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_CATALOG_GOOD_SPECS } from './catalog';

const DAY_MS = 86_400_000;

export const COUNTY_CATALOG_SHELF_LIFE_MS: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(
    COUNTY_CATALOG_GOOD_SPECS.filter((spec) => spec.shelfLifeDays !== undefined).map((spec) => [
      spec.name,
      spec.shelfLifeDays! * DAY_MS,
    ]),
  ),
);
