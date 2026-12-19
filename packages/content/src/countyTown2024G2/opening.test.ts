import { describe, expect, test } from 'vitest';
import { applyCountyV2Founding, countyTownV2Opening } from '../countyTown2024V2';
import { countyG2Opening, countyTownG2DefinitionFor } from './definition';
import { G2_BUILD_LABOR_PER_SQM_CENTS } from './valueLevel';

const DEFAULT_SEED = 'county-town-2024-v2';

function workingAge(opening: ReturnType<typeof countyG2Opening>) {
  const owners = new Set(opening.enterprises.map((enterprise) => enterprise.ownerId));
  const adults = opening.residents.filter((resident) => resident.lifeStage === 'adult');
  const employed = adults.filter((resident) => resident.job !== null || owners.has(resident.id));
  return {
    adults,
    employed,
    unemployed: adults.filter((resident) => !employed.includes(resident)),
  };
}

describe('county-g2 opening tune', () => {
  for (const size of [150, 300] as const) {
    test(`${size}-resident opening gives most adults work, leaves some without, and keeps books coherent`, () => {
      const opening = countyG2Opening(size, DEFAULT_SEED);
      const { adults, employed, unemployed } = workingAge(opening);

      // Most working-age adults have work or an own account; some are still looking for work.
      expect(employed.length / adults.length).toBeGreaterThan(2 / 3);
      expect(employed.length).toBeLessThan(adults.length);
      expect(unemployed.length).toBeGreaterThan(0);

      // Every private opening hand is on the firm's roster, holds its job and stands at its place.
      const residents = new Map(opening.residents.map((resident) => [resident.id, resident]));
      const contracts = new Map(
        opening.employmentContracts.map((contract) => [contract.employeeId, contract]),
      );
      for (const enterprise of opening.enterprises) {
        for (const employeeId of enterprise.employeeIds) {
          const resident = residents.get(employeeId)!;
          const contract = contracts.get(employeeId)!;
          expect(contract?.employerId).toBe(enterprise.id);
          expect(contract?.employerKind).toBe('private');
          expect(resident.job).toBe(contract?.occupationName);
          expect(resident.employerId).toBe(enterprise.id);
          expect(resident.locationId).toBe(resident.residenceLocationId);
        }
        expect(enterprise.cash).toBeGreaterThan(0);
        // Opening cash covers the first month's rent and a week of its opening payroll.
        const weeklyWages = opening.employmentContracts
          .filter((contract) => contract.employerId === enterprise.id)
          .reduce((sum, contract) => sum + contract.dailyWage * 5, 0);
        expect(enterprise.cash, enterprise.id).toBeGreaterThanOrEqual(
          enterprise.monthlyRent + weeklyWages,
        );
      }

      // The founding transcript applies through the ordinary enterprise aggregate unchanged.
      const founded = applyCountyV2Founding(opening);
      expect(founded.enterprises.size).toBe(opening.enterprises.length);
      expect(founded.privateEmployeeCount).toBe(
        opening.enterprises.reduce((sum, enterprise) => sum + enterprise.employeeIds.length, 0),
      );

      // Household deposits: calibrated to three county-town tiers (owners 15k–35k, homeowner
      // workers 3k–9k, tenants / job-seekers 0.6k–2.5k), with real gap and no 40k-median greenhouse.
      const balances = opening.residents.map((resident) => resident.balance).sort((a, b) => a - b);
      const median = balances[Math.floor(balances.length / 2)]!;
      const p90 = balances[Math.floor(balances.length * 0.9)]!;
      expect(median).toBeGreaterThanOrEqual(200_000);
      expect(median).toBeLessThanOrEqual(1_000_000);
      expect(p90).toBeGreaterThan(median * 2);
      expect(balances[balances.length - 1]!).toBeLessThanOrEqual(3_500_000);
      expect(balances[0]!).toBeLessThan(100_000);

      // Opening balance sheet matches the people and firms it describes.
      const householdCash = opening.residents.reduce((sum, resident) => sum + resident.balance, 0);
      const enterpriseCash = opening.enterprises.reduce(
        (sum, enterprise) => sum + enterprise.cash,
        0,
      );
      expect(
        opening.openingBalanceSheet.accounts.find((account) => account.sector === 'household')
          ?.cash,
      ).toBe(householdCash);
      expect(
        opening.openingBalanceSheet.accounts.find((account) => account.sector === 'enterprise')
          ?.cash,
      ).toBe(enterpriseCash);

      // Unemployed working-age adults carry realistic starter cash (600–2,500 yuan), not 8,000+ buffers.
      expect(
        unemployed.every((resident) => resident.balance >= 60_000 && resident.balance <= 250_000),
      ).toBe(true);
      if (size === 150) {
        const rate = unemployed.length / adults.length;
        expect(rate).toBeGreaterThanOrEqual(0.1);
        expect(rate).toBeLessThanOrEqual(0.15);
      }

      // Water-works opens staffed with the conserved `supply-water` production line.
      const waterWorks = opening.enterprises.find((enterprise) => enterprise.id === 'water-works');
      expect(waterWorks?.productionRecipeId).toBe('supply-water');
      expect(waterWorks?.employeeIds.length).toBeGreaterThanOrEqual(1);
      expect(waterWorks?.inventory['柴油']).toBeGreaterThan(0);

      // Real tenancies exist for ~30–35% of working-age adults, at 300–600 yuan/month.
      const definition = countyTownG2DefinitionFor(size, DEFAULT_SEED);
      const tenancies = definition.gen2?.tenure?.tenancies ?? [];
      expect(tenancies.length).toBeGreaterThan(0);
      for (const tenancy of tenancies) {
        expect(tenancy.landlordId).not.toBe(tenancy.tenantId);
        expect(tenancy.monthlyRent).toBeGreaterThanOrEqual(30_000);
        expect(tenancy.monthlyRent).toBeLessThanOrEqual(60_000);
        expect(
          definition.gen2?.tenure?.titles.find((title) => title.parcelId === tenancy.parcelId)
            ?.holderId,
        ).toBe(tenancy.landlordId);
      }
    });
  }

  for (const [size, seed] of [
    [40, 's0'],
    [150, DEFAULT_SEED],
    [300, DEFAULT_SEED],
  ] as const) {
    test(`${size}-resident opening homes are packed near capacity and fit every resident`, () => {
      const definition = countyTownG2DefinitionFor(size, seed);
      const opening = countyG2Opening(size, seed);
      expect(definition.spatial.layout).toBe('explicit-areas');
      if (definition.spatial.layout !== 'explicit-areas') return;
      const capacities = new Map(
        definition.spatial.places
          .filter((place) => place.type === '住宅')
          .map((place) => [place.locationId, place.capacity ?? 0]),
      );
      const occupancy = new Map<string, number>();
      for (const resident of opening.residents)
        occupancy.set(
          resident.residenceLocationId,
          (occupancy.get(resident.residenceLocationId) ?? 0) + 1,
        );
      expect(occupancy.size).toBe(capacities.size);
      let total = 0;
      let beds = 0;
      for (const [home, capacity] of capacities) {
        const used = occupancy.get(home) ?? 0;
        expect(used, home).toBeGreaterThan(0);
        expect(used, home).toBeLessThanOrEqual(capacity);
        // A spare bed or two per home: a lodger fits, a new household has to look for land.
        expect(capacity - used, home).toBeGreaterThanOrEqual(1);
        total += used;
        beds += capacity;
      }
      expect(total).toBe(opening.residents.length);
      expect(total / beds).toBeGreaterThan(0.8);
      for (const household of opening.households) {
        expect(occupancy.get(household.residenceLocationId), household.householdId).toBeDefined();
      }
    });
  }

  test('building material baskets match a rural self-built house value mix and total cost', () => {
    const definition = countyTownG2DefinitionFor(150, DEFAULT_SEED);
    const priceByGood = new Map(
      definition.w1!.port.goods.map((good) => [good.commodity, good.path.referencePrice] as const),
    );
    for (const spec of definition.w2!.builtStock.specs) {
      const perSqm =
        Object.entries(spec.materialCosts).reduce(
          (sum, [good, quantity]) => sum + quantity * (priceByGood.get(good) ?? 0),
          0,
        ) + G2_BUILD_LABOR_PER_SQM_CENTS;
      expect(spec.materialCosts['钢材'], spec.specId).toBeGreaterThan(0);
      expect(Object.keys(spec.materialCosts).length, spec.specId).toBeGreaterThanOrEqual(5);
      expect(perSqm / 100, spec.specId).toBeGreaterThanOrEqual(1_000);
      expect(perSqm / 100, spec.specId).toBeLessThanOrEqual(1_250);
    }
    const oldBrick = definition.w2!.builtStock.specs.find((spec) => spec.specId === 'old-brick')!;
    expect(oldBrick.materialCosts['砖']!).toBeLessThan(1);
  });

  test('a local household gets a home plot at a small allocation fee; commercial and industrial land stay market-priced', () => {
    const definition = countyTownG2DefinitionFor(150, DEFAULT_SEED);
    const permits = definition.w3?.permits;
    const landGrant = definition.w3?.landGrant;
    expect(permits?.defaultFloorAreaSqm).toBeGreaterThan(40);
    expect(permits?.defaultFloorAreaSqm).toBeLessThan(200);
    const homesteads = (landGrant?.parcels ?? []).filter(
      (parcel) => parcel.method === 'homestead-allocation',
    );
    const market = (landGrant?.parcels ?? []).filter(
      (parcel) => parcel.use === 'commercial' || parcel.use === 'industrial',
    );
    expect(homesteads.length).toBeGreaterThan(0);
    expect(market.length).toBeGreaterThan(0);
    expect(homesteads.every((parcel) => parcel.use === 'residential')).toBe(true);
    const homesteadFee = Math.max(...homesteads.map((parcel) => parcel.floorPrice));
    const cheapestMarket = Math.min(...market.map((parcel) => parcel.floorPrice));
    expect(homesteadFee * 20).toBeLessThanOrEqual(cheapestMarket);
    expect(permits?.defaultFloorAreaSqm).toBeLessThanOrEqual(homesteads[0]!.areaSqm);
  });

  test('opening is deterministic per seed and varies with the seed', () => {
    expect(countyG2Opening(150, DEFAULT_SEED)).toEqual(countyG2Opening(150, DEFAULT_SEED));
    expect(countyG2Opening(150, 'another-seed')).not.toEqual(countyG2Opening(150, DEFAULT_SEED));
  });

  test('the 40-resident fishbowl and the generation-1 county openings keep their own shape', () => {
    const fishbowl = countyG2Opening(40, 's0');
    const { adults, employed, unemployed } = workingAge(fishbowl);
    expect(employed.length / adults.length).toBeGreaterThan(2 / 3);
    expect(unemployed.length).toBeGreaterThan(0);

    // Generation-1 openings still use their own staffing rule (no g2 tune applied).
    const v2 = countyTownV2Opening(150, DEFAULT_SEED);
    const v2PrivateEmployees = v2.enterprises.reduce(
      (sum, enterprise) => sum + enterprise.employeeIds.length,
      0,
    );
    expect(v2PrivateEmployees).not.toBe(
      countyG2Opening(150, DEFAULT_SEED).enterprises.reduce(
        (sum, enterprise) => sum + enterprise.employeeIds.length,
        0,
      ),
    );
  });
});
