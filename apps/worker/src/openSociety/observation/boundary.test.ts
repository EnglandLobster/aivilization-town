import { ESLint } from 'eslint';
import { existsSync } from 'node:fs';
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
// With CI=true, typescript-eslint infers a single-run lint and reuses the on-disk program, so
// the first lintText of an existing path would see the file's real text, not the probe.
let eslintInstance: ESLint | undefined;
const eslint = () =>
  (eslintInstance ??= new ESLint({
    cwd: repoRoot,
    overrideConfigFile: join(repoRoot, 'eslint.config.js'),
    overrideConfig: {
      languageOptions: { parserOptions: { disallowAutomaticSingleRunInference: true } },
    },
  }));

/**
 * Type-aware linting builds a TypeScript program on first use; under V8 coverage instrumentation
 * on a shared machine that can take well over the default timeout.
 */
const ESLINT_TIMEOUT_MS = 120_000;
let lastLintDebug = '';
const restrictedAt = async (filePath: string, source: string) => {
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
    return messages.filter((message) => message.ruleId === 'no-restricted-imports');
  } finally {
    if (process.cwd() !== previous) process.chdir(previous);
  }
};

/**
 * Lints every probe in one pass at `filePath` (one probe per two-line block, an import and an
 * export) and returns the probes that the read-side rule rejected.
 */
const rejectedProbes = async (filePath: string, sources: readonly string[]) => {
  const messages = await restrictedAt(filePath, sources.join(''));
  const lineOwner = sources.flatMap((source, index) =>
    source
      .trimEnd()
      .split('\n')
      .map(() => index),
  );
  return new Set(
    messages
      .filter((message) => message.message.includes('read side never flows back'))
      .map((message) => sources[lineOwner[message.line - 1] ?? -1]),
  );
};

describe('read-side import boundary', { timeout: ESLINT_TIMEOUT_MS }, () => {
  test('a write-side module may not import the observation ACL or the vitality analysis', async () => {
    const sources = [
      "import { x } from './observation/facts';\nexport const y = x;\n",
      "import { z } from '../observation/live';\nexport const w = z;\n",
      "import { v } from './vitality/analysis';\nexport const u = v;\n",
      "import { translateW1Event } from './observation/facts/w1';\nexport const t = translateW1Event;\n",
      "import { buildW1Layer } from './observation/facts/w1View';\nexport const s = buildW1Layer;\n",
      "import { createTownObserver } from '@aivilization/worker/observation';\nexport const r = createTownObserver;\n",
    ];
    const rejected = await rejectedProbes('apps/worker/src/openSociety/manifest.ts', sources);
    for (const source of sources)
      expect(rejected.has(source), `${source}\n${lastLintDebug}`).toBe(true);
  });

  test('the statistics module may not import the observation side', async () => {
    const messages = await restrictedAt(
      'packages/economy/src/statistics/publicStatistics.ts',
      "import { x } from '@aivilization/worker/observation';\nexport const y = x;\n",
    );
    expect(messages.length, lastLintDebug).toBeGreaterThan(0);
    expect(
      messages.some((message) => message.message.includes('read side never flows back')),
      lastLintDebug,
    ).toBe(true);
  });

  test('a resident-facing module may not import the resident observation metadata', async () => {
    const sources = [
      "import { o } from './observation';\nexport const x = o;\n",
      "import { computeVitalityReport } from '@aivilization/worker/observation';\nexport const y = computeVitalityReport;\n",
      "import { createLiveObserver } from '../observer/live';\nexport const z = createLiveObserver;\n",
    ];
    for (const filePath of [
      'apps/residents/src/residentAgent.ts',
      'apps/residents/src/residentAgentTools.ts',
      'apps/residents/src/residentAgentPrompt.ts',
    ]) {
      const rejected = await rejectedProbes(filePath, sources);
      for (const source of sources)
        expect(rejected.has(source), `${filePath}: ${source}\n${lastLintDebug}`).toBe(true);
    }
  });

  test('the vitality implementation is only on the restricted subpath', async () => {
    const subpath = await restrictedAt(
      'apps/worker/src/openSociety/context.ts',
      "import { computeVitalityReport } from '@aivilization/observability/vitality';\nexport const x = computeVitalityReport;\n",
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
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]?.message).toContain('WORKSPACE_LAYERS');
    for (const file of ['w1.ts', 'w1View.ts', 'parties.ts']) {
      const w1 = await restrictedAt(
        `apps/worker/src/openSociety/observation/facts/${file}`,
        "import { observerProviders } from '@aivilization/residents';\nexport const x = observerProviders;\n",
      );
      expect(w1, file).toHaveLength(1);
      expect(w1[0]?.message, file).toContain('WORKSPACE_LAYERS');
    }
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
