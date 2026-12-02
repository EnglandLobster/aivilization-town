import { expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import type { PublicProposal } from '@aivilization/governance';
import { createPublicServicesState, type OccupationCatalog } from '@aivilization/society';
import { createWorldProjection } from './projection';
import { applyServicesAction, decideServicesAction } from './publicServices';

const village: OccupationCatalog = {
  occupations: ['Fisher', 'Ferryman'].map((name, i) => ({
    name,
    jobTier: 1,
    minResidentialTier: 1,
    educationFloor: 0,
    eligibilityShare: 1,
    baseWage: 30 + i,
    wageRegime: 'static' as const,
    source: 'test village',
  })),
};
const care = { feePerHour: 5, publicShare: 0, capacityPerHour: 1 };

test('the services applier replays a decided change without any catalog; deciding it needs the town’s', () => {
  const w = {
    ...createWorldProjection({ agents: [] }),
    publicServices: createPublicServicesState({
      at: 0,
      terms: { wagesPerHour: { Fisher: 5, Ferryman: 6 }, care },
      occupations: village,
    }),
  };
  const proposal: PublicProposal = {
    id: 'raise',
    revision: 1,
    authorId: 'a',
    text: 'Pay the ferry more',
    action: {
      kind: 'set-services',
      expectedRevision: 1,
      // Any key order: the recorded change follows the catalog's order.
      terms: { wagesPerHour: { Ferryman: 9, Fisher: 5 }, care },
    },
    procedureRevision: 1,
    procedure: {
      electorate: ['a'],
      minimumTurnout: 1,
      minimumYes: 1,
      allowVoteChanges: false,
      minimumVotingMs: 1,
      maximumVotingMs: 10,
      executionWindowMs: 10,
      executors: 'electorate',
    },
    createdAt: 0,
    closesAt: 1,
    expiresAt: 11,
    votes: {},
    voteChanges: {},
    status: 'approved',
  };
  expect(decideServicesAction(w, proposal, 'a', V0_OCCUPATIONS)).toEqual({
    accepted: false,
    reason: 'public-services-terms-outside-bounds',
  });
  const decided = decideServicesAction(w, proposal, 'a', village);
  if (!decided.accepted) throw Error(decided.reason);
  expect(Object.keys(decided.change.next.terms.wagesPerHour)).toEqual(['Fisher', 'Ferryman']);
  const next = applyServicesAction(w, proposal, 'a', decided.change);
  expect(next.publicServices!.current).toEqual(decided.change.next);
  expect(() =>
    applyServicesAction(w, proposal, 'a', {
      ...decided.change,
      next: {
        ...decided.change.next,
        terms: { ...decided.change.next.terms, wagesPerHour: { Fisher: 5, Ferryman: 10 } },
      },
    }),
  ).toThrow('public-services-effect-mismatch');
});
