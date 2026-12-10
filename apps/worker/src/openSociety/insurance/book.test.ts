import { describe, expect, test } from 'vitest';
import type { LossFact } from '@aivilization/materials';
import {
  addLossFacts,
  aggregateLossFor,
  emptyInsuranceBook,
  priorClaimsFor,
  recordClaim,
  recordRefusal,
} from './book';

const loss = (lossId: string, replacementValue: number): LossFact => ({
  version: 'loss-facts-v1',
  lossId,
  cause: 'fire',
  subjectId: 'b-1',
  at: 1,
  replacementValue,
  premises: [],
  inventory: [],
  injuries: [],
});

describe('insurance book', () => {
  test('folds policies, claims, refusals and loss facts without a second ledger', () => {
    let book = emptyInsuranceBook();
    book = addLossFacts(book, [loss('loss-1', 500), loss('loss-2', 700)]);
    expect(() => addLossFacts(book, [loss('loss-1', 500)])).toThrow('duplicate-loss-fact');
    book = recordClaim(book, {
      claimId: 'c-1',
      policyId: 'policy-1',
      claimantId: 'r-1',
      lossFactIds: ['loss-1'],
      amount: 400,
      bopFlow: {
        version: 'balance-of-payments-v3',
        category: 'insurance-claim',
        amount: 400,
        fromId: 'outside:insurance-port',
        toId: 'agent:r-1',
        policyId: 'policy-1',
        claimId: 'c-1',
        at: 2,
      },
      at: 2,
    });
    book = recordRefusal(book, {
      claimId: 'c-2',
      policyId: 'policy-1',
      reason: 'below-attachment',
      at: 3,
    });
    expect(priorClaimsFor(book, 'policy-1')).toEqual([{ claimId: 'c-1', amount: 400 }]);
    expect(book.refusals).toHaveLength(1);
    expect(
      aggregateLossFor(book, 'policy-1', [
        { lossId: 'loss-2', subjectId: 'b-1', at: 1, replacementValue: 700 },
      ]),
    ).toBe(1_200);
  });
});
