/**
 * Pure helpers for `scale-bench` (apps/residents/scripts/scale-bench.mjs): the deterministic
 * profile grid, sample summaries, GNU time parsing, token-basis aggregation and the explicit
 * capacity extrapolation into real-model 500 / 1,000 / 10×100 budgets.
 *
 * Evidence stays separated: run numbers are script measurements (`script`); the tokens per wake,
 * model rates and KV size are cited assumptions (`measured-elsewhere` or `assumption`), and every
 * extrapolated result is labelled `extrapolated`.
 */
export const SCALE_CAPACITY_SCHEMA_VERSION = 'scale-capacity-budget-v1';

export type ScaleBenchProfile = 'quick' | 'full';

export type SingleTownPoint = { readonly count: number; readonly days: number };
export type MultiTownPoint = {
  readonly towns: number;
  readonly perTown: number;
  readonly preset: string;
  readonly epochs: number;
};

export const SCALE_BENCH_PROFILES: Readonly<
  Record<
    ScaleBenchProfile,
    { readonly single: readonly SingleTownPoint[]; readonly multi: readonly MultiTownPoint[] }
  >
> = {
  quick: {
    single: [{ count: 150, days: 1 }],
    multi: [
      {
        towns: 3,
        perTown: 100,
        preset: 'civilization-2024-g2-v2',
        epochs: 25,
      },
    ],
  },
  full: {
    single: [
      { count: 150, days: 1 },
      { count: 300, days: 1 },
      { count: 500, days: 1 },
      { count: 1000, days: 1 },
    ],
    multi: [
      {
        towns: 3,
        perTown: 100,
        preset: 'civilization-2024-g2-v2',
        epochs: 25,
      },
      {
        towns: 10,
        perTown: 100,
        preset: 'civilization-2024-g2-x10',
        epochs: 25,
      },
    ],
  },
};

export function profileConfig(profile: string): {
  readonly single: readonly SingleTownPoint[];
  readonly multi: readonly MultiTownPoint[];
} {
  if (profile !== 'quick' && profile !== 'full') throw new Error(`unknown-profile:${profile}`);
  return SCALE_BENCH_PROFILES[profile];
}

export type PercentileSummary = {
  readonly count: number;
  readonly mean: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
};
const round = (value: number, digits = 2): number => {
  if (!Number.isFinite(value)) return 0;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

export function percentileSummary(values: readonly number[]): PercentileSummary {
  if (values.length === 0) return { count: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((left, right) => left - right);
  const at = (fraction: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))]!;
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    mean: round(total / sorted.length),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted.at(-1)!),
  };
}

export type TokenSampleInput = {
  readonly openingMessageTokens: readonly number[];
  readonly wakeMessageTokens: readonly number[];
  readonly dossierTokens: readonly number[];
  readonly contextMs: readonly number[];
  readonly dossierMs: readonly number[];
};

export type TokenStats = {
  readonly openings: number;
  readonly wakes: number;
  readonly openingMessageTokens: PercentileSummary;
  readonly wakeMessageTokens: PercentileSummary;
  readonly dossierTokens: PercentileSummary;
  readonly contextMs: PercentileSummary;
  readonly dossierMs: PercentileSummary;
  readonly meanOpeningMessageTokens: number;
  readonly meanWakeMessageTokens: number;
  readonly meanMessageTokens: number;
};

export function summarizeTokenSamples(input: TokenSampleInput): TokenStats {
  const openingSummary = percentileSummary(input.openingMessageTokens);
  const wakeSummary = percentileSummary(input.wakeMessageTokens);
  // A resident's first wake is an opening; later wakes are continuation messages. The budget uses
  // their unweighted mean as the representative slim message size (falling back to the opening when
  // a short probe produced no continuation wake).
  const meanMessageTokens =
    input.wakeMessageTokens.length > 0
      ? round((openingSummary.mean + wakeSummary.mean) / 2)
      : openingSummary.mean;
  return {
    openings: input.openingMessageTokens.length,
    wakes: input.wakeMessageTokens.length,
    openingMessageTokens: openingSummary,
    wakeMessageTokens: wakeSummary,
    dossierTokens: percentileSummary(input.dossierTokens),
    contextMs: percentileSummary(input.contextMs),
    dossierMs: percentileSummary(input.dossierMs),
    meanOpeningMessageTokens: openingSummary.mean,
    meanWakeMessageTokens: wakeSummary.mean,
    meanMessageTokens,
  };
}

