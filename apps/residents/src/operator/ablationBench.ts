import { writeFileSync } from 'node:fs';
import {
  ABLATION_CONDITIONS,
  ABLATION_MODEL_BACKENDS,
  ABLATION_RELATIONS,
  ABLATION_BENCH_VERSION,
  DEFAULT_ABLATION_EXPERIENCE,
  DEFAULT_ABLATION_SEED,
  runAblationBench,
  type AblationBenchModel,
  type AblationCondition,
  type AblationModelBackend,
  type AblationRelation,
} from '../ablationBench';
import { parseStepsPerWake } from '../brains';
import { RESIDENT_MEMORY_POLICIES, type ResidentMemoryPolicy } from '../memory/workingMemory';
import { resolveResidentDriver } from '../residentDriver';
import { integer, type OperatorCommand } from './command';

/**
 * `ablation-bench` — fork one stopped archive at a quiescent instant into a baseline and a
 * treatment copy, inject one condition into the treatment copy, wake the same resident once in
 * both, and report the paired comparison without judging the resident's decisions.
 */
export const ablationBenchCommand: OperatorCommand = {
  name: 'ablation-bench',
  help: [
    '  ablation-bench --root ARCHIVE_COPY --actor ID --at-ms SIM_TIME',
    '          --condition price|memory|relationship [--commodity NAME] [--shock-ratio R]',
    '          [--prompt-policy continuing-v1|dossier-v1] [--run-config FILE]',
    '          [--experience TEXT] [--related-actor ID] [--relation kin|employment]',
    '          [--repeats N] [--ablation-seed S] [--memory memory-continuity-v1|resident-memory-v2]',
    '          [--model-backend stub|heuristic|real] [--brain-steps STEPS] [--timeout MS]',
    '          [--out REPORT.md] [--file RESULT.json] [--keep-work]',
    '          (ablation-bench-v1: forks the source archive twice per repeat at the quiescent commit at or',
    '          before --at-ms; the baseline copy is left unchanged while the treatment copy receives exactly',
    '          one fork-local injection: a market-pool price shock (price), one benchmark-labelled memory',
    '          episode (memory), or a kin / employment fact (relationship); then one wake per arm runs with',
    '          the coupled seed for that repeat. The source archive is read only and verified by digest',
    '          before and after. Output is neutral: distributions, divergences, consequences and excerpts;',
    '          调取了某条记忆不能证明因果；no scoring or judgement. stub reads the archived assistant replies',
    '          from the forked town (falling back to a local heuristic with a recorded note), heuristic runs',
    '          the local deterministic brain, real uses the configured model client only when explicitly asked.)',
  ],
  async run({ root, values }) {
    const actorId = values.actor;
    if (actorId === undefined || actorId === '') throw new Error('ablation-bench-needs-actor');
    if (values['at-ms'] === undefined) throw new Error('ablation-bench-needs-at-ms');
    const atMs = integer(values['at-ms'], 0, Number.MAX_SAFE_INTEGER);
    const kind = values.condition;
    if (kind === undefined || !(ABLATION_CONDITIONS as readonly string[]).includes(kind))
      throw new Error('condition-must-be-price-memory-or-relationship');

    let condition: AblationCondition;
    if (kind === 'price') {
      const shockRatio = Number(values['shock-ratio'] ?? '1.5');
      if (!Number.isFinite(shockRatio) || shockRatio <= 0 || shockRatio === 1)
        throw new Error('shock-ratio-must-be-a-positive-finite-number-other-than-1');
      condition = {
        kind: 'price',
        ...(values.commodity === undefined || values.commodity === ''
          ? {}
          : { commodity: values.commodity }),
        shockRatio,
      };
    } else if (kind === 'memory') {
      const experience = values.experience ?? DEFAULT_ABLATION_EXPERIENCE;
      if (experience.trim() === '') throw new Error('experience-must-not-be-empty');
      condition = { kind: 'memory', experience };
    } else {
      const relatedActorId = values['related-actor'];
      if (relatedActorId === undefined || relatedActorId === '')
        throw new Error('relationship-condition-needs-related-actor');
      const relation = values.relation ?? 'kin';
      if (!(ABLATION_RELATIONS as readonly string[]).includes(relation))
        throw new Error('relation-must-be-kin-or-employment');
      condition = {
        kind: 'relationship',
        relation: relation as AblationRelation,
        relatedActorId,
      };
    }

    const repeats = integer(values.repeats ?? '1', 1, 100);
    const seed = values['ablation-seed'] ?? DEFAULT_ABLATION_SEED;
    if (seed === '') throw new Error('ablation-seed-must-not-be-empty');
    const rawMemory = values.memory ?? 'memory-continuity-v1';
    if (!(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(rawMemory))
      throw new Error('memory-must-be-memory-continuity-v1-or-resident-memory-v2');
    const memory = rawMemory as ResidentMemoryPolicy;
    const timeoutMs = integer(values.timeout ?? '180000', 1000, 600_000);

    const backend = values['model-backend'] ?? 'stub';
    if (!(ABLATION_MODEL_BACKENDS as readonly string[]).includes(backend))
      throw new Error('model-backend-must-be-stub-heuristic-or-real');
    let model: AblationBenchModel;
    if (backend === 'stub') {
      model = { kind: 'stub' };
    } else if (backend === 'heuristic') {
      const stepsPerWake = parseStepsPerWake(values['brain-steps']);
      model = {
        kind: 'heuristic',
        ...(stepsPerWake === undefined ? {} : { stepsPerWake }),
      };
    } else {
      const resolved = resolveResidentDriver({
        driver: values.driver,
        model: values.model,
        endpoint: values.endpoint,
        townReference: values['town-reference'],
        softCompactTokens: values['soft-compact-tokens'],
        softCompactLowTokens: values['soft-compact-low-tokens'],
      });
      if (resolved.kind !== 'agent') throw new Error('ablation-bench-real-needs-agent-driver');
      model = {
        kind: 'real',
        client: resolved.client,
        model: resolved.model,
        ...(resolved.dossierBudget === undefined ? {} : { budget: resolved.dossierBudget }),
      };
    }

    let lastProgress = 0;
    const result = await runAblationBench({
      archiveRoot: root,
      actorId,
      atMs,
      condition,
      repeats,
      seed,
      model,
      ...(values.memory === undefined ? {} : { memory }),
      ...(values['prompt-policy'] && { promptPolicy: values['prompt-policy'] }),
      ...(values['run-config'] && { runConfig: values['run-config'] }),
      timeoutMs,
      ...(values['keep-work'] === true ? { keepWork: true } : {}),
      onProgress: (done, total, label) => {
        if (done === total || done - lastProgress >= Math.max(1, Math.floor(total / 10))) {
          lastProgress = done;
          process.stderr.write(`ablation-bench ${done}/${total} ${label}\n`);
        }
      },
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const ABLATION_BENCH_COMMAND_VERSION = ABLATION_BENCH_VERSION;
export type { AblationModelBackend };
