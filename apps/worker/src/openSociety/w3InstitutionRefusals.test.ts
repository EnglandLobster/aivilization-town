/**
 * W3 block Ⅰ removal drill and refusal table (evidence: scripted fixture).
 *
 * - A town without the block's keys (county v2b, or county v3 with the keys removed from its
 *   manifest) refuses every block Ⅰ operation by name and its cadences produce nothing.
 * - Without the custody key, an escrow adjudication keeps the v2b out-of-circulation funding.
 * - Every malformed or unauthorized call on an enabled town is refused by a stable name and never
 *   reaches a commit.
 */
import { describe, expect, test } from 'vitest';
import { W3_INSTITUTION_EVENT_TYPES } from '@aivilization/world';
import { createTownManifest } from './runProfile';
import { initialOpenSocietyState } from './state';
import { verifiedTownDefinition } from './townDefinition';
import {
  W3_INSTITUTION_FEATURE_OPERATION_KEYS,
  W3_INSTITUTION_OPERATION_NAMES,
  runW3InstitutionFeatureOperation,
} from './w3InstitutionOperations';
import { runW2bFeatureOperation } from './w2bFeatureOperations';
import { advanceW3Cadences } from './w3Cadences';
import type { OpenSocietyManifest } from './types';

const BLOCK_ONE_KEYS = new Set<string>(Object.values(W3_INSTITUTION_FEATURE_OPERATION_KEYS));

function contextFor(
  manifest: OpenSocietyManifest,
  actorId: string,
  payload: Record<string, unknown>,
) {
  return {
    state: initialOpenSocietyState(manifest),
    manifest,
    definition: verifiedTownDefinition(manifest),
    actorId,
    requestId: 'w3b1-refusal',
    payload,
  };
}

describe('W3 block Ⅰ removal drill', () => {
  const v2b = createTownManifest({ profile: 'county-v2b', count: 150, seed: 'w3b1-drill' });
  const v3 = createTownManifest({ profile: 'county-v3', count: 150, seed: 'w3b1-drill' });
  const unplugged: OpenSocietyManifest = {
    ...v3,
    enabledW3Features: (v3.enabledW3Features ?? []).filter((key) => !BLOCK_ONE_KEYS.has(key)),
  };
  const actor = Object.keys(v3.initialWorld.agents).sort()[0]!;

  test('a town without the keys refuses every block Ⅰ operation by name', () => {
    expect(v2b.enabledW3Features).toBeUndefined();
    for (const manifest of [v2b, unplugged])
      for (const operation of W3_INSTITUTION_OPERATION_NAMES)
        expect(
          runW3InstitutionFeatureOperation(operation, contextFor(manifest, actor, {})),
        ).toEqual({
          kind: 'refused',
          reason: 'feature-not-enabled',
        });
  });

  test('unknown names are not this block’s and the cadences of an unplugged town are silent', () => {
    expect(
      runW3InstitutionFeatureOperation('mortgage.issue', contextFor(v3, actor, {})),
    ).toBeUndefined();
    const state = initialOpenSocietyState(unplugged);
    // The other blocks' cadences still run in the unplugged town (they are merged into one
    // scheduler since W3.F); not one of them is a block Ⅰ fact.
    const unpluggedEvents =
      advanceW3Cadences({
        state,
        manifest: unplugged,
        requestId: 'r',
        from: 0,
        now: 400 * 86_400_000,
      })?.worldEvents ?? [];
    expect(unpluggedEvents.filter((event) => W3_INSTITUTION_EVENT_TYPES.has(event.type))).toEqual(
      [],
    );
    expect(
      advanceW3Cadences({
        state: initialOpenSocietyState(v2b),
        manifest: v2b,
        requestId: 'r',
        from: 0,
        now: 400 * 86_400_000,
      }),
    ).toBeUndefined();
  });

  test('without the custody key an escrow keeps the v2b out-of-circulation funding', () => {
    const noCustody: OpenSocietyManifest = {
      ...v3,
      enabledW3Features: (v3.enabledW3Features ?? []).filter((key) => key !== 'court-custody-v1'),
    };
    const agents = Object.keys(noCustody.initialWorld.agents).sort();
    const [a, b, judge] = [agents[0]!, agents[1]!, agents[2]!];
    const terms = { adjudicatorId: judge, escrowAmount: 10, fee: 0, consentCap: 10 };
    const state = initialOpenSocietyState(noCustody);
    const definition = verifiedTownDefinition(noCustody);
    const first = runW2bFeatureOperation('adjudication.open', {
      state,
      manifest: noCustody,
      definition,
      actorId: a,
      requestId: 'escrow-1',
      payload: { ...terms, counterpartyId: b },
    });
    expect(first.kind).toBe('commit');
    const consents = first.kind === 'commit' ? (first.effects.featureConsents?.recorded ?? []) : [];
    const withConsent = {
      ...state,
      featureConsents: Object.fromEntries(consents.map((consent) => [consent.key, consent])),
    };
    const second = runW2bFeatureOperation('adjudication.open', {
      state: withConsent,
      manifest: noCustody,
      definition,
      actorId: b,
      requestId: 'escrow-2',
      payload: { ...terms, counterpartyId: a, funderId: a },
    });
    expect(second.kind).toBe('commit');
    const types =
      second.kind === 'commit' ? (second.effects.worldEvents ?? []).map((event) => event.type) : [];
    expect(types).not.toContain('CustodyOpened');
    const opened =
      second.kind === 'commit'
        ? (second.effects.worldEvents ?? []).find((event) => event.type === 'AdjudicationOpened')
        : undefined;
    expect((opened?.payload as { escrowFunding?: unknown }).escrowFunding).toBeDefined();
  });
});

