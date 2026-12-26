import { describe, expect, test } from 'vitest';
import { countyTownG2DefinitionFor } from './definition';
import { countyFishbowlOpening } from './fishbowl';
import { FISHBOWL_RENT_FLOOR, FISHBOWL_RENT_SHARE, fishbowlFirmMonths } from './rentCalibration';

describe('opening-tenure-v1 (g2 fishbowl)', () => {
  const definition = countyTownG2DefinitionFor(40, 's0');
  const { opening } = countyFishbowlOpening('s0');

  test('every home is titled once; a tenancy is its landlord’s title and its arrears two months', () => {
    const tenure = definition.gen2!.tenure!;
    expect(tenure.titles).toHaveLength(opening.households.length);
    expect(new Set(tenure.titles.map((t) => t.parcelId)).size).toBe(opening.households.length);
    const tenancy = tenure.tenancies.find((one) => one.arrearsObligationId !== undefined);
    const arrears = definition.gen2!.circumstances!.obligations.find(
      (o) => o.contractId === tenancy!.arrearsObligationId,
    )!;
    expect(arrears.kind).toBe('rent-arrears');
    expect([arrears.debtorId, arrears.creditorId]).toEqual([
      tenancy!.tenantId,
      tenancy!.landlordId,
    ]);
    expect(2 * tenancy!.monthlyRent).toBe(arrears.principal);
    expect(tenure.titles.find((t) => t.parcelId === tenancy!.parcelId)?.holderId).toBe(
      tenancy!.landlordId,
    );
  });

  test('land rent is paid out of an ordinary month’s trade, the opening cash only a buffer', () => {
    const leases = definition.w1!.land.leases;
    expect(leases.every((lease) => lease.use === 'production' && lease.lessorId === 'public')).toBe(
      true,
    );
    for (const month of fishbowlFirmMonths(definition, opening, definition.gen2?.passersBy)) {
      expect(month.rent, month.firmId).toBeGreaterThanOrEqual(FISHBOWL_RENT_FLOOR);
      if (month.rent > FISHBOWL_RENT_FLOOR)
        expect(month.rent, month.firmId).toBeLessThanOrEqual(
          month.grossMargin * FISHBOWL_RENT_SHARE,
        );
      // The opening cash carries a year of rent; the floor (a firm the town's own demand cannot
      // carry) two years.
      expect(month.cash, month.firmId).toBeGreaterThanOrEqual(
        (month.rent === FISHBOWL_RENT_FLOOR ? 24 : 12) * month.rent,
      );
    }
  });
});
