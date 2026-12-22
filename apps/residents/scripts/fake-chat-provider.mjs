// A scripted OpenAI-compatible /chat/completions server for the native resident agent's
// acceptance and load scripts. No model and no claim about behavior: it answers each wake with a
// fixed sequence of tool calls.
//
//   node scripts/fake-chat-provider.mjs [--latency-ms 50] [--fail-first N] [--port 0] [--key KEY]
//
// Prints one JSON line {"url": ...} when listening. GET /stats returns request counters and the
// size of each wake's first request: a conversation's opening, or a continuing wake.
// The first N completions answer HTTP 503 (a provider outage); requests without `Bearer KEY` 401.
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { setTimeout } from 'node:timers';

const { values } = parseArgs({
  options: {
    'latency-ms': { type: 'string', default: '50' },
    'fail-first': { type: 'string', default: '0' },
    port: { type: 'string', default: '0' },
    key: { type: 'string', default: 'fake-provider-key' },
  },
});
const latencyMs = Number(values['latency-ms']);
const failFirst = Number(values['fail-first']);
const stats = {
  requests: 0,
  completions: 0,
  failures: 0,
  unauthorized: 0,
  active: 0,
  maxActive: 0,
  /** Request body characters of each conversation's opening request. */
  openingRequestChars: [],
  /** Request body characters of each continuing wake's first request, and of its new message. */
  laterWakeRequestChars: [],
  laterWakeMessageChars: [],
};

let callIds = 0;
const call = (name, args) => ({
  id: `fake-${++callIds}`,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});
const isReminder = (message) => message.content.trimStart().startsWith('<system-reminder>');
const isWake = (message) => message?.role === 'user' && !isReminder(message);
/** The next reply for a conversation: decided only by how far this wake has got. */
function reply(messages) {
  const last = messages.at(-1);
  if (last.role === 'user' && isReminder(last)) return { content: 'fake handoff (closing)' };
  const wakeAt = messages.findLastIndex(isWake);
  const step = messages.slice(wakeAt).filter((m) => m.role === 'assistant').length;
  const calls = (...tool_calls) => ({ content: null, tool_calls });
  switch (step) {
    case 0: // Two calls in one reply: run in order.
      return calls(
        call('query_table', { topic: 'places' }),
        call('recall_memory', { query: '我' }),
      );
    case 1:
      return calls(call('remember_note', { text: `fake note ${callIds}` }));
    case 2:
      return calls(call('speak_or_post', { kind: 'post', title: 'fake', text: 'hello from fake' }));
    default:
      // Every other wake ends with a chosen wait, the rest with a text handoff.
      return callIds % 2 === 0
        ? calls(call('wait_until', { summary: 'fake wait', until_time: '30 分钟后' }))
        : { content: 'fake handoff' };
  }
}
/** The size of a wake's first request. */
function measure(raw, messages) {
  const last = messages.at(-1);
  if (!isWake(last)) return;
  if (messages.length === 2) stats.openingRequestChars.push(raw.length);
  else {
    stats.laterWakeRequestChars.push(raw.length);
    stats.laterWakeMessageChars.push(last.content.length);
  }
}

const server = createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (request.method === 'GET' && request.url === '/stats') return send(200, stats);
    if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions'))
      return send(404, { error: 'not-found' });
    stats.requests++;
    if (request.headers.authorization !== `Bearer ${values.key}`) {
      stats.unauthorized++;
      return send(401, { error: { message: 'invalid api key' } });
    }
    if (stats.requests <= failFirst) {
      stats.failures++;
      return send(503, { error: { message: 'fake outage' } });
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = JSON.parse(raw);
    stats.active++;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    setTimeout(() => {
      stats.active--;
      try {
        if (
          body.messages?.[0]?.role !== 'system' ||
          !body.tools?.some((tool) => tool.function?.name === 'query_table')
        )
          return send(400, { error: { message: 'unexpected request shape' } });
        measure(raw, body.messages);
        const message = reply(body.messages);
        stats.completions++;
        const system = body.messages[0].content.length;
        send(200, {
          model: body.model,
          choices: [
            {
              finish_reason: message.tool_calls ? 'tool_calls' : 'stop',
              message: { role: 'assistant', ...message },
            },
          ],
          usage: {
            prompt_tokens: Math.ceil(raw.length / 4),
            completion_tokens: 20,
            prompt_tokens_details: { cached_tokens: Math.ceil(system / 4) },
          },
        });
      } catch (error) {
        send(500, { error: { message: String(error) } });
      }
    }, latencyMs);
  });
});
server.listen(Number(values.port), '127.0.0.1', () => {
  process.stdout.write(
    `${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/v1` })}\n`,
  );
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
