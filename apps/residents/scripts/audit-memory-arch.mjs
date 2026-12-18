#!/usr/bin/env node
// Read-only independent acceptance audit for memory architecture phase 1 lane D.
//
// Usage:
//   node apps/residents/scripts/audit-memory-arch.mjs --fixtures
//   node apps/residents/scripts/audit-memory-arch.mjs --archive /path/to/read-only-snapshot
//     [--archive /path/to/another-snapshot] [--examples 5] [--json] [--out report.json]
//     [--fixtures-dir apps/residents/test-fixtures/memory-arch/scenarios]
//
// Fixture mode replays hand-annotated raw committed records and checks every serialized
// request sample against the expected full / explicit-overflow / silent-omission labels
// and forbidden-leak rules. Archive mode replays raw journal records and audits the
// actual serialized opening brief in each agent trace; it never writes to the snapshot
// and never calls production query code.

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditArchiveSnapshot } from '../test-fixtures/memory-arch/archiveAudit.mjs';
import { auditFixturesDir } from '../test-fixtures/memory-arch/fixtures.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultFixturesDir = resolve(scriptDir, '../test-fixtures/memory-arch/scenarios');

function argValue(argv, name) {
  const index = argv.indexOf(name);
  if (index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--')) return argv[index + 1];
  const prefix = `${name}=`;
  const match = argv.find((arg) => arg.startsWith(prefix));
  return match === undefined ? undefined : match.slice(prefix.length);
}

function argValues(argv, name) {
  const values = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === name && argv[index + 1] && !argv[index + 1].startsWith('--')) {
      values.push(argv[index + 1]);
    } else if (arg.startsWith(`${name}=`)) {
      values.push(arg.slice(name.length + 1));
    }
  }
  return values;
}

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout
    .write(`Usage: audit-memory-arch.mjs [--fixtures] [--fixtures-dir DIR] [--archive SNAPSHOT ...]
  [--examples N] [--json] [--out FILE] [--progress]
`);
  process.exit(0);
}

const archives = argValues(argv, '--archive');
const runFixtures = argv.includes('--fixtures') || archives.length === 0;
const fixturesDir = resolve(argValue(argv, '--fixtures-dir') ?? defaultFixturesDir);
const exampleLimit = Number(argValue(argv, '--examples') ?? 5) || 5;
const jsonOutput = argv.includes('--json');
const outPath = argValue(argv, '--out');
const showProgress = argv.includes('--progress');

