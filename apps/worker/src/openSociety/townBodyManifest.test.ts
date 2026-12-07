import { expect, test } from 'vitest';
import { digest } from './journal';
import { createOpenSocietyManifest } from './manifest';
import {
  TOWN_V2_BODY,
  TOWN_V2_BODY_TRANSIT,
  createTownManifest,
  townV2BodyFeatures,
} from './runProfile';
import { initialOpenSocietyState } from './state';
import { TOWN_BODY_TERMS } from './townBodyTerms';

/**
 * Stage 1 Wave 0 guards. With every new switch off, a town manifest keeps the same shape and no new
 * policy or resident key appears; each switch names its exact missing dependency. Wave 2 (catalog
 * v89 -> v90) changes only the generated town reference inside the manifest, so the three manifest
 * digests moved while every world-policy digest stayed byte-identical.
 */
const BASELINE = {
  townV1Manifest: '0559428a409a8770645973cae254f806bbfd0452235617b09c15ade385df0e01',
  townV1WorldPolicies: 'a4bf84ed7e2112e747e9d35cfcdb4ab82852d89a64f88f34f156e56abc51efef',
  townV2Manifest: '721496037e9bca14a4acfadf151a2db29c8990d95ba38e0d956c08003de11a59',
  townV2WorldPolicies: 'faf01f3c1a2b1163da4b0b9bec516dde630ff40b1cd9f91af71e6f80080d3831',
  townV2TwoDistrictsManifest: 'b9979cc8f6ebdbda3d7548011fd6f8bda6a9b8a3486f953e9638f39a8843fe0a',
  townV2TwoDistrictsWorldPolicies:
    'faaa1929eede4d95ddc0d9d72f4a1f157c60d0f1e2466b1f88e0717df8e7f862',
} as const;

const NEW_POLICY_KEYS = ['body', 'routines', 'interrupts', 'readableTime'] as const;
const NEW_RESIDENT_KEYS = ['body', 'routines', 'attention'] as const;

test('every stage 1 switch off keeps manifests, world policies and resident state byte-identical', () => {
  const townV1 = createTownManifest({ profile: 'town-v1' });
  const townV2 = createTownManifest({ profile: 'town-v2' });
  const twoDistricts = createTownManifest({ profile: 'town-v2', districts: 2 });

  expect({
    townV1Manifest: digest(townV1),
    townV1WorldPolicies: digest(townV1.worldPolicies),
    townV2Manifest: digest(townV2),
    townV2WorldPolicies: digest(townV2.worldPolicies),
    townV2TwoDistrictsManifest: digest(twoDistricts),
    townV2TwoDistrictsWorldPolicies: digest(twoDistricts.worldPolicies),
  }).toEqual(BASELINE);

  for (const manifest of [townV1, townV2, twoDistricts])
    for (const key of NEW_POLICY_KEYS) expect(manifest.policy).not.toHaveProperty(key);
  expect(townV2.policy).not.toHaveProperty('transitRideCancel');
  expect(twoDistricts.initialWorld.publicTransit).toBeDefined();
  expect(twoDistricts.initialWorld.publicTransit!.policy).not.toHaveProperty('rideCancellation');

  for (const manifest of [townV1, townV2]) {
    const state = initialOpenSocietyState(manifest);
    for (const key of NEW_POLICY_KEYS) expect(state).not.toHaveProperty(key);
    for (const resident of Object.values(state.residents))
      for (const key of NEW_RESIDENT_KEYS) expect(resident).not.toHaveProperty(key);
  }
});

test('each stage 1 switch refuses without its exact dependency', () => {
  expect(() => createOpenSocietyManifest({ body: true })).toThrow('body-requires-interrupts');
  expect(() => createOpenSocietyManifest({ interrupts: true })).toThrow(
    'interrupts-requires-message-pacing-and-wake-grid',
  );
  expect(() => createOpenSocietyManifest({ interrupts: true, messagePacing: true })).toThrow(
    'interrupts-requires-message-pacing-and-wake-grid',
  );
  expect(() => createOpenSocietyManifest({ routines: true })).toThrow('routines-requires-body');
  expect(() => createOpenSocietyManifest({ readableTime: true })).toThrow(
    'readable-time-requires-calendar',
  );
  expect(() => createOpenSocietyManifest({ transitRideCancel: true })).toThrow(
    'transit-ride-cancel-requires-transit',
  );
});

test('the body umbrella adds exactly the four stage 1 agent policies', () => {
  const baseline = createTownManifest({ profile: 'town-v2' });
  const town = createTownManifest({ profile: 'town-v2', ...TOWN_V2_BODY });

  expect(town.policy.body).toEqual(TOWN_BODY_TERMS.body);
  expect(town.policy.routines).toEqual(TOWN_BODY_TERMS.routines);
  expect(town.policy.interrupts).toEqual(TOWN_BODY_TERMS.interrupts);
  expect(town.policy.readableTime).toEqual(TOWN_BODY_TERMS.readableTime);
  expect(new Set(Object.keys(town.policy))).toEqual(
    new Set([...Object.keys(baseline.policy), ...NEW_POLICY_KEYS]),
  );
  expect(town.policy).not.toHaveProperty('transitRideCancel');
  expect(town.initialWorld.publicTransit).toBeUndefined();

  const state = initialOpenSocietyState(town);
  expect(state.body).toEqual(TOWN_BODY_TERMS.body);
  expect(state.routines).toEqual(TOWN_BODY_TERMS.routines);
  expect(state.interrupts).toEqual(TOWN_BODY_TERMS.interrupts);
  expect(state.readableTime).toEqual(TOWN_BODY_TERMS.readableTime);
  for (const resident of Object.values(state.residents))
    for (const key of NEW_RESIDENT_KEYS) expect(resident).not.toHaveProperty(key);
});

test('a stage 1 switch accepts its version string or a full policy object', () => {
  const base = { interrupts: true as const, messagePacing: true, wakeGrid: true };
  const byVersion = createOpenSocietyManifest({ ...base, body: 'resident-body-v1' });
  expect(byVersion.policy.body).toEqual(TOWN_BODY_TERMS.body);
  const body = {
    version: 'resident-body-v1' as const,
    maxLegs: 4,
    maxIntentLifetimeMs: 3_600_000,
    maxWalkLegMs: 900_000,
  };
  const byObject = createOpenSocietyManifest({ ...base, body });
  expect(byObject.policy.body).toEqual(body);
});

test('a multi-district body town records waiting-ride cancellation only when asked', () => {
  const two = createTownManifest({ profile: 'town-v2', districts: 2, ...TOWN_V2_BODY });
  expect(two.initialWorld.publicTransit).toBeDefined();
  expect(two.initialWorld.publicTransit!.policy).not.toHaveProperty('rideCancellation');
  expect(two.provenance).not.toHaveProperty('transitRideCancel');

  const withCancel = createTownManifest({
    profile: 'town-v2',
    districts: 2,
    ...TOWN_V2_BODY,
    ...TOWN_V2_BODY_TRANSIT,
  });
  expect(withCancel.initialWorld.publicTransit!.policy.rideCancellation).toBe(
    'town-transit-ride-cancel-v1',
  );
  expect(withCancel.provenance).toMatchObject({
    transitRideCancel: 'town-transit-ride-cancel-v1',
  });

  expect(townV2BodyFeatures(1)).toEqual(TOWN_V2_BODY);
  expect(townV2BodyFeatures(2)).toEqual({ ...TOWN_V2_BODY, ...TOWN_V2_BODY_TRANSIT });
});
