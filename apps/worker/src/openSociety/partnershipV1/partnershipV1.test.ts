import { describe, expect, test } from 'vitest';
import {
  handlePartnershipDistributionCommand,
  handlePartnershipFormCommand,
} from '@aivilization/world';
import {
  createTrackHGoldenTownProjection,
  TRACK_H_SIMULATION_ID,
} from '../skillTiersV2/goldenTownProjection';
import {
  runTrackHGoldenTownScenario,
  trackHCharterKernel,
  trackHPartnershipTerms,
  TRACK_H_MANAGER,
} from '../skillTiersV2/goldenTownScenario';

const scenario = runTrackHGoldenTownScenario();

const command = (id: string, actorId: string | undefined, at: number, payload: unknown) => ({
  id,
  simulationId: TRACK_H_SIMULATION_ID,
  ...(actorId === undefined ? {} : { actorId }),
  issuedAt: at,
  payload,
});

describe('partnership-v1 golden-town wiring', () => {
  test('contributions fund the firm and the surplus returns by shares, conserving money', () => {
    expect(scenario.partnership.contributionsMoved).toBe(4_000);
    expect(scenario.partnership.enterpriseBalanceAfterFormation).toBe(6_000);
    expect(scenario.partnership.shares).toEqual([
      { memberId: 'r-wu-tang', amount: 400 },
      { memberId: TRACK_H_MANAGER, amount: 600 },
    ]);
    expect(scenario.money.conserved).toBe(true);
  });

  test('a formation without a charter grant is refused and moves nothing', () => {
    const projection = createTrackHGoldenTownProjection();
    const before = JSON.stringify(projection);
    const result = handlePartnershipFormCommand({
      command: command('form-outside', 'r-chen-xiaohe', 1, {
        partnershipId: 'p-outside',
        enterpriseId: 'e-noodle',
        requesterRoleId: 'manager',
        terms: trackHPartnershipTerms(),
      }),
      projection,
      kernel: trackHCharterKernel(),
      nextSequence: 1,
    });
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') expect(result.reason).toMatch(/^charter:/);
    expect(JSON.stringify(projection)).toBe(before);
  });

  test('a contribution larger than the partner’s real balance is refused, not minted', () => {
    const projection = createTrackHGoldenTownProjection();
    const result = handlePartnershipFormCommand({
      command: command('form-overdraw', TRACK_H_MANAGER, 1, {
        partnershipId: 'p-overdraw',
        enterpriseId: 'e-noodle',
        requesterRoleId: 'manager',
        terms: {
          ...trackHPartnershipTerms(),
          members: [
            { memberId: TRACK_H_MANAGER, contribution: 10_000, profitShareBps: 6_000 },
            { memberId: 'r-wu-tang', contribution: 1_600, profitShareBps: 4_000 },
          ],
        },
      }),
      projection,
      kernel: trackHCharterKernel(),
      nextSequence: 1,
    });
    expect(result).toEqual({
      status: 'rejected',
      reason: `partnership:insufficient-contribution:${TRACK_H_MANAGER}`,
    });
  });

  test('a distribution larger than the firm’s balance is refused', () => {
    const projection = scenario.liveProjection;
    const result = handlePartnershipDistributionCommand({
      command: command('distribute-overdraw', TRACK_H_MANAGER, 20, {
        partnershipId: 'p-noodle',
        total: 999_999,
        requesterRoleId: 'manager',
      }),
      projection,
      kernel: trackHCharterKernel(),
      nextSequence: 1,
    });
    expect(result).toEqual({ status: 'rejected', reason: 'partnership:insufficient-surplus' });
  });
});
