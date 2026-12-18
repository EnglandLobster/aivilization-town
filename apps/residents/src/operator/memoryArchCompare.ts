import { writeFileSync } from 'node:fs';
import { MEMORY_ARCH_COMPARE_VERSION, runMemoryArchCompare } from '../memoryArchCompare';
import { DEFAULT_REPLAY_SAMPLES, DEFAULT_REPLAY_SEED, type ReplayBenchModel } from '../replayBench';
import { resolveResidentDriver } from '../residentDriver';
import { RESIDENT_MEMORY_POLICIES } from '../memory/workingMemory';
import { integer, type OperatorCommand } from './command';

/**
 * `memory-arch-compare` — phase-1 split-switch replay benchmark. Compares all-off, graph-only and
 * graph+spontaneous (`facts` / `thought`) on the same sampled archived wakes and seed, measuring
 * the actual shared system-prompt/tool prefix bytes plus wake/reply changes. Never writes to the
 * source archive and never calls a real model unless `--model-backend real` is passed explicitly.
 */
export const memoryArchCompareCommand: OperatorCommand = {
  name: 'memory-arch-compare',
  help: [
    '  memory-arch-compare --root ARCHIVE_COPY [--samples 300] [--seed S]',
    '          [--model-backend stub|real] [--memory resident-memory-v2|memory-continuity-v1]',
    '          [--out REPORT.md] [--file RESULT.json] [--timeout MS]',
    '          (memory-arch-compare-v1: phase-1 split-switch replay benchmark on a copied archive.',
    '          Replays the same sampled wakes four times with in-memory manifest overrides: all-off,',
    '          graph-only (resident-experience-graph on, resident-spontaneous-recall off), and',
    '          graph+spontaneous with the facts and thought wording variants. Reports actual system/tool',
    '          prefix byte deltas for graph-only vs all-off and graph+spontaneous vs graph-only, plus',
    '          blank/shown rates, user-message changes and stub/real reply changes. --model-backend stub',
    '          (default) replays archived answers and never calls a real model; the source archive is',
    '          read only and verified by digest before and after.)',
  ],
  async run({ root, values }) {
    const samples = integer(values.samples ?? String(DEFAULT_REPLAY_SAMPLES), 1, 1_000_000);
    const seed = values.seed ?? DEFAULT_REPLAY_SEED;
    const backend = values['model-backend'] ?? 'stub';
    if (backend !== 'stub' && backend !== 'real')
      throw new Error('model-backend-must-be-stub-or-real');
    const rawMemory = values.memory ?? 'resident-memory-v2';
    if (!(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(rawMemory))
      throw new Error('memory-must-be-memory-continuity-v1-or-resident-memory-v2');
    const memory = rawMemory as (typeof RESIDENT_MEMORY_POLICIES)[number];
    let model: ReplayBenchModel;
    if (backend === 'stub') {
      model = { kind: 'stub' };
    } else {
      const resolved = resolveResidentDriver({
        driver: values.driver,
        model: values.model,
        endpoint: values.endpoint,
        townReference: values['town-reference'],
        softCompactTokens: values['soft-compact-tokens'],
        softCompactLowTokens: values['soft-compact-low-tokens'],
      });
      if (resolved.kind !== 'agent') throw new Error('memory-arch-compare-real-needs-agent-driver');
      model = {
        kind: 'real',
        client: resolved.client,
        model: resolved.model,
        ...(resolved.dossierBudget === undefined ? {} : { budget: resolved.dossierBudget }),
      };
    }
    const timeoutMs = integer(values.timeout ?? '180000', 1000, 600_000);
    let lastProgress = 0;
    const result = await runMemoryArchCompare({
      archiveRoot: root,
      samples,
      seed,
      model,
      timeoutMs,
      memory,
      onProgress: (group, done, total) => {
        if (done === total || done - lastProgress >= Math.max(1, Math.floor(total / 10))) {
          lastProgress = done;
          process.stderr.write(`memory-arch-compare ${group} ${done}/${total}\n`);
        }
      },
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const MEMORY_ARCH_COMPARE_COMMAND_VERSION = MEMORY_ARCH_COMPARE_VERSION;
