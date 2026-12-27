import { expect, test } from 'vitest';
import { resolveRecruitmentCycle } from './recruitment';

test('each gets the post they asked for first as far as there is one, and a barred one none', () => {
  const asks = (agentId: string, occupationName: string, submittedAt: number, id: string) => ({
    applicationId: id,
    agentId,
    occupationName,
    educationScore: 100,
    residentialTier: 1,
    submittedAt,
  });
  // new-towns-2: three posts asked for in one wake, the teacher's first, and made a nurse at midnight.
  const { resolutions } = resolveRecruitmentCycle({
    applications: [
      asks('first', 'teacher', 1, 'z'),
      asks('first', 'nurse', 1, 'a'),
      asks('second', 'nurse', 2, 'b'),
      asks('owner', 'teacher', 0, 'c'),
    ],
    policy: {
      policyVersion: 'v',
      cycleDurationMs: 1_000,
      defaultOccupationCapacity: 1,
      occupationCapacityOverrides: {},
    },
    barred: new Set(['owner']),
  });
  expect(
    resolutions.map(({ agentId, occupationName, reason }) => [agentId, occupationName, reason]),
  ).toEqual([
    ['first', 'nurse', 'agent-matched-elsewhere'],
    ['second', 'nurse', 'competitive-match'],
    ['owner', 'teacher', 'not-eligible'],
    ['first', 'teacher', 'competitive-match'],
  ]);
});
