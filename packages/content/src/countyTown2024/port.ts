/**
 * The county slice's port v3 terms (`outside-port-v3`): every good the slice trades has a bounded,
 * mean-reverting reference path, a two-sided markup, a unit weight, a port distance and a daily
 * depth. The slice is one county seat about 35 km from the prefecture's freight terminal.
 *
 * Data only. The pricing function, path and depth decision live in `@aivilization/economy`.
 */
import type { OutsidePortV3Terms, PortGoodTerms } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_GOOD_SPECS } from './catalog';

export const COUNTY_PORT_DISTANCE_KM = 35;
/** Yuan per kilogram-kilometre; a county haul is about 1.5 yuan per tonne-km once loaded. */
export const COUNTY_FREIGHT_PER_KG_KM = 0.0012;
export const COUNTY_PORT_IMPORT_MARKUP = 0.12;
export const COUNTY_PORT_EXPORT_DISCOUNT = 0.12;

function portGood(spec: (typeof COUNTY_GOOD_SPECS)[number]): PortGoodTerms {
  return {
    commodity: spec.name,
    unitWeightKg: spec.unitWeightKg,
    path: {
      referencePrice: spec.referencePrice,
      meanReversion: 0.15,
      volatility: 0.02,
      min: Math.max(0.01, spec.referencePrice * 0.5),
      max: spec.referencePrice * 2,
    },
    importMarkup: COUNTY_PORT_IMPORT_MARKUP,
    exportDiscount: COUNTY_PORT_EXPORT_DISCOUNT,
    dailyImportDepth: spec.dailyImportDepth,
    dailyExportDepth: spec.dailyExportDepth,
  };
}

/** The port's terms for the county slice; the same seed gives the same path every run. */
export const COUNTY_PORT: OutsidePortV3Terms = deepFreeze({
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: COUNTY_PORT_DISTANCE_KM,
  freightPerKgKm: COUNTY_FREIGHT_PER_KG_KM,
  goods: COUNTY_GOOD_SPECS.map(portGood),
});

/** Port terms for one good; throws `unknown-county-good` when the slice does not trade it. */
export function countyPortGood(commodity: string): PortGoodTerms {
  const good = COUNTY_PORT.goods.find((candidate) => candidate.commodity === commodity);
  if (good === undefined) throw new Error(`unknown-county-good:${commodity}`);
  return good;
}
