// A scripted OpenAI-compatible /chat/completions server for the native resident agent's
// acceptance and load scripts. No model and no claim about behavior: it reads the resident's
// identity and context from the conversation's opening and answers each wake (the opening, or a
// later "WAKE:" message) with a fixed sequence of typed tool calls.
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

const section = (text, header) => {
  const start = text.indexOf(`${header}`);
  if (start < 0) return null;
  const line = text.slice(text.indexOf('\n', start) + 1).split('\n')[0];
  return JSON.parse(line);
};
let callIds = 0;
const call = (name, args) => ({
  id: `fake-${++callIds}`,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});
const isWake = (message) =>
  message?.role === 'user' &&
  (message.content.startsWith('WAKE:') ||
    message.content.includes('YOUR IDENTITY') ||
    message.content.includes('WHO YOU ARE (from'));
/** The next reply for a conversation: decided only by how far this wake has got. */
function reply(messages) {
  const opening = messages[1]?.content ?? '';
  const identity = section(opening, 'YOUR IDENTITY');
  const context = section(opening, 'CURRENT AUTHENTICATED CONTEXT');
  // resident-harness-v2 opens with a plain identity brief; the context's self names the resident.
  const me = identity?.id ?? context.self?.agentId;
  const wakeAt = messages.findLastIndex(isWake);
  const wake = messages[wakeAt].content;
  const now = wake.startsWith('WAKE:')
    ? Number(/simulationTime (\d+)/.exec(wake)[1])
    : context.simulationTime;
  const step = messages.slice(wakeAt).filter((m) => m.role === 'assistant').length;
  const last = messages.at(-1);
  if (last?.role === 'user' && !isWake(last)) return { content: `fake handoff of ${me} (closing)` };
  // Someone nearby, else one of the first two residents (towns from `init` number them from 0001).
  const peer =
    context.nearbyPeople?.items?.[0]?.id ??
    (me === 'resident-0001' ? 'resident-0002' : 'resident-0001');
  switch (step) {
    case 0: // Two calls in one reply: run in order.
      return {
        content: null,
        tool_calls: [call('city_observe', { view: 'self' }), call('memory_search', { limit: 3 })],
      };
    case 1:
      return {
        content: null,
        tool_calls: [
          call('cognition_update', {
            key: `fake-${now}`,
            kind: 'note',
            statement: `I am ${me}`,
            confidence: 0.5,
            expectedRevision: 0,
            active: true,
            evidenceIds: [],
          }),
        ],
      };
    case 2: // Through the town tree, as a capability outside the direct functions would run.
      return {
        content: null,
        tool_calls: [
          call('town', {
            command: 'messages send',
            args: { recipientId: peer, content: `hello from ${me}` },
          }),
        ],
      };
    default:
      // About half of the opportunities end with a chosen wait, the rest with a text handoff.
      return (Number(/\d+$/.exec(me)?.[0] ?? 0) + Math.floor(now / 300_000)) % 2 === 0
        ? {
            content: null,
            tool_calls: [
              call('schedule_wait', { until: now + 1_800_000, summary: `fake wait of ${me}` }),
            ],
          }
        : { content: `fake handoff of ${me}` };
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
          !body.tools?.some((tool) => tool.function?.name === 'town')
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
