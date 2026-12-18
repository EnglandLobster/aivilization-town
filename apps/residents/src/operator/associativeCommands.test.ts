import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { afterEach, describe, expect, test } from 'vitest';
import { runAssociativeCompare } from '../associativeCompare';
import { recomputeAssociativeRecall } from '../associativeRecompute';
import { runMemoryArchCompare } from '../memoryArchCompare';
import { OPERATOR_HELP } from './help';
import { OPERATOR_OPTIONS, type OperatorValues } from './options';
import { associativeCompareCommand } from './associativeCompare';
import { associativeRecomputeCommand } from './associativeRecompute';
import { memoryArchCompareCommand } from './memoryArchCompare';
import { operatorCommand } from './registry';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function emptyRoot() {
  const root = mkdtempSync(join(tmpdir(), 'associative-operator-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function parsedValues(root: string, overrides: Record<string, string>): OperatorValues {
  const args = ['--root', root];
  for (const [key, value] of Object.entries(overrides)) args.push(`--${key}`, value);
  return parseArgs({
    options: OPERATOR_OPTIONS,
    args,
    allowPositionals: true,
  }).values;
}

describe('associative operator commands', () => {
  test('both commands are registered and appear in --help with their flags', () => {
    expect(operatorCommand('associative-recompute')).toBe(associativeRecomputeCommand);
    expect(operatorCommand('associative-compare')).toBe(associativeCompareCommand);
    expect(operatorCommand('memory-arch-compare')).toBe(memoryArchCompareCommand);
    expect(OPERATOR_HELP).toContain('associative-recompute --root');
    expect(OPERATOR_HELP).toContain('--variant facts|thought');
    expect(OPERATOR_HELP).toContain('associative-compare --root');
    expect(OPERATOR_HELP).toContain('memory-arch-compare --root');
    expect(OPERATOR_HELP).toContain('--model-backend stub|real');
  });

  test('variant and backend options fail closed before touching an archive', async () => {
    const root = emptyRoot();
    const base = { root, roots: [root], positionals: [] };
    expect(() =>
      associativeRecomputeCommand.run({
        ...base,
        values: parsedValues(root, { variant: 'other' }),
      }),
    ).toThrow('variant-must-be-facts-or-thought');
    await expect(
      Promise.resolve(
        associativeCompareCommand.run({
          ...base,
          values: parsedValues(root, { variant: 'other' }),
        }),
      ),
    ).rejects.toThrow('variant-must-be-facts-or-thought');
    await expect(
      Promise.resolve(
        associativeCompareCommand.run({
          ...base,
          values: parsedValues(root, { 'model-backend': 'other' }),
        }),
      ),
    ).rejects.toThrow('model-backend-must-be-stub-or-real');
    await expect(
      Promise.resolve(
        associativeCompareCommand.run({
          ...base,
          values: parsedValues(root, { memory: 'other' }),
        }),
      ),
    ).rejects.toThrow('memory-must-be-memory-continuity-v1-or-resident-memory-v2');
    await expect(
      Promise.resolve(
        memoryArchCompareCommand.run({
          ...base,
          values: parsedValues(root, { 'model-backend': 'other' }),
        }),
      ),
    ).rejects.toThrow('model-backend-must-be-stub-or-real');
    await expect(
      Promise.resolve(
        memoryArchCompareCommand.run({
          ...base,
          values: parsedValues(root, { memory: 'other' }),
        }),
      ),
    ).rejects.toThrow('memory-must-be-memory-continuity-v1-or-resident-memory-v2');
  });

  test('read-only engines refuse a directory that is not a town archive', async () => {
    const root = emptyRoot();
    expect(() => recomputeAssociativeRecall({ archiveRoot: root })).toThrow(
      'archive-is-not-a-town',
    );
    await expect(
      runAssociativeCompare({ archiveRoot: root, model: { kind: 'stub' } }),
    ).rejects.toThrow('archive-is-not-a-town');
    await expect(
      runMemoryArchCompare({ archiveRoot: root, model: { kind: 'stub' } }),
    ).rejects.toThrow('archive-is-not-a-town');
  });
});
