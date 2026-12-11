#!/usr/bin/env node
/**
 * `model-replay-v1` — before a model (a small one, say) serves residents, replay requests residents
 * really sent and see how it answers them (Pokhara's lesson: a 3-tool probe at temperature 0 said
 * 100%, production said 16–35% of actions were broken).
 *
 * A recorded request is rebuilt from a saved conversation (`agent/<id>/conversation.json`): the
 * messages before one of the resident's model turns, with the tools stored once per prompt version
 * (`agent/tools-<sha>.json`). Samples are drawn with a seeded hash, so the same seed draws the same
 * requests. Each is sent once to the target endpoint (OpenAI-compatible /chat/completions) and the
 * answer is classified; nothing is executed and the town directory is only read.
 *
 *   node scripts/verify-model-replay.mjs --root TOWN --endpoint URL --model MODEL
 *        [--samples 50] [--seed replay-1] [--max-prompt-chars 400000] [--timeout-ms 120000]
 *        [--session-header x-opencode-session] [--out FILE] [--dry-run]
 *   node scripts/verify-model-replay.mjs [--self-test]    (no --root: synthetic town + scripted endpoint)
 *
 * Key: AIVILIZATION_LLM_API_KEY. Reports, per answer: well-formed (an assistant message), a tool
 * call or a reply, every tool name in the tools array, arguments that parse as JSON objects, the
 * same first tool the resident called, a refusal (no tool call and no text, a content filter, or a
 * refusal field), the finish reason (a cut at the length limit counts) and latency percentiles.
 * Model text is not evidence of anything; this measures format reliability only.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export const MODEL_REPLAY_VERSION = 'model-replay-v1';

const rank = (seed, key) => createHash('sha256').update(`${seed}\n${key}`).digest('hex');

/** Every recorded model turn of every saved conversation, as a replayable request. */
export function recordedRequests(root) {
  const agent = join(root, 'agent');
  if (!existsSync(agent)) return { tools: [], requests: [] };
  const toolsFile = readdirSync(agent).find((name) => /^tools-[0-9a-f]+\.json$/.test(name));
  const tools =
    toolsFile === undefined ? [] : JSON.parse(readFileSync(join(agent, toolsFile), 'utf8'));
  const requests = [];
  for (const entry of readdirSync(agent, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(agent, entry.name, 'conversation.json');
    if (!existsSync(file)) continue;
    const conversation = JSON.parse(readFileSync(file, 'utf8'));
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    messages.forEach((message, index) => {
      if (message?.role !== 'assistant' || index < 2) return;
      requests.push({
        key: `${entry.name}#${index}`,
        residentId: entry.name,
        messages: messages.slice(0, index),
        recorded: {
          firstTool: message.toolCalls?.[0]?.name ?? null,
          toolCalls: message.toolCalls?.length ?? 0,
        },
      });
    });
  }
  return { tools, requests };
}

/** The OpenAI-compatible body of one recorded request (the driver's own message mapping). */
export function requestBody(model, request, tools) {
  return {
    model,
    messages: request.messages.map((message) => {
      if (message.role === 'tool')
        return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
      if (message.role !== 'assistant') return { role: message.role, content: message.content };
      return {
        role: 'assistant',
        content: message.content ?? null,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      };
    }),
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map((tool) => ({
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
          tool_choice: 'auto',
        }),
  };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One answer, classified. */
export function classifyAnswer(json, toolNames, recorded) {
  const choice = Array.isArray(json?.choices) ? json.choices[0] : undefined;
  const message = choice?.message;
  if (!isObject(message) || message.role !== 'assistant') return { wellFormed: false };
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const names = calls.map((call) => call?.function?.name);
  const argumentsOk = calls.every((call) => {
    try {
      return isObject(JSON.parse(call?.function?.arguments ?? ''));
    } catch {
      return false;
    }
  });
  const text = typeof message.content === 'string' ? message.content.trim() : '';
  return {
    wellFormed: true,
    toolCall: calls.length > 0,
    toolNamesKnown: names.every((name) => toolNames.has(name)),
    argumentsJson: argumentsOk,
    sameFirstTool:
      recorded.firstTool === null ? calls.length === 0 : names[0] === recorded.firstTool,
    refusal:
      (calls.length === 0 && text === '') ||
      choice.finish_reason === 'content_filter' ||
      (typeof message.refusal === 'string' && message.refusal !== ''),
    cut: choice.finish_reason === 'length',
  };
}

const percentile = (sorted, p) =>
  sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

/** Replay the drawn samples against one endpoint; the summary is the report. */
export async function replay(options) {
  const { tools, requests } = recordedRequests(options.root);
  const toolNames = new Set(tools.map((tool) => tool.name));
  const drawn = requests
    .filter((request) => JSON.stringify(request.messages).length <= options.maxPromptChars)
    .sort((a, b) => rank(options.seed, a.key).localeCompare(rank(options.seed, b.key)))
    .slice(0, options.samples);
  const results = [];
  for (const request of drawn) {
    const body = requestBody(options.model, request, tools);
    if (options.dryRun) {
      results.push({ key: request.key, chars: JSON.stringify(body).length });
      continue;
    }
    const started = Date.now();
    let outcome;
    try {
      const response = await globalThis.fetch(
        `${options.endpoint.replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.key}`,
            ...(options.sessionHeader === undefined
              ? {}
              : { [options.sessionHeader]: `model-replay-${request.residentId}` }),
          },
          body: JSON.stringify(body),
          signal: globalThis.AbortSignal.timeout(options.timeoutMs),
        },
      );
      const json = await response.json().catch(() => undefined);
      outcome = response.ok
        ? classifyAnswer(json, toolNames, request.recorded)
        : { httpError: response.status };
    } catch (error) {
      outcome = { httpError: error instanceof Error ? error.name : 'error' };
    }
    results.push({ key: request.key, latencyMs: Date.now() - started, ...outcome });
  }
  const answered = results.filter((result) => result.wellFormed !== undefined);
  const share = (field) =>
    answered.length === 0
      ? null
      : Math.round(
          (answered.filter((result) => result[field] === true).length / answered.length) * 10_000,
        ) / 10_000;
  const latencies = results
    .map((result) => result.latencyMs)
    .filter((value) => typeof value === 'number')
    .sort((a, b) => a - b);
  return {
    version: MODEL_REPLAY_VERSION,
    model: options.model,
    seed: options.seed,
    recorded: requests.length,
    samples: drawn.length,
    dryRun: options.dryRun === true,
    ...(options.dryRun
      ? { promptChars: { max: Math.max(0, ...results.map((r) => r.chars)) } }
      : {
          httpErrors: results.filter((result) => result.httpError !== undefined).length,
          wellFormed: share('wellFormed'),
          toolCall: share('toolCall'),
          toolNamesKnown: share('toolNamesKnown'),
          argumentsJson: share('argumentsJson'),
          sameFirstTool: share('sameFirstTool'),
          refusal: share('refusal'),
          cutAtLimit: share('cut'),
          latencyMs: {
            p50: percentile(latencies, 0.5),
            p90: percentile(latencies, 0.9),
            max: latencies.at(-1) ?? null,
          },
        }),
    results,
  };
}

/** A synthetic town of two saved conversations and a scripted endpoint; checks the counts. */
async function selfTest() {
  const root = mkdtempSync(join(tmpdir(), 'model-replay-'));
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const parsed = JSON.parse(body);
      const last = parsed.messages.at(-1);
      // Answers a wake with one good call, a tool result with an unknown tool and bad arguments.
      const message =
        last.role === 'user'
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'x',
                  type: 'function',
                  function: { name: 'town', arguments: '{"command":"mine"}' },
                },
              ],
            }
          : {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'y',
                  type: 'function',
                  function: { name: 'feature_invoke', arguments: '{"op' },
                },
              ],
            };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message, finish_reason: 'tool_calls' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { writeFileSync: write, mkdirSync } = await import('node:fs');
    mkdirSync(join(root, 'agent', 'r1'), { recursive: true });
    write(
      join(root, 'agent', 'tools-0000.json'),
      JSON.stringify([
        { name: 'town', description: 't', parameters: { type: 'object', properties: {} } },
      ]),
    );
    const conversation = {
      messages: [
        { role: 'system', content: 'You are one resident.' },
        { role: 'user', content: 'WAKE: 1' },
        {
          role: 'assistant',
          content: null,
          toolCalls: [{ id: 'c1', name: 'town', arguments: '{"command":"mine"}' }],
        },
        { role: 'tool', toolCallId: 'c1', content: '{"ok":true}' },
        { role: 'assistant', content: 'done' },
      ],
    };
    write(join(root, 'agent', 'r1', 'conversation.json'), JSON.stringify(conversation));
    const address = server.address();
    const report = await replay({
      root,
      endpoint: `http://127.0.0.1:${address.port}`,
      model: 'scripted',
      key: 'k',
      seed: 'self-test',
      samples: 10,
      maxPromptChars: 1e9,
      timeoutMs: 10_000,
    });
    const expected = {
      recorded: 2,
      samples: 2,
      httpErrors: 0,
      wellFormed: 1,
      toolCall: 1,
      toolNamesKnown: 0.5,
      argumentsJson: 0.5,
      sameFirstTool: 0.5,
      refusal: 0,
    };
    for (const [field, value] of Object.entries(expected))
      if (report[field] !== value)
        throw new Error(`self-test ${field}: ${report[field]} !== ${value}`);
    process.stdout.write(`${JSON.stringify({ selfTest: 'passed', ...expected })}\n`);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      endpoint: { type: 'string' },
      model: { type: 'string' },
      samples: { type: 'string', default: '50' },
      seed: { type: 'string', default: 'replay-1' },
      'max-prompt-chars': { type: 'string', default: '400000' },
      'timeout-ms': { type: 'string', default: '120000' },
      'session-header': { type: 'string' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'self-test': { type: 'boolean' },
    },
  });
  // Without a town it checks itself (the acceptance script `verify:model-replay`).
  if (values['self-test'] || values.root === undefined) return selfTest();
  const endpoint = values.endpoint ?? process.env.AIVILIZATION_LLM_ENDPOINT;
  const model = values.model ?? process.env.AIVILIZATION_LLM_MODEL;
  if (!values['dry-run'] && (endpoint === undefined || model === undefined))
    throw new Error('--endpoint and --model (or AIVILIZATION_LLM_ENDPOINT/MODEL) required');
  const report = await replay({
    root: values.root,
    endpoint: endpoint ?? '',
    model: model ?? 'dry-run',
    key: process.env.AIVILIZATION_LLM_API_KEY ?? '',
    seed: values.seed,
    samples: Number(values.samples),
    maxPromptChars: Number(values['max-prompt-chars']),
    timeoutMs: Number(values['timeout-ms']),
    ...(values['session-header'] === undefined ? {} : { sessionHeader: values['session-header'] }),
    dryRun: values['dry-run'] === true,
  });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (values.out !== undefined) writeFileSync(values.out, text);
  process.stdout.write(text);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
