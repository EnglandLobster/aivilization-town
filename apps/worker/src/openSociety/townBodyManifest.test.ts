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
  townV1Manifest: '06b45916450321c3eb379aa0df427b01112e3ed569987eabfc061744f124b8e3',
  townV1WorldPolicies: '8901d7ad73f60e828fb53bb97943f0f10d3893721d5d8bbd61032f1baec63560',
  townV2Manifest: '6b322afe9d8c257c82c194c893c768440437b9de5c6af14725ede54b1c5c130f',
  townV2WorldPolicies: 'ad19e402c515ef8d78d07745cf6e3db3bed0d44cbc43eee41df4ffd308397eaf',
  townV2TwoDistrictsManifest: 'f64fba5705b118fd559d3f3202d034186a898b32007220fd903458e711feb3e7',
  townV2TwoDistrictsWorldPolicies:
    '3b90293862dc60b8b0f0b4dd5f90562c20a444ecaee74c98ffcc0420e39e94d3',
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

test('balance-of-payments opt-in alone selects the v92/v106 interface versions', () => {
  const off = createTownManifest({ profile: 'town-v1' });
  const on = createTownManifest({ profile: 'town-v1', balanceOfPayments: true });
  const provenance = (manifest: ReturnType<typeof createTownManifest>) =>
    manifest.provenance as Readonly<Record<string, string>>;
  expect(provenance(off).capabilityCatalog).toBe('open-capabilities-v101');
  expect(provenance(off).residentSkill).toBe('town-resident-skill-v111');
  expect(provenance(on).capabilityCatalog).toBe('open-capabilities-v102');
  expect(provenance(on).residentSkill).toBe('town-resident-skill-v112');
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
