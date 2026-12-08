import { expect, test } from 'vitest';
import { createTownManifest } from '@aivilization/worker';
import { TOWN_BODY_TERMS } from '@aivilization/worker';
import { TOWN_LIFE_TERMS } from '@aivilization/worker';
import { townLayerFlags } from './townLayers';

/**
 * `init` selects the body/life base bundle exactly once. The regression this guards: spreading
 * `townV2BodyFeatures` after the life bundle replaced the `--life` interrupt policy object with a
 * bare `true`, so `--life --nearby` silently lost sleep deferral and the social cap.
 */
const manifest = (values: Readonly<Record<string, unknown>>) =>
  createTownManifest({
    count: 2,
    initialization: 'settled',
    ...townLayerFlags(values, 1),
  });

test('--life records the life policies and optional capabilities do not replace them', () => {
  const life = manifest({ life: true });
  expect(life.policy.interrupts).toMatchObject({
    deferRemoteMessagesDuringSleep: true,
    maxSocialWakesPerDay: 6,
  });
  expect(life.policy.body).toMatchObject({
    acceptShorthandLegs: true,
    defaultWalkInSoleSettlement: true,
  });
  expect(life.policy.routines).toMatchObject({ defaultWalkInSoleSettlement: true });

  for (const extra of [{ nearby: true }, { mood: true }, { nearby: true, mood: true }]) {
    const town = manifest({ life: true, ...extra });
    expect(town.policy.interrupts).toEqual(life.policy.interrupts);
    expect(town.policy.body).toEqual(life.policy.body);
    expect(town.policy.routines).toEqual(life.policy.routines);
    expect(town.policy.nearby).toEqual(TOWN_LIFE_TERMS.nearby);
    expect(town.policy.mood).toEqual(TOWN_LIFE_TERMS.mood);
  }
});

test('without --life the same optional capabilities keep the stage 1 policies', () => {
  const body = manifest({ body: true });
  expect(body.policy.interrupts).toEqual(TOWN_BODY_TERMS.interrupts);
  expect(body.policy.body).toEqual(TOWN_BODY_TERMS.body);
  expect(body.policy.routines).toEqual(TOWN_BODY_TERMS.routines);
  expect(body.policy.interrupts).not.toHaveProperty('deferRemoteMessagesDuringSleep');
  expect(body.policy.interrupts).not.toHaveProperty('maxSocialWakesPerDay');

  const nearby = manifest({ nearby: true });
  expect(nearby.policy.interrupts).toEqual(TOWN_BODY_TERMS.interrupts);
  expect(nearby.policy.body).toEqual(TOWN_BODY_TERMS.body);
  expect(nearby.policy.nearby).toEqual(TOWN_LIFE_TERMS.nearby);
});