function formatPct(numerator, denominator) {
  if (!denominator) return '0.0%';
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function formatBucketLine(label, bucket) {
  return `${label}: total=${bucket.total} full=${bucket.full} (${formatPct(bucket.full, bucket.total)}) explicit-overflow=${bucket.explicitOverflow} (${formatPct(
    bucket.explicitOverflow,
    bucket.total,
  )}) silent-omission=${bucket.silentOmission} (${formatPct(bucket.silentOmission, bucket.total)})`;
}

function printExamples(title, list, limit) {
  process.stdout.write(`\n${title} (${list.length} shown${limit ? `, limit ${limit}` : ''}):\n`);
  if (list.length === 0) {
    process.stdout.write('  (none)\n');
    return;
  }
  for (const entry of list) {
    const context = [
      entry.kind,
      entry.id,
      entry.actorId ? `actor=${entry.actorId}` : '',
      entry.turnId ? `turn=${entry.turnId}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const suffix = entry.reason ? ` — ${entry.reason}` : '';
    const notice = entry.notice ? ` | notice: ${entry.notice}` : '';
    process.stdout.write(`  - ${context}${suffix}${notice}\n`);
    if (entry.text) process.stdout.write(`    fact: ${String(entry.text).slice(0, 220)}\n`);
  }
}

function printFixtureResult(result) {
  process.stdout.write(`\n=== Fixtures (${result.fixtureCount}) ===\n`);
  for (const fixture of result.fixtures) {
    const summary = fixture.summary;
    process.stdout.write(
      `${fixture.ok ? 'PASS' : 'FAIL'} ${fixture.id} [${fixture.scenario}] total=${summary.total} full=${summary.full} overflow=${summary.explicitOverflow} silent=${summary.silentOmission} leaks=${fixture.leaks.length}${fixture.retryCount ? ` retries=${fixture.retryCount} consistent=${fixture.retryConsistent}` : ''}\n`,
    );
    if (!fixture.ok) {
      for (const mismatch of fixture.mismatches) {
        process.stdout.write(`  mismatch: ${JSON.stringify(mismatch)}\n`);
      }
    }
    if (fixture.title) process.stdout.write(`  title: ${fixture.title}\n`);
  }
  process.stdout.write(
    `\nFixtures aggregate: ${formatBucketLine('all', result.aggregate.summary)}\n`,
  );
  process.stdout.write('By kind:\n');
  for (const [kind, bucket] of Object.entries(result.aggregate.summary.byKind)) {
    process.stdout.write(
      `  ${kind}: total=${bucket.total} full=${bucket.full} overflow=${bucket.explicitOverflow} silent=${bucket.silentOmission}\n`,
    );
  }
  for (const [statusKey, label] of [
    ['full', 'Full examples'],
    ['explicitOverflow', 'Explicit-overflow examples'],
    ['silentOmission', 'Silent-omission examples'],
  ]) {
    printExamples(label, result.aggregate.examples[statusKey], exampleLimit);
  }
}

function printArchiveResult(result) {
  const s = result.summary;
  process.stdout.write(`\n=== Archive ${result.archiveName} (${result.root}) ===\n`);
  process.stdout.write(
    `Scanned: files=${result.scanned.journalFiles} turn.started=${result.scanned.turnStarts} auditedRequests=${result.scanned.tracedRequestsAudited} noTrace=${result.scanned.skippedNoTrace} emptyBrief=${result.scanned.skippedEmptyBrief}\n`,
  );
  process.stdout.write(`${formatBucketLine('Necessary items', s)}\n`);
  process.stdout.write(`Forbidden leaks: ${s.leaks}\n`);
  process.stdout.write('By kind:\n');
  for (const [kind, bucket] of Object.entries(s.byKind)) {
    process.stdout.write(
      `  ${kind}: total=${bucket.total} full=${bucket.full} (${formatPct(bucket.full, bucket.total)}) overflow=${bucket.explicitOverflow} (${formatPct(
        bucket.explicitOverflow,
        bucket.total,
      )}) silent=${bucket.silentOmission} (${formatPct(bucket.silentOmission, bucket.total)})\n`,
    );
  }
  process.stdout.write('By necessary-field category:\n');
  for (const [category, bucket] of Object.entries(s.byCategory)) {
    process.stdout.write(
      `  ${category}: total=${bucket.total} full=${bucket.full} (${formatPct(bucket.full, bucket.total)}) overflow=${bucket.explicitOverflow} (${formatPct(
        bucket.explicitOverflow,
        bucket.total,
      )}) silent=${bucket.silentOmission} (${formatPct(bucket.silentOmission, bucket.total)})\n`,
    );
  }
  process.stdout.write('Silent omissions by kind:\n');
  for (const [kind, count] of Object.entries(result.silentByKind).sort((a, b) => b[1] - a[1])) {
    process.stdout.write(`  ${kind}: ${count}\n`);
  }
  process.stdout.write('Top silent reasons:\n');
  for (const [reason, count] of Object.entries(result.silentReasons)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)) {
    process.stdout.write(`  ${reason}: ${count}\n`);
  }
  process.stdout.write('Explicit-overflow routes/reasons:\n');
  for (const [reason, count] of Object.entries(result.overflowRoutes).sort((a, b) => b[1] - a[1])) {
    process.stdout.write(`  ${reason}: ${count}\n`);
  }
  for (const [statusKey, label] of [
    ['full', 'Full examples'],
    ['explicitOverflow', 'Explicit-overflow examples'],
    ['silentOmission', 'Silent-omission examples'],
  ]) {
    printExamples(label, result.examples[statusKey], exampleLimit);
  }
}

const output = { generatedAt: new Date().toISOString(), fixtures: null, archives: [] };
let failed = false;

if (runFixtures) {
  const fixtureResult = auditFixturesDir(fixturesDir, { exampleLimit });
  output.fixtures = fixtureResult;
  if (!jsonOutput) printFixtureResult(fixtureResult);
  if (!fixtureResult.ok) failed = true;
}

for (const archive of archives) {
  if (showProgress && !jsonOutput) {
    process.stderr.write(`Auditing ${archive}...\n`);
  }
  const result = await auditArchiveSnapshot(archive, {
    exampleLimit,
    ...(showProgress
      ? {
          onProgress: (progress) => {
            process.stderr.write(
              `  requests=${progress.requests} turnStarts=${progress.starts} at=${progress.at} seq=${progress.lastSequence}\n`,
            );
          },
        }
      : {}),
  });
  output.archives.push(result);
  if (!jsonOutput) printArchiveResult(result);
}

if (jsonOutput) {
  const json = `${JSON.stringify(output, null, 2)}\n`;
  if (outPath) writeFileSync(outPath, json);
  else process.stdout.write(json);
} else if (outPath) {
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
}

process.exit(failed ? 1 : 0);
