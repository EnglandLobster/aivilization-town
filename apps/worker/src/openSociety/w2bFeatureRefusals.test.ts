/**
 * Every W2b resident act refuses a malformed or unauthorised call by name, moves nothing and
 * commits nothing (W2b integration). A town without the feature refuses the operation itself.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function open(profile: 'county-v2b' | 'county-v2' | 'town-v1') {
  const root = mkdtempSync(join(tmpdir(), `w2b-refusals-${profile}-`));
  roots.push(root);
  const manifest =
    profile === 'town-v1'
      ? createTownManifest({ count: 3 })
      : createTownManifest({ profile, count: 150, seed: 'w2b-refusals' });
  return { manifest, runtime: new OpenSocietyRuntime(root, manifest) };
}

describe('W2b feature refusals', () => {
  test('malformed and unauthorised calls are refused by name and commit nothing', () => {
    const { manifest, runtime } = open('county-v2b');
    try {
      const [a, b] = manifest.residents.map((resident) => resident.id) as [string, string];
      let n = 0;
      const refuse = (actor: string, operation: string, payload: unknown, reason: string) => {
        const revision = runtime.state.revision;
        runtime.beginTurn(actor);
        const before = runtime.state.revision;
        const result = runtime.invoke(actor, {
          name: 'feature.invoke',
          arguments: {
            operation,
            payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
          },
          requestId: `refuse-${++n}`,
        });
        expect(runtime.state.revision, `${operation} committed`).toBe(before);
        runtime.finishTurn(actor, { summary: 'refusal test' });
        expect(result.ok, `${operation} ${JSON.stringify(payload)}`).toBe(false);
        expect(result.error ?? '', operation).toContain(reason);
        void revision;
      };
      const cases: readonly [string, unknown, string][] = [
        ['insurance.buy', { replacementValue: -1 }, 'insurance:replacement-value'],
        ['insurance.buy', { replacementValue: 10, termDays: 999 }, 'insurance:term-days'],
        ['insurance.buy', { replacementValue: 10, deductible: -3 }, 'insurance:deductible'],
        ['insurance.buy', { subjectId: '', replacementValue: 10 }, 'insurance:subject'],
        [
          'insurance.claim',
          { policyId: 'none', lossFactIds: [], claimedAmount: 1 },
          'unknown-policy',
        ],
        ['attestation.issue', { subjectId: 'nobody' }, 'attestation:unknown-subject'],
        ['attestation.issue', { subjectId: b, factRefs: 'x' }, 'attestation:refs'],
        ['attestation.issue', { subjectId: b, polarity: 'loud' }, 'attestation:polarity'],
        ['attestation.issue', { subjectId: b, text: 4 }, 'attestation:text'],
        ['attestation.issue', { subjectId: b, factRefs: ['no-such-fact'] }, 'unresolvable-fact'],
        ['attestation.reply', { attestationId: 'x' }, 'attestation:payload'],
        ['attestation.reply', { attestationId: 'x', text: 'hi' }, 'attestation:'],
        ['attestation.revoke', {}, 'attestation:payload'],
        ['attestation.revoke', { attestationId: 'x' }, 'attestation:'],
        ['adjudication.open', { counterpartyId: 'nobody' }, 'unknown-counterparty'],
        [
          'adjudication.open',
          { counterpartyId: b, adjudicatorId: 'nobody' },
          'unknown-adjudicator',
        ],
        [
          'adjudication.open',
          { counterpartyId: b, adjudicatorId: b, escrowAmount: 0 },
          'escrow-amount',
        ],
        [
          'adjudication.open',
          { counterpartyId: b, adjudicatorId: b, escrowAmount: 5, fee: -1, consentCap: 1 },
          'adjudication:fee',
        ],
        [
          'adjudication.open',
          {
            counterpartyId: b,
            adjudicatorId: b,
            escrowAmount: 5,
            fee: 1,
            consentCap: 1,
            funderId: 'x',
          },
          'funder-must-be-a-party',
        ],
        ['adjudication.defend', {}, 'adjudication:payload'],
        ['adjudication.defend', { adjudicationId: 'x' }, 'adjudication:'],
        ['adjudication.decide', {}, 'adjudication:payload'],
        ['adjudication.decide', { adjudicationId: 'x' }, 'adjudication:unknown'],
        ['adjudication.enforce', {}, 'adjudication:payload'],
        ['adjudication.enforce', { adjudicationId: 'x' }, 'adjudication:unknown'],
        ['commons.license', { quota: -1 }, 'commons:quota'],
        ['commons.license', { parcelId: 'no-parcel' }, 'feature-not-defined'],
        ['commons.harvest', { effort: 99 }, 'commons:effort'],
        ['commons.harvest', {}, 'commons:no-active-licence'],
        ['commons.survey', { visibility: 'shouted' }, 'commons:visibility'],
        ['research.start', {}, 'research:parent'],
        ['research.start', { parentArtifactId: 'recipe:noodles', lawId: 'none' }, 'unknown-law'],
        [
          'research.start',
          { parentArtifactId: 'recipe:noodles', lawId: 'make-noodles', substitutions: [] },
          'research:substitutions',
        ],
        [
          'research.start',
          {
            parentArtifactId: 'recipe:noodles',
            lawId: 'make-noodles',
            substitutions: [{ commodity: '面粉', quantity: 1 }],
            technique: { technique: 'x' },
          },
          'research:technique',
        ],
        [
          'research.start',
          {
            parentArtifactId: 'recipe:noodles',
            lawId: 'make-noodles',
            substitutions: [{ commodity: '面粉', quantity: 1e9 }],
          },
          'missing-input',
        ],
        ['research.complete', { trialId: 'none' }, 'research:unknown-trial'],
        ['invention.register', { trialId: 'none' }, 'invention:trial-not-completed'],
        ['knowledge.teach', { artifactId: 'none' }, 'knowledge:unknown-artifact'],
        ['knowledge.license', { artifactId: 'none' }, 'knowledge:unknown-artifact'],
        ['contacts.exchange', { otherId: 'nobody' }, 'contacts:unknown-person'],
        ['contacts.exchange', { otherId: a }, 'contacts:self'],
        ['introduction.propose', { partyIds: [b] }, 'introduction:parties'],
        ['introduction.propose', { partyIds: [b, 'x'], factRefs: 3 }, 'introduction:fact-refs'],
        ['introduction.propose', { partyIds: [b, 'nobody'] }, 'introduction:'],
        ['introduction.accept', { introductionId: 'none' }, 'introduction:unknown'],
        ['notice.post', { body: 4 }, 'notice:body'],
        ['notice.post', { body: '' }, 'notice:'],
        ['notice.withdraw', { noticeId: 'none' }, 'notice:unknown'],
        ['venue.open', {}, 'venue:premises'],
        ['venue.open', { premisesId: 'p', serviceLabel: 3 }, 'venue:service-label'],
        ['venue.open', { premisesId: 'p', serviceLabel: 'x', unitPrice: -1 }, 'venue:unit-price'],
        [
          'venue.open',
          { premisesId: 'nowhere', serviceLabel: 'x', unitPrice: 1 },
          'unknown-premises',
        ],
        [
          'venue.open',
          { premisesId: 'parcel-e-noodle-shop', serviceLabel: 'x', unitPrice: 1 },
          'premises-not-held',
        ],
        ['venue.book', { venueId: 'none' }, 'venue:unknown-venue'],
        ['bundle.publish', { items: 'x' }, 'bundle:items'],
        [
          'bundle.publish',
          { items: [{ commodity: '大米', quantity: 1 }], price: 0 },
          'bundle:price',
        ],
        [
          'bundle.publish',
          { items: [{ commodity: '大米', quantity: 1 }], price: 1, enterpriseId: 'nope' },
          'bundle:unknown-enterprise',
        ],
        [
          'bundle.publish',
          { items: [{ commodity: 'unobtainium', quantity: 1 }], price: 1 },
          'bundle:unknown-good',
        ],
        [
          'bundle.publish',
          { items: [{ commodity: '大米', quantity: 1 }], price: 1, card: 3 },
          'bundle:card',
        ],
        [
          'bundle.publish',
          { items: [{ commodity: '大米', quantity: 1 }], price: 1, card: { uses: 999, price: 1 } },
          'bundle:card-uses',
        ],
        [
          'bundle.publish',
          { items: [{ commodity: '大米', quantity: 1 }], price: 1, card: { uses: 2, price: 0 } },
          'bundle:card-price',
        ],
        [
          'bundle.publish',
          {
            items: [{ commodity: '大米', quantity: 1 }],
            price: 1,
            card: { uses: 2, price: 3, validDays: 9999 },
          },
          'bundle:card-validity',
        ],
        ['bundle.buy', { bundleId: 'none', quantity: 0 }, 'bundle:quantity'],
        ['bundle.buy', { bundleId: 'none' }, 'bundle:unknown-bundle'],
        ['card.buy', { bundleId: 'none' }, 'prepaid-card:unknown-bundle'],
        ['card.redeem', { cardId: 'none', uses: 0 }, 'prepaid-card:uses'],
        ['card.redeem', { cardId: 'none' }, 'prepaid-card:unknown-card'],
        ['card.refund', { cardId: 'none' }, 'prepaid-card:unknown-card'],
      ];
      for (const [operation, payload, reason] of cases) refuse(a, operation, payload, reason);
      // A bundle that names more goods than the clause allows, and a payload that is not JSON.
      refuse(
        a,
        'bundle.publish',
        {
          items: Array.from({ length: 9 }, (_, i) => ({ commodity: `g${i}`, quantity: 1 })),
          price: 1,
        },
        'bundle:',
      );
      refuse(a, 'insurance.buy', '{not json', 'feature-payload-invalid-json');
      refuse(a, 'insurance.buy', '[1]', 'feature-payload-must-be-object');
    } finally {
      runtime.close();
    }
  });

  test('a town without W2b refuses the operations; a town with no mechanism has no list', () => {
    const county = open('county-v2');
    try {
      const actor = county.manifest.residents[0]!.id;
      county.runtime.beginTurn(actor);
      const refused = county.runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation: 'venue.open', payload: '{}' },
        requestId: 'no-w2b',
      });
      county.runtime.finishTurn(actor, { summary: 'refusal test' });
      expect(refused.error).toBe('feature-not-enabled');
    } finally {
      county.runtime.close();
    }
    const v1 = open('town-v1');
    try {
      const actor = v1.manifest.residents[0]!.id;
      v1.runtime.beginTurn(actor);
      const list = v1.runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation: 'list' },
        requestId: 'no-list',
      });
      v1.runtime.finishTurn(actor, { summary: 'refusal test' });
      expect(list.ok).toBe(false);
      expect(v1.manifest.enabledW2bFeatures).toBeUndefined();
      expect(v1.runtime.state.w2b).toBeUndefined();
    } finally {
      v1.runtime.close();
    }
  });
});
