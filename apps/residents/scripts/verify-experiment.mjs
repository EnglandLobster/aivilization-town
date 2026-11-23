// Controlled experiment-runner diagnostics with a fake provider; no upstream model and no claim of
// autonomous behavior. Checks arm setup, pinned settings, resumable targets and engine records,
// for the OpenCode driver (a fake executable) and the agent driver (a fake chat server).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(import.meta.dirname, '../dist/cli.js');
const root = mkdtempSync(join(tmpdir(), 'resident-experiment-'));
const executable = join(root, 'fake-provider.mjs');
writeFileSync(
  executable,
  `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('controlled-fixture'); process.exit(0); }
console.log(JSON.stringify({ type: 'text', sessionID: 'fixture', part: { text: 'fixture handoff' } }));
`,
  { mode: 0o700 },
);
const arms = [
  {
    name: 'baseline',
    root: join(root, 'a'),
    profile: 'town-v1',
    count: 2,
    initialization: 'settled',
  },
  {
    name: 'interdependent',
    root: join(root, 'b'),
    profile: 'town-interdependent-v1',
    count: 2,
    initialization: 'settled',
  },
];
const definition = (changes = {}) => ({
  version: 'open-society-experiment-v1',
  name: 'fixture',
  model: 'fixture/model',
  driver: 'opencode',
  opencode: executable,
  timeoutMs: 20000,
  concurrency: 2,
  targetOpportunities: 3,
  maxOutageMinutes: 0,
  arms,
  ...changes,
});
const withoutProvider = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('AIVILIZATION_LLM_')),
);
const experiment = (value, env = withoutProvider) => {
  const file = join(root, 'experiment.json');
  writeFileSync(file, JSON.stringify(value));
  return spawnSync(process.execPath, [cli, 'experiment', '--file', file], {
    encoding: 'utf8',
    env,
  });
};
const opportunities = (town) =>
  JSON.parse(
    spawnSync(process.execPath, [cli, 'metrics', '--root', town], { encoding: 'utf8' }).stdout,
  ).attention.opportunities;
const runs = (town) => readFileSync(join(town, 'experiment-runs.jsonl'), 'utf8').trim().split('\n');
try {
  const first = experiment(definition());
  assert.equal(first.status, 0, first.stdout + first.stderr);
  for (const arm of arms) {
    assert.equal(opportunities(arm.root), 3);
    const manifest = JSON.parse(readFileSync(join(arm.root, 'manifest.json'), 'utf8'));
    assert.equal(manifest.provenance.runProfile, arm.profile);
    assert.equal(manifest.policy.wakeGrid.version, 'resident-wake-grid-v1');
    assert.equal(
      JSON.parse(readFileSync(join(arm.root, 'experiment.json'), 'utf8')).arm.name,
      arm.name,
    );
    const [record] = runs(arm.root).map((line) => JSON.parse(line));
    assert.match(record.engine.skill, /^town-resident-skill-v\d+$/);
    assert.match(record.engine.worker, /^[0-9a-f]{64}$/);
  }
  // Extending the target resumes the same towns.
  const extended = experiment(definition({ targetOpportunities: 5 }));
  assert.equal(extended.status, 0, extended.stdout + extended.stderr);
  for (const arm of arms) {
    assert.equal(opportunities(arm.root), 5);
    assert.equal(runs(arm.root).length, 2);
  }
  // Changing what is compared is refused before anything runs.
  const changed = experiment(definition({ concurrency: 1, targetOpportunities: 6 }));
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /experiment-arm-settings-changed:baseline/);
  for (const arm of arms) assert.equal(opportunities(arm.root), 5);
  // An arm pointed at a town of another profile is refused.
  const swapped = experiment(
    definition({ name: 'other', arms: [{ ...arms[0], profile: 'town-interdependent-v1' }] }),
  );
  assert.notEqual(swapped.status, 0);
  assert.match(swapped.stderr, /experiment-arm-town-mismatch:baseline/);
  // Arms scheduled on different wake grids are refused before anything runs.
  const ungridded = join(root, 'ungridded');
  mkdirSync(ungridded);
  const copy = JSON.parse(readFileSync(join(arms[0].root, 'manifest.json'), 'utf8'));
  delete copy.policy.wakeGrid;
  writeFileSync(join(ungridded, 'manifest.json'), JSON.stringify(copy));
  const mixed = experiment(
    definition({
      name: 'mixed',
      arms: [{ ...arms[0], name: 'ungridded', root: ungridded }, arms[0]],
    }),
  );
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.stderr, /experiment-arm-wake-grid-mismatch:baseline/);
  for (const arm of arms) assert.equal(opportunities(arm.root), 5);

  // The agent driver (the default) pins its prompt version; another driver or prompt is refused.
  const chat = spawn(
    process.execPath,
    [resolve(import.meta.dirname, 'fake-chat-provider.mjs'), '--latency-ms', '5'],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const agentArm = {
    name: 'agent',
    root: join(root, 'agent'),
    profile: 'town-v1',
    count: 2,
    initialization: 'settled',
  };
  try {
    const { url } = JSON.parse(
      await new Promise((resolveLine) => {
        let buffer = '';
        chat.stdout.on('data', (chunk) => {
          buffer += chunk;
          if (buffer.includes('\n')) resolveLine(buffer.slice(0, buffer.indexOf('\n')));
        });
      }),
    );
    const env = {
      ...withoutProvider,
      AIVILIZATION_LLM_ENDPOINT: url,
      AIVILIZATION_LLM_API_KEY: 'fake-provider-key',
    };
    const agent = (changes = {}) =>
      definition({ name: 'agent-fixture', targetOpportunities: 2, arms: [agentArm], ...changes });
    const agentDefault = agent();
    delete agentDefault.driver;
    delete agentDefault.opencode;
    // Without an endpoint and key nothing is touched.
    const missing = experiment(agentDefault);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /the agent driver needs/);
    assert.equal(existsSync(join(agentArm.root, 'manifest.json')), false);
    const ran = experiment(agentDefault, env);
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.equal(opportunities(agentArm.root), 2);
    const pin = JSON.parse(readFileSync(join(agentArm.root, 'experiment.json'), 'utf8'));
    assert.equal(pin.driver, 'agent');
    assert.match(pin.promptVersion, /^resident-agent-prompt-v\d+$/);
    const [record] = runs(agentArm.root).map((line) => JSON.parse(line));
    assert.equal(record.engine.driver.driver, 'agent');
    assert.equal(record.engine.driver.promptVersion, pin.promptVersion);
    // Switching the same arm to OpenCode is refused before anything runs.
    const switched = experiment(agent({ targetOpportunities: 3 }), env);
    assert.notEqual(switched.status, 0);
    assert.match(switched.stderr, /experiment-arm-settings-changed:agent/);
    // An arm that ran under another prompt version cannot be extended by this build.
    writeFileSync(
      join(agentArm.root, 'experiment.json'),
      readFileSync(join(agentArm.root, 'experiment.json'), 'utf8').replace(
        pin.promptVersion,
        'resident-agent-prompt-v0',
      ),
    );
    const stale = experiment({ ...agentDefault, targetOpportunities: 3 }, env);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /experiment-arm-settings-changed:agent/);
    assert.equal(opportunities(agentArm.root), 2);
  } finally {
    chat.kill('SIGTERM');
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        evidenceKind: 'controlled-local-process-diagnostics-not-real-provider',
        arms: arms.map((arm) => ({ name: arm.name, opportunities: opportunities(arm.root) })),
        agentArm: { opportunities: opportunities(agentArm.root) },
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
