/**
 * The experiment substrate's runner (read side plus child CLI steps): loaded lazily by the `lab`
 * operator command, like `scorecard` and `diagnostics`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  compareArms,
  parseRegistration,
  registrationDigest,
  type ExperimentRegistration,
  type LabArm,
} from './lab';
import type { Scorecard } from './scorecard';
import { integer, print, type OperatorCommandContext } from '../operator/command';

const readRegistration = (file: string | undefined): ExperimentRegistration => {
  if (file === undefined) throw new Error('lab-needs-file');
  return parseRegistration(JSON.parse(readFileSync(resolve(file), 'utf8')));
};

const flagArgs = (flags: Readonly<Record<string, string | boolean>> | undefined) =>
  Object.entries(flags ?? {}).flatMap(([key, value]) =>
    value === false ? [] : value === true ? [`--${key}`] : [`--${key}`, value],
  );

/** One CLI step of a run, in a child process of this same CLI (the canonical path, isolated). */
function step(
  args: readonly string[],
  log: string,
  env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; stdout: string } {
  const result = spawnSync(process.execPath, [process.argv[1]!, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env,
  });
  writeFileSync(log, `${result.stdout ?? ''}\n--- stderr ---\n${result.stderr ?? ''}`, {
    flag: 'a',
  });
  return { ok: result.status === 0, stdout: result.stdout ?? '' };
}

function driverArgs(arm: LabArm, seed: string): string[] {
  if (arm.brain !== undefined)
    return [
      '--brain',
      arm.brain,
      '--brain-seed',
      `${arm.name}-${seed}`,
      ...(arm.brainSteps === undefined ? [] : ['--brain-steps', arm.brainSteps]),
    ];
  const endpoint = process.env[arm.model!.endpointEnv];
  const model = process.env[arm.model!.modelEnv];
  if (!endpoint || !model)
    throw new Error(
      `lab-arm-model-env-missing:${arm.name}:${arm.model!.endpointEnv},${arm.model!.modelEnv}`,
    );
  return ['--driver', 'agent', '--endpoint', endpoint, '--model', model];
}

/** Found, run, verify and score one arm × seed; resumable (a scored run is skipped). */
function runOne(
  registration: ExperimentRegistration,
  digest: string,
  out: string,
  arm: LabArm,
  seed: string,
): { readonly arm: string; readonly seed: string; readonly status: string } {
  const dir = join(out, arm.name, seed);
  const town = join(dir, 'town');
  const scorecard = join(dir, 'scorecard.json');
  if (existsSync(scorecard)) return { arm: arm.name, seed, status: 'scored-before' };
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'lab.log');
  writeFileSync(
    join(dir, 'registration.json'),
    `${JSON.stringify({ digest, registration: registration.id, arm: arm.name, seed }, null, 2)}\n`,
  );
  if (!existsSync(join(town, 'manifest.json'))) {
    const init = step(
      [
        'init',
        '--root',
        town,
        '--profile',
        registration.town.profile,
        '--count',
        String(registration.town.count),
        '--seed',
        seed,
        // The arm's flags override the registration's (`false` removes one).
        ...flagArgs({ ...registration.founding, ...arm.founding }),
      ],
      log,
    );
    if (!init.ok) return { arm: arm.name, seed, status: 'init-failed' };
  }
  const started = Date.now();
  const keyEnv = arm.model?.keyEnv;
  const env = {
    ...process.env,
    ...(keyEnv === undefined ? {} : { AIVILIZATION_LLM_API_KEY: process.env[keyEnv] }),
    ...arm.env,
  };
  // The window in legs: up to each windfall, the windfall, then on to the next or the end.
  const windfalls = [...(registration.interventions ?? []), ...(arm.interventions ?? [])].sort(
    (a, b) => a.atHours - b.atHours,
  );
  const legs = [...windfalls.map((entry) => entry.atHours), registration.simulatedHours];
  let ran = true;
  for (const [index, hours] of legs.entries()) {
    const leg = step(
      [
        'run',
        '--root',
        town,
        '--mode',
        'free',
        '--until-ms',
        String(Math.round(hours * 3_600_000)),
        '--concurrency',
        String(registration.concurrency),
        ...driverArgs(arm, seed),
      ],
      log,
      env,
    );
    // A leg whose end the town already passed (a resumed run) is not a failure.
    if (!leg.ok && !/until-is-not-after-now/u.test(readFileSync(log, 'utf8').slice(-4000)))
      ran = false;
    const windfall = windfalls[index];
    if (!ran || windfall === undefined) break;
    const paid = step(
      [
        'intervene',
        '--root',
        town,
        '--id',
        `w${index + 1}`,
        '--draw-seed',
        `${registration.id}-${seed}-${index + 1}`,
        '--share',
        String(windfall.share),
        '--amount',
        String(windfall.amount),
      ],
      log,
    );
    if (!paid.ok && !/request-id-conflict|already/u.test(paid.stdout)) ran = false;
  }
  const wallMs = Date.now() - started;
  if (!ran) return { arm: arm.name, seed, status: 'run-failed' };
  // Replay from genesis must reproduce the live state byte for byte; otherwise the run is void.
  const verify = step(['verify-journal', '--root', town], log);
  if (!verify.ok) return { arm: arm.name, seed, status: 'replay-failed' };
  const scored = step(['scorecard', '--root', town, '--out', scorecard], log);
  if (!scored.ok) return { arm: arm.name, seed, status: 'score-failed' };
  writeFileSync(
    join(dir, 'run.json'),
    `${JSON.stringify({ wallMs, simulatedHours: registration.simulatedHours, replay: 'equal' }, null, 2)}\n`,
  );
  return { arm: arm.name, seed, status: 'scored' };
}

