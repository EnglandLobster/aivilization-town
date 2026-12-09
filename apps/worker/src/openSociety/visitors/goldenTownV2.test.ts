import { describe, expect, test } from 'vitest';
import { eligibleVoters, type VoterCandidate } from '@aivilization/governance';
import {
  assembleFeatureCapabilityCatalog,
  enabledFeatureCatalogFragments,
} from '../featureCatalogFragments';
import { W2A_FEATURE_REGISTRY } from '../featureRegistry';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import { runVisitorGoldenScenario } from './goldenTownV2Scenario';
import { visitorsV1CatalogFragment, visitorsV1Policy } from './policy';
import { visitorCognitionPlan } from './session';
import { createDefinitionPensionPort } from './pensionPort';
import { DEFAULT_VISITOR_SESSION_POLICY } from '@aivilization/society';

const run = runVisitorGoldenScenario();

describe('Track V golden-town v2 scenario', () => {
  test('two seasonal visitors spend in town, leave, and never enter the population', () => {
    expect(run.visitors.identities).toHaveLength(2);
    expect(run.visitors.spentTotal).toBe(50);
    expect([...run.visitors.departed].sort()).toEqual(['v-traveler-a', 'v-traveler-b'].sort());
    // The leftover (70 + 70) never entered the town: only the 50 spent is in circulation.
    expect(run.visitors.leftoverTotal).toBe(140);
    expect(run.population.visitorIds).toEqual(['v-traveler-a', 'v-traveler-b']);
    expect(run.population.countedResidents).not.toContain('v-traveler-a');
    expect(run.population.countedResidents).not.toContain('v-traveler-b');
    expect(run.population.countedResidents).toHaveLength(21);
    expect(Object.keys(run.live.agents)).not.toContain('v-traveler-a');
  });

  test('the BoP two new classes carry the whole boundary inflow and leave nothing unclassified', () => {
    expect(run.bop.visitorSpending).toBe(50);
    expect(run.bop.transferSchedule).toBe(144);
    expect(run.bop.unclassified).toBe(0);
    expect(run.bop.moneySupplyChange).toBe(194);
    expect(run.bop.identityHolds).toBe(true);
  });

  test('the retirement fact triggers the definition pension schedule', () => {
    expect(run.pension.residentId).toBe('r-chen-gusheng');
    expect(run.pension.scheduleId).toBe('pension-v2');
    expect(run.pension.amount).toBe(144);
    expect(run.live.agents['r-chen-gusheng']?.retiredAtMs).toBe(run.pension.retiredAt);
    expect(run.live.agents['r-chen-gusheng']?.balance).toBe(644);
  });

  test('a subsidy pays while the budget lasts and is refused when it does not', () => {
    expect(run.subsidy.paid).toBe(120);
    expect(run.subsidy.budgetBefore).toBe(200);
    expect(run.subsidy.budgetAfter).toBe(80);
    expect(run.subsidy.budgetAfter).toBeGreaterThanOrEqual(0);
    expect(run.subsidy.refusalReason).toBe('sector-subsidy:budget-insufficient');
    expect(run.live.moneySupply).toBe(run.openingWorld.moneySupply + 194);
  });

  test('the live snapshot is byte-identical to its genesis replay', () => {
    expect(run.bytesEqual).toBe(true);
  });

  test('visitors and minors are excluded from the electorate', () => {
    const candidates: readonly VoterCandidate[] = run.fixture.people
      .filter((person) => person.lifeStage !== 'unborn')
      .map((person) => ({
        residentId: person.id,
        ...(person.visitor === true ? { visitor: true } : {}),
        ageDays: person.ageDays,
        ...(person.lifeStage === 'child' ? { ward: true } : {}),
      }));
    const voters = eligibleVoters(candidates, { adultAgeDays: 6_570 });
    expect(voters).not.toContain('v-traveler-a');
    expect(voters).not.toContain('v-traveler-b');
    expect(voters).not.toContain('r-chen-xiaoman');
    expect(voters).not.toContain('r-zhou-xiaoman');
    expect(voters).toContain('r-chen-gusheng');
  });
});

describe('Track V feature-off discipline', () => {
  test('both keys stay off by default and add no tool', () => {
    for (const key of ['visitors-v1', 'sector-tax-v2'] as const) {
      const row = W2A_FEATURE_REGISTRY.find((feature) => feature.key === key);
      expect(row?.enabledByDefault).toBe(false);
    }
    expect(enabledFeatureCatalogFragments([])).toEqual([]);
    expect(
      assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['visitors-v1', 'sector-tax-v2']),
    ).toBe(OPEN_SOCIETY_TOOLS);
    expect(visitorsV1CatalogFragment()).toEqual({
      feature: 'visitors-v1',
      tools: [],
      skillPages: [],
    });
    const policy = visitorsV1Policy({
      w2: { visitors: run.visitors.identities },
    } as never);
    expect(policy.identities).toHaveLength(2);
    expect(policy.calendar.version).toBe('visitor-calendar-v1');
  });

  test('a visitor runs one short lightweight session, never a full brain', () => {
    const plan = visitorCognitionPlan(run.visitors.identities[0]!, DEFAULT_VISITOR_SESSION_POLICY);
    expect(plan.fullBrain).toBe(false);
    expect(plan.route).toBe('lightweight');
    expect(plan.profile).toBe('light');
  });

  test('the definition pension port is the real binding behind Track P', () => {
    const port = createDefinitionPensionPort();
    expect(port.scheduleIdFor({ pensionScheduleId: 'pension-v2' } as never)).toBe('pension-v2');
  });
});
