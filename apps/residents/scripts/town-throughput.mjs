// Model speed → town speed: how long a simulated day takes in wall-clock time, from the model's
// latency (or its token rates) and the town's size and schedule. A calculator, not a measurement:
// it applies the formulas below with the constants measured on the 2026-12-11 48 h soak
// (DeepSeek v4.1 flash, 24 residents) and the `bench-scheduler.mjs` runs; a real run is the
// evidence.
//
//   node scripts/town-throughput.mjs --residents 240 --slots 32 [--lookahead-min 30 | --barrier]
//     [--latency-s S]   one request's wall time; or derive it from the model:
//     [--prompt-tokens 92000 --cache-hit 0.939 --prefill-tps T --output-tokens 912
//      --decode-tps T --overhead-s 0.3]
//     [--server-slots S --server-prefill-tps T --server-decode-tps T]   the server's own limits:
//      slots it serves at once, and its aggregate cold-prefill and decode rates (a GPU prefills
//      one request's cold tokens at a time, so the aggregate prefill rate is about the
//      single-stream one; decode batches, so its aggregate rate is higher)
//     [--servers '[{"slots":16,"prefillTps":3147,"decodeTps":415},{"slots":8,...}]']   several
//      servers (AIVILIZATION_LLM_ENDPOINTS): their slots and rates add up; this replaces the
//      --server-* flags (a conversation stays on one server, so the sum is the best case)
//     [--preset strata-qwen4-a3b]   the owner's Strata server (qwen4-35b-a3b, unified entry, 24
//      slots, cross-resident prefix parking on), measured 2026-12-12 with long inputs (a 5,018-token
//      shared prefix, 2–8k per resident, 300 output) and 24 warm streams: net prefill 2,528 tok/s,
//      aggregate decode 144 tok/s (TTFT p50 20.9 s, p95 44.9 s); a single cold stream prefills
//      3,147 and decodes 97 tok/s. Its request shape: 10,000 prompt tokens with 0.775 of them cached (only the
//      wake's first tail, about 5k, and about 1.5k per later step are cold) and 300 output tokens.
//      Recommended client settings: AIVILIZATION_LLM_MAX_CONCURRENCY=24 (16 when first-token
//      latency matters: TTFT p95 35.4 s), AIVILIZATION_LLM_SESSION_HEADER=X-Session-Id (each
//      resident's own value; the gateway's affinity key) and AIVILIZATION_LLM_EXTRA_BODY=
//      {"chat_template_kwargs":{"enable_thinking":false},"strata_prefix":{"messages":1}} (thinking
//      off; the shared first system message pinned as a borrowable prefix checkpoint)
//     [--wakes-per-day 18.19] [--requests-per-wake 4.66] [--utilisation U] [--json]
//
// Formulas (P residents, w wakes per resident-day, k requests per wake, s seconds per request,
// N slots, U slot utilisation):
//   s        = prompt·(1 − cacheHit)/prefillTps + output/decodeTps + overhead   (when not given)
//   X        = U·N / s                         requests per second (Little's law)
//   T_day    = P·w·k / X = P·w·k·s / (U·N)     wall seconds per simulated day
//   F        = 86 400 / T_day                  simulated seconds per wall second
//   window:  E = P·w·L / 86 400 wakes may start at once; U ≈ 1 − exp(−E / 2N), capped at 0.97
//            (fits the trace-driven model of report B §2.3 within about 0.1)
//   barrier: T_day = Σ over the day's 288 grid instants of the instant's makespan: D ~ Poisson(P·w/288)
//            wakes, each k·s long times a lognormal of the soak's spread (σ 0.83, mean 1), run
//            on N slots; nobody at the next instant starts before the slowest one ends. Sampled
//            over 200 days with a fixed seed. No slot count brings it under 288 × E[max wake].
//   server:  with n = U·min(N, serverSlots) requests busy, each gets min(its single-stream rate,
//            the server's aggregate rate / n) for prefill and for decode, so s grows with n and
//            X = n / s(n) never exceeds serverPrefillTps / cold tokens or serverDecodeTps / output;
//            the report names the limit that holds (a server rate, or the schedule)
//   tokens:  decode X·output tok/s, prefill X·prompt·(1 − cacheHit) tok/s; the server's KV cache
//            must hold N·(prompt + output) tokens at once.
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    residents: { type: 'string' },
    slots: { type: 'string' },
    'lookahead-min': { type: 'string' },
    barrier: { type: 'boolean', default: false },
    'latency-s': { type: 'string' },
    'prompt-tokens': { type: 'string', default: '92000' },
    'cache-hit': { type: 'string', default: '0.939' },
    'prefill-tps': { type: 'string' },
    'output-tokens': { type: 'string', default: '912' },
    'decode-tps': { type: 'string' },
    'overhead-s': { type: 'string', default: '0.3' },
    'wakes-per-day': { type: 'string', default: '18.19' },
    'requests-per-wake': { type: 'string', default: '4.66' },
    utilisation: { type: 'string' },
    'server-slots': { type: 'string' },
    'server-prefill-tps': { type: 'string' },
    'server-decode-tps': { type: 'string' },
    preset: { type: 'string' },
    servers: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
});
const PRESETS = {
  'strata-qwen4-a3b': {
    'server-slots': '24',
    'prefill-tps': '3147',
    'server-prefill-tps': '2528',
    'decode-tps': '97',
    'server-decode-tps': '144',
    'overhead-s': '0.2',
    'prompt-tokens': '10000',
    'cache-hit': '0.775',
    'output-tokens': '300',
  },
};
if (values.preset !== undefined) {
  const preset = PRESETS[values.preset];
  if (preset === undefined) throw new Error(`unknown --preset ${values.preset}`);
  for (const [key, value] of Object.entries(preset)) {
    const explicit = process.argv.some((arg) => arg === `--${key}` || arg.startsWith(`--${key}=`));
    if (!explicit) values[key] = value;
  }
}
const number = (name, { optional = false } = {}) => {
  const text = values[name];
  if (text === undefined) {
    if (optional) return undefined;
    throw new Error(`--${name} is required`);
  }
  const value = Number(text);
  if (!(value >= 0) || !Number.isFinite(value)) throw new Error(`--${name} must be a number ≥ 0`);
  return value;
};

