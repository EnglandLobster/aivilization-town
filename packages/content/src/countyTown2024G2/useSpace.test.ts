import { describe, expect, test } from 'vitest';
import { consumptionRuleFromProfile, definitionsMatchingRequirement } from '@aivilization/industry';
import { COUNTY_TOWN_2024_G2_DEFINITION } from './definition';
import { assertCountyG2UseSpaceAudit, COUNTY_G2_USE_SPACE, G2_NEED_REQUIREMENTS } from './useSpace';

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
