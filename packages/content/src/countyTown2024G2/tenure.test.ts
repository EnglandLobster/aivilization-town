import { describe, expect, test } from 'vitest';
import { countyTownG2DefinitionFor } from './definition';
import { countyFishbowlOpening } from './fishbowl';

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
});
