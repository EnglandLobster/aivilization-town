import { describe, expect, test } from 'vitest';
import type { AdjudicationDecision } from '@aivilization/authority';
import type { LossFact } from '@aivilization/materials';
import type { MasteryReading } from '@aivilization/society';
import { applyRegisteredWorldEvent, registeredWorldEventAppliers } from './worldAppliers';
import { applyW1ProjectionEvent } from './w1Applier';
import { assertW2bTerms, isW2bName, w2bNamedGoods, type W2bTerms } from './w2bTerms';
import { createW2bPortDoubles } from './w2bPorts';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { applyW2bHazardEvent } from './w2bHazardApplier';
import { applyW2bLossEvent } from './w2bLossApplier';
import { applyW2bStatisticsEvent } from './w2bStatisticsApplier';
import { applyW2bInsuranceEvent } from './w2bInsuranceApplier';
import { applyW2bAdjudicationEvent } from './w2bAdjudicationApplier';
import { applyW2bResearchEvent } from './w2bResearchApplier';
import { applyW2bRegistryEvent } from './w2bRegistryApplier';
import { applyW2bMasteryEvent } from './w2bMasteryApplier';
import { applyW2bTransferEvent } from './w2bTransferApplier';
import { applyW2bCommonsEvent } from './w2bCommonsApplier';

const statisticsTerms = (): W2bTerms => ({
  statistics: {
    version: 'public-statistics-v1',
    methodId: 'county-monthly',
    methodVersion: 'method-1',
    periodDays: 30,
    lagDays: 5,
    suppression: { version: 'public-statistics-v1', thresholdK: 3, secondarySuppression: true },
    priceBasket: {
      version: 'public-statistics-v1',
      basePeriod: '2024-01',
      items: [{ commodity: 'noodles', weight: 1 }],
    },
  },
});

describe('W2b definition part', () => {
  test('accepts the frozen clauses, an empty part and its names', () => {
    expect(() => assertW2bTerms({})).not.toThrow();
    expect(() => assertW2bTerms(statisticsTerms())).not.toThrow();
    expect(w2bNamedGoods(statisticsTerms())).toEqual(['noodles']);
    expect(isW2bName('noodles')).toBe(true);
    expect(isW2bName(' noodles ')).toBe(false);
  });

  test('rejects an unknown key and a broken clause', () => {
    expect(() => assertW2bTerms({ ...statisticsTerms(), extra: true } as never)).toThrow('unknown');
    expect(() =>
      assertW2bTerms({
        statistics: { ...statisticsTerms().statistics!, periodDays: 0 },
      }),
    ).toThrow('period');
    expect(() =>
      assertW2bTerms({
        statistics: {
          ...statisticsTerms().statistics!,
          priceBasket: { ...statisticsTerms().statistics!.priceBasket, items: [] },
        },
      }),
    ).toThrow('basket');
  });
});

