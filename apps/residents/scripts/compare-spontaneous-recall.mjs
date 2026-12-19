#!/usr/bin/env node
/**
 * Phase-3 offline single-variable comparison CLI for shared-graph spontaneous recall.
 *
 * Usage:
 *   node apps/residents/scripts/compare-spontaneous-recall.mjs --fixture [--out report.md] [--json result.json]
 *   node apps/residents/scripts/compare-spontaneous-recall.mjs --root /path/to/archive-copy [--max-wakes N] [--out report.md] [--json result.json]
 *
 * Strictly offline and read-only: never calls a real model, never modifies source archives.
 */
import { writeFileSync } from 'node:fs';
import {
  compareSpontaneousRecallOnArchive,
  compareSpontaneousRecallOnFixtures,
} from '../dist/index.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(name);

const root = flag('--root');
const out = flag('--out');
const jsonOut = flag('--json');
const maxWakesRaw = flag('--max-wakes');
const maxWakes = maxWakesRaw === undefined ? undefined : Number(maxWakesRaw);

if (maxWakes !== undefined && (!Number.isSafeInteger(maxWakes) || maxWakes < 1)) {
  throw new Error('max-wakes-must-be-positive-integer');
}

const result =
  root !== undefined && !has('--fixture')
    ? compareSpontaneousRecallOnArchive({
        archiveRoot: root,
        ...(maxWakes === undefined ? {} : { maxWakes }),
      })
    : compareSpontaneousRecallOnFixtures();

if (out !== undefined) writeFileSync(out, result.reportMarkdown, { mode: 0o600 });
if (jsonOut !== undefined)
  writeFileSync(jsonOut, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
process.stdout.write(result.reportMarkdown);

if (!result.invariants.allPassed) {
  process.exitCode = 1;
}
