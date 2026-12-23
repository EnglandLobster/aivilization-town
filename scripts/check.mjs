#!/usr/bin/env node
// The check before a push, on what the push changes: lint of the changed files, the type check (only
// what changed is rechecked) and the changed tests, one after the other. CI checks the whole
// repository; the shared development machine has no memory for that.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
const [base] = git('merge-base', 'HEAD', 'origin/main');
const changed = [
  ...new Set([
    ...git('diff', '--name-only', base),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
].filter((file) => existsSync(file));
const code = changed.filter((file) => /\.(ts|tsx|js|mjs)$/.test(file));
const tests = code.filter((file) => /\.test\.tsx?$/.test(file));

const run = (...args) => {
  console.log(`> ${args.slice(0, 6).join(' ')}${args.length > 6 ? ' …' : ''}`);
  const { status } = spawnSync('pnpm', args, { stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
};
if (code.length > 0)
  run(
    ...['exec', 'eslint', '--max-warnings=0', '--no-warn-ignored'],
    ...['--cache', '--cache-location', 'node_modules/.cache/eslint/', ...code],
  );
run('typecheck');
if (tests.length > 0) run('exec', 'vitest', 'run', '--maxWorkers=2', ...tests);
