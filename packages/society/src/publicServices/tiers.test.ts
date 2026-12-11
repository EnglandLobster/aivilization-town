import { describe, expect, test } from 'vitest';
import { assertTieredPublicServicesTerms, type TieredPublicServicesTerms } from './contracts';
import {
  consumablesAvailable,
  decideDepartureOperatingCost,
  decideSchoolEnrollment,
  decideServiceAdmission,
  decideServiceDischarge,
  decideServiceReferral,
  dueSchoolCompletions,
  facilitySeats,
  serviceTier,
  staffOnShift,
  tiersAtPlaceType,
} from './tiers';

const DAY = 86_400_000;
const terms: TieredPublicServicesTerms = {
  version: 'tiered-public-services-v1',
  tiers: [
    {
      tierId: 'clinic',
      line: 'care',
      level: 1,
      placeTypes: ['clinic-type'],
      staffOccupations: ['doctor', 'nurse'],
      consumables: { medicine: 1 },
      feePerService: 30,
      seats: 2,
    },
    {
      tierId: 'hospital',
      line: 'care',
      level: 2,
      placeTypes: ['hospital-type'],
      staffOccupations: ['doctor'],
      consumables: { medicine: 3 },
      feePerService: 300,
      referralFromTierId: 'clinic',
      healthRestore: 40,
    },
    {
      tierId: 'primary',
      line: 'schooling',
      level: 1,
      placeTypes: ['primary-type'],
      staffOccupations: ['teacher'],
      consumables: {},
      feePerService: 0,
      programDays: 10,
    },
    {
      tierId: 'middle',
      line: 'schooling',
      level: 2,
      placeTypes: ['middle-type'],
      staffOccupations: ['teacher'],
      consumables: {},
      feePerService: 100,
      completionOfTierId: 'primary',
      seats: 1,
    },
  ],
  emergencyHealthThreshold: 20,
  transitDepartureCost: 60,
};

const doctorAt = (placeId: string) => ({ staffId: 'doc', occupation: 'doctor', placeId });