if (values.servers !== undefined) {
  const servers = JSON.parse(values.servers);
  if (!Array.isArray(servers) || servers.length === 0)
    throw new Error('--servers must be a JSON array');
  const sum = (key) =>
    servers.reduce((total, server) => {
      if (!(server[key] > 0)) throw new Error(`--servers: every server needs ${key}`);
      return total + server[key];
    }, 0);
  values['server-slots'] = String(sum('slots'));
  values['server-prefill-tps'] = String(sum('prefillTps'));
  values['server-decode-tps'] = String(sum('decodeTps'));
}
const P = number('residents');
const serverSlots = number('server-slots', { optional: true });
const serverPrefill = number('server-prefill-tps', { optional: true });
const serverDecode = number('server-decode-tps', { optional: true });
// Past the server's slots a request only queues there: the useful slots are the server's.
const N = Math.min(number('slots'), serverSlots ?? Infinity);
const w = number('wakes-per-day');
const k = number('requests-per-wake');
const prompt = number('prompt-tokens');
const cacheHit = number('cache-hit');
const output = number('output-tokens');
const coldTokens = prompt * (1 - cacheHit);
const givenLatency = number('latency-s', { optional: true });
const singlePrefill = number('prefill-tps', { optional: true });
const singleDecode = number('decode-tps', { optional: true });
if (givenLatency === undefined && (singlePrefill === undefined || singleDecode === undefined))
  throw new Error('give --latency-s, or --prefill-tps and --decode-tps');
/**
 * One request's seconds when `streams` requests share the server: each stream gets its single
 * rate, or its share of the server's aggregate rate when that is lower.
 */
const latency = (streams) =>
  givenLatency ??
  coldTokens / Math.min(singlePrefill, (serverPrefill ?? Infinity) / Math.max(1, streams)) +
    output / Math.min(singleDecode, (serverDecode ?? Infinity) / Math.max(1, streams)) +
    number('overhead-s');
