import { outsideCandidate } from '@aivilization/society';
import { expect, test } from 'vitest';
import { townLifeFeatures } from '../runProfile';
import { initialOpenSocietyState } from '../state';
import { outsiderBrief } from './outsiders';
import { createTownManifest } from '../testFixtures/manifests';

test('a town with no work and no room says so', () => {
  const manifest = createTownManifest({
    count: 40,
    ...townLifeFeatures(),
  });
  const state = initialOpenSocietyState(manifest);
  const { world } = state;
  const labor = world.publicLabor!;
  const full = {
    ...state,
    world: {
      ...world,
      publicLabor: { ...labor, configuration: { ...labor.configuration, occupationSeats: {} } },
      locations: Object.fromEntries(
        Object.entries(world.locations).map(([id, place]) => [id, { ...place, capacity: 0 }]),
      ),
    },
  };
  const candidate = outsideCandidate(manifest.townDefinition!.w3!.outsideCandidates!, 1);
  const brief = (of: typeof state) => outsiderBrief({ state: of, manifest }, candidate);
  expect(brief(state)).toContain('还能住 1 人，房主');
  // Without this, whoever is no nurse takes it that the post is not for them.
  expect(brief(state)).toContain('谁都能申请，不看学历和经历，先申请先得');
  expect(brief(state)).not.toContain('近 30 天');
  expect(brief(full)).toContain('镇上现在招人的：没有');
  expect(brief(full)).toContain('镇上现在有空的住处：没有');
});