function compareDirectory(registration: ExperimentRegistration, out: string) {
  const cards = new Map<string, Map<string, Scorecard>>();
  for (const arm of registration.arms) {
    const bySeed = new Map<string, Scorecard>();
    for (const seed of registration.seeds) {
      const file = join(out, arm.name, seed, 'scorecard.json');
      if (!existsSync(file)) continue;
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { scorecard: Scorecard };
      bySeed.set(seed, parsed.scorecard);
    }
    cards.set(arm.name, bySeed);
  }
  const comparison = compareArms(registration, cards);
  writeFileSync(join(out, 'comparison.json'), `${JSON.stringify(comparison, null, 2)}\n`);
  return comparison;
}

/** `lab check|run|run-shard|compare` (see the operator command's help). */
export async function runLab({ values, positionals }: OperatorCommandContext): Promise<void> {
  const action = positionals[0];
  const registration = readRegistration(values.file);
  const digest = registrationDigest(registration);
  if (action === 'check') {
    print({
      registration: registration.id,
      digest,
      arms: registration.arms.map((arm) => arm.name),
    });
    return;
  }
  if (values.out === undefined) throw new Error('lab-needs-out');
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const pinned = join(out, 'registration.json');
  if (existsSync(pinned)) {
    const before = JSON.parse(readFileSync(pinned, 'utf8')) as { digest?: string };
    if (before.digest !== digest) throw new Error('lab-registration-changed');
  } else writeFileSync(pinned, `${JSON.stringify({ digest, registration }, null, 2)}\n`);
  if (action === 'run') {
    const jobs = integer(values.jobs ?? '1', 1, 8);
    const queue = registration.arms.flatMap((arm) =>
      registration.seeds.map((seed) => ({ arm, seed })),
    );
    const results: { arm: string; seed: string; status: string }[] = [];
    // Child processes run synchronously; `--jobs` > 1 splits the queue across worker CLIs.
    if (jobs === 1)
      for (const { arm, seed } of queue) results.push(runOne(registration, digest, out, arm, seed));
    else {
      const { spawn } = await import('node:child_process');
      const share = (index: number) => queue.filter((_, at) => at % jobs === index);
      await Promise.all(
        Array.from(
          { length: jobs },
          (_, index) =>
            new Promise<void>((done) => {
              const arms = share(index);
              const child = spawn(
                process.execPath,
                [
                  process.argv[1]!,
                  'lab',
                  'run-shard',
                  '--file',
                  resolve(values.file!),
                  '--out',
                  out,
                  '--jobs',
                  String(jobs),
                  '--shard',
                  String(index),
                ],
                { stdio: 'inherit', env: process.env },
              );
              child.on('exit', () => {
                for (const { arm, seed } of arms)
                  results.push({
                    arm: arm.name,
                    seed,
                    status: existsSync(join(out, arm.name, seed, 'scorecard.json'))
                      ? 'scored'
                      : 'failed',
                  });
                done();
              });
            }),
        ),
      );
    }
    const comparison = compareDirectory(registration, out);
    print({
      registration: registration.id,
      digest,
      results,
      void: comparison.void,
      comparison: join(out, 'comparison.json'),
    });
    return;
  }
  if (action === 'run-shard') {
    const jobs = integer(values.jobs ?? '1', 1, 8);
    const shard = integer(values.shard ?? '0', 0, jobs - 1);
    const queue = registration.arms
      .flatMap((arm) => registration.seeds.map((seed) => ({ arm, seed })))
      .filter((_, at) => at % jobs === shard);
    for (const { arm, seed } of queue) print(runOne(registration, digest, out, arm, seed));
    return;
  }
  if (action === 'compare') {
    const comparison = compareDirectory(registration, out);
    print({
      registration: registration.id,
      digest,
      void: comparison.void,
      comparison: join(out, 'comparison.json'),
    });
    return;
  }
  throw new Error('lab-action-must-be-check-run-or-compare');
}
