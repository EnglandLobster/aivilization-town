import { describe, expect, test } from 'vitest';
import { mealExperienceContribution } from '../mealExperienceV2';
import {
  ATTRIBUTE_MOOD_CAPS,
  attributeBodyConsequences,
  attributeMoodConsequences,
  mealExperienceAttributesFromCoordinates,
  type AttributeExperiencePolicy,
} from './attributeExperience';
import { decideAttributeReveal } from './attributeReveal';

const policy: AttributeExperiencePolicy = {
  version: 'attribute-experience-v1',
  body: [
    { dimensionId: 'nutrition', target: 'satiety', perUnit: 10, max: 80 },
    { dimensionId: 'freshness', target: 'health', perUnit: 5, max: 20 },
  ],
  meal: {
    hot: { dimensionId: 'warmth', threshold: 0.5 },
    freshlyMade: { dimensionId: 'freshness', threshold: 0.6 },
    seated: { dimensionId: 'comfort', threshold: 0.4 },
  },
};

describe('attribute body and mood consequences', () => {
  test('bounded body effects read the declared dimensions', () => {
    const effects = attributeBodyConsequences({ nutrition: 0.9, freshness: 0.8 }, policy);
    expect(effects.satietyDelta).toBeCloseTo(9, 10);
    expect(effects.healthDelta).toBeCloseTo(4, 10);
    const bounded = attributeBodyConsequences({ nutrition: 100, freshness: 100 }, policy);
    expect(bounded.satietyDelta).toBe(80);
    expect(bounded.healthDelta).toBe(20);
  });

  test('W1 mood v2 is the special case of the same contribution function', () => {
    const flags = mealExperienceAttributesFromCoordinates(
      { warmth: 0.9, freshness: 0.7, comfort: 0.2 },
      policy,
    );
    expect(flags).toEqual({ hot: true, freshlyMade: true, seated: false });
    const fromAttributes = attributeMoodConsequences(
      { warmth: 0.9, freshness: 0.7, comfort: 0.2 },
      policy,
    );
    const direct = mealExperienceContribution(flags);
    expect(fromAttributes.moodDelta).toBe(direct.moodDelta);
    expect(fromAttributes.stressDelta).toBe(direct.stressDelta);
    expect(fromAttributes.moodDelta).toBeLessThanOrEqual(ATTRIBUTE_MOOD_CAPS.maxMoodGainPerMeal);
  });
});

describe('reveal timing decisions', () => {
  test('use reveals to the actor themselves', () => {
    expect(decideAttributeReveal({ timing: 'on-use', actorId: 'r-a', remoteOrder: true })).toEqual({
      accepted: true,
      timing: 'on-use',
      revealedToId: 'r-a',
    });
  });

  test('inspection needs the inspector and batch at the same place', () => {
    expect(
      decideAttributeReveal({
        timing: 'on-inspection',
        actorId: 'r-inspector',
        actorPlaceId: 'shop',
        batchPlaceId: 'shop',
      }),
    ).toEqual({ accepted: true, timing: 'on-inspection', revealedToId: 'r-inspector' });
    expect(
      decideAttributeReveal({
        timing: 'on-inspection',
        actorId: 'r-inspector',
        actorPlaceId: 'home',
        batchPlaceId: 'shop',
      }),
    ).toEqual({ accepted: false, reason: 'inspector-not-at-batch' });
    expect(decideAttributeReveal({ timing: 'on-inspection', actorId: 'r-inspector' })).toEqual({
      accepted: false,
      reason: 'inspection-needs-presence',
    });
  });

  test('a remote order can never inspect', () => {
    expect(
      decideAttributeReveal({
        timing: 'on-inspection',
        actorId: 'r-buyer',
        actorPlaceId: 'shop',
        batchPlaceId: 'shop',
        remoteOrder: true,
      }),
    ).toEqual({ accepted: false, reason: 'remote-order-cannot-inspect' });
  });
});
