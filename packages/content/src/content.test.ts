import { describe, expect, test } from 'vitest';
import {
  activities,
  aivilizationAblationScenarioPreset,
  aivilizationEducationPolicyDefaults,
  aivilizationHealthcarePolicyDefaults,
  aivilizationJobApplicationPolicyDefaults,
  aivilizationProductionPolicyDefaults,
  aivilizationRenewableResourcePolicyDefaults,
  aivilizationResidentialPhysiologyCaps,
  aivilizationScenarioDefaults,
  aivilizationSurvivalTimePolicyDefaults,
  aivilizationTownConditionsPolicyDefaults,
  aivilizationTownWeatherPolicyDefaults,
  aivilizationWagePolicyDefaults,
  commodities,
  createAivilizationAblationAgentSeeds,
  jobTiers,
  occupations,
  productionRecipes,
} from './index';
import { assertGoodsCatalog } from '@aivilization/economy';
import { V0_GOODS } from './commodities';
import { assertOccupationCatalog } from '@aivilization/society';
import { V0_OCCUPATIONS } from './jobs';
import { asLocationId } from '@aivilization/sim-core';
import { townLocations } from './locations';

describe('AIvilization source content', () => {
  test('includes the full paper commodity and production catalog anchors', () => {
    expect(commodities).toHaveLength(25);
    expect(productionRecipes).toHaveLength(24);
    expect(commodities.map((commodity) => commodity.name)).toContain('Apple');
    expect(commodities.map((commodity) => commodity.name)).toContain('Gold Apple');
    expect(commodities.map((commodity) => commodity.name)).toContain('Chip');
    expect(productionRecipes.find((recipe) => recipe.output === 'Chip')).toMatchObject({
      output: 'Chip',
      inputs: { Transistor: 1, 'Circuit Board': 1 },
      energyCost: 100,
      satietyCost: 25,
      timeCostSeconds: 5,
      rewardProbabilityPercent: 5,
    });
  });

  test('includes the full paper activity, job tier, and occupation anchors', () => {
    expect(activities).toHaveLength(7);
    expect(jobTiers).toHaveLength(6);
    expect(occupations).toHaveLength(17);
    expect(activities.map((activity) => activity.type)).toContain('Trade');
    expect(jobTiers.find((tier) => tier.tier === 6)).toMatchObject({
      tierName: 'Leadership',
      minResidentialTier: 6,
      minEducationScore: 320,
      prerequisiteCommodity: 'Circuit Board',
      wageType: 'dynamic',
    });
    expect(occupations.find((occupation) => occupation.name === 'CEO')).toMatchObject({
      jobTier: 6,
      educationFloor: 604,
      eligibilityShare: 0.065,
      baseWage: 141_100,
    });
  });

  test('captures paper-backed scenario defaults for initial cohorts', () => {
    expect(aivilizationScenarioDefaults).toMatchObject({
      maxPhysiology: { energy: 500, satiety: 500, health: 500 },
      ablationInitialPhysiology: { energy: 60, satiety: 60, health: 60 },
      publicTimeScale: 7,
      ablationTimeScale: 35,
      ablationCohortSize: 80,
      agentsPerMbtiType: 5,
    });
    expect(aivilizationScenarioDefaults.mbtiTypes).toHaveLength(16);
  });

  test('captures source-backed residential physiology caps for default world policies', () => {
    expect(aivilizationResidentialPhysiologyCaps).toHaveLength(6);
    expect(aivilizationResidentialPhysiologyCaps[0]).toMatchObject({
      residentialTier: 1,
      maxEnergy: 100,
      maxSatiety: 100,
      maxHealth: 100,
    });
    expect(aivilizationResidentialPhysiologyCaps[4]).toMatchObject({
      residentialTier: 5,
      maxEnergy: 500,
      maxSatiety: 500,
      maxHealth: 500,
      source:
        'AIvilization v0 Section 3.1.1 residential-tier physiology bounds; Appendix A Table 6 shows tier 5 uses 500 caps',
    });
    expect(
      aivilizationResidentialPhysiologyCaps.every((cap, index, caps) => {
        const previous = caps[index - 1];
        return (
          previous === undefined ||
          (cap.maxEnergy >= previous.maxEnergy &&
            cap.maxSatiety >= previous.maxSatiety &&
            cap.maxHealth >= previous.maxHealth)
        );
      }),
    ).toBe(true);
  });

  test('captures source-backed survival time-effect defaults for runtime policies', () => {
    expect(aivilizationSurvivalTimePolicyDefaults.sleepDeprivation).toMatchObject({
      energyThreshold: 20,
      healthDecayPerSecond: 0.005,
      minHealth: 10,
    });
    expect(aivilizationSurvivalTimePolicyDefaults.stochasticIllness).toMatchObject({
      policyVersion: 'stochastic-illness-v2',
      settlementCadenceMs: 3_600_000,
      illnessProbabilityPercentPerHour: 1,
      healthDamage: 5,
      minHealth: 10,
    });
    expect(aivilizationSurvivalTimePolicyDefaults.starvation).toMatchObject({
      policyVersion: 'starvation-health-decay-v2',
      settlementCadenceMs: 3_600_000,
      satietyThreshold: 20,
      healthDecayPerHourAtZeroSatiety: 4,
      deathHealthThreshold: 0,
    });
    expect(aivilizationSurvivalTimePolicyDefaults.physiologicalSafetyNet).toEqual({
      policyVersion: 'physiological-safety-net-v1',
      criticalThresholds: { satiety: 20, energy: 20, health: 20 },
      persistenceDurationMs: 3_600_000,
      grantCooldownMs: 21_600_000,
      essentialInventoryTargets: { Apple: 2 },
      source:
        'AIvilization v0 Section 3.1.1 requires essential subsidies after persistent low physiology; physiological-safety-net-v1 thresholds, persistence, cooldown, and inventory targets are repository policy decisions because the paper does not specify them',
    });
    expect(aivilizationSurvivalTimePolicyDefaults.residentialUpkeep.costs).toHaveLength(6);
    expect(aivilizationSurvivalTimePolicyDefaults.residentialUpkeep.costs[0]).toMatchObject({
      residentialTier: 1,
      currencyCostPerHour: 0,
    });
    expect(aivilizationSurvivalTimePolicyDefaults.residentialUpkeep.costs[5]).toMatchObject({
      residentialTier: 6,
      currencyCostPerHour: 32_000,
      source:
        'AIvilization v0 Section 3.1.1 survival constraints and Section 3.2 labor-consumption feedback default runtime tuning',
    });
  });

  test('defines finite carrying-capacity stocks for every zero-input primary recipe', () => {
    const zeroInputOutputs = productionRecipes
      .filter((recipe) => Object.keys(recipe.inputs).length === 0)
      .map((recipe) => recipe.output)
      .sort();
    expect(
      aivilizationRenewableResourcePolicyDefaults.resources
        .map((resource) => resource.commodityName)
        .sort(),
    ).toEqual(zeroInputOutputs);
    expect(aivilizationRenewableResourcePolicyDefaults).toMatchObject({
      policyVersion: 'renewable-resources-v1',
      regenerationCadenceMs: 3_600_000,
    });
  });

  test('captures the versioned town weather policy with a row-stochastic matrix', () => {
    expect(aivilizationTownWeatherPolicyDefaults.policyVersion).toBe('town-weather-v2');
    expect(aivilizationTownWeatherPolicyDefaults.initialWeather).toBe('sunny');
    expect(aivilizationTownWeatherPolicyDefaults.transitionCadenceMs).toBeGreaterThanOrEqual(
      45 * 60_000,
    );
    expect(aivilizationTownWeatherPolicyDefaults.transitionCadenceMs).toBeLessThanOrEqual(
      90 * 60_000,
    );
    const kinds = ['sunny', 'cloudy', 'windy', 'rainy', 'stormy', 'snowy', 'foggy'] as const;
    for (const from of kinds) {
      const row = aivilizationTownWeatherPolicyDefaults.transitions[from];
      expect(Object.keys(row).sort()).toEqual([...kinds].sort());
      const rowSum = kinds.reduce((sum, to) => sum + row[to], 0);
      expect(Math.abs(rowSum - 1)).toBeLessThanOrEqual(1e-9);
    }
    // Rain can naturally persist or clear.
    expect(aivilizationTownWeatherPolicyDefaults.transitions.rainy.rainy).toBeGreaterThan(0);
    expect(aivilizationTownWeatherPolicyDefaults.transitions.rainy.cloudy).toBeGreaterThan(0);
    expect(aivilizationTownWeatherPolicyDefaults.source).toContain('town-weather-v2');
  });

  test('captures the versioned town condition catalog with thresholds, severities, and needs', () => {
    expect(aivilizationTownConditionsPolicyDefaults.policyVersion).toBe('town-conditions-v1');
    expect(aivilizationTownConditionsPolicyDefaults.soaked).toEqual({
      outdoorSeverityByWeather: { rainy: 'moderate', stormy: 'severe' },
      need: 'shelter',
    });
    expect(aivilizationTownConditionsPolicyDefaults.cold).toEqual({
      outdoorSeverityByWeather: { snowy: 'severe', foggy: 'moderate' },
      shelteredSeverity: 'mild',
      shelteredMaxResidentialTier: 1,
      need: 'warm-up',
    });
    for (const config of [
      aivilizationTownConditionsPolicyDefaults.overtired,
      aivilizationTownConditionsPolicyDefaults.hungry,
      aivilizationTownConditionsPolicyDefaults.stressed,
    ]) {
      expect(config.triggerBelow).toBeGreaterThan(0);
      expect(config.severeBelow).toBeGreaterThan(0);
      expect(config.severeBelow).toBeLessThanOrEqual(config.triggerBelow);
    }
    expect(aivilizationTownConditionsPolicyDefaults.overtired.need).toBe('sleep');
    expect(aivilizationTownConditionsPolicyDefaults.hungry.need).toBe('eat');
    expect(aivilizationTownConditionsPolicyDefaults.stressed.need).toBe('see-doctor');
    expect(aivilizationTownConditionsPolicyDefaults.source).toContain('town-conditions-v1');
  });

  test('captures source-backed healthcare defaults for medical treatment costs', () => {
    expect(aivilizationHealthcarePolicyDefaults.seeDoctorTreatmentCost).toMatchObject({
      currencyCostPerSecond: 2,
      source:
        'AIvilization v0 Section 3.1.1 healthcare recovery action and resource-constrained survival default runtime tuning',
    });
  });

  test('separates paper education semantics from repository-defined investment rates', () => {
    expect(aivilizationEducationPolicyDefaults.studyInvestment).toEqual({
      policyVersion: 'education-investment-v1',
      currencyCostPerHour: 2000,
      inventoryCostsPerHour: {},
      source:
        'AIvilization v0 Section 3.2.1 requires resource-consuming education; education-investment-v1 is a repository policy decision because the paper does not specify cost rates',
    });
  });

  test('versions the underspecified canonical wage premium and shock policy', () => {
    expect(aivilizationWagePolicyDefaults).toEqual({
      policyVersion: 'wage-regime-v1',
      knowledgePremiumPerEducationPoint: 0.001,
      shortTermAdjustment: 0,
      maxShortTermAdjustment: 0.1,
      missingMarketPriceIndexStrategy: 'neutral',
      source:
        'AIvilization v0 Section 3.2.4 defines static and dynamic wage regimes; wage-regime-v1 is a repository policy decision because the paper does not specify Phi or the short-term shock process',
    });
  });

  test('versions the paper-constrained but underspecified residential application quota', () => {
    expect(aivilizationJobApplicationPolicyDefaults).toEqual({
      applicationQuota: {
        policyVersion: 'application-quota-v1',
        quotaByResidentialTier: [1, 1, 2, 3, 4, 5],
        source:
          'AIvilization v0 Section 3.2.3 Equation 13 requires a non-negative, bounded, non-decreasing Nmax(R); application-quota-v1 is a repository policy decision because the paper does not specify tier values',
      },
      recruitmentCycle: {
        policyVersion: 'recruitment-cycle-v1',
        cycleDurationMs: 86_400_000,
        defaultOccupationCapacity: 1,
        occupationCapacityOverrides: {},
        matchingStrategy: 'applicant-proposing-stable',
        source:
          'AIvilization v0 Section 3.2.3 requires recruitment cycles and competitive scarcity; recruitment-cycle-v1 is a repository policy decision because the paper does not specify cadence, capacity, ranking tie-breaks, or matching strategy',
      },
    });
  });

  test('captures source-backed production efficiency defaults', () => {
    expect(aivilizationProductionPolicyDefaults.productionEfficiency).toMatchObject({
      minEfficiency: 0.5,
      educationScoreForMaxEfficiency: 500,
      physiologyCaps: {
        caps: aivilizationResidentialPhysiologyCaps.map((cap) => ({
          residentialTier: cap.residentialTier,
          maxEnergy: cap.maxEnergy,
          maxSatiety: cap.maxSatiety,
          maxHealth: cap.maxHealth,
        })),
      },
      residentialTierForMaxEfficiency: 5,
      source:
        'AIvilization v0 Section 3.1.1 productive efficiency G(S,E,J,R,H) and Section 3.2.1 education score default runtime tuning',
    });
  });

  test('generates deterministic ablation agent seeds from Section 5.1 assumptions', () => {
    const agents = createAivilizationAblationAgentSeeds();
    const uniqueAgentIds = new Set(agents.map((agent) => agent.agentId));
    const mbtiCounts = agents.reduce<Record<string, number>>((counts, agent) => {
      const mbti = agent.profile.personality.mbti;
      counts[mbti] = (counts[mbti] ?? 0) + 1;
      return counts;
    }, {});

    expect(agents).toHaveLength(80);
    expect(uniqueAgentIds.size).toBe(80);
    expect(Object.values(mbtiCounts)).toEqual(Array.from({ length: 16 }, () => 5));
    expect(agents[0]).toMatchObject({
      agentId: 'ablation-agent-001',
      physiology: { energy: 60, satiety: 60, health: 60 },
      educationScore: 0,
      balance: 0,
      residentialTier: 1,
      job: null,
      inventory: {},
      locationId: null,
    });
    expect(aivilizationAblationScenarioPreset.agentSeeds).toHaveLength(80);
    expect(aivilizationAblationScenarioPreset.timeScale).toBe(35);
    expect(aivilizationAblationScenarioPreset.locations).toHaveLength(7);
  });
});

