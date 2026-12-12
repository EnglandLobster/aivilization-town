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
//     [--preset strata-qwen4-a3b]   the 2026-12-12 measurements of the owner's server: 16 slots,
//      cold prefill 3,147 tok/s, decode 97 tok/s per stream and 415 tok/s at 16 streams (one
//      machine; the unified entry has 24 slots: pass --server-slots 24 and the summed rates). Its
//      recommended client settings: AIVILIZATION_LLM_EXTRA_BODY=
//      {"chat_template_kwargs":{"enable_thinking":false},"strata_prefix":{"messages":1}} (thinking off;
//      the shared first system message pinned as a borrowable prefix checkpoint), which lowers the
//      cold tokens per request: model it with a higher --cache-hit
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
//   server:  X ≤ serverPrefillTps / (prompt·(1 − cacheHit)), X ≤ serverDecodeTps / output and
//            N ≤ serverSlots; the smallest bound sets X, and the report names it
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
    'server-slots': '16',
    'prefill-tps': '3147',
    'server-prefill-tps': '3147',
    'decode-tps': '97',
    'server-decode-tps': '415',
    'overhead-s': '0.2',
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
const slotsUsed = N;
const w = number('wakes-per-day');
const k = number('requests-per-wake');
const prompt = number('prompt-tokens');
const cacheHit = number('cache-hit');
const output = number('output-tokens');
let s = number('latency-s', { optional: true });
if (s === undefined) {
  const prefill = number('prefill-tps', { optional: true });
  const decode = number('decode-tps', { optional: true });
  if (prefill === undefined || decode === undefined)
    throw new Error('give --latency-s, or --prefill-tps and --decode-tps');
  s = (prompt * (1 - cacheHit)) / prefill + output / decode + number('overhead-s');
}
if (values.barrier && values['lookahead-min'] !== undefined)
  throw new Error('--barrier and --lookahead-min exclude each other');
const lookaheadMin = values.barrier
  ? undefined
  : (number('lookahead-min', { optional: true }) ?? 30);
const work = P * w * k * s; // slot-seconds per simulated day
let utilisation = number('utilisation', { optional: true });
let tDay;
let floor;
if (lookaheadMin !== undefined) {
  const startable = (P * w * lookaheadMin * 60) / 86_400;
  utilisation ??= Math.min(0.97, 1 - Math.exp(-startable / (2 * N)));
  tDay = work / (utilisation * N);
} else {
  floor = barrierDaySeconds({ P, w, wakeS: k * s, N });
  tDay = floor;
  utilisation ??= work / (N * tDay);
  if (values.utilisation !== undefined) tDay = work / (utilisation * N);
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
const coldTokens = prompt * (1 - cacheHit);
const bounds = {
  schedule: (Math.min(1, utilisation) * slotsUsed) / s,
  ...(serverPrefill === undefined ? {} : { 'server-prefill': serverPrefill / coldTokens }),
  ...(serverDecode === undefined ? {} : { 'server-decode': serverDecode / output }),
};
const [bound, X] = Object.entries(bounds).sort((a, b) => a[1] - b[1])[0];
tDay = (P * w * k) / X;
utilisation = (X * s) / slotsUsed;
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
