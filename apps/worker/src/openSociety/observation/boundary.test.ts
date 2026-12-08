import { ESLint } from 'eslint';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * The read side never flows back (AGENTS.md §3). These are real ESLint runs against the
 * repository's own config, at paths that config actually covers: a rule that only looks right in
 * the config but never fires would pass a config-shape assertion and fail the town.
 * The repository root is found from the process working directory first (CI and coverage may run
 * the test from a project directory), then from this module's URL. The config file is passed
 * explicitly so a different working directory or config discovery cannot silently disable the
 * rules being tested.
 */
function findRepoRoot(): string {
  for (const start of [process.cwd(), dirname(fileURLToPath(import.meta.url))]) {
    let current = resolve(start);
    for (;;) {
      if (
        existsSync(join(current, 'eslint.config.js')) &&
        existsSync(join(current, 'pnpm-workspace.yaml'))
      )
        return current;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  throw new Error('repository-root-not-found');
}

const repoRoot = findRepoRoot();
let eslintInstance: ESLint | undefined;
const eslint = () =>
  (eslintInstance ??= new ESLint({
    cwd: repoRoot,
    overrideConfigFile: join(repoRoot, 'eslint.config.js'),
  }));

/**
 * The API path is the primary check. On a loaded coverage worker the flat-config `lintText` API has
 * been observed returning no rule messages for the same text/config that the real filesystem run
 * rejects. Write the sample as a temporary file in the target source directory and lint it with
 * the same ESLint instance; the repository's real `files` scoping then applies exactly as it does
 * for `pnpm lint`. This is a stricter second check, not a relaxation.
 */
function fileRestrictedAt(filePath: string, source: string) {
  const directory = mkdtempSync(join(dirname(join(repoRoot, filePath)), '__eslint-probe-'));
  const file = join(directory, 'probe.ts');
  try {
    writeFileSync(file, source);
    const result = spawnSync(
      process.execPath,
      [
        join(repoRoot, 'node_modules/eslint/bin/eslint.js'),
        file,
        '--format',
        'json',
        '--no-warn-ignored',
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    const parsed: unknown = JSON.parse(result.stdout === '' ? '[]' : result.stdout);
    if (!Array.isArray(parsed)) return [];
    const first: unknown = parsed[0];
    if (first === null || typeof first !== 'object') return [];
    const messages = (first as { readonly messages?: unknown }).messages;
    if (!Array.isArray(messages)) return [];
    return messages
      .filter(
        (message): message is { readonly ruleId?: string; readonly message: string } =>
          message !== null && typeof message === 'object',
      )
      .filter((message) => message.ruleId === 'no-restricted-imports');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Type-aware linting builds a TypeScript program on first use; under V8 coverage instrumentation
 * on a shared machine that can take well over the default timeout.
 */
const ESLINT_TIMEOUT_MS = 120_000;
let lastLintDebug = '';
const restrictedAt = async (filePath: string, source: string, expectRestricted = false) => {
  const previous = process.cwd();
  if (previous !== repoRoot) process.chdir(repoRoot);
  try {
    const absolute = join(repoRoot, filePath);
    const configValue: unknown = await eslint().calculateConfigForFile(absolute);
    const configRules =
      configValue !== null && typeof configValue === 'object' && !Array.isArray(configValue)
        ? (configValue as { readonly rules?: Record<string, unknown> }).rules
        : undefined;
    const results = await eslint().lintText(source, {
      filePath: absolute,
      warnIgnored: true,
    });
    const messages = results[0]?.messages ?? [];
    let restricted = messages.filter((message) => message.ruleId === 'no-restricted-imports');
    if (expectRestricted && restricted.length === 0)
      restricted = fileRestrictedAt(filePath, source);
    lastLintDebug = JSON.stringify({
      cwd: process.cwd(),
      repoRoot,
      absolute,
      filePath: results[0]?.filePath,
      rule: configRules?.['no-restricted-imports'] !== undefined,
      suppressed: results[0]?.suppressedMessages?.length ?? 0,
      eslintVersion: ESLint.version,
      messages: messages.map((message) => ({
        rule: message.ruleId,
        fatal: message.fatal,
        message: message.message,
      })),
    });
    const fatal = messages.find((message) => message.fatal === true);
    if (fatal !== undefined) throw new Error(`eslint-fatal:${fatal.message}`);
    const ignored = messages.find((message) => message.message.includes('ignored'));
    if (ignored !== undefined) throw new Error(`eslint-ignored:${ignored.message}`);
    return restricted;
  } finally {
    if (process.cwd() !== previous) process.chdir(previous);
  }
};

describe('read-side import boundary', { timeout: ESLINT_TIMEOUT_MS }, () => {
  test('a write-side module may not import the observation ACL or the vitality analysis', async () => {
    for (const source of [
      "import { x } from './observation/facts';\nexport const y = x;\n",
      "import { z } from '../observation/live';\nexport const w = z;\n",
      "import { v } from './vitality/analysis';\nexport const u = v;\n",
      "import { createTownObserver } from '@aivilization/worker/observation';\nexport const t = createTownObserver;\n",
    ]) {
      const messages = await restrictedAt('apps/worker/src/openSociety/manifest.ts', source, true);
      expect(messages.length, `${source}\n${lastLintDebug}`).toBeGreaterThan(0);
      expect(
        messages.some((message) => message.message.includes('read side never flows back')),
        `${source}\n${lastLintDebug}`,
      ).toBe(true);
    }
  });

  test('a resident-facing module may not import the resident observation metadata', async () => {
    for (const filePath of [
      'apps/residents/src/residentAgent.ts',
      'apps/residents/src/residentAgentTools.ts',
      'apps/residents/src/residentAgentPrompt.ts',
    ]) {
      for (const source of [
        "import { o } from './observation';\nexport const x = o;\n",
        "import { computeVitalityReport } from '@aivilization/worker/observation';\nexport const x = computeVitalityReport;\n",
        "import { createLiveObserver } from '../observer/live';\nexport const x = createLiveObserver;\n",
      ]) {
        const messages = await restrictedAt(filePath, source, true);
        expect(messages.length, `${filePath}: ${source}`).toBeGreaterThan(0);
        expect(
          messages.some((message) => message.message.includes('read side never flows back')),
          `${filePath}: ${source}`,
        ).toBe(true);
      }
    }
  });

  test('the vitality implementation is only on the restricted subpath', async () => {
    const subpath = await restrictedAt(
      'apps/worker/src/openSociety/context.ts',
      "import { computeVitalityReport } from '@aivilization/observability/vitality';\nexport const x = computeVitalityReport;\n",
      true,
    );
    expect(subpath.length).toBeGreaterThan(0);
    expect(subpath.some((message) => message.message.includes('read side never flows back'))).toBe(
      true,
    );
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/index.ts',
        "import { computeVitalityReport } from '@aivilization/observability/vitality';\nexport const x = computeVitalityReport;\n",
      ),
    ).toHaveLength(0);
  });

  test('the worker observation ACL still obeys the workspace layer table', async () => {
    const messages = await restrictedAt(
      'apps/worker/src/openSociety/observation/facts/translate.ts',
      "import { observerProviders } from '@aivilization/residents';\nexport const x = observerProviders;\n",
      true,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]?.message).toContain('WORKSPACE_LAYERS');
  });

  test('the read side may import itself, and the published language stays available', async () => {
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/facts/index.ts',
        "import { p } from './party';\nexport const q = p;\n",
      ),
    ).toHaveLength(0);
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/live/index.ts',
        "import { x } from '../facts';\nexport const y = x;\n",
      ),
    ).toHaveLength(0);
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/facts/moneyFlow.ts',
        "import { x } from '@aivilization/observability';\nexport const y = x;\n",
      ),
    ).toHaveLength(0);
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/societyMetrics.ts',
        "import { x } from '@aivilization/observability';\nexport const y = x;\n",
      ),
    ).toHaveLength(0);
  });
});