describe('V0_GOODS', () => {
  test('is a valid catalog built from the paper tables with no value changed', () => {
    expect(() => assertGoodsCatalog(V0_GOODS)).not.toThrow();
    expect(
      V0_GOODS.goods.map((good) => {
        const { priceCategory, satiety, consumption, marketed, ...row } = good;
        void [priceCategory, satiety, consumption, marketed];
        return row;
      }),
    ).toEqual(commodities);
    expect(V0_GOODS.recipes).toEqual(productionRecipes);
  });

  test('writes out the food the code used to derive from tier and role text', () => {
    for (const good of V0_GOODS.goods) {
      const foodRole = good.role.toLowerCase().includes('food');
      // The price index's old rule: processed food, or any good whose role mentions food.
      expect(good.priceCategory === 'food').toBe(
        good.tier === 'SecondaryProcessedFood' || foodRole,
      );
      // The eat policy's old rule: raw food restores 25, processed food 50.
      const satiety =
        good.tier === 'SecondaryProcessedFood'
          ? 50
          : good.tier === 'Primary' && foodRole
            ? 25
            : undefined;
      expect(good.satiety).toBe(satiety);
    }
  });

  test('writes out the final consumption goods and the one good the outside market leaves out', () => {
    const consumption = V0_GOODS.goods.filter((good) => good.consumption !== undefined);
    expect(Object.fromEntries(consumption.map((good) => [good.name, good.consumption]))).toEqual({
      Book: { kind: 'consumable', utilityPoints: 5 },
      Chip: { kind: 'durable', utilityPoints: 25, lifetimeSeconds: 86_400 },
    });
    expect(V0_GOODS.goods.filter((good) => good.marketed === false).map((g) => g.name)).toEqual([
      'Gold Apple',
    ]);
  });

  test('is frozen; the raw goods table is not', () => {
    expect(Object.isFrozen(V0_GOODS)).toBe(true);
    expect(Object.isFrozen(V0_GOODS.goods[0])).toBe(true);
    expect(Object.isFrozen(V0_GOODS.goods[4]!.consumption)).toBe(true);
    expect(Object.isFrozen(commodities[0])).toBe(false);
  });
});

