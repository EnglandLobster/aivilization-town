import { describe, expect, test } from 'vitest';
import { assertDistrictAdministrationTerms, type DistrictOfficeTerms } from './contracts';
import {
  decideDistrictAct,
  decideDistrictAppropriation,
  openDistrictOffice,
  withBudget,
} from './office';

const terms: DistrictOfficeTerms = {
  officeId: 'office-cbd',
  componentId: 'institution-cbd',
  districtId: 'district-cbd',
  acts: ['bus-stop', 'service-fee'],
  seats: 2,
  openingHolderIds: ['r-1', 'r-2'],
};

describe('district-administration-v1 office', () => {
  test('terms: opening holders within the seats', () => {
    const base = { version: 'district-administration-v1' as const, offices: [terms] };
    expect(() => assertDistrictAdministrationTerms(base)).not.toThrow();
    expect(() =>
      assertDistrictAdministrationTerms({
        ...base,
        offices: [{ ...terms, openingHolderIds: ['a', 'b', 'c'] }],
      }),
    ).toThrow('holders');
  });

  test('founding keeps only holders who live in the district, up to the seats', () => {
    const office = openDistrictOffice({
      terms: { ...terms, seats: 1 },
      holderIds: ['r-2', 'r-3', 'r-2'],
      residesInDistrict: (id) => id !== 'r-3',
    });
    expect(office).toMatchObject({
      holderIds: ['r-2'],
      budgetBalance: 0,
      districtId: 'district-cbd',
    });
  });

  test('acts: a holder, a granted act, a subject inside the district, never a tax', () => {
    const office = withBudget(
      openDistrictOffice({ terms, holderIds: ['r-1'], residesInDistrict: () => true }),
      1_000,
    );
    const base = {
      office,
      terms,
      actorId: 'r-1',
      act: 'bus-stop',
      subjectDistrictId: 'district-cbd',
      actorResidesInDistrict: true,
    };
    expect(decideDistrictAct(base)).toEqual({
      accepted: true,
      value: { act: 'bus-stop', cost: 0 },
    });
    expect(decideDistrictAct({ ...base, cost: 999.999 })).toMatchObject({ accepted: true });
    expect(decideDistrictAct({ ...base, cost: 1_000.01 })).toMatchObject({
      reason: 'district:budget-exhausted',
    });
    expect(decideDistrictAct({ ...base, act: 'set-tax' })).toMatchObject({
      reason: 'district:no-tax-power',
    });
    expect(decideDistrictAct({ ...base, act: 'demolish' })).toMatchObject({
      reason: 'district:unknown-act',
    });
    expect(decideDistrictAct({ ...base, act: 'plot-permit' })).toMatchObject({
      reason: 'district:act-not-granted',
    });
    expect(decideDistrictAct({ ...base, actorId: 'r-9' })).toMatchObject({
      reason: 'district:not-an-office-holder',
    });
    expect(decideDistrictAct({ ...base, actorResidesInDistrict: false })).toMatchObject({
      reason: 'district:not-an-office-holder',
    });
    expect(decideDistrictAct({ ...base, subjectDistrictId: 'district-west' })).toMatchObject({
      reason: 'district:out-of-scope',
    });
    expect(decideDistrictAct({ ...base, subjectDistrictId: undefined })).toMatchObject({
      reason: 'district:out-of-scope',
    });
  });

  test('appropriation: one twelfth of the enacted budget, never above the treasury', () => {
    const office = openDistrictOffice({ terms, holderIds: [], residesInDistrict: () => true });
    expect(
      decideDistrictAppropriation({
        office,
        annualBudget: 48_000,
        treasury: 1e6,
        alreadyAppropriated: false,
      }),
    ).toEqual({ accepted: true, value: { amount: 4_000 } });
    expect(
      decideDistrictAppropriation({
        office,
        annualBudget: 48_000,
        treasury: 1_500.555,
        alreadyAppropriated: false,
      }),
    ).toEqual({ accepted: true, value: { amount: 1_500.55 } });
    expect(
      decideDistrictAppropriation({
        office,
        annualBudget: 48_000,
        treasury: 0,
        alreadyAppropriated: false,
      }),
    ).toMatchObject({ reason: 'district:budget-exhausted' });
    expect(
      decideDistrictAppropriation({
        office,
        annualBudget: 48_000,
        treasury: 1e6,
        alreadyAppropriated: true,
      }),
    ).toMatchObject({ reason: 'district:already-appropriated' });
  });
});