describe('W3 block Ⅰ refusal table', () => {
  const v3 = createTownManifest({ profile: 'county-v3', count: 150, seed: 'w3b1-table' });
  const agents = Object.keys(v3.initialWorld.agents).sort();
  const actor = agents[0]!;
  const other = agents[1]!;
  const table: readonly [string, Record<string, unknown>, string][] = [
    ['custody.release', {}, 'custody:custodyId'],
    ['custody.release', { custodyId: 'custody:case:x', allocation: [] }, 'custody:unknown'],
    [
      'custody.release',
      { custodyId: 'custody:case:x', allocation: [{ partyId: other }] },
      'custody:allocation',
    ],
    ['custody.read', { custodyId: 'nope' }, 'custody:unknown'],
    ['auction.buy', { auctionId: 'a' }, 'auction:bid'],
    ['auction.buy', { auctionId: 'a', bid: 5 }, 'auction:unknown'],
    ['insolvency.file', {}, 'insolvency:debtorId'],
    ['insolvency.file', { debtorId: other, factRefs: 'x' }, 'insolvency:factRefs'],
    ['insolvency.file', { debtorId: other, factRefs: [] }, 'insolvency:debtor-not-eligible'],
    [
      'insolvency.file',
      { debtorId: other, factRefs: ['loan:none'] },
      'insolvency:unresolved-fact:loan:none',
    ],
    ['insolvency.accept', { caseId: 'c' }, 'insolvency:administratorId'],
    ['insolvency.accept', { caseId: 'c', administratorId: other }, 'insolvency:unknown-case'],
    [
      'insolvency.claim',
      { caseId: 'c', tier: 'wages', amount: -1, factRefs: ['x'] },
      'insolvency:amount',
    ],
    [
      'insolvency.claim',
      { caseId: 'c', tier: 'wages', amount: 5, factRefs: [] },
      'insolvency:factRefs',
    ],
    [
      'insolvency.claim',
      { caseId: 'c', tier: 'wages', amount: 5, factRefs: ['x'] },
      'insolvency:unknown-case',
    ],
    ['insolvency.review', { caseId: 'c', claimId: 'k', verdict: 'maybe' }, 'insolvency:verdict'],
    [
      'insolvency.rule',
      { caseId: 'c', claimId: 'k', admittedAmount: 1.5 },
      'insolvency:admittedAmount',
    ],
    ['insolvency.plan', { caseId: 'c', kind: 'merger' }, 'insolvency:kind'],
    [
      'insolvency.plan',
      { caseId: 'c', kind: 'reorganization', reorganizationLines: [{ creditorId: other }] },
      'insolvency:reorganization-line',
    ],
    ['insolvency.vote', { caseId: 'c', approve: 'yes' }, 'insolvency:approve'],
    ['insolvency.liquidate', { caseId: 'c', lots: 'all' }, 'insolvency:lots'],
    ['insolvency.liquidate', { caseId: 'c', lots: [{ commodity: 'flour' }] }, 'insolvency:lot'],
    ['insolvency.distribute', { caseId: 'c', fee: 1.5 }, 'insolvency:fee'],
    ['insolvency.distribute', { caseId: 'c', fee: 0 }, 'insolvency:unknown-case'],
    ['insolvency.read', { caseId: 'c' }, 'insolvency:unknown-case'],
    ['claim.assign', { claimId: 'k' }, 'claims:price'],
    ['claim.assign', { claimId: 'k', price: 1, assigneeId: actor }, 'claims:parties'],
    ['claim.assign', { claimId: 'k', price: 1, assigneeId: other }, 'claims:unknown-claim'],
    ['claim.read', { claimId: 'k' }, 'claims:unknown-claim'],
    ['covenant.register', { kind: 'non-everything' }, 'covenant:kind'],
    [
      'covenant.register',
      { kind: 'non-compete', counterpartyId: 'nobody' },
      'covenant:unknown-counterparty',
    ],
    [
      'covenant.register',
      {
        kind: 'non-compete',
        counterpartyId: other,
        restrictedPartyId: 'third',
        adjudicatorId: 'x',
        damagesCap: 1,
        termDays: 1,
      },
      'covenant:restricted-party-must-be-a-party',
    ],
    [
      'covenant.register',
      {
        kind: 'non-compete',
        counterpartyId: other,
        restrictedPartyId: actor,
        adjudicatorId: agents[2],
        damagesCap: 1,
        termDays: 30,
        compensationPerMonth: 150,
      },
      'covenant:scope-required',
    ],
    [
      'covenant.register',
      {
        kind: 'non-compete',
        counterpartyId: other,
        restrictedPartyId: actor,
        adjudicatorId: agents[2],
        damagesCap: 1,
        termDays: 900,
        compensationPerMonth: 150,
        scope: { occupationTags: ['chef'] },
      },
      'covenant:term-above-cap',
    ],
    [
      'covenant.register',
      {
        kind: 'non-compete',
        counterpartyId: other,
        restrictedPartyId: actor,
        adjudicatorId: agents[2],
        damagesCap: 1,
        termDays: 30,
        compensationPerMonth: 50,
        scope: { occupationTags: ['chef'] },
      },
      'covenant:compensation-below-floor',
    ],
    ['covenant.breach', { covenantId: 'k', factRefs: [] }, 'covenant:factRefs'],
    ['covenant.breach', { covenantId: 'k', factRefs: ['x'] }, 'covenant:unknown'],
    ['covenant.relief', { covenantId: 'k', breachId: 'b', amount: 0 }, 'covenant:amount'],
    ['covenant.relief', { covenantId: 'k', breachId: 'b', amount: 5 }, 'covenant:unknown'],
    ['covenant.enforce', { covenantId: 'k' }, 'covenant:payload'],
    ['constitution.propose', { components: [] }, 'constitution:components'],
    [
      'constitution.propose',
      { components: [{ componentId: 'x', kind: 'king' }] },
      'constitution:component-not-in-closed-set',
    ],
    [
      'constitution.propose',
      { components: [{ componentId: 'x', kind: 'office' }] },
      'constitution:office:acts',
    ],
    [
      'constitution.propose',
      {
        components: [{ componentId: 'x', kind: 'office', publicActs: ['pay'] }],
        repeals: ['nothing'],
      },
      'constitution:repeal-unknown-component',
    ],
    [
      'constitution.propose',
      {
        components: [{ componentId: 'x', kind: 'office', publicActs: ['pay'] }],
        publicNoticeDays: 2,
      },
      'constitution:notice-below-floor',
    ],
    ['constitution.vote', { measureId: 'm', approve: true }, 'constitution:unknown-measure'],
    ['constitution.decide', { measureId: 'm' }, 'constitution:unknown-measure'],
    ['constitution.read', { measureId: 'm' }, 'constitution:unknown-measure'],
    ['debt.propose', { principal: 0 }, 'public-debt:principal'],
    [
      'debt.propose',
      { principal: 10, couponBps: 100, termDays: 30, purpose: ['roads'] },
      'constitution:proposer-holds-no-debt-office',
    ],
    ['debt.issue', {}, 'public-debt:resolutionId'],
    ['debt.issue', { resolutionId: 'r' }, 'public-debt:not-a-debt-office-holder'],
    ['debt.subscribe', { issuanceId: 'i', amount: 5 }, 'public-debt:unknown-issuance'],
    [
      'debt.subscribe',
      { issuanceId: 'i', amount: 5, enterpriseId: 'firm' },
      'public-debt:not-the-owner',
    ],
    ['debt.place-outside', { issuanceId: 'i', amount: 5 }, 'public-debt:not-a-debt-office-holder'],
    [
      'public.spend',
      { service: 'roads', payeeId: other, amount: 5 },
      'public-spend:not-a-budget-office-holder',
    ],
    ['public.spend', { service: 'roads', payeeId: other }, 'public-spend:amount'],
    ['ledger.post', { enterpriseId: 'nope' }, 'ledger:unknown-enterprise'],
    ['ledger.statement', {}, 'ledger:enterpriseId'],
  ];

  test.each(table)('%s %j is refused as %s', (operation, payload, reason) => {
    const context = contextFor(v3, actor, payload);
    const outcome = runW3InstitutionFeatureOperation(operation, context);
    expect(outcome).toEqual({ kind: 'refused', reason });
  });
});