describe('V0_OCCUPATIONS', () => {
  test('is a valid catalog built from the paper tables with no value changed', () => {
    expect(() => assertOccupationCatalog(V0_OCCUPATIONS)).not.toThrow();
    expect(
      V0_OCCUPATIONS.occupations.map((o) => {
        const { wageRegime, ...row } = o;
        void wageRegime;
        return row;
      }),
    ).toEqual(occupations);
    expect(V0_OCCUPATIONS.jobLadder).toEqual(
      jobTiers.map((t) => {
        const { wageType, ...rung } = t;
        void wageType;
        return rung;
      }),
    );
  });

  test('writes out the wage regime the code used to derive from the tier (static up to tier 3)', () => {
    for (const o of V0_OCCUPATIONS.occupations)
      expect(o.wageRegime).toBe(o.jobTier <= 3 ? 'static' : 'dynamic');
  });

  test('is frozen; the raw tables are not', () => {
    expect(Object.isFrozen(V0_OCCUPATIONS)).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.occupations)).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.occupations[0])).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.jobLadder![0])).toBe(true);
    expect(Object.isFrozen(occupations[0])).toBe(false);
  });
});

describe('town location catalog', () => {
  test('defines stable unique location ids with activity affinities', () => {
    const ids = townLocations.map((location) => location.locationId);

    expect(new Set(ids).size).toBe(townLocations.length);
    expect(ids).toContain(asLocationId('town-square'));
    expect(ids).toContain(asLocationId('restaurant'));
    expect(ids).toContain(asLocationId('clinic'));
  });

  test('keeps paper-derived activity sources near each location', () => {
    const restaurant = townLocations.find(
      (location) => location.locationId === asLocationId('restaurant'),
    );
    const school = townLocations.find((location) => location.locationId === asLocationId('school'));

    expect(restaurant).toMatchObject({
      kind: 'food',
      activityAffinities: ['eat', 'socialize', 'trade'],
      source: 'AIvilization v0 Appendix B Table 8 activities and Section 3.3 environment',
    });
    expect(school?.activityAffinities).toContain('study');
  });

  test('defines a connected bidirectional spatial graph aligned with the pixel map', () => {
    const locationsById = new Map(townLocations.map((location) => [location.locationId, location]));

    for (const location of townLocations) {
      expect(location.capacity).toBeGreaterThan(0);
      expect(Number.isFinite(location.mapPosition.x)).toBe(true);
      expect(Number.isFinite(location.mapPosition.y)).toBe(true);
      expect(Number.isFinite(location.mapPosition.width)).toBe(true);
      expect(Number.isFinite(location.mapPosition.height)).toBe(true);
      expect(location.connections.length).toBeGreaterThan(0);
      for (const connection of location.connections) {
        const target = locationsById.get(connection.targetLocationId);
        expect(target).toBeDefined();
        expect(target?.connections).toContainEqual({
          targetLocationId: location.locationId,
          travelDurationSeconds: connection.travelDurationSeconds,
        });
      }
    }
  });
});
