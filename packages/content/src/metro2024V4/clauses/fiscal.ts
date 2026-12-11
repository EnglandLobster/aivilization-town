/**
 * Block Ⅱ's `metro-town-2024-v4` clause: tax collection (property-holding at 1.2% × 70% of the
 * latest committed price, non-residential only, assessed monthly; RFC W4 §9).
 *
 * Owned by block Ⅱ. `METRO_V4_FISCAL` stays `undefined` while the Wave 0 skeleton seam pins the
 * metro profile with every W4 key off (`w4Seams.test.ts`); the filled clause is
 * `metroV4FiscalClause`, which `calibration/definition.ts` mounts and W4.F wires into the canonical
 * definition when it publishes the slice. Filling it is a new definition digest.
 */
import type { W4MetroTerms } from '@aivilization/world';
import type { MetroV4OpeningSector } from '../calibration/openingSector';
import { METRO_V4_PROPERTY_HOLDING } from '../calibration/parameters';

export const METRO_V4_FISCAL: Pick<W4MetroTerms, 'tax'> | undefined = undefined;

/**
 * The opening annual property-holding yield of a register, to the cent: each non-exempt holding's
 * registered value × assessed share × annual rate. FS1 compares the ledger's opening calibration
 * with this tax-base reading.
 */
export function metroV4OpeningPropertyYield(
  sector: Pick<MetroV4OpeningSector, 'register'>,
): number {
  const { assessedShareBps, annualRateBps, residentialExempt } = METRO_V4_PROPERTY_HOLDING;
  let cents = 0;
  for (const holding of sector.register) {
    if (holding.residential && residentialExempt) continue;
    cents += Math.round((Math.round(holding.value * 100) * assessedShareBps * annualRateBps) / 1e8);
  }
  return cents / 100;
}

/** The filled tax clause for one opening sector. */
export function metroV4FiscalClause(sector: MetroV4OpeningSector): Pick<W4MetroTerms, 'tax'> {
  const { assessedShareBps, annualRateBps, residentialExempt, dueDays } = METRO_V4_PROPERTY_HOLDING;
  return {
    tax: {
      version: 'tax-collection-v1',
      assessedBases: ['property-holding'],
      // Wages and sector sales already have per-transaction collectors (income and trade tax).
      collectedBases: ['wages', 'sector-sales'],
      dueDays,
      openingAnnualRevenue: metroV4OpeningPropertyYield(sector),
      propertyHolding: { assessedShareBps, annualRateBps, residentialExempt },
      openingRegister: sector.register,
      periodDays: 30,
      basePeriod: '2024-01',
    },
  };
}
