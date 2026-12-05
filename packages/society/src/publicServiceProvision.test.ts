import { expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import {
  PUBLIC_SERVICES_POLICY,
  createPublicServicesState,
  decidePublicCare,
  type PublicServiceProvisionTerms,
  type PublicServicesTerms,
} from './index';
import {
  PUBLIC_SERVICE_PROVISION_VERSION,
  assertPublicServiceProvisionForTown,
  assertPublicServiceProvisionTerms,
  createPublicServiceProvisionState,
  postForOccupation,
  postForService,
  publicServiceProvisionPolicy,
  staffedCareWindowAt,
  staffedTuitionMicros,
} from './publicServiceProvision';
import { initialOccupationNames } from './occupation-catalog';

const provision: PublicServiceProvisionTerms = {
  posts: [
    {
      service: 'education',
      placeKind: 'education',
      occupations: ['Principal', 'Teacher'],
      perStaff: 10,
    },
    {
      service: 'healthcare',
      placeKind: 'healthcare',
      occupations: ['Doctor', 'Hospital Director', 'Nurse'],
      perStaff: 4,
    },
  ],
  treasuryBackstop: false,
};
const terms: PublicServicesTerms = {
  wagesPerHour: Object.fromEntries(initialOccupationNames(V0_OCCUPATIONS).map((n) => [n, 30])),
  care: { feePerHour: 20, publicShare: 0.5, capacityPerHour: 10 },
};
const village = {
  occupations: ['Fisher', 'Ferryman'].map((name, i) => ({
    name,
    jobTier: 1,
    minResidentialTier: 1,
    educationFloor: 0,
    eligibilityShare: 1,
    baseWage: 30 + i,
    wageRegime: 'static' as const,
    source: 'test village',
  })),
};

test('A-T1: the post catalog is exact, one post per service, and unique to the town catalog', () => {
  expect(() => assertPublicServiceProvisionTerms(provision)).not.toThrow();
  expect(() => assertPublicServiceProvisionForTown(provision, V0_OCCUPATIONS)).not.toThrow();
  const bad: PublicServiceProvisionTerms[] = [
    // missing service
    { ...provision, posts: [provision.posts[0]!] },
    // duplicate service
    { ...provision, posts: [provision.posts[0]!, provision.posts[0]!] },
    // per staff out of bounds or fractional
    { ...provision, posts: [{ ...provision.posts[0]!, perStaff: 0 }, provision.posts[1]!] },
    { ...provision, posts: [{ ...provision.posts[0]!, perStaff: 10_001 }, provision.posts[1]!] },
    { ...provision, posts: [{ ...provision.posts[0]!, perStaff: 1.5 }, provision.posts[1]!] },
    // occupations not sorted
    {
      ...provision,
      posts: [
        { ...provision.posts[0]!, occupations: ['Teacher', 'Principal'] },
        provision.posts[1]!,
      ],
    },
    // empty occupations
    { ...provision, posts: [{ ...provision.posts[0]!, occupations: [] }, provision.posts[1]!] },
    // extra key
    {
      ...provision,
      posts: [{ ...provision.posts[0]!, extra: true }, provision.posts[1]!],
    } as never,
    // treasury backstop not boolean
    { ...provision, treasuryBackstop: 'no' } as never,
  ];
  for (const candidate of bad)
    expect(() => assertPublicServiceProvisionTerms(candidate)).toThrow(
      'invalid-public-service-provision',
    );
  // Unknown occupation
  expect(() =>
    assertPublicServiceProvisionForTown(
      {
        ...provision,
        posts: [{ ...provision.posts[0]!, occupations: ['Janitor'] }, provision.posts[1]!],
      },
      V0_OCCUPATIONS,
    ),
  ).toThrow('invalid-public-service-provision');
  // One occupation in two posts
  expect(() =>
    assertPublicServiceProvisionForTown(
      {
        ...provision,
        posts: [
          provision.posts[0]!,
          {
            ...provision.posts[1]!,
            occupations: ['Doctor', 'Hospital Director', 'Nurse', 'Teacher'],
          },
        ],
      },
      V0_OCCUPATIONS,
    ),
  ).toThrow('invalid-public-service-provision');
});

test('A-T2: without a provision the public services state and care quote are byte-for-byte as before', () => {
  const state = createPublicServicesState({
    at: 0,
    terms: {
      wagesPerHour: { Fisher: 5, Ferryman: 6 },
      care: { feePerHour: 5, publicShare: 0, capacityPerHour: 1 },
    },
    occupations: village,
  });
  expect(JSON.stringify(state)).toBe(
    JSON.stringify({
      policy: {
        version: 'public-services-v1',
        maxWagePerHour: 500,
        maxCareFeePerHour: 200,
        maxCareCapacityPerHour: 10_000,
        careWindowMs: 3_600_000,
        accounts: { tuition: 'education', care: 'healthcare', infrastructure: 'infrastructure' },
      },
      foundedAt: 0,
      current: {
        revision: 1,
        terms: {
          wagesPerHour: { Fisher: 5, Ferryman: 6 },
          care: { feePerHour: 5, publicShare: 0, capacityPerHour: 1 },
        },
        changedAt: 0,
        source: { kind: 'founding' },
      },
      careWindow: { startsAt: 0, admitted: 0 },
      spending: {},
      wages: { paid: 0, lapsed: 0 },
    }),
  );
  expect('provision' in state).toBe(false);
  const decision = decidePublicCare({
    state,
    at: 10,
    durationSeconds: 3600,
    healthcareMicros: 1e6,
    treasuryMicros: 0,
    patientMicros: 100e6,
  });
  if (!decision.accepted) throw Error(decision.reason);
  expect('provider' in decision.quote).toBe(false);
  expect('staffedWindow' in decision.quote).toBe(false);
  expect(state.policy).toEqual(PUBLIC_SERVICES_POLICY);
});

test('provision policy and state: versioned, frozen shape and per-service counters start at zero', () => {
  const policy = publicServiceProvisionPolicy(provision);
  expect(policy.version).toBe(PUBLIC_SERVICE_PROVISION_VERSION);
  const state = createPublicServiceProvisionState(policy, 0);
  expect(state).toMatchObject({
    careWindow: { startsAt: 0, staffedAdmitted: 0 },
    revenue: { education: 0, healthcare: 0 },
    served: {
      education: { staffed: 0, external: 0 },
      healthcare: { staffed: 0, external: 0 },
    },
  });
  expect(postForService(policy, 'healthcare').perStaff).toBe(4);
  expect(postForOccupation(policy, 'Teacher')?.service).toBe('education');
  expect(postForOccupation(policy, 'Cleaner')).toBeUndefined();
  const services = createPublicServicesState({
    at: 0,
    terms,
    occupations: V0_OCCUPATIONS,
    provision,
  });
  expect(services.provision?.policy.version).toBe(PUBLIC_SERVICE_PROVISION_VERSION);
  expect(staffedCareWindowAt(services, 1_000)).toEqual({ startsAt: 0, staffedAdmitted: 0 });
  expect(staffedTuitionMicros({ tuitionMicros: 25_000_000, compulsory: true })).toBe(0);
  expect(staffedTuitionMicros({ tuitionMicros: 25_000_000, compulsory: false })).toBe(25_000_000);
});
