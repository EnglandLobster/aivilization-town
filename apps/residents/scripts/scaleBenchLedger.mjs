#!/usr/bin/env node
/**
 * `scale-bench-v2` — the three ledgers of the scale benchmark, as pure functions.
 *
 * `bench-scale.mjs` runs a scripted town through the real runtime and scheduler; this module only
 * turns what that run measured into the versioned JSON shape (brain ledger, event ledger, compute
 * ledger) and does the explicit power-law extrapolation used for N = 10,000.
 *
 * Evidence discipline: every number this module produces is either `measured` (the run itself),
 * `measured-elsewhere` (a cited earlier real run used as a divisor) or `extrapolated` (a fit from
 * the measured grid). The caller says which; nothing here upgrades evidence on its own.
 */
export const SCALE_BENCH_SCHEMA_VERSION = 'scale-bench-v2';
export const SCALE_BENCH_EVIDENCE = 'script';
export const SCALE_BENCH_GRID_SCHEMA_VERSION = 'scale-bench-v2-grid';

/**
 * Requests per wake measured on the Town G real run (`brain-call-mix-v2`, 10 residents, 350 wakes,
 * 1,420 requests, ~1.34 simulated days). The script has no model: it measures wakes and multiplies
 * them by this divisor to *estimate* requests, and labels the product `extrapolated`. Never mix the
 * estimate into a measured field.
 */
export const TOWN_G_REQUESTS_PER_WAKE = 1420 / 350;
export const TOWN_G_REQUESTS_PER_WAKE_SOURCE =
  'Town G real run, brain-call-mix-v2: 1420 requests / 350 wakes (10 residents, ~1.34 simulated days)';

const round = (value, digits = 2) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** All numeric fields of a percentile summary are rounded to two decimals (ms, unless said). */
export function percentiles(values) {
  if (values.length === 0) return { count: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction) =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length,
    mean: round(sum / sorted.length),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted.at(-1)),
  };
}

/**
 * A wake reason is `family` or `family:detail[...]`. The detail after the first colon is often an
 * ID that would make every sample unique, so only stable families are kept: `interrupt:addressed`
 * keeps its addressed kind, everything else is cut at the first colon.
 */
export function normalizeWakeReason(reason) {
  if (typeof reason !== 'string' || reason.length === 0) return 'unknown';
  const parts = reason.split(':');
  const family = parts[0];
  if (family === 'interrupt' && parts[1] === 'addressed' && parts[2] !== undefined)
    return `interrupt:addressed:${parts[2]}`;
  return family;
}

/**
 * Wake counts by reason, with the share of all wakes and the per-resident-day rate. Deterministic
 * order: count descending, then reason ascending, so two runs with the same reasons print the same.
 */
