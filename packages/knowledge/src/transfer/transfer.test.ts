import { describe, expect, test } from 'vitest';
import {
  copyDeviation,
  decideExactCopy,
  decideTeachingCopy,
  teachingDeviationShare,
  transferDraw,
} from './index';

const terms = {
  version: 'knowledge-transfer-v1' as const,
  fidelityBps: 9_000,
  maxDeviationBps: 500,
  teachingHours: 12,
};

const request = (transferEventId: string) => ({
  copyId: 'copy-1',
  artifactId: 'artifact:a',
  parentArtifactId: 'recipe:noodles',
  holderId: 'r-b',
  parentTechnique: { technique: 0.6, hydration: 0.4 },
  terms,
  seed: 'county-seed',
  transferEventId,
  copiedAt: 10,
});

describe('knowledge transfer decisions', () => {
  test('a teaching copy is fixed by the event id: same id, same copy, never redrawn', () => {
    const first = decideTeachingCopy(request('cmd-1:event:0'));
    const again = decideTeachingCopy(request('cmd-1:event:0'));
    expect(first).toEqual(again);
    if (!first.accepted) throw new Error('expected copy');
    expect(first.copy.channel).toBe('teaching');
    expect(first.copy.transferEventId).toBe('cmd-1:event:0');
  });

  test('the deviation is bounded by the fidelity floor and the maximum', () => {
    const share = teachingDeviationShare(terms);
    expect(share).toBeCloseTo(0.005, 10);
    const decision = decideTeachingCopy(request('cmd-2:event:0'));
    if (!decision.accepted) throw new Error('expected copy');
    const deviation = copyDeviation(decision.copy, request('x').parentTechnique);
    expect(deviation.knobs).toBe(2);
    expect(deviation.maxAbs).toBeLessThanOrEqual(share + 1e-9);
    for (const value of Object.values(decision.copy.technique))
      expect(value).toBeGreaterThanOrEqual(0);
    for (const value of Object.values(decision.copy.technique))
      expect(value).toBeLessThanOrEqual(1);
  });

  test('different transfer ids draw different deviations', () => {
    expect(transferDraw('county-seed', 'cmd-1', 'technique')).not.toBe(
      transferDraw('county-seed', 'cmd-2', 'technique'),
    );
    const left = decideTeachingCopy(request('cmd-3:event:0'));
    const right = decideTeachingCopy(request('cmd-4:event:0'));
    if (!left.accepted || !right.accepted) throw new Error('expected copies');
    expect(left.copy.technique).not.toEqual(right.copy.technique);
  });

  test('a licence copies the parent exactly', () => {
    const copy = decideExactCopy({
      copyId: 'copy-2',
      artifactId: 'artifact:a',
      parentArtifactId: 'recipe:noodles',
      holderId: 'r-c',
      parentTechnique: { technique: 0.6 },
      channel: 'license',
      transferEventId: 'license-1',
      copiedAt: 11,
    });
    expect(copy.technique).toEqual({ technique: 0.6 });
    expect(copy.channel).toBe('license');
  });

  test('broken terms are refused instead of guessed', () => {
    const decision = decideTeachingCopy({
      ...request('cmd-5'),
      terms: { ...terms, maxDeviationBps: 20_000 },
    });
    expect(decision.accepted).toBe(false);
  });
});
