#!/usr/bin/env node
// A model server without a model: the offline residents (heuristic-v2) behind the same HTTP a real
// one speaks, to walk a real-model run through starting, stopping, going on and its limits.
//
//   node scripts/offline-model.mjs --port 18999 [--model NAME] [--answer-as OTHER] [--status 401] [--after N] [--delay-ms 0]
//
// --answer-as and --status set in after N requests; --delay-ms holds every answer.
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { resolveResidentDriver } from '../dist/index.js';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '18999' },
    model: { type: 'string', default: 'offline' },
    'answer-as': { type: 'string' },
    status: { type: 'string' },
    after: { type: 'string', default: '0' },
    'delay-ms': { type: 'string', default: '0' },
  },
});
const brain = resolveResidentDriver({ brain: 'heuristic-v2', brainSeed: 'offline' }, {}).client;
const message = (one) =>
  one.role === 'tool'
    ? { role: 'tool', toolCallId: one.tool_call_id, content: one.content }
    : one.role !== 'assistant'
      ? one
      : {
          role: 'assistant',
          content: one.content,
          ...(one.tool_calls === undefined
            ? {}
            : { toolCalls: one.tool_calls.map((call) => ({ id: call.id, ...call.function })) }),
        };
let served = 0;
createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  await pause(Number(values['delay-ms']));
  const changed = ++served > Number(values.after);
  const send = (status, value) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (changed && values.status !== undefined)
    return send(Number(values.status), { error: { message: 'refused by the offline model' } });
  const answer = await brain.complete({
    model: body.model,
    messages: body.messages.map(message),
    tools: (body.tools ?? []).map((tool) => tool.function),
    sessionId: request.headers['x-session-id'],
  });
  const { promptTokens, completionTokens } = answer.usage;
  return send(200, {
    model: (changed && values['answer-as']) || values.model,
    choices: [
      {
        finish_reason: answer.finishReason,
        message: {
          role: 'assistant',
          content: answer.message.content,
          reasoning_content: '（离线居民不会想）',
          ...(answer.message.toolCalls === undefined
            ? {}
            : {
                tool_calls: answer.message.toolCalls.map(({ id, name, arguments: args }) => ({
                  id,
                  type: 'function',
                  function: { name, arguments: args },
                })),
              }),
        },
      },
    ],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
  });
}).listen(Number(values.port), '127.0.0.1');
