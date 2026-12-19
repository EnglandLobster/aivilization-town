import { writeFileSync } from 'node:fs';
import {
  DEFAULT_REPLAY_SAMPLES,
  DEFAULT_REPLAY_SEED,
  REPLAY_BENCH_VERSION,
  runReplayBench,
  type ReplayBenchModel,
} from '../replayBench';
import { resolveResidentDriver } from '../residentDriver';
import { RESIDENT_MEMORY_POLICIES } from '../memory/workingMemory';
import { integer, type OperatorCommand } from './command';

/**
 * `replay-bench` — replay a sample of real archive wakes on the current code with fresh briefs,
 * menus and tool docs, each on its own forked copy of the town at that wake's start.
 */
export const replayBenchCommand: OperatorCommand = {
  name: 'replay-bench',
  help: [
    '  replay-bench --root ARCHIVE_COPY [--samples 300] [--seed S] [--model-backend stub|real]',
    '          [--prompt-policy continuing-v1|dossier-v1] [--run-config FILE]',
    '          [--memory memory-continuity-v1|resident-memory-v2] [--out REPORT.md]',
    '          [--file RESULT.json] [--timeout MS] [--keep-work]',
    '          (replay-bench-v1: samples wakes from a copied archive by day, identity and end type, replays the',
    '          archive once to the start of each sampled wake, forks that moment into a temporary town, re-renders',
    '          the dossier/brief/menus/tools with current code and runs the wake there; the archive is read only.',
    '          stub (default): the model replies with the archived raw assistant messages, measuring whether the same',
    '          answers are refused under new code; real: uses the same AIVILIZATION_LLM_* env/gateway pool as a run.)',
  ],
  async run({ root, values }) {
    const samples = integer(values.samples ?? String(DEFAULT_REPLAY_SAMPLES), 1, 1_000_000);
    const seed = values.seed ?? DEFAULT_REPLAY_SEED;
    const backend = values['model-backend'] ?? 'stub';
    if (backend !== 'stub' && backend !== 'real')
      throw new Error('model-backend-must-be-stub-or-real');
    const rawMemory = values.memory ?? 'memory-continuity-v1';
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
      if (resolved.kind !== 'agent') throw new Error('replay-bench-real-needs-agent-driver');
      model = {
        kind: 'real',
        client: resolved.client,
        model: resolved.model,
        ...(resolved.dossierBudget === undefined ? {} : { budget: resolved.dossierBudget }),
      };
    }
    const timeoutMs = integer(values.timeout ?? '180000', 1000, 600_000);
    let lastProgress = 0;
    const result = await runReplayBench({
      archiveRoot: root,
      samples,
      seed,
      model,
      timeoutMs,
      ...(values.memory === undefined ? {} : { memory }),
      ...(values['prompt-policy'] && { promptPolicy: values['prompt-policy'] }),
      ...(values['run-config'] && { runConfig: values['run-config'] }),
      ...(values['keep-work'] === true ? { keepWork: true } : {}),
      onProgress: (done, total) => {
        if (done === total || done - lastProgress >= Math.max(1, Math.floor(total / 10))) {
          lastProgress = done;
          process.stderr.write(`replay-bench ${done}/${total}\n`);
        }
      },
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const REPLAY_BENCH_COMMAND_VERSION = REPLAY_BENCH_VERSION;