export function summarizeWakeReasons(reasons, population, simulatedDays) {
  const counts = new Map();
  for (const reason of reasons) {
    const family = normalizeWakeReason(reason);
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  const total = reasons.length;
  const denominator = population * simulatedDays;
  return [...counts.entries()]
    .map(([reason, wakes]) => ({
      reason,
      wakes,
      share: total === 0 ? 0 : round(wakes / total, 4),
      perResidentDay: denominator === 0 ? 0 : round(wakes / denominator, 2),
    }))
    .sort((left, right) => right.wakes - left.wakes || left.reason.localeCompare(right.reason));
}

/** The event families a commit can carry; the count is what the event ledger reports per commit. */
export const COMMIT_EVENT_FIELDS = [
  'worldEvents',
  'informationEvents',
  'householdEvents',
  'cognitiveEvents',
  'reviewEvents',
  'sharedRecordsEvents',
  'coordinationEvents',
  'collaborationEvents',
  'communicationEvents',
  'collectiveEvents',
];

/** Number of durable events one commit carries (cognitive experiences are records, not events). */
export function eventCount(effects) {
  let count = 0;
  for (const field of COMMIT_EVENT_FIELDS) count += effects?.[field]?.length ?? 0;
  return count;
}

/** Which event families a commit carried, by name, for the top-level breakdown. */
export function eventFamilies(effects) {
  return COMMIT_EVENT_FIELDS.filter((field) => (effects?.[field]?.length ?? 0) > 0);
}

/**
 * Least squares on log-log points: y = a * x^b. Used only for the N = 10,000 extrapolation, and
 * only from the measured grid; `r2` is on the log scale and says how well the power law fits.
 */
export function fitPowerLaw(points) {
  const usable = points.filter(({ x, y }) => x > 0 && y > 0);
  if (usable.length < 2) return undefined;
  const xs = usable.map(({ x }) => Math.log(x));
  const ys = usable.map(({ y }) => Math.log(y));
  const n = usable.length;
  const meanX = xs.reduce((total, value) => total + value, 0) / n;
  const meanY = ys.reduce((total, value) => total + value, 0) / n;
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < n; index += 1) {
    covariance += (xs[index] - meanX) * (ys[index] - meanY);
    variance += (xs[index] - meanX) ** 2;
  }
  if (variance === 0) return undefined;
  const exponent = covariance / variance;
  const intercept = meanY - exponent * meanX;
  let residual = 0;
  let total = 0;
  for (let index = 0; index < n; index += 1) {
    residual += (ys[index] - (intercept + exponent * xs[index])) ** 2;
    total += (ys[index] - meanY) ** 2;
  }
  return {
    scale: Math.exp(intercept),
    exponent,
    r2: total === 0 ? 1 : 1 - residual / total,
    points: usable.length,
  };
}

/** `value = scale * x^exponent`, explicitly labelled extrapolated at the call site. */
export function extrapolate(fit, x) {
  if (fit === undefined) return undefined;
  return fit.scale * x ** fit.exponent;
}

/**
 * The brain ledger. `wakes` are measured by the real scheduler; `requests` are the one field that
 * cannot be measured without a model, so they are computed from `requestsPerWake` and marked.
 */
export function buildBrainLedger(input) {
  const {
    population,
    simulatedDays,
    residentDays: measuredResidentDays,
    turns,
    wakeReasons,
    requestsPerWake,
    requestsPerWakeSource,
    socialLoad,
  } = input;
  const residentDays = measuredResidentDays ?? population * simulatedDays;
  const reasons = summarizeWakeReasons(wakeReasons, population, simulatedDays);
  const requests = turns * requestsPerWake;
  return {
    evidence: 'script',
    categories: {
      resident: {
        population,
        residentDays: round(residentDays),
        wakes: turns,
        wakesPerResidentDay: residentDays === 0 ? 0 : round(turns / residentDays),
        wakeReasons: reasons,
        requestsPerWake: {
          value: round(requestsPerWake, 3),
          evidence: 'measured-elsewhere',
          source: requestsPerWakeSource,
        },
        requests: {
          value: Math.round(requests),
          perResidentDay: residentDays === 0 ? 0 : round(requests / residentDays),
          evidence: 'extrapolated',
          method: 'measured scripted wakes × requests-per-wake measured on a real run',
        },
      },
      // W0 has no short-lived visitor category yet. Keep the dimension and say so instead of
      // folding visitors into residents or inventing a number.
      visitor: {
        population: 0,
        wakes: 0,
        wakesPerResidentDay: null,
        requests: null,
        evidence: 'not-applicable',
        note: 'no visitor category exists in W0; the field is reserved for the lightweight visitor wave',
      },
    },
    socialLoad,
  };
}

/** The event ledger: durable facts per resident-day, journal bytes, commit size. */
export function buildEventLedger(input) {
  const {
    commits,
    events,
    population,
    simulatedDays,
    residentDays: measuredResidentDays,
    journalBytes,
    townBytes,
    historyBytes,
    commitSamples,
  } = input;
  const residentDays = measuredResidentDays ?? population * simulatedDays;
  return {
    evidence: 'script',
    commits,
    events,
    eventsPerCommit: commits === 0 ? 0 : round(events / commits, 2),
    commitsPerResidentDay: residentDays === 0 ? 0 : round(commits / residentDays, 2),
    eventsPerResidentDay: residentDays === 0 ? 0 : round(events / residentDays, 2),
    journalBytes,
    journalBytesPerResidentDay: residentDays === 0 ? 0 : Math.round(journalBytes / residentDays),
    journalMB: round(journalBytes / 1e6),
    townBytes,
    historyBytes,
    commitBytes: commits === 0 ? 0 : Math.round(journalBytes / commits),
    commitSizeMs: percentiles(commitSamples),
    measured: ['commits', 'events', 'journalBytes', 'commitBytes'],
  };
}