if (values.barrier && values['lookahead-min'] !== undefined)
  throw new Error('--barrier and --lookahead-min exclude each other');
const lookaheadMin = values.barrier
  ? undefined
  : (number('lookahead-min', { optional: true }) ?? 30);
const givenUtilisation = number('utilisation', { optional: true });
// The schedule decides how many streams are busy (U·N), the streams decide each request's time,
// and under the barrier the request time decides U again: iterate to the fixed point.
let s = latency(1);
let utilisation = givenUtilisation;
let tDay;
for (let round = 0; round < 30; round++) {
  const work = P * w * k * s; // slot-seconds per simulated day
  if (givenUtilisation === undefined) {
    if (lookaheadMin !== undefined) {
      const startable = (P * w * lookaheadMin * 60) / 86_400;
      utilisation = Math.min(0.97, 1 - Math.exp(-startable / (2 * N)));
    } else utilisation = work / (N * barrierDaySeconds({ P, w, wakeS: k * s, N }));
  }
  tDay = work / (utilisation * N);
  const next = latency(utilisation * N);
  if (Math.abs(next - s) < 1e-6) break;
  s = (s + next) / 2;
}

/** The barrier schedule's day, sampled: per grid instant the makespan of its wakes on N slots. */
function barrierDaySeconds({ P, w, wakeS, N }) {
  let state = 0x9e3779b9;
  const uniform = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const SIGMA = Math.log(108.6 / 37.5) / 1.2816;
  const lognormal = () =>
    Math.exp(
      SIGMA * Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform()) -
        (SIGMA * SIGMA) / 2,
    );
  const poisson = (lambda) => {
    if (lambda > 50)
      return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * (uniform() * 2 - 1) * 1.73));
    let n = 0;
    for (let p = uniform(); p > Math.exp(-lambda); p *= uniform()) n++;
    return n;
  };
  const DAYS = 200;
  let total = 0;
  for (let day = 0; day < DAYS; day++)
    for (let instant = 0; instant < 288; instant++) {
      const due = poisson((P * w) / 288);
      if (due === 0) continue;
      const slots = new Array(Math.min(N, due)).fill(0);
      for (let wake = 0; wake < due; wake++) {
        let free = 0;
        for (let i = 1; i < slots.length; i++) if (slots[i] < slots[free]) free = i;
        slots[free] += wakeS * lognormal();
      }
      total += Math.max(...slots);
    }
  return total / DAYS;
}
const X = (utilisation * N) / s;
// Which limit holds: a server rate when the busy streams share it, else the schedule.
const streams = utilisation * N;
const shared = (aggregate, single) => aggregate !== undefined && aggregate / streams < single;
const prefillShared = givenLatency === undefined && shared(serverPrefill, singlePrefill);
const decodeShared = givenLatency === undefined && shared(serverDecode, singleDecode);
const bound =
  prefillShared && decodeShared
    ? coldTokens / (serverPrefill / streams) >= output / (serverDecode / streams)
      ? 'server-prefill'
      : 'server-decode'
    : prefillShared
      ? 'server-prefill'
      : decodeShared
        ? 'server-decode'
        : 'schedule';
const result = {
  schedule:
    lookaheadMin === undefined ? 'barrier' : `wake-window-v1 (lookahead ${lookaheadMin} min)`,
  residents: P,
  slots: N,
  secondsPerRequest: +s.toFixed(2),
  utilisation: +utilisation.toFixed(3),
  requestsPerSecond: +X.toFixed(2),
  boundBy: bound,
  wallHoursPerSimDay: +(tDay / 3600).toFixed(3),
  simDaysPerWallDay: +(86_400 / tDay).toFixed(2),
  wallDaysPerSimYear: +((365 * tDay) / 86_400).toFixed(1),
  decodeTokensPerSecond: Math.round(X * output),
  prefillTokensPerSecond: Math.round(X * prompt * (1 - cacheHit)),
  kvTokensInFlight: Math.round(N * (prompt + output)),
};
if (values.json) console.log(JSON.stringify(result));
else for (const [key, value] of Object.entries(result)) console.log(`${key.padEnd(28)} ${value}`);
