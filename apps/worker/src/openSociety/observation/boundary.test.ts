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
    ]) {
      const messages = await restrictedAt('apps/worker/src/openSociety/manifest.ts', source);
      expect(messages, source).toHaveLength(1);
      expect(messages[0]?.message).toContain('read side never flows back');
    }
  }, 30_000);

  test('resident-facing modules may not import the resident observation metadata', async () => {
    for (const filePath of [
      'apps/residents/src/residentAgent.ts',
      'apps/residents/src/residentAgentTools.ts',
      'apps/residents/src/residentAgentPrompt.ts',
    ]) {
      const messages = await restrictedAt(filePath, "import { o } from './observation';\n");
      expect(messages, filePath).toHaveLength(1);
    }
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
        'apps/worker/src/openSociety/societyMetrics.ts',
        "import { x } from '@aivilization/observability';\nexport const y = x;\n",
      ),
    ).toHaveLength(0);
  });
});