/** Parse `/usr/bin/time -v` stderr (or file) into wall seconds and maximum RSS in MB. */
export function parseGnuTimeVerbose(text: string): {
  readonly wallSeconds?: number;
  readonly maxRssMb?: number;
} {
  const elapsed =
    /Elapsed \(wall clock\) time \(h:mm:ss or m:ss\):\s*([0-9:.]+)/u.exec(text)?.[1] ??
    /Elapsed \(wall clock\) time \(h:mm:ss or m:ss\):\s*(.*)/u.exec(text)?.[1];
  let wallSeconds: number | undefined;
  if (elapsed !== undefined) {
    const parts = elapsed
      .trim()
      .split(':')
      .map((part) => Number(part));
    if (parts.every((part) => Number.isFinite(part)) && parts.length > 0) {
      wallSeconds =
        parts.length === 3
          ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
          : parts.length === 2
            ? parts[0]! * 60 + parts[1]!
            : parts[0]!;
    }
  }
  const maxRssKb = /Maximum resident set size \(kbytes\):\s*(\d+)/u.exec(text)?.[1];
  return {
    ...(wallSeconds === undefined ? {} : { wallSeconds: round(wallSeconds) }),
    ...(maxRssKb === undefined ? {} : { maxRssMb: round(Number(maxRssKb) / 1024) }),
  };
}

/** The existing measured model reference used by `town-throughput.mjs` (Strata Qwen4-35B-A3B). */
export const MODEL_CAPACITY_ASSUMPTIONS = {
  name: 'strata-qwen4-a3b (existing town-throughput.mjs reference, measured elsewhere)',
  evidence: 'measured-elsewhere',
  serverSlots: 24,
  singlePrefillTps: 3_147,
  serverPrefillTps: 2_528,
  singleDecodeTps: 97,
  serverDecodeTps: 144,
  promptCacheHitRatio: 0.775,
  outputTokensPerRequest: 300,
  overheadSeconds: 0.2,
} as const;

export const KV_CACHE_TOKENS_SINGLE_PRO_6000 = 1_850_000;

export type CapacityTarget = {
  readonly id: string;
  readonly residents: number;
  readonly towns: number;
  readonly perTown: number;
};

export const CAPACITY_TARGETS: readonly CapacityTarget[] = [
  { id: '1x500', residents: 500, towns: 1, perTown: 500 },
  { id: '1x1000', residents: 1_000, towns: 1, perTown: 1_000 },
  { id: '10x100', residents: 1_000, towns: 10, perTown: 100 },
];

export type CapacityBudgetInput = {
  readonly tokenStats: TokenStats;
  readonly staticPrefixTokens: number;
  readonly wakesPerResidentDay: number;
  readonly requestsPerWake: number;
  readonly kvCacheTokens?: number;
  readonly targets?: readonly CapacityTarget[];
  readonly model?: {
    readonly name: string;
    readonly evidence: string;
    readonly serverSlots: number;
    readonly singlePrefillTps: number;
    readonly serverPrefillTps: number;
    readonly singleDecodeTps: number;
    readonly serverDecodeTps: number;
    readonly promptCacheHitRatio: number;
    readonly outputTokensPerRequest: number;
    readonly overheadSeconds: number;
  };
};

export type CapacityBudgetTarget = {
  readonly id: string;
  readonly residents: number;
  readonly towns: number;
  readonly perTown: number;
  readonly wakesPerSimDay: number;
  readonly requestsPerSimDay: number;
  readonly requestsPerWallSecondForOneSimDayIn24h: number;
  readonly coldTokensPerRequest: number;
  readonly kvTokensPerSlot: number;
  readonly kvConcurrentSlots: number;
  readonly kvUsageAtGatewaySlots: number;
  readonly singleStreamRequestSeconds: number;
  readonly serverSecondsPerRequest: number;
  readonly serverThroughputRequestsPerSec: number;
  readonly slotsToSaturateServer: number;
  readonly clientSlotsForOneSimDayIn24WallHours: number;
  readonly minGpusForOneSimDayIn24WallHours: number;
  readonly wallHoursPerSimDayAtGatewaySlots: number;
  readonly minWallHoursPerSimDayAtServerThroughput: number;
  readonly wallDaysPerSimYearAtGatewaySlots: number;
};

export type CapacityBudget = {
  readonly schemaVersion: string;
  readonly evidence: string;
  readonly assumptions: {
    readonly staticPrefixTokens: number;
    readonly meanMessageTokens: number;
    readonly promptTokensPerRequest: number;
    readonly wakesPerResidentDay: number;
    readonly requestsPerWake: number;
    readonly numeratorBasis: string;
    readonly kvCacheTokens: number;
    readonly kvCacheDevice: string;
    readonly model: CapacityBudgetInput['model'];
  };
  readonly formula: {
    readonly promptTokensPerRequest: string;
    readonly kvTokensPerSlot: string;
    readonly kvConcurrentSlots: string;
    readonly singleStreamRequestSeconds: string;
    readonly serverSecondsPerRequest: string;
    readonly wallHoursPerSimDay: string;
  };
  readonly targets: readonly CapacityBudgetTarget[];
};

