import { afterEach, expect, test, vi } from 'vitest';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { capabilityBoundary, validateCapabilityBoundaries } from './capabilityBoundaries';

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.reverse()) cleanup();
  cleanups.length = 0;
});
const tool = (name: string) => OPEN_SOCIETY_TOOLS.find((t) => t.name === name)!;
test('new and misclassified commands fail closed instead of inheriting a category default', () => {
  expect(() => validateCapabilityBoundaries(OPEN_SOCIETY_TOOLS)).not.toThrow();
  expect(() => capabilityBoundary({ ...tool('schedule.wait'), name: 'files.unreviewed' })).toThrow(
    'missing-capability-boundary',
  );
  expect(() => capabilityBoundary({ ...tool('files.create'), mutates: false })).toThrow(
    'mutation-boundary-mismatch',
  );
  expect(() =>
    validateCapabilityBoundaries(OPEN_SOCIETY_TOOLS.filter((t) => t.name !== 'files.create')),
  ).toThrow('orphan-capability-boundary');
  expect(capabilityBoundary(tool('files.create'))).toMatchObject({
    records: ['attributed-claim'],
  });
  expect(capabilityBoundary(tool('world.study'))).toMatchObject({
    participation: 'personal-physical-action',
  });
  expect(capabilityBoundary(tool('world.study')).governingRules.map((r) => r.source)).toEqual([
    'integrity',
    'world-model',
    'initial-institution',
  ]);
});
