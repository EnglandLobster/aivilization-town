import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTownManifest } from '@aivilization/worker';
import { describe, expect, test, vi } from 'vitest';
import { definitionCommand } from './definition';
import type { OperatorValues } from './options';
import { failingDefinition, gatedDefinition } from '../testFixtures/w1GatedDefinition';

function values(overrides: Partial<OperatorValues> = {}): OperatorValues {
  return { root: '.', ...overrides } as OperatorValues;
}

async function run(
  positionals: readonly string[],
  overrides: Partial<OperatorValues> = {},
  root = '.',
) {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    await definitionCommand.run({ root, roots: [root], positionals, values: values(overrides) });
    return write.mock.calls.map((call) => String(call[0])).join('');
  } finally {
    write.mockRestore();
  }
}

describe('definition audit command', () => {
  test('prints the deterministic text report for v0', async () => {
    const output = await run(['audit', 'v0']);
    expect(output).toContain('definition-audit-v1 aivilization-v0@');
    expect(output).toContain('reference wage: none');
    expect(output).toContain('report digest: ');
  });

  test('prints the same report as JSON with --json', async () => {
    const output = await run(['audit', 'v0'], { json: true });
    const report = JSON.parse(output) as { version: string; digest: string; findings: unknown[] };
    expect(report.version).toBe('definition-audit-v1');
    expect(report.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(Array.isArray(report.findings)).toBe(true);
  });

  test('audits a town directory from its manifest and effective terms', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'definition-audit-command-'));
    try {
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(createTownManifest({ count: 2 })));
      const output = await run(['audit'], {}, dir);
      expect(output).toContain('reference wage: 31.250000 per hour');
      expect(output).toContain('findings:');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a definition that declares the gate is audited with definition-audit-v2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'definition-audit-v2-'));
    try {
      const file = join(dir, 'gated.json');
      writeFileSync(file, JSON.stringify(gatedDefinition()));
      const output = await run(['audit', file]);
      expect(output).toContain('definition-audit-v2');
      expect(output).toContain('gate: declared (zero errors required)');
      const failFile = join(dir, 'failing.json');
      writeFileSync(failFile, JSON.stringify(failingDefinition()));
      const failing = await run(['audit', failFile]);
      expect(failing).toContain('recipe-cost-covering');
      expect(failing).toContain('[ERROR]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('refuses --json outside the audit action and --digest for audit', async () => {
    await expect(run(['show', 'v0'], { json: true })).rejects.toThrow(
      'json-option-requires-definition-audit',
    );
    await expect(run(['audit', 'v0'], { digest: true })).rejects.toThrow('definition-audit-usage');
  });
});
