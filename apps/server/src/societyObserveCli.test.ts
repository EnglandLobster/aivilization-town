import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createObserverToken,
  observerAssets,
  resolveSocietyObserveCli,
  SOCIETY_OBSERVE_CLI_HELP,
} from './societyObserveCli';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

test('society-observe parses a read-only listener and refuses a missing root or bad integer', () => {
  const root = mkdtempSync(join(tmpdir(), 'society-observe-cli-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const parsed = resolveSocietyObserveCli([
    '--root',
    root,
    '--port',
    '0',
    '--keyframe-interval',
    '7',
  ]);
  expect(parsed.help).toBe(false);
  if (parsed.help) return;
  expect(parsed.options.port).toBe(0);
  expect(parsed.options.keyframeEveryCommits).toBe(7);
  expect(parsed.options.host).toBeUndefined();
  expect(resolveSocietyObserveCli(['--help'])).toEqual({ help: true });
  expect(() => resolveSocietyObserveCli([])).toThrow('society-observe-root-required');
  expect(() => resolveSocietyObserveCli(['--root', root, '--port', 'x'])).toThrow(
    'invalid-society-observe-port',
  );
  expect(() => resolveSocietyObserveCli(['--root', root, '--keyframe-interval', '0'])).toThrow(
    'invalid-society-observe-keyframe-interval',
  );
});

test('the one-time token is fresh and the help states the read-only contract', () => {
  const first = createObserverToken();
  const second = createObserverToken();
  expect(first).toMatch(/^[0-9a-f]{64}$/);
  expect(second).not.toBe(first);
  expect(SOCIETY_OBSERVE_CLI_HELP).toContain('/observer/v1/');
  expect(SOCIETY_OBSERVE_CLI_HELP).toContain('one-time observer token');
  expect(observerAssets()).toBeInstanceOf(Array);
});
