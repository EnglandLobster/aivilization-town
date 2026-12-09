import { describe, expect, test } from 'vitest';
import {
  addBopV2Line,
  assertBopV2Identity,
  bopV2Totals,
  emptyBopV2Fold,
} from './balanceOfPaymentsV2';

describe('balance of payments v2 classes', () => {
  test('visitor spending and transfer schedules are folded into their own classes', () => {
    const fold = addBopV2Line(
      addBopV2Line(emptyBopV2Fold(), {
        class: 'visitor-spending',
        direction: 'in',
        amount: 50,
        period: 'day-1',
      }),
      { class: 'transfer-schedule', direction: 'in', amount: 120, period: 'pension-v2:0' },
    );
    const totals = bopV2Totals(fold);
    expect(totals.visitorSpending).toBe(50);
    expect(totals.transferSchedule).toBe(120);
    expect(totals.unclassified).toBe(0);
  });

  test('the identity holds when the supply change equals the net new-class inflow', () => {
    let fold = addBopV2Line(emptyBopV2Fold(), {
      class: 'visitor-spending',
      direction: 'in',
      amount: 30,
      period: 'p',
    });
    fold = addBopV2Line(fold, {
      class: 'transfer-schedule',
      direction: 'in',
      amount: 120,
      period: 'p',
    });
    expect(() => assertBopV2Identity({ fold, moneySupplyChange: 150 })).not.toThrow();
    expect(() => assertBopV2Identity({ fold, moneySupplyChange: 100 })).toThrow(
      'invalid-bop-v2-identity',
    );
  });

  test('an unclassified amount is refused at the line boundary', () => {
    expect(() =>
      addBopV2Line(emptyBopV2Fold(), {
        class: 'unclassified' as never,
        direction: 'in',
        amount: 1,
        period: 'p',
      }),
    ).toThrow('invalid-bop-v2-line:class');
  });
});
