/**
 * `county-town-2024-v2` port v3 terms: every v2 good is traded at the prefecture freight terminal,
 * 35 km from the county gate, with a mean-reverting reference path, a two-sided markup, a unit
 * weight and a daily depth. Depth is set so no chain can be pumped against the port and every
 * process input has a source; the calibration reads the same terms.
 */
import type { OutsidePortV3Terms, PortGoodTerms } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_GOOD_SPECS, type CountyV2GoodSpec } from './catalog';

export const COUNTY_V2_PORT_DISTANCE_KM = 35;
/** Yuan per kilogram-kilometre; a county haul is about 1.5 yuan per tonne-km once loaded. */
export const COUNTY_V2_FREIGHT_PER_KG_KM = 0.0012;
export const COUNTY_V2_PORT_IMPORT_MARKUP = 0.12;
export const COUNTY_V2_PORT_EXPORT_DISCOUNT = 0.12;

function portGood(spec: CountyV2GoodSpec): PortGoodTerms {
  return {
    commodity: spec.name,
    unitWeightKg: Math.max(0.001, spec.unitWeightKg),
    path: {
      referencePrice: spec.referencePrice,
      meanReversion: 0.15,
      volatility: 0.02,
      min: Math.max(0.01, spec.referencePrice * 0.5),
      max: spec.referencePrice * 2,
    },
    importMarkup: COUNTY_V2_PORT_IMPORT_MARKUP,
    exportDiscount: COUNTY_V2_PORT_EXPORT_DISCOUNT,
    dailyImportDepth: spec.dailyImportDepth,
    dailyExportDepth: spec.dailyExportDepth,
  };
}

export const COUNTY_V2_PORT: OutsidePortV3Terms = deepFreeze({
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: COUNTY_V2_PORT_DISTANCE_KM,
  freightPerKgKm: COUNTY_V2_FREIGHT_PER_KG_KM,
  goods: COUNTY_V2_GOOD_SPECS.map(portGood),
});

export function countyV2PortGood(commodity: string): PortGoodTerms {
  const good = COUNTY_V2_PORT.goods.find((candidate) => candidate.commodity === commodity);
  if (good === undefined) throw new Error(`unknown-county-v2-good:${commodity}`);
  return good;
}
