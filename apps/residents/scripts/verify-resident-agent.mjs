// Controlled acceptance of the native resident agent (`run --driver agent`) against a scripted
// fake OpenAI-compatible server; no upstream model and no claim of autonomous behavior. Checks
// that opportunities complete in parallel, commits carry the resident's own identity, traces are
// written without credentials, a provider outage hands opportunities back instead of consuming
// them, --target-opportunities resumes exactly, each resident's conversation continues across a
// new run process with a byte-identical prefix, and a missing key fails before any turn.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve(import.meta.dirname, '../dist/cli.js');
const fake = resolve(import.meta.dirname, 'fake-chat-provider.mjs');
const root = mkdtempSync(join(tmpdir(), 'resident-agent-'));
const KEY = 'fake-provider-key';
const children = [];

/** Run a child to completion without blocking this process (the fake server lives elsewhere). */
const exec = (args, env = {}) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (status) => done({ status, stdout, stderr }));
  });
async function provider(...args) {
  const child = spawn(process.execPath, [fake, '--latency-ms', '10', ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  const line = await new Promise((resolveLine, reject) => {
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.includes('\n')) resolveLine(buffer.slice(0, buffer.indexOf('\n')));
    });
    child.once('exit', () => reject(new Error('fake provider exited')));
  });
  const { url } = JSON.parse(line);
  return {
    url,
    stats: async () => (await globalThis.fetch(url.replace(/\/v1$/, '/stats'))).json(),
    env: {
      AIVILIZATION_LLM_ENDPOINT: url,
      AIVILIZATION_LLM_API_KEY: KEY,
      AIVILIZATION_LLM_MODEL: 'fake/model',
    },
  };
}
const init = async (town, count) => {
  const result = await exec(['init', '--root', town, '--count', String(count)]);
  assert.equal(result.status, 0, result.stderr);
};
const metrics = async (town) => JSON.parse((await exec(['metrics', '--root', town])).stdout);
const run = (town, env, extra) =>
  exec(
    [
      'run',
      '--root',
      town,
      '--mode',
      'free',
      '--timeout',
      '60000',
      '--outage-backoff-ms',
      '100',
      ...extra,
    ],
    env,
  );

