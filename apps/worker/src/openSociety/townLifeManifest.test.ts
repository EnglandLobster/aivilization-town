import { expect, test } from 'vitest';
import { assertOpenAgentPolicy, type OpenAgentPolicy } from '@aivilization/agent-runtime';
import { digest } from './journal';
import { createOpenSocietyManifest } from './manifest';
import {
  TOWN_V2_BODY,
  TOWN_V2_FEATURES,
  TOWN_V2_LIFE,
  createTownManifest,
  townV2LifeFeatures,
} from './runProfile';
import { initialOpenSocietyState } from './state';
import { TOWN_LIFE_TERMS } from './townLifeTerms';

/**
 * Stage 2 Wave 0 guards. With every new switch off, a town manifest, its world policies and its
 * initial state stay byte-identical to d9895612; each switch names its exact missing dependency;
 * the `TOWN_V2_LIFE` umbrella lands the six policies only when it is explicitly given, and is not
 * part of `TOWN_V2_FEATURES` or any profile.
 */
const BASELINE = {
  townV1Manifest: '0559428a409a8770645973cae254f806bbfd0452235617b09c15ade385df0e01',
  townV1WorldPolicies: 'a4bf84ed7e2112e747e9d35cfcdb4ab82852d89a64f88f34f156e56abc51efef',
  townV2Manifest: '721496037e9bca14a4acfadf151a2db29c8990d95ba38e0d956c08003de11a59',
  townV2WorldPolicies: 'faf01f3c1a2b1163da4b0b9bec516dde630ff40b1cd9f91af71e6f80080d3831',
  townV2BodyManifest: '0d71720745dd1cd354af55549c8739978e7c15c2b36375e1ce8b10616733e123',
  townV2BodyWorldPolicies: 'faf01f3c1a2b1163da4b0b9bec516dde630ff40b1cd9f91af71e6f80080d3831',
} as const;

const STAGE2_POLICY_KEYS = [
  'nearby',
  'mood',
  'cityLedgers',
  'attestedReviews',
  'follow',
  'household',
] as const;
const STAGE2_STATE_KEYS = [
  ...STAGE2_POLICY_KEYS,
  'presenceIndex',
  'reviews',
  'followEdges',
  'households',
] as const;
const STAGE2_RESIDENT_KEYS = ['presence'] as const;

test('every stage 2 switch off keeps manifests, world policies and state byte-identical', () => {
  const townV1 = createTownManifest({ profile: 'town-v1' });
  const townV2 = createTownManifest({ profile: 'town-v2' });
  const townV2Body = createTownManifest({ profile: 'town-v2', ...TOWN_V2_BODY });

  expect({
    townV1Manifest: digest(townV1),
    townV1WorldPolicies: digest(townV1.worldPolicies),
    townV2Manifest: digest(townV2),
    townV2WorldPolicies: digest(townV2.worldPolicies),
    townV2BodyManifest: digest(townV2Body),
    townV2BodyWorldPolicies: digest(townV2Body.worldPolicies),
  }).toEqual(BASELINE);

  for (const manifest of [townV1, townV2, townV2Body]) {
    for (const key of STAGE2_POLICY_KEYS) expect(manifest.policy).not.toHaveProperty(key);
    const state = initialOpenSocietyState(manifest);
    for (const key of STAGE2_STATE_KEYS) expect(state).not.toHaveProperty(key);
    for (const resident of Object.values(state.residents))
      for (const key of STAGE2_RESIDENT_KEYS) expect(resident).not.toHaveProperty(key);
  }
});

test('each stage 2 hard dependency refuses with its exact error code', () => {
  expect(() => createOpenSocietyManifest({ nearby: true })).toThrow('nearby-requires-interrupts');
  expect(() => createOpenSocietyManifest({ mood: true })).toThrow('mood-requires-interrupts');
  expect(() => createOpenSocietyManifest({ attestedReviews: true })).toThrow(
    'attested-reviews-requires-public-registries-and-market-street',
  );
  expect(() =>
    createOpenSocietyManifest({ publicRegistries: true, attestedReviews: true }),
  ).toThrow('attested-reviews-requires-public-registries-and-market-street');
  expect(() => createOpenSocietyManifest({ cityLedgers: true })).toThrow(
    'city-ledgers-requires-public-registries-and-attested-reviews',
  );
  expect(() => createOpenSocietyManifest({ publicRegistries: true, cityLedgers: true })).toThrow(
    'city-ledgers-requires-public-registries-and-attested-reviews',
  );
  expect(() => createOpenSocietyManifest({ follow: true })).toThrow(
    'follow-requires-public-registries',
  );
  // household has no hard dependency: the succession step only triggers under vitality.
  expect(() => createOpenSocietyManifest({ household: true })).not.toThrow();
});

