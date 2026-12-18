import { writeFileSync } from 'node:fs';
import { ASSOCIATIVE_COMPARE_VERSION, runAssociativeCompare } from '../associativeCompare';
import { DEFAULT_REPLAY_SAMPLES, DEFAULT_REPLAY_SEED, type ReplayBenchModel } from '../replayBench';
import { resolveResidentDriver } from '../residentDriver';
import { RESIDENT_MEMORY_POLICIES } from '../memory/workingMemory';
import { integer, type OperatorCommand } from './command';

/**
 * `associative-compare` — future real-model same-seed on/off comparison command. It never calls a
 * real model unless `--model-backend real` is passed explicitly, and never writes to the archive.
 */
export const associativeCompareCommand: OperatorCommand = {
  name: 'associative-compare',
  help: [
    '  associative-compare --root ARCHIVE_COPY [--samples 300] [--seed S] [--variant facts|thought]',
    '          [--model-backend stub|real] [--memory memory-continuity-v1|resident-memory-v2]',
    '          [--out REPORT.md] [--file RESULT.json] [--timeout MS]',
    '          (associative-compare-v1: future real-model replay/fork comparison for resident-associative-recall-v1.',
    '          Replays the same sampled archived wakes twice with the same deterministic seed — once with the',
    '          associative switch off and once on with the chosen wording variant — without editing the archive',
    '          manifest. Reports blank/repeat rates, diversity-report Echoing metrics (bag-of-words/n-gram',
    '          Jaccard, polite-template and distinct-reply ratios), and a deterministic lexical proxy for',
    '          "偏离手头事务". --model-backend stub (default) never calls a real model; --model-backend real uses',
    '          the same AIVILIZATION_LLM_* env/gateway pool as run/replay-bench. Source archive is read only and',
    '          verified by digest before and after.)',
  ],
  async run({ root, values }) {
    const samples = integer(values.samples ?? String(DEFAULT_REPLAY_SAMPLES), 1, 1_000_000);
    const seed = values.seed ?? DEFAULT_REPLAY_SEED;
    const backend = values['model-backend'] ?? 'stub';
    if (backend !== 'stub' && backend !== 'real')
      throw new Error('model-backend-must-be-stub-or-real');
    const rawVariant = values.variant ?? 'facts';
    if (rawVariant !== 'facts' && rawVariant !== 'thought')
      throw new Error('variant-must-be-facts-or-thought');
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
      if (resolved.kind !== 'agent') throw new Error('associative-compare-real-needs-agent-driver');
      model = {
        kind: 'real',
        client: resolved.client,
        model: resolved.model,
        ...(resolved.dossierBudget === undefined ? {} : { budget: resolved.dossierBudget }),
      };
    }
    const timeoutMs = integer(values.timeout ?? '180000', 1000, 600_000);
    let lastProgress = 0;
    const result = await runAssociativeCompare({
      archiveRoot: root,
      samples,
      seed,
      model,
      variant: rawVariant,
      timeoutMs,
      memory,
      onProgress: (group, done, total) => {
        if (done === total || done - lastProgress >= Math.max(1, Math.floor(total / 10))) {
          lastProgress = done;
          process.stderr.write(`associative-compare ${group} ${done}/${total}\n`);
        }
      },
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const ASSOCIATIVE_COMPARE_COMMAND_VERSION = ASSOCIATIVE_COMPARE_VERSION;
