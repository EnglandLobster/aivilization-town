import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createFileOnce, isLocalFault, replaceFileDurably } from './durableFile';
import { writeResidentAgentTrace } from './residentAgentTrace';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const step of cleanup.splice(0).reverse()) step();
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'durable-file-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a durable replacement leaves the whole new file and no temporary file', () => {
  const dir = tempDir();
  const file = join(dir, 'conversation.json');
  writeFileSync(file, 'old');
  replaceFileDurably(file, '{"new":true}');
  expect(readFileSync(file, 'utf8')).toBe('{"new":true}');
  expect(readdirSync(dir)).toEqual(['conversation.json']);
});

test('a file created once is never overwritten by a later writer', () => {
  const dir = tempDir();
  const file = join(dir, 'system-prompt.txt');
  expect(createFileOnce(file, 'first')).toBe(true);
  expect(createFileOnce(file, 'second')).toBe(false);
  expect(readFileSync(file, 'utf8')).toBe('first');
  expect(readdirSync(dir)).toEqual(['system-prompt.txt']);
});

test("traces of residents waking at once share the per-version files; a retried turn keeps each attempt's trace", () => {
  const root = tempDir();
  for (const actor of ['r1', 'r2', 'r1'])
    writeResidentAgentTrace(join(root, actor), 'secret-token', 'turn-1', {
      actorId: actor,
      echoed: 'secret-token',
    });
  const shared = readdirSync(root).sort();
  expect(shared.filter((f) => f.startsWith('system-prompt-'))).toHaveLength(1);
  expect(shared.filter((f) => f.startsWith('tools-'))).toHaveLength(1);
  expect(shared.some((f) => f.endsWith('.tmp'))).toBe(false);
  const r1 = readdirSync(join(root, 'r1')).sort();
  expect(r1).toHaveLength(2);
  expect(r1[1]).toBe('turn-1.json');
  expect(r1[0]).toMatch(/^turn-1-attempt-.+\.json$/);
  expect(readFileSync(join(root, 'r1', 'turn-1.json'), 'utf8')).not.toContain('secret-token');
});

test('local faults are the system errors of a failing disk or exhausted limits', () => {
  const fault = (code: string) => Object.assign(new Error(code), { code });
  for (const code of ['ENOSPC', 'EIO', 'EACCES', 'EROFS', 'EDQUOT', 'EMFILE'])
    expect(isLocalFault(fault(code)), code).toBe(true);
  for (const error of [fault('ECONNRESET'), fault('ENOENT'), new Error('fetch failed'), 'ENOSPC'])
    expect(isLocalFault(error)).toBe(false);
});
