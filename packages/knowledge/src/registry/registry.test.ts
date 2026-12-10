import { describe, expect, test } from 'vitest';
import type { ArtifactSpec } from '../inventionRegistry';
import {
  artifactContentHash,
  artifactIdFor,
  artifactPublication,
  decideInventionRegistration,
  emptyInventionRegistry,
  withArtifactHolding,
  withRegisteredArtifact,
  type RegistrationRequest,
} from './index';

const spec = (parent = 'recipe:noodles'): ArtifactSpec => ({
  version: 'invention-registry-v1',
  parentArtifactId: parent,
  lawId: 'law:noodle',
  technique: { technique: 0.6 },
  substitutions: [{ commodity: 'flour', quantity: 2 }],
});

const request = (overrides: Partial<RegistrationRequest> = {}): RegistrationRequest => ({
  registrantId: 'r-a',
  kind: 'recipe-variant',
  spec: spec(),
  secrecy: 'public',
  registeredAt: 100,
  trial: {
    trialId: 'trial-1',
    researcherId: 'r-a',
    parentArtifactId: 'recipe:noodles',
    lawId: 'law:noodle',
    technique: { technique: 0.6 },
    substitutions: [{ commodity: 'flour', quantity: 2 }],
  },
  review: { ok: true },
  rootArtifactIds: new Set(['recipe:noodles']),
  ...overrides,
});

describe('invention registry decisions', () => {
  test('a root recipe registers a variant once and gives the registrant a holding', () => {
    const decision = decideInventionRegistration(emptyInventionRegistry(), request());
    expect(decision.status).toBe('registered');
    if (decision.status !== 'registered') return;
    expect(decision.record.artifactId).toBe(artifactIdFor(spec()));
    expect(decision.record.contentHash).toBe(artifactContentHash(spec()));
    expect(decision.record.publishedHash).toBe(decision.record.contentHash);
    let state = withRegisteredArtifact(emptyInventionRegistry(), decision.record);
    state = withArtifactHolding(state, decision.holding);
    expect(state.byContent[decision.record.contentHash]).toBe(decision.record.artifactId);
  });

  test('the same content is refused and names the existing artifact', () => {
    const first = decideInventionRegistration(emptyInventionRegistry(), request());
    if (first.status !== 'registered') throw new Error('expected registration');
    const state = withRegisteredArtifact(emptyInventionRegistry(), first.record);
    const second = decideInventionRegistration(
      state,
      request({
        registrantId: 'r-b',
        trial: { ...request().trial!, researcherId: 'r-b' },
      }),
    );
    expect(second).toMatchObject({
      status: 'refused',
      reason: 'duplicate-content',
      existingArtifactId: first.record.artifactId,
    });
  });

  test('the review runs before any record: a failure is refused and charges nothing', () => {
    const decision = decideInventionRegistration(
      emptyInventionRegistry(),
      request({ review: { ok: false, reason: 'T1-arbitrage' } }),
    );
    expect(decision).toEqual({ status: 'refused', reason: 'review:T1-arbitrage' });
  });

  test('the trial must be the registrant own successful setting', () => {
    expect(
      decideInventionRegistration(
        emptyInventionRegistry(),
        request({
          trial: {
            ...request().trial!,
            researcherId: 'r-b',
          },
        }),
      ),
    ).toMatchObject({ status: 'refused', reason: 'trial-not-own' });
    expect(
      decideInventionRegistration(
        emptyInventionRegistry(),
        request({
          trial: { ...request().trial!, technique: { technique: 0.9 } },
        }),
      ),
    ).toMatchObject({ status: 'refused', reason: 'trial-setting-mismatch' });
    expect(
      decideInventionRegistration(emptyInventionRegistry(), request({ trial: undefined })),
    ).toMatchObject({ status: 'refused', reason: 'trial-fact-missing' });
  });

  test('a variant must name an existing parent the registrant holds', () => {
    const parentSpec = spec();
    const first = decideInventionRegistration(emptyInventionRegistry(), request());
    if (first.status !== 'registered') throw new Error('expected registration');
    const state = withRegisteredArtifact(emptyInventionRegistry(), first.record);
    const child = spec(first.record.artifactId);
    const withoutHolding = decideInventionRegistration(state, request({ spec: child }));
    expect(withoutHolding).toMatchObject({
      status: 'refused',
      reason: `parent-not-held:${first.record.artifactId}`,
    });
    void parentSpec;
    const orphan = decideInventionRegistration(
      emptyInventionRegistry(),
      request({ spec: spec('recipe:missing') }),
    );
    expect(orphan).toMatchObject({ status: 'refused', reason: 'unknown-parent:recipe:missing' });
  });

  test('a secret artifact publishes only the hash and time to a stranger', () => {
    const decision = decideInventionRegistration(
      emptyInventionRegistry(),
      request({ secrecy: 'secret' }),
    );
    if (decision.status !== 'registered') throw new Error('expected registration');
    const state = withArtifactHolding(
      withRegisteredArtifact(emptyInventionRegistry(), decision.record),
      decision.holding,
    );
    const stranger = artifactPublication(state, decision.record.artifactId, 'r-z');
    expect(stranger?.spec).toBeUndefined();
    expect(stranger?.publishedHash).toBe(decision.record.contentHash);
    const holder = artifactPublication(state, decision.record.artifactId, 'r-a');
    expect(holder?.spec?.technique).toEqual({ technique: 0.6 });
  });
});
