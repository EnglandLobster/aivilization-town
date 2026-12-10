/** Every refusal of the escrow-adjudicator procedure, and the frozen and enforced end states. */
import { describe, expect, test } from 'vitest';
import {
  appealAdjudication,
  courtTakesOverAdjudication,
  decideAdjudication,
  defendAdjudication,
  enforceAdjudication,
  notifyAdjudication,
  openAdjudication,
  type AdjudicationLedger,
} from './aggregate';
import {
  assertAdjudicationDecision,
  type AdjudicationDecision,
  type AdjudicationTerms,
} from '../adjudication';

const terms: AdjudicationTerms = {
  version: 'escrow-adjudicator-v1',
  termsId: 't',
  escrowId: 'e',
  escrowKind: 'escrow-order',
  escrowAmount: 100,
  adjudicatorId: 'j',
  partyIds: ['a', 'b'],
  consentCap: 60,
  hearingWindowMs: 10,
  appealWindowMs: 20,
  fee: 5,
};
const decision = (change: Partial<AdjudicationDecision> = {}): AdjudicationDecision => ({
  version: 'escrow-adjudicator-v1',
  adjudicationId: 'x',
  termsId: 't',
  status: 'decided',
  allocation: [
    { partyId: 'a', amount: 60 },
    { partyId: 'b', amount: 40 },
  ],
  fee: 5,
  decidedAt: 15,
  ...change,
});

function value<T>(result: { accepted: true; value: T } | { accepted: false; reason: string }): T {
  if (!result.accepted) throw new Error(result.reason);
  return result.value;
}
const reason = (result: { accepted: boolean; reason?: string }) =>
  result.accepted ? 'accepted' : result.reason;

describe('escrow adjudication refusals', () => {
  test('opening, notice, defence, decision, appeal and enforcement refuse out of order', () => {
    const empty: AdjudicationLedger = {};
    expect(
      reason(openAdjudication(empty, { adjudicationId: '', terms, openedBy: 'a', at: 0 })),
    ).toBe('invalid-adjudication-id');
    expect(
      reason(openAdjudication(empty, { adjudicationId: 'x', terms, openedBy: 'a', at: -1 })),
    ).toBe('invalid-opened-at');
    expect(
      reason(openAdjudication(empty, { adjudicationId: 'x', terms, openedBy: 'z', at: 0 })),
    ).toBe('opener-not-party');
    let ledger = value(
      openAdjudication(empty, { adjudicationId: 'x', terms, openedBy: 'a', at: 0 }),
    ).ledger;
    expect(
      reason(openAdjudication(ledger, { adjudicationId: 'x', terms, openedBy: 'a', at: 0 })),
    ).toBe('duplicate-adjudication');
    expect(reason(notifyAdjudication(ledger, { adjudicationId: 'none', by: 'a', at: 1 }))).toBe(
      'unknown-adjudication',
    );
    expect(reason(notifyAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: -1 }))).toBe(
      'invalid-notified-at',
    );
    expect(
      reason(
        defendAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: 1, hearingWindowMs: 10 }),
      ),
    ).toBe('illegal-status:opened');
    ledger = value(notifyAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: 1 })).ledger;
    expect(reason(notifyAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: 1 }))).toBe(
      'illegal-status:notified',
    );
    expect(
      reason(
        defendAdjudication(ledger, { adjudicationId: 'x', by: 'z', at: 2, hearingWindowMs: 10 }),
      ),
    ).toBe('not-party');
    expect(
      reason(
        defendAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: 99, hearingWindowMs: 10 }),
      ),
    ).toBe('hearing-window-closed');
    const decide = (d: AdjudicationDecision, at = 15) =>
      decideAdjudication(ledger, { adjudicationId: 'x', decision: d, hearingWindowMs: 10, at });
    expect(reason(decide(decision(), 5))).toBe('hearing-window-open');
    expect(reason(decide(decision({ termsId: 'other' })))).toBe('terms-mismatch');
    expect(reason(decide(decision({ allocation: [{ partyId: 'a', amount: 1 }] })))).toContain(
      'sum',
    );
    expect(
      reason(
        decide(
          decision({
            allocation: [
              { partyId: 'a', amount: 50 },
              { partyId: 'j', amount: 50 },
            ],
          }),
        ),
      ),
    ).toContain('invalid-adjudication-decision');
    expect(
      reason(enforceAdjudication(ledger, { adjudicationId: 'x', appealWindowMs: 20, at: 50 })),
    ).toContain('illegal-status');
    ledger = value(decide(decision())).ledger;
    expect(
      reason(
        appealAdjudication(ledger, { adjudicationId: 'x', by: 'z', at: 16, appealWindowMs: 20 }),
      ),
    ).toBe('not-party');
    expect(
      reason(
        appealAdjudication(ledger, { adjudicationId: 'x', by: 'a', at: 99, appealWindowMs: 20 }),
      ),
    ).toBe('appeal-window-closed');
    expect(
      reason(enforceAdjudication(ledger, { adjudicationId: 'x', appealWindowMs: 20, at: 16 })),
    ).toBe('appeal-window-open');
    expect(
      reason(
        courtTakesOverAdjudication(ledger, {
          adjudicationId: 'x',
          courtCaseId: '',
          at: 16,
          appealWindowMs: 20,
        }),
      ),
    ).toBe('invalid-court-case');
    const enforced = value(
      enforceAdjudication(ledger, { adjudicationId: 'x', appealWindowMs: 20, at: 40 }),
    ).ledger;
    expect(
      reason(enforceAdjudication(enforced, { adjudicationId: 'x', appealWindowMs: 20, at: 41 })),
    ).toBe('already-enforced');
    const appealed = value(
      appealAdjudication(ledger, { adjudicationId: 'x', by: 'b', at: 16, appealWindowMs: 20 }),
    ).ledger;
    expect(
      reason(enforceAdjudication(appealed, { adjudicationId: 'x', appealWindowMs: 20, at: 40 })),
    ).not.toBe('accepted');
    const court = value(
      courtTakesOverAdjudication(ledger, {
        adjudicationId: 'x',
        courtCaseId: 'case',
        at: 16,
        appealWindowMs: 20,
      }),
    ).ledger;
    expect(
      reason(enforceAdjudication(court, { adjudicationId: 'x', appealWindowMs: 20, at: 40 })),
    ).toBe('court-took-over');
  });

  test('decisions are checked structurally', () => {
    const cases: readonly [Partial<Record<keyof AdjudicationDecision, unknown>>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ adjudicationId: '' }, 'identity'],
      [{ status: 'nope' }, 'status'],
      [{ decidedAt: -1 }, 'decided-at'],
      [{ fee: -1 }, 'fee'],
      [{ allocation: 'x' }, 'allocation'],
      [{ allocation: [{ partyId: '', amount: 1 }] }, 'line'],
      [{ fee: 70 }, 'cap'],
    ];
    for (const [change, why] of cases)
      expect(() =>
        assertAdjudicationDecision({ ...decision(), ...change } as never, terms),
      ).toThrow(why);
    expect(() => assertAdjudicationDecision(null as never)).toThrow('shape');
  });
});
