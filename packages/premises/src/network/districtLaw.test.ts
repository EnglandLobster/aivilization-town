import { describe, expect, test } from 'vitest';
import {
  assertDistrictUtilityLawTerms,
  decideNetworkExpansion,
  rationDistrictSupply,
  utilityNetworkLawFromDistricts,
  type DistrictUtilityLawTerms,
} from './districtLaw';
import type { UtilityNetworkTerms } from '../utilityNetwork';

const law: DistrictUtilityLawTerms = {
  version: 'utility-network-v1',
  tariffs: [
    { carrier: 'power', meteredUnitPrice: 0.75, flatMonthlyPrice: 180, outsideUnitPrice: 1.6 },
  ],
  depreciationPerDay: 0.0002,
  maintenanceRestore: 50,
  periodDays: 30,
  rationing: 'proportional',
  demandPerConnectionPerDay: 12,
  networks: [
    {
      districtId: 'd1',
      carrier: 'power',
      capacityPerDay: 100,
      lossBps: 1_000,
      expansion: {
        capacityAdded: 50,
        materials: [{ commodity: 'steel', quantity: 2 }],
        laborHours: 10,
        contractPrice: 600,
      },
    },
  ],
};

describe('district network law (base debt utility-network-law-not-defined)', () => {
  test('the law completes the W2a ledger law and refuses an unpriced carrier or unknown district', () => {
    expect(() => assertDistrictUtilityLawTerms(law, ['d1'])).not.toThrow();
    expect(() => assertDistrictUtilityLawTerms(law, ['d2'])).toThrow('unknown-district:d1');
    expect(() => assertDistrictUtilityLawTerms({ ...law, tariffs: [] })).toThrow(
      'unpriced-carrier',
    );
    const terms: UtilityNetworkTerms = {
      version: 'utility-network-v1',
      carriers: [{ commodity: 'power', storable: false, lossRate: 0.03 }],
      assets: [],
      connections: [
        {
          connectionId: 'c1',
          accountId: 'h1',
          carrier: 'power',
          mode: 'flat-rate',
          monthlyPrice: 180,
        },
      ],
      meters: [],
      rationing: [],
    };
    expect(utilityNetworkLawFromDistricts(terms, law).tariffs).toHaveLength(1);
    expect(() =>
      utilityNetworkLawFromDistricts(
        { ...terms, connections: [{ ...terms.connections[0]!, monthlyPrice: 160 }] },
        law,
      ),
    ).toThrow('price-differs');
  });

  test('a shortage is allocated by the published proportional rule after the network loss', () => {
    const demands = ['a', 'b', 'c'].map((id) => ({
      connectionId: id,
      requested: 40,
      priorityKey: 'household',
    }));
    const result = rationDistrictSupply({ law, capacityPerDay: 100, lossBps: 1_000, demands });
    expect(result.deliverable).toBe(90);
    expect(result.allocated).toBe(90);
    expect(result.unmet).toBe(30);
    const ample = rationDistrictSupply({ law, capacityPerDay: 1_000, lossBps: 1_000, demands });
    expect(ample.unmet).toBe(0);
  });

  test('an expansion consumes the contractor’s materials and raises capacity by exactly its step', () => {
    const network = law.networks[0]!;
    expect(
      decideNetworkExpansion({
        network,
        capacityBefore: 100,
        contractorStock: { steel: 1 },
        payerBalance: 1_000,
      }),
    ).toEqual({ accepted: false, reason: 'network-expansion:material-short:steel' });
    expect(
      decideNetworkExpansion({
        network,
        capacityBefore: 100,
        contractorStock: { steel: 2 },
        payerBalance: 10,
      }),
    ).toEqual({ accepted: false, reason: 'network-expansion:payer-short' });
    expect(
      decideNetworkExpansion({
        network,
        capacityBefore: 100,
        contractorStock: { steel: 2 },
        payerBalance: 1_000,
      }),
    ).toMatchObject({ accepted: true, capacityAfter: 150, contractPrice: 600 });
  });
});
