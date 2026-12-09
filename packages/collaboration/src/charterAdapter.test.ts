import { describe, expect, test } from 'vitest';
import { collectiveExecutionRefusal } from './collectives';
import {
  collectiveCharterExecutionRefusal,
  collectiveCharterKernel,
  collectiveParticipantAgrees,
} from './charterAdapter';
import type { CollectiveCharter, CollectiveDecision, CollectivesState } from './collectiveModel';

const charter = (overrides: Partial<CollectiveCharter> = {}): CollectiveCharter => ({
  id: 'col-1',
  founderId: 'r-founder',
  title: 'Club',
  terms: 'terms',
  members: ['r-founder', 'r-member'],
  voters: ['r-founder', 'r-member'],
  threshold: 1,
  quorum: 1,
  timing: 'deadline',
  revote: false,
  revision: 1,
  version: 2,
  consents: {},
  status: 'active',
  at: 0,
  expiresAt: 1_000,
  ...overrides,
});

const decision = (overrides: Partial<CollectiveDecision> = {}): CollectiveDecision => ({
  id: 'd-1',
  collectiveId: 'col-1',
  authorId: 'r-founder',
  terms: 'exec',
  action: {
    kind: 'resource',
    capability: 'world.trade',
    resourceId: 'resource-1',
    arguments: {},
  },
  charterVersion: 2,
  voters: ['r-founder', 'r-member'],
  threshold: 1,
  quorum: 1,
  timing: 'deadline',
  revote: false,
  votes: { 'r-founder': 'yes', 'r-member': 'yes' },
  joinConsents: {},
  invitedMembers: [],
  status: 'passed',
  revision: 2,
  at: 1,
  closesAt: 2,
  executeBefore: 100,
  ...overrides,
});

const state = (overrides: Partial<CollectivesState> = {}): CollectivesState => ({
  policy: {
    version: 'resident-collectives-v2',
    maxCollectivesPerFounder: 20,
    maxOpenDecisions: 20,
    maxText: 8000,
    maxActionChars: 12000,
    maxObjectChars: 20000,
    maxHorizonMs: 30 * 86_400_000,
  },
  charters: { 'col-1': charter() },
  charterHistory: {},
  decisions: { 'd-1': decision() },
  decisionHistory: {},
  ...overrides,
});

describe('collective charter adapter', () => {
  test('the kernel holds the charter version and every member/voter grant', () => {
    const kernel = collectiveCharterKernel(charter());
    expect(kernel.revision).toBe(2);
    expect(kernel.grants.map((grant) => grant.actorId)).toEqual(['r-founder', 'r-member']);
  });

  test('member/voter mapping agrees with the legacy participant rule', () => {
    expect(collectiveParticipantAgrees(charter(), 'r-member', 1)).toBe(true);
    expect(collectiveParticipantAgrees(charter(), 'r-stranger', 1)).toBe(true);
  });

  test('every refusal reason is decision-equivalent with the old aggregate', () => {
    const cases: readonly [CollectivesState, CollectiveDecision, string, number][] = [
      [state(), decision(), 'r-member', 1],
      [state(), decision(), 'r-stranger', 1],
      [state(), decision({ status: 'open' }), 'r-member', 1],
      [state(), decision({ executeBefore: 2 }), 'r-member', 2],
      [state(), decision({ charterVersion: 1 }), 'r-member', 1],
      [
        state({ charters: { 'col-1': charter({ status: 'expired' as never }) } }),
        decision(),
        'r-member',
        1,
      ],
    ];
    for (const [current, currentDecision, actorId, at] of cases) {
      expect(collectiveCharterExecutionRefusal(current, currentDecision, actorId, at)).toBe(
        collectiveExecutionRefusal(current, currentDecision, actorId, at),
      );
    }
  });

  test('a passed member decision executes and nobody else does', () => {
    expect(collectiveExecutionRefusal(state(), decision(), 'r-member', 1)).toBeUndefined();
    expect(collectiveCharterExecutionRefusal(state(), decision(), 'r-member', 1)).toBeUndefined();
    expect(collectiveCharterExecutionRefusal(state(), decision(), 'r-stranger', 1)).toBe(
      'collective-participant-required',
    );
  });
});
