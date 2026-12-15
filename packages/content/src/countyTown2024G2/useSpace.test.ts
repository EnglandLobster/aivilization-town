import { describe, expect, test } from 'vitest';
import {
  consumptionRuleFromProfile,
  definitionsMatchingRequirement,
  satietyRecoveryFromProfile,
} from '@aivilization/industry';
import { COUNTY_V2_GOOD_SPECS } from '../countyTown2024V2/catalog';
import { COUNTY_G2_FISH_GOOD } from './commons';
import { COUNTY_G2_EBIKE_GOOD } from './ebike';
import { COUNTY_V2B_SCRAP_GOOD } from '../countyTown2024V2b/definition';
import { COUNTY_TOWN_2024_G2_DEFINITION } from './definition';
import {
  assertCountyG2UseSpaceAudit,
  COUNTY_G2_USE_SPACE,
  countyG2UseCoordinates,
  G2_NEED_REQUIREMENTS,
} from './useSpace';

/** One-time comparison against the legacy catalog entries (not a runtime source of truth). */
const LEGACY_SPECS = new Map<string, { satiety?: number; consumption?: unknown; role: string }>([
  ...COUNTY_V2_GOOD_SPECS.map(
    (spec) =>
      [
        spec.name,
        {
          ...(spec.satiety === undefined ? {} : { satiety: spec.satiety }),
          ...(spec.consumption === undefined ? {} : { consumption: spec.consumption }),
          role: spec.role,
        },
      ] as const,
  ),
  [
    COUNTY_G2_FISH_GOOD.name,
    { satiety: COUNTY_G2_FISH_GOOD.satiety ?? 0, role: COUNTY_G2_FISH_GOOD.role },
  ],
  [
    COUNTY_G2_EBIKE_GOOD.name,
    {
      ...(COUNTY_G2_EBIKE_GOOD.consumption === undefined
        ? {}
        : { consumption: COUNTY_G2_EBIKE_GOOD.consumption }),
      role: COUNTY_G2_EBIKE_GOOD.role,
    },
  ],
  [COUNTY_V2B_SCRAP_GOOD.name, { role: COUNTY_V2B_SCRAP_GOOD.role }],
]);

describe('county-g2 use-space seed profiles', () => {
  test('every seed good has a profile and the definition passes the use-space audit', () => {
    expect(() => assertCountyG2UseSpaceAudit(COUNTY_TOWN_2024_G2_DEFINITION)).not.toThrow();
    const goodNames = new Set(
      COUNTY_TOWN_2024_G2_DEFINITION.economy.goods.goods.map((good) => good.name),
    );
    const profileNames = new Set(
      COUNTY_G2_USE_SPACE.terms.points.map((point) => point.definitionId),
    );
    expect(profileNames).toEqual(goodNames);
  });

  test('daily needs are matched by use requirements, not good names, and each has a durable answer', () => {
    const needs = COUNTY_TOWN_2024_G2_DEFINITION.gen2?.needs;
    expect(needs?.version).toBe('living-needs-v2');
    for (const category of needs?.categories ?? []) {
      expect(category.requirement.preferredDefinitionId).toBeUndefined();
      const matches = definitionsMatchingRequirement(
        COUNTY_G2_USE_SPACE.terms,
        category.requirement,
      );
      expect(matches.length, category.id).toBeGreaterThan(0);
      expect(
        matches.some(
          (definitionId) =>
            consumptionRuleFromProfile(COUNTY_G2_USE_SPACE, definitionId)?.kind === 'durable',
        ),
        category.id,
      ).toBe(true);
    }
    expect(
      definitionsMatchingRequirement(COUNTY_G2_USE_SPACE.terms, G2_NEED_REQUIREMENTS.clothing),
    ).toContain('成衣');
    expect(
      definitionsMatchingRequirement(COUNTY_G2_USE_SPACE.terms, G2_NEED_REQUIREMENTS.clothing),
    ).not.toContain('鞋');
    expect(
      definitionsMatchingRequirement(COUNTY_G2_USE_SPACE.terms, G2_NEED_REQUIREMENTS.hygiene),
    ).not.toContain('药品');
  });

  test('profiles reproduce the legacy seed effects and satisfy the role checks once', () => {
    for (const good of COUNTY_TOWN_2024_G2_DEFINITION.economy.goods.goods) {
      const legacy = LEGACY_SPECS.get(good.name);
      if (legacy === undefined) throw new Error(`legacy-spec-missing:${good.name}`);
      const coordinates = countyG2UseCoordinates(good.name);
      if (legacy.satiety === undefined) {
        expect(
          satietyRecoveryFromProfile(COUNTY_G2_USE_SPACE, good.name),
          good.name,
        ).toBeUndefined();
      } else {
        expect(satietyRecoveryFromProfile(COUNTY_G2_USE_SPACE, good.name), good.name).toBe(
          legacy.satiety,
        );
      }
      if (legacy.consumption !== undefined) {
        const derived = consumptionRuleFromProfile(COUNTY_G2_USE_SPACE, good.name);
        expect(derived, good.name).toBeDefined();
        expect(derived?.utilityPoints, good.name).toBe(
          (legacy.consumption as { utilityPoints: number }).utilityPoints,
        );
      }
      if (legacy.role === 'fuel' || legacy.role === 'energy')
        expect(coordinates['energy'] ?? 0, good.name).toBeGreaterThan(0);
      if (legacy.role === 'tool')
        expect(
          Object.entries(coordinates).some(
            ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
          ),
          good.name,
        ).toBe(true);
      if (legacy.role === 'timber' || legacy.role === 'building-material')
        expect(
          (coordinates['strength'] ?? 0) + (coordinates['durability'] ?? 0),
          good.name,
        ).toBeGreaterThan(0);
      if (legacy.satiety !== undefined)
        expect(coordinates['nutrition'] ?? 0, good.name).toBeGreaterThan(0);
    }
  });

  test('every process recipe and building spec carries requirements preserving its calibrated quantities', () => {
    const definition = COUNTY_TOWN_2024_G2_DEFINITION;
    for (const recipe of definition.w1?.production.recipes ?? []) {
      const requirements = recipe.inputRequirements ?? [];
      expect(requirements.length, recipe.id).toBe(Object.keys(recipe.inputs).length);
      for (const entry of requirements) {
        expect(entry.requirement.preferredDefinitionId).toBe(entry.slotId);
        expect(entry.requirement.quantity).toBe(recipe.inputs[entry.slotId]);
        expect(entry.requirement.constraints.length).toBeGreaterThan(0);
      }
    }
    for (const spec of definition.w2?.builtStock.specs ?? []) {
      const requirements = spec.materialRequirements ?? [];
      expect(requirements.length, spec.specId).toBe(
        Object.values(spec.materialCosts).filter((quantity) => quantity > 0).length,
      );
      for (const requirement of requirements) {
        const good = requirement.preferredDefinitionId!;
        expect(requirement.quantity).toBe(spec.materialCosts[good]);
      }
    }
  });
});
