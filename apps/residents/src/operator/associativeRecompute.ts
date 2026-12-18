import { writeFileSync } from 'node:fs';
import { ASSOCIATIVE_RECOMPUTE_VERSION, recomputeAssociativeRecall } from '../associativeRecompute';
import type { OperatorCommand } from './command';

/**
 * `associative-recompute` — read-only offline recomputation of the resident associative-recall
 * mechanism over an existing real archive. Never calls a model and never writes to the archive.
 */
export const associativeRecomputeCommand: OperatorCommand = {
  name: 'associative-recompute',
  help: [
    '  associative-recompute --root ARCHIVE [--variant facts|thought] [--out REPORT.md] [--file RESULT.json]',
    '          (associative-recompute-v1: pure read-only offline recomputation over a real town archive. Replays',
    '          the committed journal from genesis on symlinked scratch files with no snapshots, rebuilds each',
    '          archived wake context and working memory, and runs the deterministic associative planner with an',
    '          in-memory trace history. Reports blank rate, repeat rate, cue-source distribution, busy/idle',
    '          difference, necessary-info misses, cross-resident leaks, extra wakes, input-char delta,',
    '          fixed-prefix bytes/stability and compute time. Source archive digest is verified before and after.',
    '          Does NOT call real models and cannot prove real-model behavior.)',
  ],
  run({ root, values }) {
    const rawVariant = values.variant ?? 'facts';
    if (rawVariant !== 'facts' && rawVariant !== 'thought')
      throw new Error('variant-must-be-facts-or-thought');
    const result = recomputeAssociativeRecall({ archiveRoot: root, variant: rawVariant });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const ASSOCIATIVE_RECOMPUTE_COMMAND_VERSION = ASSOCIATIVE_RECOMPUTE_VERSION;
