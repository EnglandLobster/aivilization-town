#!/usr/bin/env node
// Deterministic generation-2 life & business loop checker (no LLM required).
//
//   pnpm --filter @aivilization/residents verify:loops [--strict] [--seed S] [--loop ID] [--md OUT] [--json OUT]
//
// Runs scripted residents strictly through generation-2 menus and tools (never `town`/`org`) on a
// real founded `county-g2` town. Always fails (exit 1) on any unexpected regression; with `--strict`
// also fails if any registered known gap (`known-gap`) still remains unfixed.
import { writeFileSync } from 'node:fs';
import { formatGen2LoopAuditMarkdown, runGen2LoopAudit } from '../dist/index.js';

const argv = process.argv.slice(2);
const flag = (name) => {
  const index = argv.indexOf(name);
  return index < 0 ? undefined : argv[index + 1];
};
const strict = argv.includes('--strict');
const seed = flag('--seed');
const mdOut = flag('--md');
const jsonOut = flag('--json');
const loopIds = argv.flatMap((arg, index) =>
  arg === '--loop' && argv[index + 1] ? [argv[index + 1]] : [],
);

const report = await runGen2LoopAudit({
  ...(seed === undefined ? {} : { seed }),
  ...(loopIds.length === 0 ? {} : { loopIds }),
});

const md = formatGen2LoopAuditMarkdown(report);
if (mdOut !== undefined) writeFileSync(mdOut, md);
else console.log(md);

if (jsonOut !== undefined) writeFileSync(jsonOut, JSON.stringify(report, null, 2));

if (report.failed > 0) {
  console.error(`\nFAIL: ${report.failed} unexpected loop failure(s).`);
  process.exit(1);
}
if (strict && report.knownGaps > 0) {
  console.error(`\nSTRICT FAIL: ${report.knownGaps} registered known gap(s) still open.`);
  process.exit(1);
}
if (report.fixedGaps > 0) {
  console.log(
    `\nNOTICE: ${report.fixedGaps} registered gap(s) now pass — remove them from KNOWN_GEN2_LOOP_GAPS to enforce as strict regression gates.`,
  );
}
