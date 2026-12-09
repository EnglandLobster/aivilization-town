import { describe, expect, test } from 'vitest';
import { handleVocationalTrainingCommand } from '@aivilization/world';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';
import { W2A_FEATURE_REGISTRY } from '../featureRegistry';
import {
  createTrackHGoldenTownProjection,
  circulatingTotal,
  TRACK_H_SIMULATION_ID,
} from './goldenTownProjection';
import {
  runTrackHGoldenTownScenario,
  trackHSkillTerms,
  TRACK_H_FIRST_GUARANTOR,
  TRACK_H_LOW_CASH_ENTERPRISE,
  TRACK_H_LOW_CASH_OWNER,
  TRACK_H_MASTER,
  TRACK_H_MANAGER,
  TRACK_H_SECOND_GUARANTOR,
  TRACK_H_SECOND_LAYER_GUARANTOR,
} from './goldenTownScenario';

const scenario = runTrackHGoldenTownScenario();

describe('golden town v2: Track H human capital and capital', () => {
  test('the fixture really is the 24-person golden town and the genesis carries no H slice', () => {
    expect(w2aCountyFixture().people).toHaveLength(24);
    const genesis = createTrackHGoldenTownProjection();
    expect(Object.keys(genesis.agents)).toHaveLength(24);
    expect(Object.hasOwn(genesis, 'w2aSkillTiersV2')).toBe(false);
    expect(Object.hasOwn(genesis, 'w2aPartnerships')).toBe(false);
    expect(Object.hasOwn(genesis, 'w2aGuarantees')).toBe(false);
    expect(Object.hasOwn(genesis, 'w2aLowCashReminders')).toBe(false);
  });

  test('every Track H feature is off by default and the H applier is registered', () => {
    for (const key of ['skill-tiers-v2', 'partnership-v1', 'credit-guarantee-v1']) {
      const row = W2A_FEATURE_REGISTRY.find((feature) => feature.key === key);
      expect(row?.enabledByDefault, key).toBe(false);
    }
    expect(TRACK_H_SIMULATION_ID).toBe('golden-town-v2-track-h');
  });

  test('the apprentice earns the next tier only with the master present', () => {
    expect(scenario.skill.absentMasterTrainingHours).toBe(0);
    expect(scenario.skill.tierAfterAbsentMaster).toBe('apprentice');
    expect(scenario.skill.supervisedTrainingHours).toBe(100);
    expect(scenario.skill.apprenticeTier).toBe('general');
    expect(scenario.skill.apprenticeEvidence).toBe('apprenticeship');
  });

  test('vocational training spends classroom capacity and fee and awards a targeted tier', () => {
    expect(scenario.skill.vocationalTier).toBe('general');
    expect(scenario.skill.vocationalFeeMoved).toBe(120);
    expect(scenario.skill.vocationalExamGateRefused).toBe('skill-tier-v2:exam-required');
  });

  test('classroom capacity is a real admission limit', () => {
    const result = handleVocationalTrainingCommand({
      command: {
        id: 'vocational-full',
        simulationId: TRACK_H_SIMULATION_ID,
        actorId: 'r-chen-xiaohe',
        issuedAt: 1,
        payload: {
          sessionId: 'vocational-full',
          classroomId: 'school',
          traineeId: 'r-chen-xiaohe',
          industryTag: 'food',
          tier: 'general',
          hours: 40,
          fee: 120,
          capacity: 4,
          seats: 5,
          payeeId: 'e-school',
        },
      },
      projection: createTrackHGoldenTownProjection(),
      terms: trackHSkillTerms(),
      nextSequence: 1,
    });
    expect(result).toEqual({ status: 'rejected', reason: 'skill-tier-v2:classroom-full' });
  });

  test('partnership contributions and surplus move real balances and no one acts from outside', () => {
    expect(scenario.partnership.contributionsMoved).toBe(4_000);
    expect(scenario.partnership.enterpriseBalanceAfterFormation).toBe(6_000);
    expect(scenario.partnership.distributionTotal).toBe(1_000);
    expect(scenario.partnership.shares).toEqual([
      { memberId: TRACK_H_MASTER, amount: 400 },
      { memberId: TRACK_H_MANAGER, amount: 600 },
    ]);
    expect(scenario.partnership.managerBalanceAfter).toBe(3_200);
    expect(scenario.partnership.masterBalanceAfter).toBe(1_800);
    expect(scenario.partnership.refusal).toMatch(/^charter:/);
  });

  test('guarantee recourse crosses a real two-hop chain, capped by each agreement', () => {
    expect(scenario.guarantee.steps).toEqual([
      {
        guaranteeId: 'g-noodle-flour',
        guarantorId: TRACK_H_FIRST_GUARANTOR,
        creditorId: 'r-zheng-xiaopu',
        amount: 150,
      },
      {
        guaranteeId: 'g-flour-backstop',
        guarantorId: TRACK_H_SECOND_GUARANTOR,
        creditorId: 'r-zheng-xiaopu',
        amount: 150,
      },
    ]);
    expect(scenario.guarantee.unpayable).toBe(0);
    expect(scenario.guarantee.firstGuarantorBalanceAfter).toBe(0);
    expect(scenario.guarantee.secondGuarantorBalanceAfter).toBe(170);
    expect(scenario.guarantee.creditorBalanceAfter).toBe(1_300);
  });

  test('visibility: a guarantor sees their own contract and backstop, never the debtor’s other guarantee', () => {
    expect(scenario.guarantee.visibleToFirstGuarantor).toEqual([
      'g-flour-backstop',
      'g-noodle-flour',
    ]);
    expect(scenario.guarantee.firstGuarantorOwnGuarantees).toEqual(['g-noodle-flour']);
    expect(scenario.guarantee.secondLayerVisibleToFirstGuarantor).toBe(false);
    expect(scenario.guarantee.visibleToSecondLayerGuarantor).toEqual(['g-noodle-second']);
    // The second-layer guarantor does not learn about the first contract either.
    expect(scenario.guarantee.visibleToSecondLayerGuarantor.includes('g-noodle-flour')).toBe(false);
  });

  test('low cash is one owner-only reminder with no consequence', () => {
    expect(scenario.reminder.emitted).toBe(1);
    expect(scenario.reminder.repeatedScanEmitted).toBe(0);
    expect(scenario.reminder.visibleToOwner).toBe(1);
    expect(scenario.reminder.visibleToOutsider).toBe(0);
    expect(scenario.reminder.enterpriseStatusAfter).toBe('active');
    expect(scenario.reminder.enterpriseBalanceAfter).toBe(400);
    expect(scenario.reminder.closureEvents).toBe(0);
    expect(TRACK_H_LOW_CASH_OWNER).toBe(TRACK_H_SECOND_LAYER_GUARANTOR);
    expect(TRACK_H_LOW_CASH_ENTERPRISE).toBe('e-repair');
  });

  test('circulating money is conserved through every transfer', () => {
    expect(scenario.money.conserved).toBe(true);
    expect(scenario.money.finalSupply).toBe(scenario.money.initialSupply);
    expect(scenario.money.projectionMoneySupply).toBe(scenario.money.initialSupply);
  });

  test('the whole committed event list replays from genesis byte for byte', () => {
    expect(scenario.byteIdentical).toBe(true);
    expect(scenario.replayDigest).toBe(scenario.liveDigest);
    expect(scenario.eventCount).toBe(14);
    expect(scenario.eventTypes).toEqual(
      expect.arrayContaining([
        'SkillTierPracticeV2Recorded',
        'SkillTierCertificateV2Granted',
        'VocationalTrainingCompleted',
        'PartnershipFormed',
        'PartnershipContributionTransferred',
        'PartnershipProfitDistributed',
        'GuaranteeGiven',
        'GuaranteeRecourseTaken',
        'LowCashReminded',
      ]),
    );
    expect(circulatingTotal(scenario.liveProjection)).toBe(scenario.money.initialSupply);
  });
});