try {
  // 1. Several residents in parallel; every opportunity completes through the agent driver.
  const ok = await provider();
  const town = join(root, 'town');
  await init(town, 6);
  const first = await run(town, ok.env, ['--target-opportunities', '12', '--concurrency', '3']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /"driver": "agent"/);
  const m = await metrics(town);
  assert.equal(m.attention.opportunities, 12);
  assert.equal(m.attention.requeuedProviderFailures, 0);
  const providerStats = await ok.stats();
  assert.ok(providerStats.maxActive >= 2, 'residents ran in parallel');
  // Resuming with the same target does nothing more.
  const again = await run(town, ok.env, ['--target-opportunities', '12', '--concurrency', '3']);
  assert.equal(again.status, 0, again.stderr);
  assert.equal((await metrics(town)).attention.opportunities, 12);

  // Commits are attributed to the resident whose token ran them; the model never names an actor.
  const credentials = JSON.parse(readFileSync(join(town, 'credentials.json'), 'utf8'));
  const report = JSON.parse((await exec(['report', '--root', town])).stdout);
  let notes = 0;
  let messages = 0;
  let traces = 0;
  const references = new Set();
  const turns = report.turns;
  assert.equal(turns.length, 12);
  for (const resident of report.residents)
    for (const entry of Object.values(resident.cognition ?? {}))
      if (entry.key.startsWith('fake-')) {
        assert.equal(entry.statement, `I am ${resident.id}`);
        notes++;
      }
  const noteCommits = report.trace.filter((c) => c.capability === 'cognition.update' && c.ok);
  assert.equal(noteCommits.length, 12);
  for (const message of report.messages)
    if (message.content.startsWith('hello from ')) {
      assert.equal(message.content, `hello from ${message.senderId}`);
      messages++;
    }
  assert.equal(notes, 12);
  assert.equal(messages, 12);
  assert.ok(
    turns.some((turn) => turn.status === 'waiting'),
    'a wait ended a turn',
  );
  assert.ok(
    turns.some((turn) => turn.summary.startsWith('fake handoff of')),
    'text was a handoff',
  );
  // One trace per turn, owner-only, with usage and no credentials.
  for (const turn of turns) {
    const file = join(town, 'agent', turn.actorId, `${turn.id}.json`);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const text = readFileSync(file, 'utf8');
    for (const token of [...Object.values(credentials.residents), credentials.admin, KEY])
      assert.ok(!text.includes(token), 'trace contains a credential');
    const trace = JSON.parse(text);
    assert.equal(trace.driver, 'agent');
    assert.equal(trace.actorId, turn.actorId);
    assert.equal(trace.usage.completions, 4);
    assert.ok(trace.usage.cachedPromptTokens > 0);
    assert.ok(
      trace.messages.some(
        (message) => message.tool === 'city_observe' && message.capability === 'world.observe',
      ),
    );
    // A run through the town tree reaches the town as the capability it names.
    assert.ok(
      trace.messages.some(
        (message) =>
          message.tool === 'town' && message.capability === 'messages.send' && message.ok,
      ),
    );
    // Every resident read the same town reference, stored once beside the system prompt.
    assert.match(trace.townReference?.digest ?? '', /^[0-9a-f]{64}$/);
    references.add(trace.townReference.digest);
    traces++;
  }
  assert.ok(readdirSync(join(town, 'agent')).some((name) => name.startsWith('system-prompt-')));
  assert.equal(references.size, 1, 'one town reference for every resident');
  assert.ok(
    readdirSync(join(town, 'agent')).includes(
      `town-reference-${[...references][0].slice(0, 16)}.txt`,
    ),
  );

  // Each resident keeps one conversation, owner-only and without credentials. A new run process
  // continues it: the wakes after the restart extend the saved conversation instead of opening one.
  const conversations = {};
  for (const resident of report.residents) {
    const file = join(town, 'agent', resident.id, 'conversation.json');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const text = readFileSync(file, 'utf8');
    for (const token of [...Object.values(credentials.residents), credentials.admin, KEY])
      assert.ok(!text.includes(token), 'conversation contains a credential');
    conversations[resident.id] = JSON.parse(text).messages;
  }
  const more = await run(town, ok.env, ['--target-opportunities', '18', '--concurrency', '3']);
  assert.equal(more.status, 0, more.stdout + more.stderr);
  const after = JSON.parse((await exec(['report', '--root', town])).stdout).turns.slice(12);
  assert.equal(after.length, 6);
  let continued = 0;
  for (const turn of after) {
    const trace = JSON.parse(readFileSync(join(town, 'agent', turn.actorId, `${turn.id}.json`)));
    const saved = conversations[turn.actorId];
    if (trace.conversation.opened !== null) continue;
    assert.equal(trace.conversation.startIndex, saved.length);
    const now = JSON.parse(
      readFileSync(join(town, 'agent', turn.actorId, 'conversation.json')),
    ).messages;
    // Byte-identical prefix: what was saved before the restart begins the conversation now.
    assert.equal(
      JSON.stringify(now.slice(0, saved.length)),
      JSON.stringify(saved),
      'the conversation was rewritten across a restart',
    );
    conversations[turn.actorId] = now;
    continued++;
  }
  assert.ok(continued >= 1, 'a wake after the restart continued its conversation');
  const sizes = await ok.stats();
  assert.ok(sizes.laterWakeMessageChars.length >= 1);
  const mean = (list) => Math.round(list.reduce((a, b) => a + b, 0) / Math.max(1, list.length));

  // 2. A short outage: the first three completions fail (no retries), then the provider recovers.
  const flaky = await provider('--fail-first', '3');
  const recovering = join(root, 'recovering');
  await init(recovering, 2);
  const recovered = await run(recovering, { ...flaky.env, AIVILIZATION_LLM_MAX_ATTEMPTS: '1' }, [
    '--target-opportunities',
    '4',
    '--concurrency',
    '2',
  ]);
  assert.equal(recovered.status, 0, recovered.stdout + recovered.stderr);
  assert.match(recovered.stdout, /"status": "provider-unavailable"/);
  const r = await metrics(recovering);
  assert.equal(r.attention.opportunities, 4);
  assert.equal(r.attention.requeuedProviderFailures, 3);

  // 3. A provider that never answers: nothing is consumed and the run stops.
  const down = await provider('--fail-first', '1000000');
  const dead = join(root, 'down');
  await init(dead, 2);
  const outage = await run(dead, { ...down.env, AIVILIZATION_LLM_MAX_ATTEMPTS: '1' }, [
    '--target-opportunities',
    '2',
    '--max-outage-minutes',
    '0',
  ]);
  assert.equal(outage.status, 1);
  assert.match(outage.stdout, /"status": "provider-outage"/);
  const d = await metrics(dead);
  assert.equal(d.attention.opportunities, 0);
  assert.ok(d.attention.requeuedProviderFailures >= 1);

  // 4. A missing key fails before any turn starts.
  const before = readFileSync(join(dead, 'journal.jsonl'), 'utf8').length;
  const refused = await run(dead, { ...ok.env, AIVILIZATION_LLM_API_KEY: '' }, ['--turns', '1']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /the agent driver needs AIVILIZATION_LLM_API_KEY/);
  assert.equal(readFileSync(join(dead, 'journal.jsonl'), 'utf8').length, before);

  console.log(
    JSON.stringify(
      {
        ok: true,
        evidenceKind: 'controlled-local-process-diagnostics-not-real-provider',
        parallel: {
          opportunities: m.attention.opportunities,
          traces,
          ownNotes: notes,
          messages,
          providerRequests: providerStats.requests,
          maxConcurrentCompletions: providerStats.maxActive,
        },
        conversations: {
          wakesAfterRestart: after.length,
          continuedAfterRestart: continued,
          openingRequestChars: mean(sizes.openingRequestChars),
          laterWakeRequestChars: mean(sizes.laterWakeRequestChars),
          laterWakeMessageChars: mean(sizes.laterWakeMessageChars),
        },
        recovering: {
          opportunities: r.attention.opportunities,
          requeued: r.attention.requeuedProviderFailures,
        },
        down: {
          opportunities: d.attention.opportunities,
          requeued: d.attention.requeuedProviderFailures,
        },
      },
      null,
      2,
    ),
  );
} finally {
  for (const child of children) child.kill('SIGTERM');
  rmSync(root, { recursive: true, force: true });
}
