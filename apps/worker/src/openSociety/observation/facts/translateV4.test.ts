/**
 * `observation-facts-v4` on a historical town and over the whole W2b vocabulary (Track M1).
 *
 * The v1/v2/v3 readers and their facts are untouched; the v4 reader adds the W2b families and
 * counts anything it cannot translate instead of dropping it.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { W2B_EVENT_TYPES } from '@aivilization/world';
import { parseObservationFactStreamV4 } from '@aivilization/observability';
import {
  readObservationFacts,
  readObservationFactsV2,
  readObservationFactsV3,
  readObservationFactsV4,
} from './translate';
import { translateW2bEvent } from './w2b';

const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0Town');
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function copyTown(): string {
  const root = mkdtempSync(join(tmpdir(), 'observation-facts-v4-'));
  roots.push(root);
  for (const file of readdirSync(FIXTURE))
    if (statSync(join(FIXTURE, file)).isFile()) copyFileSync(join(FIXTURE, file), join(root, file));
  return root;
}

function directoryDigest(root: string): string {
  const hash = createHash('sha256');
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

/** One structurally complete payload for every frozen W2b type. */
function payloadFor(type: string): Record<string, unknown> {
  const at = 1_000;
  switch (type) {
    case 'StatisticsPublished':
      return {
        publication: {
          releaseId: 'release-1',
          period: '2024-01',
          priceIndex: 1.02,
          rows: [],
        },
      };
    case 'HazardSettled':
      return {
        observations: [{ entityId: 'b-1', kind: 'fire', ratePpm: 20, drawPpm: 5 }],
      };
    case 'LossRecorded':
      return {
        loss: {
          lossId: 'loss-1',
          subjectId: 'b-1',
          cause: 'fire',
          at,
          replacementValue: 1_000,
          premises: [{ buildingId: 'b-1', parcelId: 'p-1' }],
          inventory: [],
          injuries: [],
        },
      };
    case 'InsurancePolicyIssued':
      return { subjectId: 'b-1', kind: 'direct', premium: 100 };
    case 'InsuranceClaimSettled':
      return { claimantId: 'r-1', policyId: 'policy-1', amount: 500, lossFactIds: ['loss-1'] };
    case 'InsuranceClaimRefused':
      return { policyId: 'policy-1', reason: 'below-attachment' };
    case 'AdjudicationOpened':
    case 'AdjudicationNotified':
    case 'AdjudicationDecided':
    case 'AdjudicationAppealed':
    case 'AdjudicationEnforced':
    case 'AdjudicationSuperseded':
      return { adjudicationId: 'adj-1', status: 'decided' };
    case 'AttestationIssued':
      return {
        subjectId: 'r-1',
        issuerId: 'r-2',
        polarity: 'negative',
        factRefs: ['loss-1'],
        adjudicationIds: [],
      };
    case 'AttestationRevoked':
      return { attestationId: 'a-1', by: 'r-2' };
    case 'AttestationReplied':
      return { attestationId: 'a-1', authorId: 'r-1' };
    case 'ResearchTrialStarted':
      return {
        setting: {
          trialId: 't-1',
          researcherId: 'r-1',
          parentArtifactId: 'artifact-root',
        },
      };
    case 'ResearchTrialCompleted':
      return {
        trialId: 't-1',
        researcherId: 'r-1',
        parentArtifactId: 'artifact-root',
        quantity: 3,
        outputCommodity: 'grain',
      };
    case 'InventionRegistered':
      return {
        record: {
          artifactId: 'artifact-1',
          registrantId: 'r-1',
          secrecy: 'public',
        },
      };
    case 'InventionRegistrationRefused':
      return { contentHash: 'hash-1', registrantId: 'r-1', reason: 'duplicate' };
    case 'MasterySettled':
      return {
        period: '2024-01',
        readings: [{ residentId: 'r-1', occupation: 'cook', tier: 'general', mastery: 0.6 }],
      };
    case 'MasteryTierAdvanced':
      return { residentId: 'r-1', occupation: 'cook', toTier: 'skilled', mastery: 0.7 };
    case 'KnowledgeTransferred':
      return {
        copy: {
          artifactId: 'artifact-1',
          holderId: 'r-2',
          copyId: 'copy-1',
          channel: 'teaching',
        },
      };
    case 'KnowledgeLicenseGranted':
      return { artifactId: 'artifact-1', holderId: 'r-2', licenseId: 'lic-1', fee: 10 };
    case 'NaturalStockSettled':
      return { parcelId: 'pond-1', commodity: 'fish', stock: 40 };
    case 'NaturalStockSurveyed':
      return {
        survey: { parcelId: 'pond-1', commodity: 'fish', stock: 40, surveyedBy: 'r-1' },
      };
    case 'MeteredAccessLicensed':
      return {
        license: { parcelId: 'pond-1', holderId: 'r-1', licenseId: 'ml-1', quota: 10, fee: 2 },
      };
    case 'MeteredAccessMeasured':
      return {
        measurement: { licenseId: 'ml-1', measuredQuantity: 12 },
        overQuota: true,
      };
    case 'ContactAdded':
      return { ownerId: 'r-1', contactId: 'r-2', source: 'face-to-face' };
    case 'ContactRemoved':
      return { ownerId: 'r-1', contactId: 'r-2' };
    case 'IntroductionProposed':
      return { introductionId: 'intro-1', introducerId: 'r-1', factRefs: ['f-1'] };
    case 'IntroductionAccepted':
      return { introductionId: 'intro-1' };
    case 'PlaceNoticePosted':
      return { noticeId: 'n-1', placeId: 'square', authorId: 'r-1' };
    case 'PlaceNoticeWithdrawn':
      return { noticeId: 'n-1', withdrawnBy: 'r-1' };
    case 'EncounterRecorded':
      return { residentId: 'r-1', otherId: 'r-2', placeId: 'square' };
    default:
      return {};
  }
}

