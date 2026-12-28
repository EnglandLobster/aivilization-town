import { describe, expect, test } from 'vitest';
import { socialPaymentDelta, quoteEarnedLaborCompensation } from '@aivilization/society';
import type { WorldProjection } from './projection';
import {
  applySocialInsuranceBenefitProjection,
  applySocialInsuranceFirmProjection,
  initialSocialInsuranceState,
  readSocialInsuranceState,
  socialInsuranceBenefitEvent,
  socialInsuranceFirmArrearsEvent,
  writeSocialInsuranceState,
  type SocialInsuranceBenefitPaidPayload,
  type SocialInsuranceState,
} from './socialInsurance';

function worldWith(input: {
  readonly si?: Partial<SocialInsuranceState>;
  readonly treasury?: number;
  readonly agentBalance?: number;
  readonly firmBalance?: number;
}): WorldProjection {
  const base = initialSocialInsuranceState();
  const world: WorldProjection = {
    clock: { now: 100 },
    treasury: input.treasury ?? 0,
    agents: { r1: { balance: input.agentBalance ?? 1_000 } },
    enterprises: { f1: { balance: input.firmBalance ?? 0 } },
  } as unknown as WorldProjection;
  return writeSocialInsuranceState(world, {
    ...base,
    ...input.si,
    balanceCents: input.si?.balanceCents ?? 0,
  });
}

const applyBenefit = (w: WorldProjection, e: { payload: SocialInsuranceBenefitPaidPayload }) =>
  applySocialInsuranceBenefitProjection(w, {
    occurredAt: e.payload.at,
    payload: e.payload,
  } as never);

describe('social-insurance shortfall and arrears bookkeeping', () => {
  test('empty fund and empty treasury book benefit debt without minting, and pay it later when money arrives', () => {
    const w0 = worldWith({ treasury: 0, si: { balanceCents: 0 } });
    const first = socialInsuranceBenefitEvent({
      world: w0,
      benefitId: 'pension:r1:0',
      eventId: 'e1',
      simulationId: 's',
      sequence: 1,
      at: 100,
      kind: 'pension',
      residentId: 'r1',
      benefitCents: 15_000,
    });
    expect(first.payload.amount).toBe(0);
    expect(first.payload.owedCents).toBe(15_000);
    expect(first.payload.transaction).toBeUndefined();
    const w1 = applyBenefit(w0, first);
    expect(readSocialInsuranceState(w1).owedBenefitCents.r1).toBe(15_000);
    expect(w1.agents.r1!.balance).toBe(1_000);

    // Later treasury has 9,000 cents: top-up is capped by treasury cash and never overdraws it.
    const w2 = { ...w1, treasury: 9_000 };
    const repay = socialInsuranceBenefitEvent({
      world: w2,
      benefitId: 'arrears:1:r1',
      eventId: 'e2',
      simulationId: 's',
      sequence: 2,
      at: 200,
      kind: 'arrears',
      residentId: 'r1',
      benefitCents: 0,
    });
    expect(repay.payload.topUpCents).toBe(9_000);
    expect(repay.payload.amount).toBe(9_000);
    expect(repay.payload.owedCents).toBe(6_000);
    const w3 = applyBenefit(w2, repay);
    expect(w3.treasury).toBe(0);
    expect(readSocialInsuranceState(w3).balanceCents).toBe(0);
    expect(w3.agents.r1!.balance).toBe(10_000);
    expect(readSocialInsuranceState(w3).owedBenefitCents.r1).toBe(6_000);

    // A tampered payout transaction that pays the resident more than `amount` is rejected.
    const good = socialInsuranceBenefitEvent({
      world: { ...w3, treasury: 50_000 },
      benefitId: 'medical:x',
      eventId: 'e3',
      simulationId: 's',
      sequence: 3,
      at: 300,
      kind: 'medical',
      residentId: 'r1',
      benefitCents: 500,
    });
    const tampered = {
      ...good,
      payload: {
        ...good.payload,
        transaction: {
          ...good.payload.transaction!,
          entries: good.payload.transaction!.entries.map((entry, i) =>
            i === 1 ? { ...entry, amount: entry.amount + 1 } : entry,
          ),
        },
      },
    };
    expect(() => applyBenefit(w3, tampered)).toThrow();
  });

  test('employer arrears collect only firm cash on hand and never push firm balance negative', () => {
    const w0 = worldWith({ firmBalance: 300, si: { firmArrearsCents: { f1: 1_000 } } });
    const first = socialInsuranceFirmArrearsEvent({
      world: w0,
      firmId: 'f1',
      eventId: 'fe1',
      simulationId: 's',
      sequence: 1,
      at: 100,
    })!;
    expect(first.payload.amount).toBe(300);
    expect(first.payload.arrearsCents).toBe(700);
    const w1 = applySocialInsuranceFirmProjection(w0, first);
    expect(w1.enterprises.f1!.balance).toBe(0);
    expect(readSocialInsuranceState(w1).balanceCents).toBe(300);
    expect(readSocialInsuranceState(w1).firmArrearsCents.f1).toBe(700);
    expect(
      socialInsuranceFirmArrearsEvent({
        world: w1,
        firmId: 'f1',
        eventId: 'fe2',
        simulationId: 's',
        sequence: 2,
        at: 200,
      }),
    ).toBeUndefined();
  });

  test('social contributions on split wage payments telescope to the full-period amounts with non-negative net pay', () => {
    const terms = quoteEarnedLaborCompensation({
      quotedWage: 20_000,
      laborSeconds: 3_600,
      pay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3_600 },
      social: { employeeRate: 0.1, employerRate: 0.22 },
    });
    const oneShot = socialPaymentDelta({
      terms,
      previousPaidCents: 0,
      paymentGrossCents: terms.grossCents,
      paymentTaxCents: terms.taxCents,
    });
    const chunks = [
      { gross: 8_000, tax: 0 },
      { gross: 7_000, tax: terms.taxCents },
      { gross: terms.grossCents - 15_000, tax: 0 },
    ];
    let paidSoFar = 0;
    let sumEmployee = 0;
    let sumEmployer = 0;
    for (const chunk of chunks) {
      const part = socialPaymentDelta({
        terms,
        previousPaidCents: paidSoFar,
        paymentGrossCents: chunk.gross,
        paymentTaxCents: chunk.tax,
      });
      expect(part.employeeCents).toBeLessThanOrEqual(chunk.gross - chunk.tax);
      sumEmployee += part.employeeCents;
      sumEmployer += part.employerCents;
      paidSoFar += chunk.gross;
    }
    expect(sumEmployee).toBe(oneShot.employeeCents);
    expect(sumEmployer).toBe(oneShot.employerCents);
  });
});
