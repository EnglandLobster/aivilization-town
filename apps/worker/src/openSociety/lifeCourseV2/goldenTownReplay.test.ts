import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { livingResidentIds } from '@aivilization/society';
import {
  createLifeCourseGuardianshipPort,
  planWardCare,
} from '../household/lifeCourseGuardianship';
import { lifeCourseV2Active, lifeCourseV2CatalogFragment } from './policy';
import { runLifeCourseGoldenReplay } from './goldenTownReplay';

const result = runLifeCourseGoldenReplay();

describe('golden-town v2 life-course end-to-end replay', () => {
  test('the 24-person fixture opens 21 residents, one pregnancy and two non-residents', () => {
    expect(result.fixture.people).toHaveLength(24);
    expect(Object.keys(result.live.world.agents)).toHaveLength(21);
    expect(result.opening).toBe(72 * 365 * 86_400_000);
    expect(result.journal.length).toBeGreaterThan(10);
  });

  test('one consent is refused and both consents produce exactly one birth', () => {
    expect(result.birth.pregnancyAccepted).toBe(true);
    expect(result.birth.singleConsentReason).toBe('birth-consent-missing:r-lin-xiu');
    expect(result.live.world.agents[result.birth.residentId]).toMatchObject({
      lifeStage: 'child',
      registeredAtMs: result.opening + 280 * 86_400_000,
    });
    const minorShare = result.estate.minorShares.find(
      (share) => share.wardId === result.birth.residentId,
    );
    expect(minorShare).toBeDefined();
    expect(result.live.world.agents[result.birth.residentId]?.balance).toBe(minorShare!.amount);
    expect(result.live.state.births['b-chen-ya']?.residentId).toBe(result.birth.residentId);
    expect(result.live.state.guardianships.records[result.birth.residentId]?.guardianId).toBe(
      'r-chen-dashan',
    );
  });

  test('children have zero brain calls; the light brain activates only at the threshold', () => {
    expect(result.cognition.newbornProfile).toBe('none');
    expect(result.cognition.newbornCalls).toBe(0);
    expect(result.cognition.childProfile).toBe('light');
    expect(result.cognition.childCalls).toBe(1);
  });

  test('retirement is an age law and triggers the pension port once per elder', () => {
    expect(result.retirement.residentIds).toContain('r-chen-gusheng');
    expect(result.retirement.residentIds).toContain('r-chen-men');
    expect(result.retirement.pensionDue).toHaveLength(2);
    for (const transfer of result.retirement.pensionDue) {
      expect(transfer.scheduleId).toBe('pension-v2');
      expect(transfer.amount).toBeGreaterThan(0);
    }
  });

  test('the elder dies, the estate pays kin, and minors inherit under statutory custody', () => {
    expect(result.live.world.agents['r-chen-gusheng']).toBeUndefined();
    const wards = result.estate.minorShares.map((share) => share.wardId);
    expect(wards).toContain(result.birth.residentId);
    expect(wards).toContain('r-chen-xiaoman');
    expect(result.estate.custodyEvents).toBeGreaterThanOrEqual(result.estate.minorShares.length);
    for (const share of result.estate.minorShares) {
      expect(share.amount).toBeGreaterThan(0);
      expect(result.live.state.guardianships.records[share.wardId]?.custody?.amount).toBe(
        share.amount,
      );
    }
    const port = createLifeCourseGuardianshipPort(result.live.state);
    for (const share of result.estate.minorShares) {
      expect(
        port.authorizes({
          guardianId: share.guardianId,
          wardId: share.wardId,
          operationId: 'inherit-cash',
        }),
      ).toBe(true);
      expect(
        port.authorizes({
          guardianId: 'r-sun-lv',
          wardId: share.wardId,
          operationId: 'inherit-cash',
        }),
      ).toBe(false);
    }
  });

  test('the guardian pays for a ward from the guardian balance, never the ward', () => {
    expect(result.wardCare.guardianAfter).toBe(
      result.wardCare.guardianBefore - result.wardCare.amount,
    );
    expect(result.wardCare.guardianId).not.toBe(result.wardCare.wardId);
    expect(result.wardCare.careFacts).toBeGreaterThan(0);
    const port = createLifeCourseGuardianshipPort(result.live.state);
    const wardId = result.birth.residentId;
    const guardianId = 'r-chen-dashan';
    const guardianBalance = result.live.world.agents[guardianId]!.balance;
    const wardBalance = result.live.world.agents[wardId]!.balance;
    const plan = planWardCare({
      state: result.live.state,
      port,
      wardId,
      guardianId,
      kind: 'schooling',
      at: result.opening + 800 * 86_400_000,
      payeeId: 'school',
      guardianBalance,
    });
    expect(plan.accepted).toBe(true);
    if (!plan.accepted) return;
    expect(plan.plan.payerId).toBe(guardianId);
    expect(plan.plan.payerId).not.toBe(wardId);
    expect(result.live.world.agents[wardId]!.balance).toBe(wardBalance);
  });

  test('population is conserved: births and immigration in, death out', () => {
    expect(result.population).toEqual({
      born: 1,
      immigrated: 21,
      died: 1,
      emigrated: 0,
      alive: 21,
    });
    expect(livingResidentIds(result.live.state.population)).toEqual(
      Object.keys(result.live.world.agents).sort(),
    );
    expect(result.moneySupplyAfter).toBe(result.moneySupplyBefore);
  });

  test('the live snapshot and the replay from the same journal are byte-identical', () => {
    expect(result.bytesEqual).toBe(true);
    expect(JSON.stringify(result.replayed)).toBe(JSON.stringify(result.live));
  });

  test('with the feature off nothing of this track is registered, and removing it compiles', () => {
    expect(lifeCourseV2Active([])).toBe(false);
    expect(lifeCourseV2Active(['life-course-v2'])).toBe(true);
    expect(lifeCourseV2CatalogFragment()).toEqual({
      feature: 'life-course-v2',
      tools: [],
      skillPages: [],
    });
    const root = join(__dirname, '..', '..', '..', '..', '..');
    const registry = readFileSync(
      join(root, 'apps/worker/src/openSociety/featureRegistry.ts'),
      'utf8',
    );
    const catalog = readFileSync(join(root, 'apps/worker/src/openSociety/catalog.ts'), 'utf8');
    for (const source of [registry, catalog]) {
      expect(source).not.toContain('./lifeCourseV2');
      expect(source).not.toContain('./household/lifeCourseGuardianship');
    }
  });
});
