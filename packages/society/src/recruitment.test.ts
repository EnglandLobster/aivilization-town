import { expect, test } from 'vitest';
import { resolveRecruitmentCycle } from './recruitment';

test('whoever took a job after applying is passed over, and the post goes to the next', () => {
  // Town-1: hired by the noodle shop in the afternoon, made nurse as well at midnight.
  const application = (agentId: string, submittedAt: number) => ({
    applicationId: `by-${agentId}`,
    agentId,
    occupationName: 'nurse',
    educationScore: 100,
    residentialTier: 1,
    submittedAt,
  });
  const { resolutions } = resolveRecruitmentCycle({
    applications: [application('first', 1), application('second', 2)],
    policy: {
      policyVersion: 'v',
      cycleDurationMs: 1_000,
      defaultOccupationCapacity: 1,
      occupationCapacityOverrides: {},
    },
    employed: new Set(['first']),
  });
  expect(resolutions.map(({ agentId, status, reason }) => [agentId, status, reason])).toEqual([
    ['first', 'rejected', 'agent-matched-elsewhere'],
    ['second', 'accepted', 'competitive-match'],
  ]);
});