export function buildCapacityBudget(input: CapacityBudgetInput): CapacityBudget {
  const model = input.model ?? MODEL_CAPACITY_ASSUMPTIONS;
  const kvCacheTokens = input.kvCacheTokens ?? KV_CACHE_TOKENS_SINGLE_PRO_6000;
  const promptTokensPerRequest = round(
    input.staticPrefixTokens + input.tokenStats.meanMessageTokens,
  );
  const outputTokens = model.outputTokensPerRequest;
  const coldTokensPerRequest = round(promptTokensPerRequest * (1 - model.promptCacheHitRatio));
  const kvTokensPerSlot = promptTokensPerRequest + outputTokens;
  const kvConcurrentSlots = Math.floor(kvCacheTokens / Math.max(1, kvTokensPerSlot));
  const singleStreamSeconds =
    coldTokensPerRequest / model.singlePrefillTps +
    outputTokens / model.singleDecodeTps +
    model.overheadSeconds;
  const serverSeconds =
    coldTokensPerRequest / model.serverPrefillTps + outputTokens / model.serverDecodeTps;
  const serverThroughput = 1 / serverSeconds;
  const targets = (input.targets ?? CAPACITY_TARGETS).map((target) => {
    const wakesPerSimDay = target.residents * input.wakesPerResidentDay;
    const requestsPerSimDay = wakesPerSimDay * input.requestsPerWake;
    const requestsPerWallSecond = requestsPerSimDay / 86_400;
    // town-throughput's continuous-batching model: each of N busy streams gets the lesser of its
    // single-stream rate and the server's aggregate rate divided across the N streams.
    const gatewaySlots = Math.min(model.serverSlots, kvConcurrentSlots);
    const gatewayStreams = Math.max(1, gatewaySlots);
    const gatewaySeconds =
      coldTokensPerRequest /
        Math.min(model.singlePrefillTps, model.serverPrefillTps / gatewayStreams) +
      outputTokens / Math.min(model.singleDecodeTps, model.serverDecodeTps / gatewayStreams) +
      model.overheadSeconds;
    const gatewayThroughput = gatewayStreams / gatewaySeconds;
    const wallHoursAtGateway = requestsPerSimDay / gatewayThroughput / 3600;
    const minWallHoursAtThroughput = requestsPerSimDay / serverThroughput / 3600;
    return {
      id: target.id,
      residents: target.residents,
      towns: target.towns,
      perTown: target.perTown,
      wakesPerSimDay: round(wakesPerSimDay),
      requestsPerSimDay: round(requestsPerSimDay),
      requestsPerWallSecondForOneSimDayIn24h: round(requestsPerWallSecond, 4),
      coldTokensPerRequest,
      kvTokensPerSlot,
      kvConcurrentSlots,
      kvUsageAtGatewaySlots: round((gatewaySlots * kvTokensPerSlot) / kvCacheTokens, 4),
      singleStreamRequestSeconds: round(singleStreamSeconds),
      serverSecondsPerRequest: round(serverSeconds),
      serverThroughputRequestsPerSec: round(serverThroughput, 4),
      slotsToSaturateServer: Math.ceil(singleStreamSeconds / Math.max(1e-9, serverSeconds)),
      clientSlotsForOneSimDayIn24WallHours: Math.ceil(requestsPerWallSecond * singleStreamSeconds),
      minGpusForOneSimDayIn24WallHours: Math.ceil(
        requestsPerWallSecond / Math.max(1e-9, serverThroughput),
      ),
      wallHoursPerSimDayAtGatewaySlots: round(wallHoursAtGateway),
      minWallHoursPerSimDayAtServerThroughput: round(minWallHoursAtThroughput),
      wallDaysPerSimYearAtGatewaySlots: round((wallHoursAtGateway * 365) / 24, 1),
    };
  });
  return {
    schemaVersion: SCALE_CAPACITY_SCHEMA_VERSION,
    evidence: 'extrapolated-from-script-tokens-and-cited-model-rates',
    assumptions: {
      staticPrefixTokens: round(input.staticPrefixTokens),
      meanMessageTokens: input.tokenStats.meanMessageTokens,
      promptTokensPerRequest,
      wakesPerResidentDay: round(input.wakesPerResidentDay, 2),
      requestsPerWake: round(input.requestsPerWake, 3),
      numeratorBasis:
        'static gen2 system prompt + gen2 tool schema tokens + mean(measured gen2 opening message, measured gen2 wake message) tokens',
      kvCacheTokens,
      kvCacheDevice: 'single NVIDIA RTX PRO 6000 (1.85M BF16 KV tokens)',
      model,
    },
    formula: {
      promptTokensPerRequest: 'staticPrefixTokens + meanMessageTokens',
      kvTokensPerSlot: 'promptTokensPerRequest + outputTokensPerRequest',
      kvConcurrentSlots: 'floor(kvCacheTokens / kvTokensPerSlot)',
      singleStreamRequestSeconds:
        'coldTokens / singlePrefillTps + outputTokens / singleDecodeTps + overheadSeconds',
      serverSecondsPerRequest: 'coldTokens / serverPrefillTps + outputTokens / serverDecodeTps',
      wallHoursPerSimDay:
        'requestsPerSimDay / throughputRequestsPerSec / 3600 (gateway slots capped by KV capacity)',
    },
    targets,
  };
}