/** The compute ledger: step and commit latency, founding/replay, memory. */
export function buildComputeLedger(input) {
  const { engineSeconds, steps, founding, genesisReplay, snapshotReplay, memory, residentDays } =
    input;
  return {
    evidence: 'script',
    engineSeconds: round(engineSeconds),
    msPerResidentDay: residentDays === 0 ? 0 : round((engineSeconds * 1000) / residentDays, 2),
    steps: {
      invoke: percentiles(steps.invoke),
      advance: percentiles(steps.advance),
      beginTurn: percentiles(steps.beginTurn),
      finishTurn: percentiles(steps.finishTurn),
      context: percentiles(steps.context),
    },
    founding,
    // Replay from genesis and replay from the newest snapshot are separate measurements; the
    // difference is what the snapshot buys at this size.
    genesisReplay,
    snapshotReplay,
    memory,
    measured: ['steps', 'founding', 'genesisReplay', 'snapshotReplay', 'engineSeconds'],
  };
}

const roundOrUndefined = (value) => (value === undefined ? undefined : round(value, 2));

/**
 * The grid fit. Each point is one measured run; only powers of the same workload are compared.
 * `fits` reports engine time, journal bytes, state size and heap peak so the report can say which
 * dimension is linear, which is superlinear, and where the N = 10,000 extrapolation comes from.
 */
export function buildGridFit(runs, extrapolateTo = 10_000) {
  const points = runs.map(({ count: x, compute, events }) => ({
    x,
    seconds: compute.engineSeconds,
    journalBytes: events.journalBytes,
    commits: events.commits,
    heapMB: compute.memory.heapUsedPeakMB,
  }));
  const dimensionsOf = (series) => ({
    engineSeconds: series.map(({ x, seconds }) => ({ x, y: seconds })),
    commits: series.map(({ x, commits }) => ({ x, y: commits })),
    journalBytes: series.map(({ x, journalBytes }) => ({ x, y: journalBytes })),
    heapMB: series.map(({ x, heapMB }) => ({ x, y: heapMB })),
  });
  const fitsOf = (series) =>
    Object.fromEntries(
      Object.entries(dimensionsOf(series)).map(([name, values]) => [name, fitPowerLaw(values)]),
    );
  const fits = fitsOf(points);
  // Small towns carry a fixed per-town overhead that flattens the curve; the large-N fit is the
  // one that answers "what does one more resident cost". It is reported next to the all-point fit,
  // never instead of the measured points.
  const largePoints = points.filter(({ x }) => x >= 100);
  const fitsLarge = largePoints.length >= 3 ? fitsOf(largePoints) : undefined;
  const basis =
    fitsLarge?.engineSeconds !== undefined ? 'large-grid (N >= 100)' : 'all measured points';
  const chosen = fitsLarge ?? fits;
  return {
    schemaVersion: SCALE_BENCH_GRID_SCHEMA_VERSION,
    evidence: SCALE_BENCH_EVIDENCE,
    measuredCounts: runs.map(({ count }) => count),
    fits,
    ...(fitsLarge === undefined ? {} : { fitsLarge }),
    extrapolation: {
      targetCount: extrapolateTo,
      evidence: 'extrapolated',
      method: `least-squares power law (log-log) on ${basis}`,
      basis,
      engineSeconds: roundOrUndefined(extrapolate(chosen.engineSeconds, extrapolateTo)),
      commits: roundOrUndefined(extrapolate(chosen.commits, extrapolateTo)),
      journalBytes: roundOrUndefined(extrapolate(chosen.journalBytes, extrapolateTo)),
      heapMB: roundOrUndefined(extrapolate(chosen.heapMB, extrapolateTo)),
    },
  };
}
