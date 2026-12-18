#!/usr/bin/env node
/**
 * Verify the shared memory-architecture phase-1 old-archive fixture without writing to it.
 *
 * Usage:
 *   node apps/residents/scripts/verify-memory-arch-fixture.mjs [--root <snapshotDir>] [--json]
 *
 * The manifest lives in specs/data/memory-arch/lr38-14d.fixture.json. The digest algorithm matches
 * `townFileDigests` + `listingDigest` in apps/residents/src/counterfactualFork.ts: sha256 of
 * JSON.stringify(sorted [[relativePath, sha256(fileBytes)], ...]), excluding the root writer.lock.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixturePath = join(repoRoot, 'specs/data/memory-arch/lr38-14d.fixture.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

const args = process.argv.slice(2);
let root = fixture.snapshot.root;
let json = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--root') {
    root = args[i + 1];
    i += 1;
  } else if (args[i] === '--json') json = true;
}

const files = [];
const walk = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile() && !(directory === root && entry.name === 'writer.lock'))
      files.push([
        relative(root, path),
        createHash('sha256').update(readFileSync(path)).digest('hex'),
      ]);
  }
};
walk(root);
files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const digest = createHash('sha256').update(JSON.stringify(files)).digest('hex');

const writable = [];
const checkReadOnly = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if ((statSync(join(directory, entry.name)).mode & 0o222) !== 0)
      writable.push(relative(root, join(directory, entry.name)));
    if (entry.isDirectory()) checkReadOnly(join(directory, entry.name));
  }
};
checkReadOnly(root);

const result = {
  root,
  ok:
    digest === fixture.fingerprint.digest &&
    files.length === fixture.fingerprint.fileCount &&
    writable.length === 0,
  digest,
  expectedDigest: fixture.fingerprint.digest,
  files: files.length,
  expectedFiles: fixture.fingerprint.fileCount,
  writable,
};
if (json) console.log(JSON.stringify(result, null, 2));
else
  console.log(
    `${result.ok ? 'OK' : 'MISMATCH'} lr38-14d fixture: ${result.files}/${result.expectedFiles} files, digest ${result.digest}, writable ${result.writable.length}`,
  );
process.exit(result.ok ? 0 : 1);
