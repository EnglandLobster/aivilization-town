import { describe, expect, test } from 'vitest';
import {
  assertSocietyReport,
  buildSocietyReport,
  SOCIETY_REPORT_SECTION_IDS,
} from './societyReport';
import type { ObservationFactV4 } from './observationFactsV4';

const fact = (kind: string, time: number, fields: Record<string, unknown> = {}) =>
  ({
    factId: `${kind}-${time}-${Object.keys(fields).join('-')}`,
    simulationTime: time,
    origin: { commit: 1, eventIndex: 0, eventType: kind },
    kind,
    ...fields,
  }) as unknown as ObservationFactV4;

const facts: readonly ObservationFactV4[] = [
  fact('boundary-flow', 1, { direction: 'in', amount: 100 }),
  fact('boundary-flow', 2, { direction: 'out', amount: 40, commodity: 'grain' }),
  fact('process-output', 3, { quantity: 5 }),
  fact('loss', 4, { amount: 300, quantity: 2 }),
  fact('waste', 5, { quantity: 2 }),
  fact('invention', 6, { artifactId: 'a-1' }),
  fact('invention', 7, { artifactId: 'a-2' }),
  fact('invention', 8, { artifactId: 'a-1' }),
  fact('knowledge-transfer', 9, { artifactId: 'a-1' }),
  fact('research-trial', 10, { subjectId: 't-1' }),
  fact('enterprise-lifecycle', 11, { enterpriseId: 'e-1' }),
  fact('partnership', 12, { partnershipId: 'p-1' }),
  fact('charter', 13, { subjectId: 'e-1' }),
  fact('employment-change', 14, { residentId: 'r-1', placeId: 'shop' }),
  fact('skill-tier', 15, { residentId: 'r-2', placeId: 'shop' }),
  fact('in-person-speech', 16, { residentId: 'r-1' }),
  fact('direct-message', 17, { residentId: 'r-1' }),
  fact('interrupt', 18, { residentId: 'r-2' }),
  fact('contact', 19, { residentId: 'r-1', change: 'rejected' }),
  fact('contact', 20, { residentId: 'r-1', change: 'added' }),
  fact('proposal', 21, { residentId: 'r-1' }),
  fact('vote', 22, { residentId: 'r-2' }),
  fact('adjudication', 23, { subjectId: 'adj-1' }),
  fact('attestation', 24, { subjectId: 's-1' }),
  fact('metered-access', 25, { subjectId: 'lic-1' }),
  fact('statistics-publication', 26, { period: '2024-01' }),
  // Outside the month: it must not enter a figure.
  fact('loss', 40 * 86_400_000, { amount: 9_999 }),
];

const enabled = [
  'loss-facts-v1',
  'invention-registry-v1',
  'knowledge-transfer-v1',
  'contact-book-v1',
  'place-notices-v1',
  'encounter-recall-v1',
  'escrow-adjudicator-v1',
  'attestations-v1',
  'scoped-visibility-v1',
];

const report = (enabledFeatures: readonly string[] = enabled) =>
  buildSocietyReport({
    period: '2024-01',
    generatedAt: 31 * 86_400_000,
    window: { from: 0, to: 31 * 86_400_000 },
    facts,
    enabledFeatures,
  });

const section = (id: string, enabledFeatures?: readonly string[]) =>
  report(enabledFeatures).sections.find((entry) => entry.id === id)!;

describe('society report', () => {
  test('has the seven frozen sections in order', () => {
    expect(report().sections.map((entry) => entry.id)).toEqual([...SOCIETY_REPORT_SECTION_IDS]);
    expect(() => assertSocietyReport(report())).not.toThrow();
  });

  test('sources and uses is the hand-computed BoP fold', () => {
    expect(section('sources-and-uses').figures).toEqual({
      inflow: 100,
      outflow: 40,
      net: 60,
      flows: 2,
    });
  });

  test('production and destruction counts only the month and only when the feature is on', () => {
    expect(section('production-and-destruction').figures).toEqual({
      'output-quantity': 5,
      'loss-count': 1,
      'loss-value': 300,
      'waste-quantity': 2,
      'spoilage-quantity': 0,
    });
    const off = section('production-and-destruction', []);
    expect(off.available).toBe(false);
    expect(off.note).toBe('feature-off:loss-facts-v1');
  });

  test('knowledge counts registrations, distinct artifacts and transfers', () => {
    expect(section('knowledge').figures).toEqual({
      registrations: 3,
      artifacts: 2,
      transfers: 1,
      trials: 1,
    });
    expect(section('knowledge', []).available).toBe(false);
  });

  test('organization, niches, attention and institutions are exact counts', () => {
    expect(section('organization').figures).toEqual({
      'enterprise-events': 1,
      partnerships: 1,
      charters: 1,
      guarantees: 0,
    });
    expect(section('niches').figures).toEqual({
      'employment-events': 1,
      'skill-tier-events': 1,
      'distinct-residents': 2,
      'distinct-places': 1,
    });
    expect(section('attention').figures).toEqual({
      'in-person': 1,
      messages: 1,
      interrupts: 1,
      'contact-rejected': 1,
      proposals: 1,
      votes: 1,
    });
    expect(section('institutions').figures).toEqual({
      charters: 1,
      adjudications: 1,
      attestations: 1,
      'metered-access': 1,
      publications: 1,
    });
  });

  test('a section whose features are off says so instead of reporting zero', () => {
    const attention = section('attention', []);
    expect(attention.available).toBe(true);
    expect(attention.note).toBe('feature-off:contact-book-v1,place-notices-v1,encounter-recall-v1');
  });
});