describe('W2b ports and applier registry', () => {
  test('the eleven doubles answer only from their construction data', () => {
    const decision: AdjudicationDecision = {
      version: 'escrow-adjudicator-v1',
      adjudicationId: 'adj-1',
      termsId: 'terms-1',
      status: 'enforced',
      allocation: [{ partyId: 'r-a', amount: 100 }],
      fee: 5,
      decidedAt: 10,
    };
    const loss: LossFact = {
      version: 'loss-facts-v1',
      lossId: 'loss-1',
      cause: 'fire',
      subjectId: 'b-1',
      at: 5,
      replacementValue: 1_000,
      premises: [],
      inventory: [],
      injuries: [],
    };
    const reading: MasteryReading = {
      version: 'craft-mastery-v1',
      residentId: 'r-a',
      occupation: '厨师',
      tier: 'general',
      mastery: 0.6,
      floor: 0.4,
      projectedNextDeclineAt: 30,
    };
    const ports = createW2bPortDoubles({
      hazardRates: { 'b-1/fire': { ratePpm: 20, severityBand: 'moderate' } },
      losses: { 'fire/b-1': loss },
      statistics: { 'work-hours/2024-01/': { available: true, suppressed: false, value: 100 } },
      adjudications: { 'adj-1': decision },
      frozenAdjudications: ['adj-1'],
      attestations: {
        'a-1': {
          exists: true,
          revoked: false,
          issuerId: 'r-a',
          subjectId: 'r-b',
          polarity: 'positive',
        },
      },
      members: { 'org-1': ['r-a'] },
      artifactByContent: { 'hash-1': 'artifact-1' },
      artifactParents: { 'artifact-1': 'recipe-root' },
      holdings: { 'r-a': ['artifact-1'] },
      mastery: { 'r-a/厨师': reading },
      contacts: { 'r-a': ['r-b'] },
      counters: ['e-shop'],
      naturalStock: { 'pond-1/fish': 40 },
      naturalStockLaws: { 'pond-1/fish': 'law-1' },
    });
    expect(
      ports.hazard.rateFor({
        entityId: 'b-1',
        kind: 'fire',
        condition: 1,
        density: 0,
        protection: 0,
        equipment: 1,
        skillTier: 'general',
        overtimeMs: 0,
      }),
    ).toEqual({ ratePpm: 20, severityBand: 'moderate' });
    expect(
      ports.loss.entriesFor({ cause: 'fire', subjectId: 'b-1', replacementValue: 1, at: 5 }),
    ).toBe(loss);
    expect(ports.statistics.read({ seriesId: 'work-hours', period: '2024-01' }).value).toBe(100);
    expect(ports.statistics.read({ seriesId: 'missing', period: 'x' }).available).toBe(false);
    expect(ports.adjudication.decisionFor('adj-1')).toBe(decision);
    expect(ports.adjudication.isFrozen('adj-1')).toBe(true);
    expect(ports.attestation.resolve('a-1')?.polarity).toBe('positive');
    expect(ports.memberScope.isMember({ subjectId: 'org-1', residentId: 'r-a', at: 0 })).toBe(true);
    expect(ports.memberScope.isMember({ subjectId: 'org-1', residentId: 'r-c', at: 0 })).toBe(
      false,
    );
    expect(ports.artifacts.findByContent('hash-1')).toBe('artifact-1');
    expect(ports.artifacts.parentOf('artifact-1')).toBe('recipe-root');
    expect(ports.holdings.holds('r-a', 'artifact-1')).toBe(true);
    expect(ports.holdings.holderCount('artifact-1')).toBe(1);
    expect(ports.mastery.readingFor({ residentId: 'r-a', occupation: '厨师' })).toBe(reading);
    expect(
      ports.contacts.canReach({ senderId: 'r-a', recipientId: 'r-b', channel: 'direct' }),
    ).toBe(true);
    expect(
      ports.contacts.canReach({ senderId: 'r-c', recipientId: 'r-b', channel: 'direct' }),
    ).toBe(false);
    expect(
      ports.contacts.canReach({ senderId: 'r-c', recipientId: 'e-shop', channel: 'counter' }),
    ).toBe(true);
    expect(
      ports.contacts.canReach({ senderId: 'r-c', recipientId: 'r-z', channel: 'public' }),
    ).toBe(true);
    expect(ports.naturalStock.stockAt('pond-1', 'fish')).toBe(40);
    expect(ports.naturalStock.lawFor('pond-1', 'fish')).toBe('law-1');
    expect(ports.naturalStock.stockAt('missing', 'fish')).toBe(0);
  });

  test('W1 stays first and every W2b family is registered, empty and non-replacing', () => {
    expect(registeredWorldEventAppliers()[0]).toBe(applyW1ProjectionEvent);
    const registered = registeredWorldEventAppliers();
    for (const applier of [
      applyW2bStatisticsEvent,
      applyW2bHazardEvent,
      applyW2bLossEvent,
      applyW2bInsuranceEvent,
      applyW2bAdjudicationEvent,
      applyW2bResearchEvent,
      applyW2bRegistryEvent,
      applyW2bMasteryEvent,
      applyW2bTransferEvent,
      applyW2bCommonsEvent,
    ])
      expect(registered).toContain(applier);
    const projection = {} as WorldProjection;
    for (const applier of registered.slice(1))
      expect(applier(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent)).toBeUndefined();
    expect(
      applyRegisteredWorldEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });
});