describe('tiered-public-services-v1 decisions', () => {
  test('terms: seats, programme days and restore are checked by line', () => {
    expect(() => assertTieredPublicServicesTerms(terms)).not.toThrow();
    const tiers = terms.tiers;
    expect(() =>
      assertTieredPublicServicesTerms({ ...terms, tiers: [{ ...tiers[0]!, seats: 0 }] }),
    ).toThrow('seats');
    expect(() =>
      assertTieredPublicServicesTerms({ ...terms, tiers: [{ ...tiers[0]!, programDays: 5 }] }),
    ).toThrow('program');
    expect(() =>
      assertTieredPublicServicesTerms({ ...terms, tiers: [{ ...tiers[2]!, healthRestore: 5 }] }),
    ).toThrow('restore');
  });

  test('readings: tiers by place type, staff on shift, seats, consumables', () => {
    expect(tiersAtPlaceType(terms, 'clinic-type').map((tier) => tier.tierId)).toEqual(['clinic']);
    const clinic = serviceTier(terms, 'clinic')!;
    expect(staffOnShift(clinic, { staffId: 'n', occupation: 'nurse', placeId: 'c' }, 'c')).toBe(
      true,
    );
    expect(staffOnShift(clinic, { staffId: 'n', occupation: 'nurse', placeId: 'x' }, 'c')).toBe(
      false,
    );
    expect(staffOnShift(clinic, { staffId: 'n', occupation: null, placeId: 'c' }, 'c')).toBe(false);
    expect(facilitySeats(clinic, 99)).toBe(2);
    expect(facilitySeats(serviceTier(terms, 'hospital')!, 40.7)).toBe(40);
    expect(facilitySeats(serviceTier(terms, 'hospital')!, undefined)).toBe(0);
    expect(consumablesAvailable(clinic, { medicine: 1 })).toBe(true);
    expect(consumablesAvailable(clinic, { medicine: 0.5 })).toBe(false);
  });

  test('referral: staff of the issuing tier on shift, the patient present', () => {
    const base = {
      terms,
      referralId: 'ref',
      residentId: 'p',
      toTierId: 'hospital',
      placeId: 'c',
      placeType: 'clinic-type',
      staff: { staffId: 'n', occupation: 'nurse', placeId: 'c' },
      patientPlaceId: 'c',
      at: 5,
    };
    expect(decideServiceReferral(base)).toMatchObject({
      accepted: true,
      value: { fromTierId: 'clinic', toTierId: 'hospital', issuedBy: 'n' },
    });
    expect(decideServiceReferral({ ...base, toTierId: 'clinic' })).toMatchObject({
      reason: 'service:unknown-tier',
    });
    expect(decideServiceReferral({ ...base, toTierId: 'primary' })).toMatchObject({
      reason: 'service:unknown-tier',
    });
    expect(decideServiceReferral({ ...base, placeType: 'hospital-type' })).toMatchObject({
      reason: 'service:wrong-place',
    });
    expect(
      decideServiceReferral({ ...base, staff: { ...base.staff, placeId: 'x' } }),
    ).toMatchObject({
      reason: 'service:no-staff-on-shift',
    });
    expect(
      decideServiceReferral({ ...base, staff: { ...base.staff, occupation: 'cook' } }),
    ).toMatchObject({ reason: 'service:not-qualified-staff' });
    expect(decideServiceReferral({ ...base, patientPlaceId: 'home' })).toMatchObject({
      reason: 'service:patient-not-present',
    });
  });

  test('admission: referral or emergency, then seat, staff, consumables and the fee', () => {
    const referral = {
      referralId: 'ref',
      residentId: 'p',
      fromTierId: 'clinic',
      toTierId: 'hospital',
      issuedBy: 'n',
      placeId: 'c',
      issuedAt: 0,
    };
    const base = {
      terms,
      episodeId: 'ep',
      residentId: 'p',
      tierId: 'hospital',
      placeId: 'h',
      placeType: 'hospital-type',
      staff: doctorAt('h'),
      patientPlaceId: 'h',
      patientHealth: 60,
      patientCash: 500,
      referral,
      openEpisodesOfResident: 0,
      seatsTaken: 0,
      seats: 10,
      consumableStock: { medicine: 3 },
      at: 9,
    };
    expect(decideServiceAdmission(base)).toEqual({
      accepted: true,
      value: {
        episode: {
          version: 'tiered-public-services-v1',
          episodeId: 'ep',
          residentId: 'p',
          tierId: 'hospital',
          referralFactId: 'ref',
          admittedAt: 9,
        },
        fee: 300,
      },
    });
    expect(decideServiceAdmission({ ...base, referral: undefined })).toMatchObject({
      reason: 'service:no-referral',
    });
    expect(
      decideServiceAdmission({ ...base, referral: { ...referral, residentId: 'q' } }),
    ).toMatchObject({
      reason: 'service:no-referral',
    });
    expect(
      decideServiceAdmission({ ...base, referral: { ...referral, usedBy: 'old' } }),
    ).toMatchObject({
      reason: 'service:referral-used',
    });
    const emergency = decideServiceAdmission({ ...base, referral: undefined, patientHealth: 5 });
    expect(emergency).toMatchObject({ accepted: true, value: { episode: { emergency: true } } });
    expect(decideServiceAdmission({ ...base, tierId: 'primary' })).toMatchObject({
      reason: 'service:unknown-tier',
    });
    expect(decideServiceAdmission({ ...base, placeType: undefined })).toMatchObject({
      reason: 'service:wrong-place',
    });
    expect(decideServiceAdmission({ ...base, openEpisodesOfResident: 1 })).toMatchObject({
      reason: 'service:already-admitted',
    });
    expect(decideServiceAdmission({ ...base, patientPlaceId: 'x' })).toMatchObject({
      reason: 'service:patient-not-present',
    });
    expect(decideServiceAdmission({ ...base, seatsTaken: 10 })).toMatchObject({
      reason: 'service:no-seat',
    });
    expect(decideServiceAdmission({ ...base, staff: doctorAt('x') })).toMatchObject({
      reason: 'service:no-staff-on-shift',
    });
    expect(
      decideServiceAdmission({
        ...base,
        staff: { staffId: 'n', occupation: 'nurse', placeId: 'h' },
      }),
    ).toMatchObject({ reason: 'service:not-qualified-staff' });
    expect(decideServiceAdmission({ ...base, consumableStock: { medicine: 2 } })).toMatchObject({
      reason: 'service:no-consumables',
    });
    expect(decideServiceAdmission({ ...base, patientCash: 299.99 })).toMatchObject({
      reason: 'service:cannot-pay',
    });
    // The entry tier needs no referral.
    expect(
      decideServiceAdmission({
        ...base,
        tierId: 'clinic',
        placeType: 'clinic-type',
        referral: undefined,
        consumableStock: { medicine: 1 },
      }),
    ).toMatchObject({ accepted: true });
  });

  test('discharge: an open episode, staff of its tier on shift where it was admitted', () => {
    const episode = {
      version: 'tiered-public-services-v1' as const,
      episodeId: 'ep',
      residentId: 'p',
      tierId: 'hospital',
      admittedAt: 0,
    };
    const base = { terms, episode, episodePlaceId: 'h', staff: doctorAt('h') };
    expect(decideServiceDischarge(base)).toMatchObject({ accepted: true });
    expect(decideServiceDischarge({ ...base, episode: undefined })).toMatchObject({
      reason: 'service:not-admitted',
    });
    expect(
      decideServiceDischarge({ ...base, episode: { ...episode, dischargedAt: 3 } }),
    ).toMatchObject({
      reason: 'service:not-admitted',
    });
    expect(
      decideServiceDischarge({ ...base, episode: { ...episode, tierId: 'gone' } }),
    ).toMatchObject({
      reason: 'service:unknown-tier',
    });
    expect(decideServiceDischarge({ ...base, staff: doctorAt('x') })).toMatchObject({
      reason: 'service:no-staff-on-shift',
    });
    expect(
      decideServiceDischarge({
        ...base,
        staff: { staffId: 'c', occupation: 'cook', placeId: 'h' },
      }),
    ).toMatchObject({ reason: 'service:not-qualified-staff' });
  });

  test('schooling: entry level, prior completion, seats, fee and the term completion', () => {
    const base = {
      terms,
      enrollmentId: 'en',
      residentId: 'p',
      tierId: 'middle',
      placeType: 'middle-type',
      completedTierFacts: { primary: 'completion:old' },
      openEnrollmentsOfResident: [],
      seatsTaken: 0,
      seats: 1,
      cash: 100,
      at: 0,
    };
    expect(decideSchoolEnrollment(base)).toMatchObject({
      accepted: true,
      value: { enrollment: { priorCompletionFactId: 'completion:old' }, fee: 100 },
    });
    expect(decideSchoolEnrollment({ ...base, completedTierFacts: {} })).toMatchObject({
      reason: 'service:no-prior-completion',
    });
    expect(decideSchoolEnrollment({ ...base, seatsTaken: 1 })).toMatchObject({
      reason: 'service:no-seat',
    });
    expect(decideSchoolEnrollment({ ...base, cash: 99 })).toMatchObject({
      reason: 'service:cannot-pay',
    });
    expect(decideSchoolEnrollment({ ...base, tierId: 'clinic' })).toMatchObject({
      reason: 'service:unknown-tier',
    });
    expect(decideSchoolEnrollment({ ...base, placeType: 'primary-type' })).toMatchObject({
      reason: 'service:wrong-place',
    });
    expect(
      decideSchoolEnrollment({ ...base, completedTierFacts: { primary: 'c', middle: 'done' } }),
    ).toMatchObject({ reason: 'service:already-enrolled' });
    const open = {
      version: 'tiered-public-services-v1' as const,
      enrollmentId: 'e1',
      residentId: 'p',
      tierId: 'primary',
      enrolledAt: 0,
    };
    expect(
      decideSchoolEnrollment({
        ...base,
        tierId: 'primary',
        placeType: 'primary-type',
        completedTierFacts: {},
        openEnrollmentsOfResident: [open],
      }),
    ).toMatchObject({ reason: 'service:already-enrolled' });
    const second = { ...open, enrollmentId: 'e0', tierId: 'middle' };
    expect(dueSchoolCompletions(terms, [open, second], 9 * DAY)).toEqual([]);
    expect(dueSchoolCompletions(terms, [open, second], 10 * DAY)).toEqual([open]);
    expect(dueSchoolCompletions(terms, [{ ...open, completedAt: 1 }], 99 * DAY)).toEqual([]);
  });

  test('transit operating cost: charge, stop with the shortfall, or free', () => {
    expect(decideDepartureOperatingCost({ cost: 60, budgetBalance: 100 })).toEqual({
      kind: 'charge',
      amount: 60,
    });
    expect(decideDepartureOperatingCost({ cost: 60, budgetBalance: 59.5 })).toEqual({
      kind: 'stop',
      shortfall: 0.5,
    });
    expect(decideDepartureOperatingCost({ cost: undefined, budgetBalance: 0 })).toEqual({
      kind: 'free',
    });
  });
});