test('TOWN_V2_LIFE plus TOWN_V2_BODY lands exactly the six policies and their slices', () => {
  const baseline = createTownManifest({ profile: 'town-v2' });
  const town = createTownManifest({ profile: 'town-v2', ...townV2LifeFeatures() });

  expect(town.policy.nearby).toEqual(TOWN_LIFE_TERMS.nearby);
  expect(town.policy.mood).toEqual(TOWN_LIFE_TERMS.mood);
  expect(town.policy.cityLedgers).toEqual(TOWN_LIFE_TERMS.cityLedgers);
  expect(town.policy.attestedReviews).toEqual(TOWN_LIFE_TERMS.attestedReviews);
  expect(town.policy.follow).toEqual(TOWN_LIFE_TERMS.follow);
  expect(town.policy.household).toEqual(TOWN_LIFE_TERMS.household);
  expect(() => assertOpenAgentPolicy(town.policy)).not.toThrow();
  // The umbrella changes only the agent policy: no world policy is added or changed.
  expect(digest(town.worldPolicies)).toBe(digest(baseline.worldPolicies));

  const state = initialOpenSocietyState(town);
  expect(state.nearby).toEqual(TOWN_LIFE_TERMS.nearby);
  // T1 fills the stay records from the initial places and derives the index from them.
  for (const resident of town.residents)
    expect(state.residents[resident.id]!.presence).toEqual({
      locationId: town.initialWorld.agents[resident.id]!.locationId,
      arrivedAt: town.initialWorld.clock.now,
    });
  expect(state.presenceIndex?.version).toBe('resident-nearby-v1');
  expect(Object.keys(state.presenceIndex?.byLocation ?? {}).length).toBeGreaterThan(0);
  expect(state.inPerson).toEqual({ version: 'resident-in-person-v1', statements: {} });
  expect(state.mood).toEqual(TOWN_LIFE_TERMS.mood);
  expect(state.cityLedgers).toEqual(TOWN_LIFE_TERMS.cityLedgers);
  expect(state.attestedReviews).toEqual(TOWN_LIFE_TERMS.attestedReviews);
  expect(state.reviews).toEqual({
    version: 'attested-reviews-v1',
    reviews: {},
    replies: {},
  });
  expect(state.follow).toEqual(TOWN_LIFE_TERMS.follow);
  expect(state.followEdges).toEqual({
    version: 'resident-follow-v1',
    followers: {},
    cursors: {},
  });
  expect(state.household).toEqual(TOWN_LIFE_TERMS.household);
  expect(state.households).toEqual({
    version: 'household-registry-v1',
    partnerships: {},
    proposals: {},
    kin: {},
    agreements: {},
  });

  // Neither the umbrella nor any of its six switches is part of the town-v2 feature bundle.
  for (const key of STAGE2_POLICY_KEYS) expect(TOWN_V2_LIFE).toHaveProperty(key, true);
  for (const key of STAGE2_POLICY_KEYS) expect(TOWN_V2_FEATURES).not.toHaveProperty(key);
  expect(TOWN_V2_FEATURES).not.toHaveProperty('cityLedgers');
  expect(baseline.policy).not.toHaveProperty('nearby');
});

test('assertOpenAgentPolicy fails closed on a malformed stage 2 policy', () => {
  const town = createTownManifest({ profile: 'town-v2', ...townV2LifeFeatures() });
  const malformed = {
    ...town.policy,
    nearby: { ...TOWN_LIFE_TERMS.nearby, maxPeople: 0 },
  } as OpenAgentPolicy;
  expect(() => assertOpenAgentPolicy(malformed)).toThrow('invalid-open-agent-policy');
  const { interrupts, ...withoutInterrupts } = town.policy;
  void interrupts;
  expect(() => assertOpenAgentPolicy(withoutInterrupts)).toThrow('invalid-open-agent-policy');
});
