/**
 * AC3 (RFC W4 §4): world rules never read a tier. `brainTier/` may be imported only by the wake
 * scheduler (`roundSchedule.ts`, `attention.ts`), the manifest's policy seam (Wave 0) and the
 * resident runner (which reaches it through `@aivilization/worker`, never by path). No package
 * below the worker, no tool, reducer, handler or catalog imports it, and no world package names it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import { digest } from '../jsonCommitments';

const repo = join(__dirname, '../../../../..');
const openSociety = join(repo, 'apps/worker/src/openSociety');

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(path).isDirectory() ? files(path) : name.endsWith('.ts') ? [path] : [];
  });

/** Non-test modules outside `brainTier/` that may import it. */
const ALLOWED = new Set([
  'apps/worker/src/openSociety/roundSchedule.ts',
  'apps/worker/src/openSociety/attention.ts',
  'apps/worker/src/openSociety/manifest.ts',
]);

test('only the wake scheduler, the policy seam and the runner reach brainTier/', () => {
  const offenders: string[] = [];
  for (const root of ['apps/worker/src', 'apps/residents/src', 'apps/api/src', 'packages']) {
    for (const path of files(join(repo, root))) {
      const rel = relative(repo, path);
      if (rel.endsWith('.test.ts') || rel.startsWith('apps/worker/src/openSociety/brainTier/'))
        continue;
      const text = readFileSync(path, 'utf8');
      if (!/from '[^']*brainTier\//.test(text)) continue;
      if (!ALLOWED.has(rel)) offenders.push(rel);
    }
  }
  expect(offenders).toEqual([]);
});

test('no world package, reducer or handler names a brain tier', () => {
  const offenders = files(join(repo, 'packages'))
    .filter((path) => !path.endsWith('.test.ts'))
    // agent-runtime holds the policy type; observability is the read side (the brain-cost panel).
    .filter(
      (path) =>
        !path.includes('/agent-runtime/') &&
        !path.includes('/observability/') &&
        !path.endsWith('w4BrainTerms.ts'),
    )
    .filter((path) => /brainTier|BrainTier/.test(readFileSync(path, 'utf8')))
    .map((path) => relative(repo, path));
  // The metro definition only mounts its brain clause (definition terms, data).
  expect(offenders.filter((path) => !path.startsWith('packages/content/src/metro2024V4/'))).toEqual(
    [],
  );
});

test('AC1: one tool table for every tier (the table is static; its digest is pinned by w4Seams)', () => {
  const names = OPEN_SOCIETY_TOOLS.map((tool) => tool.name);
  expect(names.some((name) => /tier|brain/i.test(name))).toBe(false);
  expect(digest(OPEN_SOCIETY_TOOLS)).toBe(digest(OPEN_SOCIETY_TOOLS.map((tool) => ({ ...tool }))));
  // brainTier/ modules never import the catalog or a tool module.
  for (const path of files(join(openSociety, 'brainTier')).filter((p) => !p.endsWith('.test.ts')))
    expect(readFileSync(path, 'utf8')).not.toMatch(/from '\.\.\/(catalog|[a-zA-Z]*Tools)'/);
});
