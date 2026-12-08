import { ESLint } from 'eslint';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * The read side never flows back (AGENTS.md §2.4 item 3). These are real ESLint runs against the
 * repository's own config, at paths that config actually covers: a rule that only looks right in
 * the config but never fires would pass a config-shape assertion and fail the town.
 */
const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });
const restrictedAt = async (filePath: string, source: string) => {
  const results = await eslint.lintText(source, { filePath: join(repoRoot, filePath) });
  return (results[0]?.messages ?? []).filter(
    (message) => message.ruleId === 'no-restricted-imports',
  );
};

describe('read-side import boundary', () => {
  test('a write-side module may not import the observation ACL or the vitality analysis', async () => {
    for (const source of [
      "import { x } from './observation/facts';\nexport const y = x;\n",
      "import { z } from '../observation/live';\nexport const w = z;\n",
      "import { v } from './vitality/analysis';\nexport const u = v;\n",
      "import { createTownObserver } from '@aivilization/worker/observation';\nexport const t = createTownObserver;\n",
    ]) {
      const messages = await restrictedAt('apps/worker/src/openSociety/manifest.ts', source);
      expect(messages.length, source).toBeGreaterThan(0);
      expect(
        messages.some((message) => message.message.includes('read side never flows back')),
        source,
      ).toBe(true);
    }
  }, 30_000);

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
        const messages = await restrictedAt(filePath, source);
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
  });

  test('the read side may import itself, and the published language stays available', async () => {
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/facts/trade.ts',
        "import { p } from './party';\nexport const q = p;\n",
      ),
    ).toHaveLength(0);
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/live/frame.ts',
        "import { x } from '../facts';\nexport const y = x;\n",
      ),
    ).toHaveLength(0);
    expect(
      await restrictedAt(
        'apps/worker/src/openSociety/observation/facts/frame.ts',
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
