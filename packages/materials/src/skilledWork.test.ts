import { expect, test } from 'vitest';
import {
  applyMaterialEvent,
  createMaterialsPolicy,
  emptyMaterialsState,
  materialExpertiseMultiplier,
  residentMaterialPace,
  skilledWorkEducationMultiplier,
  validProductionSkilledWork,
  MATERIAL_EXPERTISE_POLICY,
  SKILLED_WORK_POLICY,
  type MaterialsState,
} from './index';

const p = SKILLED_WORK_POLICY;
const recipe = { outputs: { Bread: 1 } };
const base = (): MaterialsState =>
  emptyMaterialsState(
    createMaterialsPolicy([
      {
        id: 'bread',
        version: 'bread-v1',
        inputs: { Flour: 1 },
        outputs: { Bread: 1 },
        workMs: 108_000,
        energyCost: 36,
        satietyCost: 9,
        minResidentialTier: 1,
      },
    ]),
  );
const skilled = (s: MaterialsState) =>
  applyMaterialEvent(s, { type: 'MaterialSkilledWorkEnabled', policy: p });

test('education shortens work time by the production-efficiency curve, normalised to the unschooled', () => {
  expect(skilledWorkEducationMultiplier(p, 0)).toBe(1);
  expect(skilledWorkEducationMultiplier(p, 100)).toBe(0.8333333333);
  expect(skilledWorkEducationMultiplier(p, 250)).toBe(0.6666666667);
  expect(skilledWorkEducationMultiplier(p, 500)).toBe(0.5);
  expect(skilledWorkEducationMultiplier(p, 5000)).toBe(0.5);
  expect(skilledWorkEducationMultiplier(p, -1)).toBe(1);
  expect(skilledWorkEducationMultiplier(p, Number.NaN)).toBe(1);
});

test('off, education changes nothing; on, it multiplies practice and never passes the floor', () => {
  expect(residentMaterialPace(base(), 'a', recipe, 500)).toBe(1);
  const s = skilled(base());
  expect(residentMaterialPace(s, 'a', recipe, 0)).toBe(1);
  expect(residentMaterialPace(s, 'a', recipe, 500)).toBe(0.5);

  const both = applyMaterialEvent(skilled(base()), {
    type: 'MaterialExpertiseEnabled',
    policy: MATERIAL_EXPERTISE_POLICY,
  });
  const practised = (ms: number): MaterialsState => ({
    ...both,
    expertise: { ...both.expertise!, experienceMs: { a: { Bread: ms } } },
  });
  const ref = MATERIAL_EXPERTISE_POLICY.referenceWorkMs;
  const practice = materialExpertiseMultiplier(MATERIAL_EXPERTISE_POLICY, 3 * ref);
  expect(practice).toBeCloseTo(0.64, 10);
  expect(residentMaterialPace(practised(3 * ref), 'a', recipe, 0)).toBe(practice);
  expect(residentMaterialPace(practised(3 * ref), 'a', recipe, 100)).toBe(
    Math.round(practice * (0.5 / 0.6) * 1e10) / 1e10,
  );
  expect(residentMaterialPace(practised(3 * ref), 'a', recipe, 500)).toBe(0.32);
  // The expert's practice floor 0.35 times schooling 0.5 is 0.175: the combined floor holds.
  expect(residentMaterialPace(practised(1e12), 'a', recipe, 500)).toBe(p.combinedFloorMultiplier);
});

test('a production may record only a multiplier the enabled policy allows', () => {
  const s = skilled(base());
  const ok = { skilledWork: { version: p.version, multiplier: 0.5 } } as const;
  expect(validProductionSkilledWork(s, ok)).toBe(true);
  expect(validProductionSkilledWork(base(), ok)).toBe(false);
  expect(
    validProductionSkilledWork(s, { skilledWork: { version: p.version, multiplier: 0.2 } }),
  ).toBe(false);
  expect(
    validProductionSkilledWork(s, { skilledWork: { version: p.version, multiplier: 1 } }),
  ).toBe(false);
  // It already includes practice, so it can never be slower than the recorded practice alone.
  expect(
    validProductionSkilledWork(s, {
      expertise: { version: MATERIAL_EXPERTISE_POLICY.version, multiplier: 0.4 },
      skilledWork: { version: p.version, multiplier: 0.5 },
    }),
  ).toBe(false);
  expect(() => skilled(s)).toThrow('invalid-skilled-work-activation');
});