describe('observation-facts-v4 translation', () => {
  test('translates every frozen W2b event type without an untranslated count', () => {
    expect(W2B_EVENT_TYPES).toHaveLength(34);
    for (const type of W2B_EVENT_TYPES) {
      const result = translateW2bEvent({
        type,
        payload: payloadFor(type),
        at: 1_000,
        eventIndex: 0,
      });
      expect(result.recognized, type).toBe(true);
      expect(result.untranslated, type).toBeUndefined();
      expect(result.facts.length, type).toBeGreaterThan(0);
    }
  });

  test('the emitted facts validate under the frozen v4 contract', () => {
    const facts = W2B_EVENT_TYPES.flatMap((type, index) =>
      translateW2bEvent({
        type,
        payload: payloadFor(type),
        at: 1_000 + index,
        eventIndex: index,
      }).facts.map((fact, ordinal) => ({
        ...fact,
        factId: `fact-${type}-${ordinal}`,
        simulationTime: 1_000 + index,
        origin: { commit: 1, eventIndex: index, eventType: type },
      })),
    );
    const stream = parseObservationFactStreamV4({
      contract: 'observation-facts-v4',
      source: { simulationId: 's', seed: 'seed', manifestDigest: 'digest' },
      window: { from: 0, to: 2_000 },
      facts,
      untranslated: { total: 0, byEventType: {} },
    });
    expect(stream.facts.length).toBe(facts.length);
  });
});

describe('observation-facts-v4 on a historical town', () => {
  test('opens read-only: the directory bytes are identical before and after', () => {
    const root = copyTown();
    const before = directoryDigest(root);
    readObservationFacts(root);
    readObservationFactsV2(root);
    readObservationFactsV3(root);
    readObservationFactsV4(root);
    expect(directoryDigest(root)).toBe(before);
  });

  test('keeps every v1/v2/v3 fact unchanged and adds no untranslated type', () => {
    const root = copyTown();
    const v3 = readObservationFactsV3(root);
    const v4 = readObservationFactsV4(root);
    expect(v4.stream.contract).toBe('observation-facts-v4');
    expect(v4.stream.facts).toEqual(v3.stream.facts);
    expect(v4.stream.untranslated).toEqual(v3.stream.untranslated);
    expect(v4.context.localProduction).toEqual(v3.context.localProduction);
  });
});
