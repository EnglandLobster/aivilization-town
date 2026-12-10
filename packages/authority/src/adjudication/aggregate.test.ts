import { describe, expect, test } from 'vitest';
import {
  appealAdjudication,
  courtTakesOverAdjudication,
  decideAdjudication,
  enforceAdjudication,
  notifyAdjudication,
  openAdjudication,
  settleAdjudication,
  type AdjudicationLedger,
} from './aggregate';
import type {
  AdjudicationDecision,
  AdjudicationTerms,
  EscrowAdjudicatorTerms,
} from '../adjudication';

const clause: EscrowAdjudicatorTerms = {
  version: 'escrow-adjudicator-v1',
  minimumHearingWindowMs: 100,
  minimumAppealWindowMs: 200,
  feeCapBps: 1_000,
};

const terms = (overrides: Partial<AdjudicationTerms> = {}): AdjudicationTerms => ({
  version: 'escrow-adjudicator-v1',
  termsId: 'terms-1',
  escrowId: 'escrow-1',
  escrowKind: 'escrow-order',
  escrowAmount: 100,
  adjudicatorId: 'adj-1',
  partyIds: ['r-a', 'r-b'],
  consentCap: 100,
  hearingWindowMs: 100,
  appealWindowMs: 200,
  fee: 10,
  ...overrides,
});

const decision = (overrides: Partial<AdjudicationDecision> = {}): AdjudicationDecision => ({
  version: 'escrow-adjudicator-v1',
  adjudicationId: 'adj-case-1',
  termsId: 'terms-1',
  status: 'decided',
  allocation: [
    { partyId: 'r-a', amount: 60 },
    { partyId: 'r-b', amount: 40 },
  ],
  fee: 10,
  decidedAt: 100,
  ...overrides,
});

function opened(): { ledger: AdjudicationLedger; notified: AdjudicationLedger } {
  const open = openAdjudication(
    {},
    {
      adjudicationId: 'adj-case-1',
      terms: terms(),
      clause,
      openedBy: 'r-a',
      at: 0,
    },
  );
  if (!open.accepted) throw new Error(open.reason);
  const notified = notifyAdjudication(open.value.ledger, {
    adjudicationId: 'adj-case-1',
    by: 'r-a',
    at: 0,
  });
  if (!notified.accepted) throw new Error(notified.reason);
  return { ledger: open.value.ledger, notified: notified.value.ledger };
}

describe('escrow-adjudicator-v1', () => {
  test('the adjudicator may not be a party and the windows must meet the definition floor', () => {
    const selfDeal = openAdjudication(
      {},
      {
        adjudicationId: 'x',
        terms: terms({ adjudicatorId: 'r-a' }),
        openedBy: 'r-a',
        at: 0,
      },
    );
    expect(selfDeal.accepted).toBe(false);
    const shortWindow = openAdjudication(
      {},
      {
        adjudicationId: 'x',
        terms: terms({ hearingWindowMs: 1 }),
        clause,
        openedBy: 'r-a',
        at: 0,
      },
    );
    expect(shortWindow).toEqual({ accepted: false, reason: 'hearing-window-below-floor' });
  });

  test('the hearing window must pass before a decision', () => {
    const { notified } = opened();
    const early = decideAdjudication(notified, {
      adjudicationId: 'adj-case-1',
      decision: decision(),
      hearingWindowMs: 100,
      at: 99,
    });
    expect(early).toEqual({ accepted: false, reason: 'hearing-window-open' });
    const onTime = decideAdjudication(notified, {
      adjudicationId: 'adj-case-1',
      decision: decision(),
      hearingWindowMs: 100,
      at: 100,
    });
    expect(onTime.accepted).toBe(true);
  });

  test('fine plus fee above the party consent cap is refused', () => {
    const { notified } = opened();
    const overCap = decideAdjudication(notified, {
      adjudicationId: 'adj-case-1',
      decision: decision(),
      hearingWindowMs: 100,
      at: 100,
    });
    expect(overCap.accepted).toBe(true);
    const strictTerms = terms({ consentCap: 5, fee: 2 });
    const open = openAdjudication(
      {},
      {
        adjudicationId: 'adj-case-2',
        terms: strictTerms,
        openedBy: 'r-a',
        at: 0,
      },
    );
    if (!open.accepted) throw new Error(open.reason);
    const strict = notifyAdjudication(open.value.ledger, {
      adjudicationId: 'adj-case-2',
      by: 'r-a',
      at: 0,
    });
    if (!strict.accepted) throw new Error(strict.reason);
    const refused = decideAdjudication(strict.value.ledger, {
      adjudicationId: 'adj-case-2',
      decision: decision({ adjudicationId: 'adj-case-2', fee: 2 }),
      hearingWindowMs: 100,
      at: 100,
    });
    expect(refused.accepted).toBe(false);
    if (refused.accepted) return;
    expect(refused.reason).toContain('consent-cap-exceeded');
  });

  test('the allocation sums to the escrow and the adjudicator receives only the fee', () => {
    const { notified } = opened();
    const decided = decideAdjudication(notified, {
      adjudicationId: 'adj-case-1',
      decision: decision(),
      hearingWindowMs: 100,
      at: 100,
    });
    if (!decided.accepted) throw new Error(decided.reason);
    const settlement = settleAdjudication({ decision: decided.value.decision });
    expect(settlement.total).toBe(100);
    expect(settlement.feeToAdjudicator).toBe(10);
    expect(settlement.payouts.reduce((sum, line) => sum + line.amount, 0)).toBe(90);
    expect(settlement.payouts.map((line) => line.partyId)).toEqual(['r-a', 'r-b']);
  });

  test('enforcement waits for the appeal window; a court takeover freezes and supersedes', () => {
    const { notified } = opened();
    const decided = decideAdjudication(notified, {
      adjudicationId: 'adj-case-1',
      decision: decision(),
      hearingWindowMs: 100,
      at: 100,
    });
    if (!decided.accepted) throw new Error(decided.reason);
    expect(
      enforceAdjudication(decided.value.ledger, {
        adjudicationId: 'adj-case-1',
        at: 299,
        appealWindowMs: 200,
      }),
    ).toEqual({ accepted: false, reason: 'appeal-window-open' });
    const appealed = appealAdjudication(decided.value.ledger, {
      adjudicationId: 'adj-case-1',
      by: 'r-b',
      at: 150,
      appealWindowMs: 200,
    });
    if (!appealed.accepted) throw new Error(appealed.reason);
    const taken = courtTakesOverAdjudication(appealed.value.ledger, {
      adjudicationId: 'adj-case-1',
      courtCaseId: 'case-9',
      at: 160,
      appealWindowMs: 200,
    });
    if (!taken.accepted) throw new Error(taken.reason);
    expect(
      enforceAdjudication(taken.value.ledger, {
        adjudicationId: 'adj-case-1',
        at: 400,
        appealWindowMs: 200,
      }),
    ).toEqual({ accepted: false, reason: 'court-took-over' });
  });
});
