import { writeFileSync } from 'node:fs';
import { compareMemoryBriefs } from '../memoryBriefCompare';
import type { OperatorCommand } from './command';

/**
 * `memory-brief-compare` — read-only offline comparison of the archived briefs and the
 * four-column brief of `resident-experience-graph` at every archived wake. Never calls a model and
 * never writes to the archive.
 */
export const memoryBriefCompareCommand: OperatorCommand = {
  name: 'memory-brief-compare',
  help: [
    '  memory-brief-compare --root ARCHIVE --out WAKES.jsonl [--file SUMMARY.json]',
    '          (memory-brief-compare-v1: replays the archive journal from genesis on symlinked scratch files and,',
    '          at every archived wake, lays out the four-column brief with the experience graph on and spontaneous',
    '          recall off from the rebuilt context, authorised projection, necessary facts and private graph. Writes',
    '          one JSON line per wake beside the archived request brief, for audit-memory-arch and the report.',
    '          Source archive digest is verified before and after. Does NOT call real models.)',
  ],
  run({ root, values }) {
    if (values.out === undefined) throw new Error('memory-brief-compare-needs-out');
    const result = compareMemoryBriefs({ archiveRoot: root, outJsonl: values.out });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  },
};
