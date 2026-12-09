import { describe, expect, test } from 'vitest';
import { canViewGuarantee } from '@aivilization/credit';
import {
  guaranteeProjectionOf,
  guaranteesVisibleTo,
  handleGuaranteeGivenCommand,
  handleGuaranteeRecourseCommand,
} from '@aivilization/world';
import {
  createTrackHGoldenTownProjection,
  TRACK_H_SIMULATION_ID,
} from '../skillTiersV2/goldenTownProjection';
import {
  runTrackHGoldenTownScenario,
  trackHGuarantees,
  TRACK_H_FIRST_GUARANTOR,
  TRACK_H_SECOND_LAYER_GUARANTOR,
} from '../skillTiersV2/goldenTownScenario';

const scenario = runTrackHGoldenTownScenario();

const command = (id: string, actorId: string | undefined, at: number, payload: unknown) => ({
  id,
  simulationId: TRACK_H_SIMULATION_ID,
  ...(actorId === undefined ? {} : { actorId }),
  issuedAt: at,
  payload,
});

describe('credit-guarantee-v1 golden-town wiring', () => {
  test('the visibility matrix is per contract, not transitive', () => {
    const firstView = guaranteesVisibleTo(scenario.liveProjection, TRACK_H_FIRST_GUARANTOR).map(
      (terms) => terms.guaranteeId,
    );
    expect(firstView).toEqual(['g-flour-backstop', 'g-noodle-flour']);
    expect(firstView).not.toContain('g-noodle-second');
    expect(
      guaranteesVisibleTo(scenario.liveProjection, TRACK_H_SECOND_LAYER_GUARANTOR).map(
        (terms) => terms.guaranteeId,
      ),
    ).toEqual(['g-noodle-second']);
    const second = guaranteeProjectionOf(scenario.liveProjection)?.guarantees['g-noodle-second'];
    expect(second).toBeDefined();
    if (second !== undefined) {
      expect(canViewGuarantee(second, TRACK_H_FIRST_GUARANTOR)).toBe(false);
      expect(canViewGuarantee(second, 'r-stranger')).toBe(false);
    }
  });

  test('recourse moves only existing balances and the chain total never exceeds the caps', () => {
    expect(scenario.guarantee.steps.reduce((sum, step) => sum + step.amount, 0)).toBe(300);
    expect(
      scenario.guarantee.firstGuarantorBalanceAfter +
        scenario.guarantee.secondGuarantorBalanceAfter,
    ).toBe(170);
    expect(scenario.guarantee.unpayable).toBe(0);
    expect(scenario.money.conserved).toBe(true);
  });

  test('a request above the remaining cap stops at the cap and reports the shortfall', () => {
    // The golden run already took 150 of each 300 cap; ask for 400 on the first contract.
    const result = handleGuaranteeRecourseCommand({
      command: command('recourse-above-cap', 'r-zheng-xiaopu', 30 * 24 * 3_600_000, {
        guaranteeId: 'g-noodle-flour',
        amount: 400,
      }),
      projection: scenario.liveProjection,
      nextSequence: 1,
    });
    expect(result.status).toBe('accepted');
    if (result.status !== 'accepted') return;
    // The first guarantor has 0 left; the backstop has 170 left, under its 150 remaining cap.
    expect(result.steps).toEqual([
      {
        guaranteeId: 'g-flour-backstop',
        guarantorId: 'r-li-qi',
        creditorId: 'r-zheng-xiaopu',
        amount: 150,
      },
    ]);
    expect(result.unpayable).toBe(250);
  });

  test('a guarantee naming an unknown party is refused before any fact exists', () => {
    const projection = createTrackHGoldenTownProjection();
    const terms = { ...trackHGuarantees(0)[0]!, guarantorId: 'r-ghost' };
    const result = handleGuaranteeGivenCommand({
      command: command('guarantee-ghost', 'r-zheng-xiaopu', 1, terms),
      projection,
      nextSequence: 1,
    });
    expect(result).toEqual({ status: 'rejected', reason: 'guarantee:unknown-guarantor:r-ghost' });
    expect(guaranteeProjectionOf(projection)).toBeUndefined();
  });
});
