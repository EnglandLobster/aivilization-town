import { describe, expect, test } from 'vitest';
import { evaluateConditionSourcesV2, type ConditionV2Port } from './conditionSourcesV2Evaluation';
import type { ConditionV2 } from './conditionSourcesV2Evaluation';

const port = (overrides: Partial<ConditionV2Port> = {}): ConditionV2Port => ({
  resolveFact: (ref) => (ref === 'loss-1' ? 30 : undefined),
  resolveAttestation: (id) =>
    id === 'a-1'
      ? { revoked: false, polarity: 'positive' }
      : id === 'a-revoked'
        ? { revoked: true, polarity: 'positive' }
        : undefined,
  resolveAdjudication: (id) => (id === 'adj-1' ? 'enforced' : undefined),
  readStatistics: (series, cell) =>
    series === 'work-hours' && cell === 'x'
      ? { available: true, suppressed: false, value: 100 }
      : series === 'work-hours' && cell === 'tiny'
        ? { available: true, suppressed: true }
        : { available: false, suppressed: false },
  resolveOwnRecord: () => 1,
  ...overrides,
});

describe('condition-sources-v2', () => {
  test('cites a published statistics cell and a live attestation', () => {
    const conditions: ConditionV2[] = [
      {
        source: {
          version: 'condition-sources-v2',
          kind: 'statistics',
          seriesId: 'work-hours',
          cellId: 'x',
        },
        op: 'gte',
        value: 100,
      },
      {
        source: { version: 'condition-sources-v2', kind: 'attestation', refId: 'a-1' },
        op: 'eq',
        value: 'positive',
      },
    ];
    const result = evaluateConditionSourcesV2({ conditions, port: port() });
    expect(result).toMatchObject({ accepted: true, matched: true });
    if (!result.accepted) return;
    expect(result.evidence.map((entry) => entry.kind)).toEqual(['statistics', 'attestation']);
  });

  test('a suppressed or missing statistics cell never satisfies the condition', () => {
    for (const cellId of ['tiny', 'missing']) {
      const result = evaluateConditionSourcesV2({
        conditions: [
          {
            source: {
              version: 'condition-sources-v2',
              kind: 'statistics',
              seriesId: 'work-hours',
              cellId,
            },
            op: 'gte',
            value: 1,
          },
        ],
        port: port(),
      });
      expect(result).toMatchObject({ accepted: true, matched: false });
    }
  });

  test('a revoked attestation resolves to revoked, not positive', () => {
    const result = evaluateConditionSourcesV2({
      conditions: [
        {
          source: { version: 'condition-sources-v2', kind: 'attestation', refId: 'a-revoked' },
          op: 'eq',
          value: 'positive',
        },
      ],
      port: port(),
    });
    expect(result).toMatchObject({ accepted: true, matched: false });
  });

  test('a third-party registration is refused and a score source is not in the closed set', () => {
    const thirdParty = evaluateConditionSourcesV2({
      conditions: [
        {
          source: {
            version: 'condition-sources-v2',
            kind: 'own-registry',
            refId: 'register-1',
            ownerId: 'r-other',
          },
          op: 'eq',
          value: 1,
        },
      ],
      port: port(),
      ownerId: 'r-a',
    });
    expect(thirdParty).toEqual({ accepted: false, reason: 'third-party-registry' });
    const scoreCondition = JSON.parse(
      '{"source":{"version":"condition-sources-v2","kind":"reputation-score"},"op":"gte","value":1}',
    ) as ConditionV2;
    const score = evaluateConditionSourcesV2({
      conditions: [scoreCondition],
      port: port(),
    });
    expect(score).toEqual({ accepted: false, reason: 'invalid-condition-source-v2:kind' });
  });
});
