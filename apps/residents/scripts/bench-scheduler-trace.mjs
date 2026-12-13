// A real run's wakes replayed through the real scheduler (`planResidentRound`) under other
// wake-window terms: how many wakes would have run at once, and how long the day would have taken.
// No model, no network, no engine: each wake keeps the simulated instant it was due at, the place
// it woke at and the wall time it took in the run; only the schedule is replayed. Evidence class:
// scripted measurement over a recorded trace (it holds the wakes and their latencies fixed, so it
// does not see a change of model load or of what residents would do at other instants).
//
//   node scripts/bench-scheduler-trace.mjs --root TOWN [--slots 48,64] [--lookahead 30,60,90]
//     [--hold on,off] [--json OUT]
//
// TOWN is a finished town directory with its `agent/<resident>/turn-*.json` traces (a gen2 dossier
// town: each wake's first message says "时间：Day N · HH:MM；地点：…（id）"). Output per arm: wakes,
// wall minutes for the trace, mean wakes running at once (Σ wake wall time / wall), the largest
// number at once, and how many simulated minutes after it began each wake's last act committed
// (p50 / p90 / max: the lag the window bounds).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { planResidentRound } from '@aivilization/worker';

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    slots: { type: 'string', default: '48' },
    lookahead: { type: 'string', default: '30,60' },
    hold: { type: 'string', default: 'on' },
    json: { type: 'string' },
  },
});
if (values.root === undefined) {
  console.error('usage: bench-scheduler-trace.mjs --root TOWN [--slots 48,64] [--lookahead 30,60]');
  process.exit(2);
}
const list = (text) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const MINUTE = 60_000;
const manifest = JSON.parse(readFileSync(join(values.root, 'manifest.json'), 'utf8'));
const grid = manifest.policy.wakeGrid;
const window = manifest.policy.wakeWindow;
if (grid === undefined || window === undefined) throw new Error('not a wake-window town');

// The trace: each wake's due instant, place and wall time, per resident in order.
const AT = /时间：Day (\d+) · (\d\d):(\d\d)；地点：[^（\n]*（([^）]+)）/u;
const traces = new Map();
let total = 0;
const agentDir = join(values.root, 'agent');
for (const actor of readdirSync(agentDir)) {
  let files;
  try {
    files = readdirSync(join(agentDir, actor)).filter((f) => /^turn-.*\.json$/u.test(f));
  } catch {
    continue;
  }
  for (const file of files) {
    const turn = JSON.parse(readFileSync(join(agentDir, actor, file), 'utf8'));
    const user = (turn.messages ?? []).find((m) => m.role === 'user')?.content ?? '';
    const m = AT.exec(user);
    if (m === null) continue;
    const sim = ((Number(m[1]) - 1) * 1440 + Number(m[2]) * 60 + Number(m[3])) * MINUTE;
    const wake = { sim, place: m[4], wallMs: turn.elapsedMs ?? 0 };
    traces.set(turn.actorId, [...(traces.get(turn.actorId) ?? []), wake]);
    total++;
  }
}
for (const wakes of traces.values()) wakes.sort((a, b) => a.sim - b.sim);
const align = (at) => Math.ceil(at / grid.quantumMs) * grid.quantumMs;

function replay({ slots, lookaheadMs, holdAtPlace }) {
  const policy = {
    ...manifest.policy,
    wakeWindow: { ...window, lookaheadMs, holdAtPlace },
  };
  const queues = new Map([...traces].map(([id, wakes]) => [id, [...wakes]]));
  const first = Math.min(...[...queues.values()].map((q) => q[0].sim));
  // Only what the scheduler reads: the clock, places, wake times, running turns.
  const state = {
    world: {
      clock: { now: align(first) },
      agents: Object.fromEntries([...queues].map(([id, q]) => [id, { locationId: q[0].place }])),
      activityTimeByAgent: {},
    },
    residents: Object.fromEntries(
      [...queues].map(([id, q]) => [
        id,
        { actorId: id, lastTurnOrdinal: 0, nextWakeAt: q[0].sim, unreadMessageIds: [] },
      ]),
    ),
    turns: {},
    reminders: {},
  };
  const running = new Map();
  const lags = [];
  let wall = 0;
  let busyMs = 0;
  let peak = 0;
  const finish = () => {
    let next;
    for (const [id, run] of running)
      if (next === undefined || run.end < running.get(next).end) next = id;
    const run = running.get(next);
    running.delete(next);
    wall = Math.max(wall, run.end);
    const resident = state.residents[next];
    const turn = state.turns[resident.activeTurnId];
    state.turns[resident.activeTurnId] = { ...turn, status: 'completed' };
    lags.push((state.world.clock.now - turn.startedAt) / MINUTE);
    delete resident.activeTurnId;
    const queue = queues.get(next);
    if (queue.length === 0) delete state.residents[next];
    else {
      // Between wakes the body carries on (habits, journeys): the resident is next found where
      // they woke next in the run.
      resident.nextWakeAt = queue[0].sim;
      state.world.agents[next].locationId = queue[0].place;
    }
  };
  for (;;) {
    const free = slots - running.size;
    const plan = planResidentRound(state, policy, Math.max(free, 0), new Set(running.keys()));
    if (plan.kind === 'round' && plan.actorIds.length > 0) {
      for (const id of plan.actorIds) {
        const wake = queues.get(id).shift();
        const resident = state.residents[id];
        resident.lastTurnOrdinal++;
        const turnId = `turn-${resident.lastTurnOrdinal}-${id}`;
        resident.activeTurnId = turnId;
        state.turns[turnId] = {
          id: turnId,
          actorId: id,
          startedAt: state.world.clock.now,
          status: 'running',
        };
        running.set(id, { end: wall + wake.wallMs });
        busyMs += wake.wallMs;
      }
      peak = Math.max(peak, running.size);
      continue;
    }
    if (plan.kind === 'advance') {
      state.world.clock.now += plan.deltaMs;
      continue;
    }
    if (running.size === 0) break;
    finish();
  }
  lags.sort((a, b) => a - b);
  const at = (q) => Math.round(lags[Math.min(lags.length - 1, Math.floor(lags.length * q))]);
  return {
    slots,
    lookaheadMin: lookaheadMs / MINUTE,
    holdAtPlace,
    wakes: lags.length,
    wallMin: +(wall / MINUTE).toFixed(1),
    meanAtOnce: +(busyMs / wall).toFixed(1),
    peakAtOnce: peak,
    lagMin: { p50: at(0.5), p90: at(0.9), max: Math.round(lags.at(-1)) },
  };
}

const rows = [];
for (const slots of list(values.slots).map(Number))
  for (const lookahead of list(values.lookahead).map(Number))
    for (const hold of list(values.hold)) {
      const row = replay({ slots, lookaheadMs: lookahead * MINUTE, holdAtPlace: hold === 'on' });
      rows.push(row);
      console.log(JSON.stringify(row));
    }
const report = { version: 'scheduler-trace-bench-v1', root: values.root, traceWakes: total, rows };
if (values.json) writeFileSync(values.json, `${JSON.stringify(report, null, 1)}\n`);
