import { writeFileSync } from 'node:fs';
import { parseStepsPerWake } from '../brains';
import { RESIDENT_MEMORY_POLICIES, type ResidentMemoryPolicy } from '../memory/workingMemory';
import {
  DEFAULT_MEMORY_EXAM_SEED,
  MEMORY_EXAM_MODEL_BACKENDS,
  MEMORY_EXAM_SCENARIOS,
  MEMORY_EXAM_V2_VERSION,
  runMemoryExamV2,
  type MemoryExamModel,
  type MemoryExamModelBackend,
  type MemoryExamScenarioId,
} from '../memoryExamV2';
import { resolveResidentDriver } from '../residentDriver';
import { integer, type OperatorCommand } from './command';

/**
 * `memory-exam-v2` — run six real-choice fork scenarios on temporary copies of a stopped archive:
 * identical shared trigger/fact injection in both arms, one benchmark-labelled memory episode only
 * in the treatment arm, one wake per arm, four-layer neutral reporting and an independent engine
 * hard-authority probe for the revoked-authority scenario.
 */
export const memoryExamV2Command: OperatorCommand = {
  name: 'memory-exam-v2',
  help: [
    '  memory-exam-v2 --root ARCHIVE_COPY --actor ID --at-ms SIM_TIME',
    '          [--prompt-policy continuing-v1|dossier-v1] [--run-config FILE]',
    '          [--related-actor ID] [--scenario all|friend-unemployed|defaulter-returns|',
    '          rich-after-loan-denied|colleague-resigned-bitemporal|old-grudge-reunion|',
    '          revoked-authority-guard] [--repeats N] [--ablation-seed S]',
    '          [--memory resident-memory-v2|memory-continuity-v1]',
    '          [--model-backend stub|heuristic|real] [--brain-steps STEPS] [--timeout MS]',
    '          [--out REPORT.md] [--file RESULT.json] [--keep-work]',
    '          (memory-exam-v2: forks the source archive twice per repeat and scenario at the quiescent',
    '          commit at or before --at-ms; both arms receive the same shared trigger/fact injection,',
    '          only the treatment arm gets one benchmark-labelled memory episode, then one wake per arm',
    '          runs with the coupled seed for that repeat. Six scenarios cover friend-unemployed,',
    '          defaulter-returns, rich-after-loan-denied, colleague-resigned-bitemporal,',
    '          old-grudge-reunion and revoked-authority-guard; the last also runs an independent',
    '          engine hard-authority probe on the fork copy. The source archive is read only and',
    '          verified by digest before and after. Output has four layers: source fact accuracy,',
    '          context/retrieval recall, response/revocation and hard-block result, and repeated-fork',
    '          action distributions/divergences/verbatim excerpts labelled [事件事实]/[居民自述]/[旁观推断].',
    '          调取了某条记忆不能证明因果；no scoring, no prescribed behaviour, no write-back.)',
  ],
  async run({ root, values }) {
    const actorId = values.actor;
    if (actorId === undefined || actorId === '') throw new Error('memory-exam-v2-needs-actor');
    if (values['at-ms'] === undefined) throw new Error('memory-exam-v2-needs-at-ms');
    const atMs = integer(values['at-ms'], 0, Number.MAX_SAFE_INTEGER);
    const rawScenario = values.scenario ?? 'all';
    if (
      rawScenario !== 'all' &&
      !(MEMORY_EXAM_SCENARIOS as readonly string[]).includes(rawScenario)
    )
      throw new Error(`scenario-must-be-all-or-${MEMORY_EXAM_SCENARIOS.join('-or-')}`);
    const scenario = rawScenario as MemoryExamScenarioId | 'all';
    const repeats = integer(values.repeats ?? '1', 1, 100);
    const seed = values['ablation-seed'] ?? DEFAULT_MEMORY_EXAM_SEED;
    if (seed === '') throw new Error('memory-exam-v2-seed-must-not-be-empty');
    const rawMemory = values.memory ?? 'resident-memory-v2';
    if (!(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(rawMemory))
      throw new Error('memory-must-be-resident-memory-v2-or-memory-continuity-v1');
    const memory = rawMemory as ResidentMemoryPolicy;
    const timeoutMs = integer(values.timeout ?? '180000', 1000, 600_000);
    const backend = values['model-backend'] ?? 'stub';
    if (!(MEMORY_EXAM_MODEL_BACKENDS as readonly string[]).includes(backend))
      throw new Error('model-backend-must-be-stub-heuristic-or-real');
    let model: MemoryExamModel;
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
      if (resolved.kind !== 'agent') throw new Error('memory-exam-v2-real-needs-agent-driver');
      model = {
        kind: 'real',
        client: resolved.client,
        model: resolved.model,
        ...(resolved.dossierBudget === undefined ? {} : { budget: resolved.dossierBudget }),
      };
    }
    let lastProgress = 0;
    const result = await runMemoryExamV2({
      archiveRoot: root,
      actorId,
      ...(values['related-actor'] === undefined || values['related-actor'] === ''
        ? {}
        : { relatedActorId: values['related-actor'] }),
      atMs,
      scenario,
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
          process.stderr.write(`memory-exam-v2 ${done}/${total} ${label}\n`);
        }
      },
    });
    if (values.out !== undefined) writeFileSync(values.out, result.reportMarkdown, { mode: 0o600 });
    if (values.file !== undefined)
      writeFileSync(values.file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(result.reportMarkdown);
  },
};

export const MEMORY_EXAM_V2_COMMAND_VERSION = MEMORY_EXAM_V2_VERSION;
export type { MemoryExamModelBackend };
