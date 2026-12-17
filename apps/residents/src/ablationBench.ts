import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatAssistantMessage, ChatCompletionClient } from '@aivilization/llm';
import { createEventEnvelope } from '@aivilization/sim-core';
import { resolveMarketPoolKey, type WorldEvent } from '@aivilization/world';
import {
  OpenSocietyRuntime,
  forEachCommittedRecord,
  wakeClassOf,
  type OpenSocietyCommit,
  type OpenSocietyEffects,
  type ResidentTurn,
  type TownReference,
} from '@aivilization/worker';
import { createDossierResidentDriver } from './brainInput/dossierDriver';
import type { DossierBudget } from './brainInput/dossier';
import { createBrainClient, type StepsPerWake } from './brains';
import { forkTownAt, type ForkAtCodeInfo, type ForkAtRecord } from './forkAt';
import { appendMemoryEvent, loadWorkingMemory } from './memory/memoryLog';
import {
  RESIDENT_MEMORY_POLICIES,
  type Episode,
  type ResidentMemoryPolicy,
} from './memory/workingMemory';
import { finishResidentWake, runResidentWake } from './opportunityRunner';
import type { ResidentDriver } from './residentWakeResult';
import type { TownConnection } from './townConnection';
import { townFileDigests, listingDigest } from './counterfactualFork';

export const ABLATION_BENCH_VERSION = 'ablation-bench-v1';
export const DEFAULT_ABLATION_SEED = 'ablation-bench-v1';
export const DEFAULT_ABLATION_EXPERIENCE =
  '曾创业失败，投入的资金几乎亏光，此后对扩张和借贷格外谨慎。';
export const ABLATION_DISCLAIMER =
  '调取了某条记忆不能证明因果。本报告只并列呈现同档单变量注入后的已提交行动、转录片段与后续状态事实，不对居民决定打分或作好坏裁决。';
export const ABLATION_CONDITIONS = ['price', 'memory', 'relationship'] as const;
export type AblationConditionKind = (typeof ABLATION_CONDITIONS)[number];
export const ABLATION_RELATIONS = ['kin', 'employment'] as const;
export type AblationRelation = (typeof ABLATION_RELATIONS)[number];
export const ABLATION_MODEL_BACKENDS = ['stub', 'heuristic', 'real'] as const;
export type AblationModelBackend = (typeof ABLATION_MODEL_BACKENDS)[number];

export type AblationCondition =
  | {
      readonly kind: 'price';
      readonly commodity?: string;
      /** Target spot-price multiplier: 1.5 raises the spot price by 50%, 0.5 halves it. */
      readonly shockRatio: number;
    }
  | { readonly kind: 'memory'; readonly experience: string }
  | {
      readonly kind: 'relationship';
      readonly relation: AblationRelation;
      readonly relatedActorId: string;
    };

export type AblationBenchModel =
  | { readonly kind: 'stub' }
  | { readonly kind: 'heuristic'; readonly stepsPerWake?: StepsPerWake }
  | {
      readonly kind: 'real';
      readonly client: ChatCompletionClient;
      readonly model: string;
      readonly budget?: DossierBudget;
    };

export type AblationBenchOptions = {
  readonly archiveRoot: string;
  readonly actorId: string;
  readonly atMs: number;
  readonly condition: AblationCondition;
  readonly repeats: number;
  readonly seed: string;
  readonly model: AblationBenchModel;
  readonly timeoutMs?: number;
  readonly memory?: ResidentMemoryPolicy;
  readonly keepWork?: boolean;
  readonly code?: ForkAtCodeInfo;
  readonly now?: () => number;
  readonly onProgress?: (done: number, total: number, label: string) => void;
};

type MarketPool = OpenSocietyRuntime['state']['world']['marketPools'][string];

export type AblationActionCount = { readonly accepted: number; readonly refused: number };

export type AblationAction = {
  readonly sequence: number;
  readonly capability: string;
  readonly ok: boolean;
  readonly error?: string;
};

export type AblationActorSnapshot = {
  readonly balance: number;
  readonly job: string | null;
  readonly locationId: string | null;
  readonly activeKin: number;
  readonly enterprises: number;
  readonly revision: number;
  readonly simulationTime: number;
};

export type AblationExcerpt = {
  readonly role: 'assistant' | 'tool';
  readonly text: string;
  readonly tool?: string;
  readonly ok?: boolean;
};

export type AblationInjectionSummary =
  | {
      readonly kind: 'price';
      readonly commodity: string;
      readonly poolKey: string;
      readonly shockRatio: number;
      readonly before: MarketPool;
      readonly after: MarketPool;
      readonly commodityReserveDelta: number;
      readonly currencyReserveDelta: number;
      readonly committedSequence: number;
    }
  | {
      readonly kind: 'memory';
      readonly experience: string;
      readonly memoryTurnId: string;
      readonly seq: number;
      readonly at: number;
    }
  | {
      readonly kind: 'relationship';
      readonly relation: 'kin';
      readonly relatedActorId: string;
      readonly proposalId: string;
      readonly kinId: string;
      readonly committedSequence: number;
    }
  | {
      readonly kind: 'relationship';
      readonly relation: 'employment';
      readonly relatedActorId: string;
      readonly enterpriseId: string;
      readonly occupationName: string;
      readonly actorPreviousJob: string | null;
      readonly committedSequence: number;
    };

export type AblationArmResult = {
  readonly arm: 'baseline' | 'treatment';
  readonly repeat: number;
  readonly seed: string;
  readonly turnId: string | null;
  readonly status: string | null;
  readonly end: string | null;
  readonly steps: number | null;
  readonly error: string | null;
  readonly modelName: string;
  readonly stubSource: string | null;
  readonly stubUsed: number | null;
  readonly stubExhausted: boolean;
  readonly injection: AblationInjectionSummary | null;
  readonly beforeWake: AblationActorSnapshot;
  readonly afterWake: AblationActorSnapshot;
  readonly actions: readonly AblationAction[];
  readonly actionCounts: Readonly<Record<string, AblationActionCount>>;
  readonly worldEventsDuringWake: readonly string[];
  readonly memoryTrace: unknown;
  readonly dossierExcerpt: string | null;
  readonly traceExcerpts: readonly AblationExcerpt[];
  readonly transcriptExcerpts: readonly AblationExcerpt[];
};

export type AblationDecisionDivergence = {
  readonly repeat: number;
  readonly seed: string;
  readonly diverged: boolean;
  readonly sameActionSequence: boolean;
  readonly baselineCapabilities: readonly string[];
  readonly treatmentCapabilities: readonly string[];
  readonly baselineOnlyCapabilities: readonly string[];
  readonly treatmentOnlyCapabilities: readonly string[];
};

export type AblationConsequenceComparison = {
  readonly repeat: number;
  readonly baseline: AblationActorSnapshot;
  readonly treatment: AblationActorSnapshot;
  readonly baselineWorldEvents: readonly string[];
  readonly treatmentWorldEvents: readonly string[];
  readonly balanceDeltaDifference: number;
  readonly jobChanged: boolean;
};

export type AblationRepeatResult = {
  readonly repeat: number;
  readonly seed: string;
  readonly baseline: AblationArmResult;
  readonly treatment: AblationArmResult;
  readonly divergence: AblationDecisionDivergence;
  readonly consequences: AblationConsequenceComparison;
};

export type AblationBenchResult = {
  readonly version: typeof ABLATION_BENCH_VERSION;
  readonly archiveRoot: string;
  readonly actorId: string;
  readonly atMs: number;
  readonly condition: AblationCondition;
  readonly backend: AblationModelBackend;
  readonly modelName: string;
  readonly memory: ResidentMemoryPolicy;
  readonly repeats: number;
  readonly seed: string;
  readonly timeoutMs: number;
  readonly elapsedMs: number;
  readonly sourceFiles: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly fork: {
    readonly sourceSequence: number;
    readonly sourceSimulationTime: number;
    readonly targetSimulationTime: number;
    readonly requestedAtMs: number;
    readonly mismatches: ForkAtRecord['mismatches'];
  } | null;
  readonly actionDistribution: {
    readonly baseline: Readonly<Record<string, AblationActionCount>>;
    readonly treatment: Readonly<Record<string, AblationActionCount>>;
  };
  readonly keyDecisionDivergence: readonly AblationDecisionDivergence[];
  readonly consequenceComparisons: readonly AblationConsequenceComparison[];
  readonly representativeExcerpts: readonly {
    readonly repeat: number;
    readonly seed: string;
    readonly baseline: readonly AblationExcerpt[];
    readonly treatment: readonly AblationExcerpt[];
  }[];
  readonly repeatsResults: readonly AblationRepeatResult[];
  readonly disclaimer: string;
  readonly workRoot: string | null;
  readonly reportMarkdown: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
const excerpt = (value: string, limit: number) =>
  value.length > limit ? `${value.slice(0, limit)}…` : value;
const repeatSeedOf = (seed: string, repeat: number) =>
  createHash('sha256').update(`${seed}\nrepeat:${repeat}`).digest('hex').slice(0, 24);

function traceFilesOf(forkRoot: string, actorId: string): string[] {
  const dir = join(forkRoot, 'agent', actorId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => /^turn-.*\.json$/u.test(file) && !file.includes('-attempt-'))
    .sort()
    .map((file) => join(dir, file));
}

function isFoldRequest(request: Parameters<ChatCompletionClient['complete']>[0]): boolean {
  return (
    request.toolChoice === 'none' &&
    request.messages.length === 2 &&
    request.messages.every((message) => message.role === 'system' || message.role === 'user') &&
    !request.messages.some((message) => message.role === 'assistant')
  );
}

type StubState = { used: number; exhausted: boolean };

function stubClientFromTrace(
  forkRoot: string,
  actorId: string,
  modelName: string,
): {
  readonly client: ChatCompletionClient;
  readonly state: StubState;
  readonly source: string;
} | null {
  const files = traceFilesOf(forkRoot, actorId);
  for (const file of [...files].reverse()) {
    let trace: Record<string, unknown>;
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!isObject(raw)) continue;
      trace = raw;
    } catch {
      continue;
    }
    const messages = Array.isArray(trace.messages) ? trace.messages : [];
    const assistants: ChatAssistantMessage[] = [];
    for (const item of messages) {
      if (!isObject(item) || item.role !== 'assistant') continue;
      const calls = Array.isArray(item.toolCalls)
        ? item.toolCalls.filter(isObject).map((call) => ({
            id: textOf(call.id),
            name: textOf(call.name),
            arguments: textOf(call.arguments),
          }))
        : [];
      const content = typeof item.content === 'string' ? item.content : null;
      assistants.push({
        role: 'assistant',
        content,
        ...(calls.length > 0 ? { toolCalls: calls } : {}),
      });
    }
    if (assistants.length === 0) continue;
    const memory = isObject(trace.memory) ? trace.memory : undefined;
    const fold = memory && isObject(memory.fold) ? memory.fold : undefined;
    const foldReply = fold && typeof fold.reply === 'string' ? fold.reply : null;
    const queue = [...assistants];
    const state: StubState = { used: 0, exhausted: false };
    const client: ChatCompletionClient = {
      url: 'http://stub.invalid/v1/chat/completions',
      complete: (request) => {
        if (isFoldRequest(request)) {
          if (foldReply !== null) {
            return Promise.resolve({
              model: modelName,
              message: { role: 'assistant', content: foldReply },
              finishReason: 'stop' as const,
              usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
              attempts: 1,
            });
          }
          return Promise.reject(new Error('stub-fold-no-reply'));
        }
        const next = queue.shift();
        if (next === undefined) {
          state.exhausted = true;
          return Promise.reject(new Error('stub-script-exhausted'));
        }
        state.used++;
        return Promise.resolve({
          model: modelName,
          message: next,
          finishReason: next.toolCalls?.length ? ('tool_calls' as const) : ('stop' as const),
          usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
          attempts: 1,
        });
      },
    };
    return { client, state, source: `archived-trace:${file.split('/').at(-1)!}` };
  }
  return null;
}

function nextEvent(
  runtime: OpenSocietyRuntime,
  input: {
    readonly id: string;
    readonly type: WorldEvent['type'];
    readonly payload: unknown;
    readonly occurredAt: number;
    readonly sequence: number;
  },
): WorldEvent {
  return createEventEnvelope({
    id: input.id,
    simulationId: runtime.manifest.simulationId,
    type: input.type,
    payload: input.payload,
    occurredAt: input.occurredAt,
    sequence: input.sequence,
  }) as unknown as WorldEvent;
}

function commitInjection(
  runtime: OpenSocietyRuntime,
  input: {
    readonly runId: string;
    readonly kind: string;
    readonly repeat: number;
    readonly effects: OpenSocietyEffects;
  },
): number {
  const before = runtime.state.revision;
  const result = runtime.journal.commit({
    actorId: 'ablation-bench',
    requestId: `ablation-${input.runId}-${input.kind}-${input.repeat}-${before + 1}`,
    fingerprint: `ablation-bench:${input.kind}:${input.repeat}:${before + 1}`,
    capability: 'ablation.condition',
    result: {
      ok: true,
      data: { condition: input.kind, repeat: input.repeat },
      revision: before,
      simulationTime: runtime.state.world.clock.now,
    },
    effects: input.effects,
  });
  if (!result.ok) throw new Error(`ablation-injection-commit-failed:${result.error ?? 'unknown'}`);
  return runtime.state.revision;
}

function snapshotOf(runtime: OpenSocietyRuntime, actorId: string): AblationActorSnapshot {
  const world = runtime.state.world;
  const agent = world.agents[actorId];
  const activeKin =
    runtime.state.households === undefined
      ? 0
      : Object.values(runtime.state.households.kin).filter(
          (kin) => kin.status === 'active' && kin.memberIds.includes(actorId),
        ).length;
  return {
    balance: agent?.balance ?? 0,
    job: agent?.job ?? null,
    locationId: agent?.locationId ?? null,
    activeKin,
    enterprises: Object.keys(world.enterprises ?? {}).length,
    revision: runtime.state.revision,
    simulationTime: world.clock.now,
  };
}

function injectCondition(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly forkRoot: string;
  readonly actorId: string;
  readonly condition: AblationCondition;
  readonly repeat: number;
  readonly runId: string;
}): AblationInjectionSummary {
  const { runtime, forkRoot, actorId, condition, repeat, runId } = input;
  const at = runtime.state.world.clock.now;
  if (condition.kind === 'memory') {
    const directory = join(forkRoot, 'agent', actorId);
    const memory = loadWorkingMemory(directory);
    const seq = memory.nextSeq;
    const memoryTurnId = `ablation-memory-${runId}-${repeat}`;
    const event: Episode = {
      type: 'episode',
      seq,
      turnId: memoryTurnId,
      at,
      end: 'reply',
      text: condition.experience,
      acts: [],
      people: [],
      sources: [`ablation-bench:${runId}:memory:${repeat}`],
      tier: 'dossier',
      weight: 2,
    };
    appendMemoryEvent(directory, event);
    return {
      kind: 'memory',
      experience: condition.experience,
      memoryTurnId,
      seq,
      at,
    };
  }
  if (condition.kind === 'price') {
    const pools = Object.entries(runtime.state.world.marketPools ?? {}).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const found =
      pools.find(
        ([key, pool]) =>
          (condition.commodity === undefined || pool.commodity === condition.commodity) &&
          resolveMarketPoolKey({ regionId: pool.regionId, commodity: pool.commodity }) === key,
      ) ??
      pools.find(
        ([, pool]) => condition.commodity === undefined || pool.commodity === condition.commodity,
      );
    if (found === undefined) {
      throw new Error(`ablation-price-pool-not-found:${condition.commodity ?? '(default)'}`);
    }
    const [poolKey, pool] = found;
    const ratio = condition.shockRatio;
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio === 1)
      throw new Error('ablation-price-shock-ratio-invalid');
    if (
      !Number.isFinite(pool.commodityReserve) ||
      !Number.isFinite(pool.currencyReserve) ||
      pool.commodityReserve <= 0 ||
      pool.currencyReserve <= 0
    )
      throw new Error('ablation-price-pool-reserves-invalid');
    if (runtime.state.world.outsideTrader?.fee?.liquidity === 'price-preserving') {
      throw new Error(
        'ablation-price-condition-unsupported-in-price-preserving-town: external-market-liquidity-v2 forbids changing the spot price through ExternalMarketRebalanced; this bench does not alter core simulation rules',
      );
    }
    const after: MarketPool = {
      ...pool,
      commodityReserve: pool.commodityReserve / ratio,
      currencyReserve: pool.currencyReserve,
    };
    if (
      !Number.isFinite(after.commodityReserve) ||
      after.commodityReserve <= 0 ||
      !Number.isFinite(after.currencyReserve) ||
      after.currencyReserve <= 0
    )
      throw new Error('ablation-price-pool-after-invalid');
    const commodityReserveDelta = after.commodityReserve - pool.commodityReserve;
    const currencyReserveDelta = after.currencyReserve - pool.currencyReserve;
    const sequence = runtime.state.worldSequence + 1;
    const event = nextEvent(runtime, {
      id: `ablation-${runId}-price-${repeat}-${sequence}`,
      type: 'ExternalMarketRebalanced',
      payload: {
        policyVersion: 'external-market-liquidity-v1',
        commodityName: pool.commodity,
        ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
        poolAfter: after,
        commodityReserveDelta,
        currencyReserveDelta,
        settledAt: at,
      },
      occurredAt: at,
      sequence,
    });
    const committedSequence = commitInjection(runtime, {
      runId,
      kind: 'price',
      repeat,
      effects: { worldEvents: [event] },
    });
    return {
      kind: 'price',
      commodity: pool.commodity,
      poolKey,
      shockRatio: ratio,
      before: pool,
      after,
      commodityReserveDelta,
      currencyReserveDelta,
      committedSequence,
    };
  }
  if (condition.relatedActorId === actorId) throw new Error('ablation-related-actor-must-differ');
  if (runtime.state.residents[condition.relatedActorId] === undefined)
    throw new Error(`ablation-unknown-related-actor:${condition.relatedActorId}`);
  if (runtime.state.world.agents[condition.relatedActorId] === undefined)
    throw new Error(`ablation-unknown-related-agent:${condition.relatedActorId}`);
  if (condition.relation === 'kin') {
    if (runtime.state.households === undefined) {
      throw new Error('ablation-kin-condition-requires-household-enabled-town');
    }
    const proposalId = `ablation-kin-proposal-${runId}-${repeat}`;
    const kinId = `kin-${proposalId}`;
    const memberIds = [actorId, condition.relatedActorId].sort();
    const committedSequence = commitInjection(runtime, {
      runId,
      kind: 'kin',
      repeat,
      effects: {
        householdEvents: [
          {
            type: 'HouseholdProposed',
            proposal: {
              id: proposalId,
              kind: 'kin',
              proposerId: condition.relatedActorId,
              counterpartId: actorId,
              revision: 1,
              at,
              status: 'pending',
            },
          },
          {
            type: 'HouseholdKinAccepted',
            proposalId,
            proposalRevision: 1,
            actorId,
            at,
            kin: {
              id: kinId,
              memberIds,
              registeredAt: at,
              revision: 1,
              status: 'active',
            },
          },
        ],
      },
    });
    return {
      kind: 'relationship',
      relation: 'kin',
      relatedActorId: condition.relatedActorId,
      proposalId,
      kinId,
      committedSequence,
    };
  }
  const actorAgent = runtime.state.world.agents[actorId];
  const ownerAgent = runtime.state.world.agents[condition.relatedActorId];
  if (actorAgent === undefined || ownerAgent === undefined)
    throw new Error('ablation-relationship-agent-missing');
  const enterpriseId = `ablation-enterprise-${runId}-${repeat}`;
  const occupationName = actorAgent.job === 'Cleaner' ? 'Farmer' : 'Cleaner';
  const ownerBalance = ownerAgent.balance;
  const firstSequence = runtime.state.worldSequence + 1;
  const founded = nextEvent(runtime, {
    id: `ablation-${runId}-founded-${repeat}-${firstSequence}`,
    type: 'EnterpriseFounded',
    payload: {
      enterpriseId,
      name: '对照用工企业',
      ownerAgentId: condition.relatedActorId,
      occupationName,
      initialCapital: 0,
      ownerPreviousBalance: ownerBalance,
      ownerNextBalance: ownerBalance,
      maxEmployees: 4,
      policyVersion: 'enterprise-policy-v1',
    },
    occurredAt: at,
    sequence: firstSequence,
  });
  const joined = nextEvent(runtime, {
    id: `ablation-${runId}-joined-${repeat}-${firstSequence + 1}`,
    type: 'EnterpriseMemberJoined',
    payload: {
      enterpriseId,
      agentId: actorId,
      occupationName,
      previousJob: actorAgent.job,
    },
    occurredAt: at,
    sequence: firstSequence + 1,
  });
  const committedSequence = commitInjection(runtime, {
    runId,
    kind: 'employment',
    repeat,
    effects: { worldEvents: [founded, joined] },
  });
  return {
    kind: 'relationship',
    relation: 'employment',
    relatedActorId: condition.relatedActorId,
    enterpriseId,
    occupationName,
    actorPreviousJob: actorAgent.job,
    committedSequence,
  };
}

function resolveDriverModelName(model: AblationBenchModel): string {
  if (model.kind === 'stub') return 'stub';
  if (model.kind === 'heuristic') return 'brain:heuristic-v1';
  return model.model;
}

function createArmClient(input: {
  readonly model: AblationBenchModel;
  readonly forkRoot: string;
  readonly actorId: string;
  readonly seed: string;
}): {
  readonly client: ChatCompletionClient;
  readonly modelName: string;
  readonly stubSource: string | null;
  readonly stubState: StubState | null;
  readonly budget: DossierBudget | undefined;
} {
  if (input.model.kind === 'stub') {
    const stub = stubClientFromTrace(input.forkRoot, input.actorId, 'stub');
    if (stub !== null) {
      return {
        client: stub.client,
        modelName: 'stub',
        stubSource: stub.source,
        stubState: stub.state,
        budget: undefined,
      };
    }
    const fallback = createBrainClient({ kind: 'heuristic-v1', seed: input.seed });
    return {
      client: fallback,
      modelName: 'stub->heuristic-v1',
      stubSource: 'fallback:heuristic-v1',
      stubState: null,
      budget: undefined,
    };
  }
  if (input.model.kind === 'heuristic') {
    const steps = input.model.stepsPerWake;
    const client = createBrainClient({
      kind: 'heuristic-v1',
      seed: input.seed,
      ...(steps === undefined ? {} : { stepsPerWake: steps }),
    });
    return {
      client,
      modelName: 'brain:heuristic-v1',
      stubSource: null,
      stubState: null,
      budget: undefined,
    };
  }
  return {
    client: input.model.client,
    modelName: input.model.model,
    stubSource: null,
    stubState: null,
    budget: input.model.budget,
  };
}

function runOptions(input: { readonly runtime: OpenSocietyRuntime; readonly actorId: string }): {
  readonly connection: TownConnection;
  readonly invoke: (request: OpenToolRequest, connection: TownConnection) => Promise<unknown>;
  readonly loadTownReference: () => Promise<TownReference>;
} {
  return {
    connection: {
      endpoint: 'in-process://ablation-bench',
      token: `${input.actorId}-ablation-token`,
    },
    invoke: (request) => Promise.resolve(input.runtime.invoke(input.actorId, request)),
    loadTownReference: () => Promise.resolve(input.runtime.townReference()),
  };
}

function collectActions(
  forkRoot: string,
  actorId: string,
  afterSequence: number,
): {
  readonly actions: readonly AblationAction[];
  readonly actionCounts: Readonly<Record<string, AblationActionCount>>;
  readonly worldEventsDuringWake: readonly string[];
} {
  const actions: AblationAction[] = [];
  const counts: Record<string, { accepted: number; refused: number }> = {};
  const worldEventsDuringWake: string[] = [];
  forEachCommittedRecord(forkRoot, (commit: OpenSocietyCommit) => {
    if (commit.sequence <= afterSequence) return;
    for (const event of commit.worldEvents ?? []) worldEventsDuringWake.push(event.type);
    if (commit.actorId !== actorId) return;
    if (commit.capability === 'turn.started' || commit.capability === 'turn.finished') return;
    if (commit.capability.startsWith('turn.')) return;
    actions.push({
      sequence: commit.sequence,
      capability: commit.capability,
      ok: commit.result.ok,
      ...(commit.result.error === undefined ? {} : { error: commit.result.error }),
    });
    const current = counts[commit.capability] ?? { accepted: 0, refused: 0 };
    if (commit.result.ok) current.accepted++;
    else current.refused++;
    counts[commit.capability] = current;
  });
  return { actions, actionCounts: counts, worldEventsDuringWake };
}

function readTraceDetails(traceFile: string): {
  readonly turnId: string | null;
  readonly status: string | null;
  readonly end: string | null;
  readonly steps: number | null;
  readonly model: string | null;
  readonly promptVersion: string | null;
  readonly memoryTrace: unknown;
  readonly dossierText: string | null;
  readonly excerpts: readonly AblationExcerpt[];
  readonly error: string | null;
} {
  if (!existsSync(traceFile)) {
    return {
      turnId: null,
      status: null,
      end: null,
      steps: null,
      model: null,
      promptVersion: null,
      memoryTrace: null,
      dossierText: null,
      excerpts: [],
      error: `trace-missing:${traceFile}`,
    };
  }
  let trace: Record<string, unknown>;
  try {
    const raw: unknown = JSON.parse(readFileSync(traceFile, 'utf8'));
    if (!isObject(raw)) throw new Error('trace-not-object');
    trace = raw;
  } catch (error) {
    return {
      turnId: null,
      status: null,
      end: null,
      steps: null,
      model: null,
      promptVersion: null,
      memoryTrace: null,
      dossierText: null,
      excerpts: [],
      error: `trace-unreadable:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  let dossierText: string | null = null;
  const excerpts: AblationExcerpt[] = [];
  let userSeen = false;
  for (const rawMessage of messages) {
    if (!isObject(rawMessage)) continue;
    const role = textOf(rawMessage.role);
    if (role === 'user') {
      if (!userSeen && typeof rawMessage.content === 'string') {
        dossierText = rawMessage.content;
        userSeen = true;
      }
      continue;
    }
    if (role === 'assistant') {
      if (typeof rawMessage.content === 'string' && rawMessage.content.trim() !== '') {
        excerpts.push({ role: 'assistant', text: excerpt(rawMessage.content, 600) });
      }
      const calls = Array.isArray(rawMessage.toolCalls) ? rawMessage.toolCalls : [];
      for (const call of calls) {
        if (!isObject(call)) continue;
        excerpts.push({
          role: 'assistant',
          text: `工具调用 ${textOf(call.name)} ${excerpt(textOf(call.arguments), 300)}`,
        });
      }
      continue;
    }
    if (role === 'tool') {
      excerpts.push({
        role: 'tool',
        tool: textOf(rawMessage.tool),
        ok: rawMessage.ok === true,
        text: excerpt(textOf(rawMessage.output), 400),
      });
    }
  }
  return {
    turnId: typeof trace.turnId === 'string' ? trace.turnId : null,
    status: typeof trace.status === 'string' ? trace.status : null,
    end: typeof trace.end === 'string' ? trace.end : null,
    steps: Array.isArray(trace.steps) ? trace.steps.length : null,
    model: typeof trace.model === 'string' ? trace.model : null,
    promptVersion: typeof trace.promptVersion === 'string' ? trace.promptVersion : null,
    memoryTrace: trace.memory ?? null,
    dossierText,
    excerpts,
    error: typeof trace.error === 'string' ? trace.error : null,
  };
}

async function runArm(input: {
  readonly archiveRoot: string;
  readonly workRoot: string;
  readonly actorId: string;
  readonly atMs: number;
  readonly condition: AblationCondition;
  readonly arm: 'baseline' | 'treatment';
  readonly repeat: number;
  readonly seed: string;
  readonly model: AblationBenchModel;
  readonly memory: ResidentMemoryPolicy;
  readonly timeoutMs: number;
  readonly runId: string;
  readonly keepWork: boolean;
  readonly code?: ForkAtCodeInfo;
  readonly onFork?: (record: ForkAtRecord) => void;
}): Promise<{ readonly result: AblationArmResult; readonly fork: ForkAtRecord }> {
  const forkRoot = join(input.workRoot, `repeat-${input.repeat}-${input.arm}`);
  let record: ForkAtRecord | undefined;
  try {
    record = forkTownAt({
      sourceRoot: input.archiveRoot,
      targetRoot: forkRoot,
      atMs: input.atMs,
      ...(input.code === undefined ? {} : { code: input.code }),
    });
    input.onFork?.(record);
    let runtime = new OpenSocietyRuntime(forkRoot);
    let injection: AblationInjectionSummary | null = null;
    try {
      if (runtime.state.residents[input.actorId] === undefined)
        throw new Error(`ablation-unknown-actor:${input.actorId}`);
      if (input.arm === 'treatment') {
        injection = injectCondition({
          runtime,
          forkRoot,
          actorId: input.actorId,
          condition: input.condition,
          repeat: input.repeat,
          runId: input.runId,
        });
      }
    } finally {
      runtime.close();
    }
    runtime = new OpenSocietyRuntime(forkRoot);
    try {
      const beforeWake = snapshotOf(runtime, input.actorId);
      const afterInjectionSequence = runtime.state.revision;
      const turn: ResidentTurn = runtime.beginTurn(input.actorId);
      const options = runOptions({ runtime, actorId: input.actorId });
      const directory = join(forkRoot, 'agent', input.actorId);
      const armClient = createArmClient({
        model: input.model,
        forkRoot,
        actorId: input.actorId,
        seed: input.seed,
      });
      const driver: ResidentDriver = createDossierResidentDriver({
        connection: options.connection,
        client: armClient.client,
        model: armClient.modelName,
        directory,
        ...(armClient.budget === undefined ? {} : { budget: armClient.budget }),
        invoke: options.invoke,
        loadTownReference: options.loadTownReference,
        memory: input.memory,
      });
      let outcomeStatus: string | null = null;
      let outcomeSummary = '';
      let outcomeError: string | null = null;
      try {
        const outcome = await runResidentWake({
          driver,
          actorId: input.actorId,
          turnId: turn.id,
          context: runtime.context(input.actorId),
          timeoutMs: input.timeoutMs,
          wakeClass: wakeClassOf(turn),
          invoke: (request) => Promise.resolve(runtime.invoke(input.actorId, request)),
        });
        outcomeStatus = outcome.status;
        outcomeSummary = outcome.summary;
        if (outcome.status === 'provider-error') outcomeError = outcome.summary;
        finishResidentWake(runtime, input.actorId, outcome, false);
      } catch (error) {
        outcomeStatus = 'provider-error';
        outcomeSummary = error instanceof Error ? error.message : String(error);
        outcomeError = outcomeSummary;
      }
      const afterWake = snapshotOf(runtime, input.actorId);
      runtime.close();
      const traceFile = join(forkRoot, 'agent', input.actorId, `${turn.id}.json`);
      const trace = readTraceDetails(traceFile);
      const collected = collectActions(forkRoot, input.actorId, afterInjectionSequence);
      const error =
        outcomeError ??
        trace.error ??
        (outcomeStatus === 'provider-error' ? outcomeSummary || 'provider-error' : null);
      return {
        fork: record,
        result: {
          arm: input.arm,
          repeat: input.repeat,
          seed: input.seed,
          turnId: turn.id,
          status: outcomeStatus ?? trace.status,
          end: trace.end,
          steps: trace.steps,
          error,
          modelName: armClient.modelName,
          stubSource: armClient.stubSource,
          stubUsed: armClient.stubState?.used ?? null,
          stubExhausted: armClient.stubState?.exhausted ?? false,
          injection,
          beforeWake,
          afterWake,
          actions: collected.actions,
          actionCounts: collected.actionCounts,
          worldEventsDuringWake: collected.worldEventsDuringWake,
          memoryTrace: trace.memoryTrace,
          dossierExcerpt: trace.dossierText === null ? null : excerpt(trace.dossierText, 12000),
          traceExcerpts: trace.excerpts,
          transcriptExcerpts: trace.excerpts.slice(0, 16),
        },
      };
    } finally {
      runtime.close();
    }
  } finally {
    if (!input.keepWork) rmSync(forkRoot, { recursive: true, force: true });
  }
}

function mergeActionCounts(
  arms: readonly AblationArmResult[],
): Record<string, AblationActionCount> {
  const merged: Record<string, { accepted: number; refused: number }> = {};
  for (const arm of arms)
    for (const [capability, count] of Object.entries(arm.actionCounts)) {
      const current = merged[capability] ?? { accepted: 0, refused: 0 };
      current.accepted += count.accepted;
      current.refused += count.refused;
      merged[capability] = current;
    }
  return merged;
}

function compareArms(
  repeat: number,
  seed: string,
  baseline: AblationArmResult,
  treatment: AblationArmResult,
): { divergence: AblationDecisionDivergence; consequences: AblationConsequenceComparison } {
  const baseCaps = baseline.actions.map((action) => action.capability);
  const treatCaps = treatment.actions.map((action) => action.capability);
  const sameActionSequence =
    baseCaps.length === treatCaps.length &&
    baseCaps.every((cap, index) => cap === treatCaps[index]);
  const baseSet = new Set(baseCaps);
  const treatSet = new Set(treatCaps);
  const baselineOnlyCapabilities = [...baseSet].filter((cap) => !treatSet.has(cap)).sort();
  const treatmentOnlyCapabilities = [...treatSet].filter((cap) => !baseSet.has(cap)).sort();
  const diverged =
    !sameActionSequence ||
    baselineOnlyCapabilities.length > 0 ||
    treatmentOnlyCapabilities.length > 0 ||
    baseline.status !== treatment.status;
  return {
    divergence: {
      repeat,
      seed,
      diverged,
      sameActionSequence,
      baselineCapabilities: baseCaps,
      treatmentCapabilities: treatCaps,
      baselineOnlyCapabilities,
      treatmentOnlyCapabilities,
    },
    consequences: {
      repeat,
      baseline: baseline.afterWake,
      treatment: treatment.afterWake,
      baselineWorldEvents: baseline.worldEventsDuringWake,
      treatmentWorldEvents: treatment.worldEventsDuringWake,
      balanceDeltaDifference:
        treatment.afterWake.balance -
        treatment.beforeWake.balance -
        (baseline.afterWake.balance - baseline.beforeWake.balance),
      jobChanged: baseline.afterWake.job !== treatment.afterWake.job,
    },
  };
}

function excerptLine(entry: AblationExcerpt): string {
  if (entry.role === 'tool')
    return `[事件事实][工具结果 ${entry.tool ?? '未知'}：${entry.ok === true ? '成功' : '被拒'}] ${entry.text}`;
  return `[居民自述] ${entry.text}`;
}

function conditionSummary(condition: AblationCondition): string {
  if (condition.kind === 'price')
    return `价格/行情冲击：商品 ${condition.commodity ?? '（默认首个市场池商品）'}，现货价格乘数 ${condition.shockRatio}`;
  if (condition.kind === 'memory')
    return `经历/记忆注入：向该居民的记忆日志追加一条基准标记 episode：「${condition.experience}」`;
  return condition.relation === 'kin'
    ? `关系事实注入：与 ${condition.relatedActorId} 登记为亲属（kin）`
    : `关系事实注入：与 ${condition.relatedActorId} 建立雇佣关系（企业所有者 ${condition.relatedActorId}，该居民受雇）`;
}

export function renderAblationBenchReport(
  result: Omit<AblationBenchResult, 'reportMarkdown'>,
): string {
  const lines: string[] = [];
  lines.push(`# 同档单变量对照报告（${result.version}）`);
  lines.push('');
  lines.push(
    '> 口径声明：本报告只并列呈现同一源档案在同一模拟时刻分叉出的基准档与对照档在单变量条件注入后的已提交行动、转录片段和后续状态事实；不判断居民决定好坏，也不评分。' +
      result.disclaimer,
  );
  lines.push('');
  lines.push(`- 源档案（只读）：\`${result.archiveRoot}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(`- 居民：\`${result.actorId}\``);
  lines.push(`- 分叉时刻：\`${result.atMs}\`（模拟时钟毫秒）`);
  if (result.fork !== null) {
    lines.push(
      `- 分叉提交：序列 ${result.fork.sourceSequence}，源档模拟时间 ${result.fork.sourceSimulationTime}，目标档模拟时间 ${result.fork.targetSimulationTime}` +
        (result.fork.mismatches.length === 0
          ? ''
          : `；迁移报告提示 ${result.fork.mismatches.length} 条：${result.fork.mismatches.map((item) => item.detail).join('；')}`),
    );
  }
  lines.push(`- 注入条件：${conditionSummary(result.condition)}`);
  lines.push(
    `- 模型后端：${result.backend}（模型名 ${result.modelName}）；记忆策略：${result.memory}；单次醒来超时：${result.timeoutMs}ms`,
  );
  lines.push(
    `- 重复次数：${result.repeats}（总种子前缀：\`${result.seed}\`；每次重复的基准档与对照档使用相同的按次派生种子）`,
  );
  lines.push(
    '- 配对说明：每次重复 r 的种子为 sha256(`seed` + "\\nrepeat:r") 的前 24 位十六进制，基准档和对照档在同一次重复里使用同一个种子创建本地 heuristic 客户端；stub 后端读取分叉档内该居民最近一条归档醒来轨迹的助手回复，若没有归档轨迹则明确标注并回退到同一按次种子的本地 heuristic-v1；real 后端由提供方采样，不能由本地种子保证配对，报告只按重复序号与相同配置并列。',
  );
  lines.push(
    '- 变量控制：每次重复均从同一源档按 fork-at 复制出基准档与对照档；对照档只做上面写明的一个条件注入，基准档不做注入；两档随后各唤醒该居民一次。',
  );
  if (result.workRoot !== null) lines.push(`- 工作目录（--keep-work）：\`${result.workRoot}\``);
  lines.push('');
  lines.push('## 各次重复与关键决定分歧');
  for (const item of result.repeatsResults) {
    const { baseline, treatment, divergence, consequences } = item;
    lines.push('');
    lines.push(`### 第 ${item.repeat} 次重复（seed \`${item.seed}\`）`);
    lines.push(
      `- 基准档：turnId \`${baseline.turnId ?? '—'}\`，状态 ${baseline.status ?? '—'}，结束 ${baseline.end ?? '—'}，步数 ${baseline.steps ?? '—'}；模型/来源 ${baseline.modelName}${baseline.stubSource === null ? '' : `（${baseline.stubSource}）`}；注入：无；行动序列：${baseline.actions.length === 0 ? '（无已提交工具动作）' : baseline.actions.map((action) => `${action.capability}${action.ok ? '' : '（被拒）'}`).join(' → ')}`,
    );
    lines.push(
      `- 对照档：turnId \`${treatment.turnId ?? '—'}\`，状态 ${treatment.status ?? '—'}，结束 ${treatment.end ?? '—'}，步数 ${treatment.steps ?? '—'}；模型/来源 ${treatment.modelName}${treatment.stubSource === null ? '' : `（${treatment.stubSource}）`}；注入：${treatment.injection === null ? '无' : conditionSummary(result.condition)}；行动序列：${treatment.actions.length === 0 ? '（无已提交工具动作）' : treatment.actions.map((action) => `${action.capability}${action.ok ? '' : '（被拒）'}`).join(' → ')}`,
    );
    if (baseline.error !== null || treatment.error !== null) {
      lines.push(
        `- 运行记录：基准档错误=${baseline.error ?? '无'}；对照档错误=${treatment.error ?? '无'}`,
      );
    }
    lines.push(
      `- 关键决定分歧：${divergence.diverged ? '有差异' : '本重复行动序列与状态相同'}；仅基准档出现的动作能力：${divergence.baselineOnlyCapabilities.join('、') || '无'}；仅对照档出现的动作能力：${divergence.treatmentOnlyCapabilities.join('、') || '无'}；动作顺序是否相同：${divergence.sameActionSequence ? '是' : '否'}`,
    );
    lines.push(
      `- 账单与状态后果（仅事实）：基准档余额 ${consequences.baseline.balance}（变化 ${consequences.baseline.balance - baseline.beforeWake.balance}），对照档余额 ${consequences.treatment.balance}（变化 ${consequences.treatment.balance - treatment.beforeWake.balance}），余额变化差 ${consequences.balanceDeltaDifference}；职业基准档 ${consequences.baseline.job ?? '无'} / 对照档 ${consequences.treatment.job ?? '无'}；醒来期间世界事件基准档 [${consequences.baselineWorldEvents.join('、')}] / 对照档 [${consequences.treatmentWorldEvents.join('、')}]`,
    );
    const injection = treatment.injection;
    if (injection?.kind === 'price') {
      lines.push(
        `- 注入后市场池：${injection.poolKey} 商品储备 ${injection.before.commodityReserve} → ${injection.after.commodityReserve}，货币储备 ${injection.before.currencyReserve} → ${injection.after.currencyReserve}（提交序列 ${injection.committedSequence}）`,
      );
    } else if (injection?.kind === 'memory') {
      lines.push(
        `- 注入记录：episode seq ${injection.seq}，turnId \`${injection.memoryTurnId}\`，at ${injection.at}`,
      );
    } else if (injection?.kind === 'relationship' && injection.relation === 'kin') {
      lines.push(
        `- 注入记录：proposal \`${injection.proposalId}\`，kin \`${injection.kinId}\`（提交序列 ${injection.committedSequence}）`,
      );
    } else if (injection?.kind === 'relationship') {
      lines.push(
        `- 注入记录：enterprise \`${injection.enterpriseId}\`，职业 ${injection.occupationName}，原职业 ${injection.actorPreviousJob ?? '无'}（提交序列 ${injection.committedSequence}）`,
      );
    }
  }
  lines.push('');
  lines.push('## 行动分布（全部重复合计）');
  const capabilities = [
    ...new Set([
      ...Object.keys(result.actionDistribution.baseline),
      ...Object.keys(result.actionDistribution.treatment),
    ]),
  ].sort();
  lines.push('');
  lines.push('| 能力/工具 | 基准档接受 | 基准档被拒 | 对照档接受 | 对照档被拒 |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  if (capabilities.length === 0) lines.push('| （无已提交工具动作） | 0 | 0 | 0 | 0 |');
  for (const capability of capabilities) {
    const base = result.actionDistribution.baseline[capability] ?? { accepted: 0, refused: 0 };
    const treat = result.actionDistribution.treatment[capability] ?? { accepted: 0, refused: 0 };
    lines.push(
      `| ${capability} | ${base.accepted} | ${base.refused} | ${treat.accepted} | ${treat.refused} |`,
    );
  }
  lines.push('');
  lines.push('## 代表性转录片段（原文摘录）');
  if (result.representativeExcerpts.length === 0) {
    lines.push('');
    lines.push('（本次运行没有可展示的转录片段。）');
  }
  for (const item of result.representativeExcerpts) {
    lines.push('');
    lines.push(`### 第 ${item.repeat} 次重复（seed \`${item.seed}\`）`);
    lines.push('');
    lines.push('基准档：');
    if (item.baseline.length === 0) lines.push('- （无转录片段）');
    for (const entry of item.baseline) lines.push(`- ${excerptLine(entry)}`);
    lines.push('');
    lines.push('对照档：');
    if (item.treatment.length === 0) lines.push('- （无转录片段）');
    for (const entry of item.treatment) lines.push(`- ${excerptLine(entry)}`);
  }
  lines.push('');
  lines.push('## 口径与限制');
  lines.push('');
  lines.push(
    '- 转录片段只做原文摘录，不评价措辞或决定；某条记忆是否被调取、是否在时间上紧邻其后行动，都不能证明因果。',
  );
  lines.push(
    '- 本工具是离线只读分析：源档案只读并被前后指纹核对；分叉副本上的条件注入仅作为对照档的既有事件/记录写入，不改动源档案，也不改变核心模拟规则。',
  );
  lines.push(
    '- 单次醒来对照只覆盖一次唤醒窗口内的行动与状态变化；多次重复只说明在该后端、该种子与该条件下观察到的差异分布，不据此评判哪一档「正确」。',
  );
  return `${lines.join('\n')}\n`;
}

export async function runAblationBench(
  options: AblationBenchOptions,
): Promise<AblationBenchResult> {
  const started = (options.now ?? Date.now)();
  if (options.actorId === '') throw new Error('ablation-actor-required');
  if (!Number.isSafeInteger(options.atMs) || options.atMs < 0)
    throw new Error('ablation-at-ms-must-be-a-nonnegative-integer');
  if (!Number.isSafeInteger(options.repeats) || options.repeats < 1 || options.repeats > 100)
    throw new Error('ablation-repeats-must-be-a-positive-integer');
  if (options.seed === '') throw new Error('ablation-seed-required');
  const memory = options.memory ?? 'memory-continuity-v1';
  if (!(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(memory))
    throw new Error('ablation-memory-policy-invalid');
  const timeoutMs = options.timeoutMs ?? 180_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600_000)
    throw new Error('ablation-timeout-invalid');
  if (options.condition.kind === 'price') {
    if (
      !Number.isFinite(options.condition.shockRatio) ||
      options.condition.shockRatio <= 0 ||
      options.condition.shockRatio === 1
    )
      throw new Error('ablation-price-shock-ratio-invalid');
  }
  if (options.condition.kind === 'memory' && options.condition.experience.trim() === '')
    throw new Error('ablation-memory-experience-required');
  if (options.condition.kind === 'relationship' && options.condition.relatedActorId === '')
    throw new Error('ablation-related-actor-required');

  const sourceBefore = townFileDigests(options.archiveRoot);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const workRoot = mkdtempSync(join(tmpdir(), 'ablation-bench-'));
  const runId = createHash('sha256')
    .update(`${options.archiveRoot}\n${options.actorId}\n${options.atMs}\n${options.seed}`)
    .digest('hex')
    .slice(0, 12);
  let keepWorkRoot = false;
  try {
    const repeatsResults: AblationRepeatResult[] = [];
    let forkSummary: AblationBenchResult['fork'] = null;
    for (let repeat = 1; repeat <= options.repeats; repeat++) {
      const seed = repeatSeedOf(options.seed, repeat);
      const baselineRun = await runArm({
        archiveRoot: options.archiveRoot,
        workRoot,
        actorId: options.actorId,
        atMs: options.atMs,
        condition: options.condition,
        arm: 'baseline',
        repeat,
        seed,
        model: options.model,
        memory,
        timeoutMs,
        runId,
        keepWork: options.keepWork === true,
        ...(options.code === undefined ? {} : { code: options.code }),
        onFork: (record) => {
          if (forkSummary === null)
            forkSummary = {
              sourceSequence: record.sourceSequence,
              sourceSimulationTime: record.sourceSimulationTime,
              targetSimulationTime: record.targetSimulationTime,
              requestedAtMs: record.requestedAtMs,
              mismatches: record.mismatches,
            };
        },
      });
      options.onProgress?.(2 * repeat - 1, 2 * options.repeats, `repeat-${repeat}-baseline`);
      const treatmentRun = await runArm({
        archiveRoot: options.archiveRoot,
        workRoot,
        actorId: options.actorId,
        atMs: options.atMs,
        condition: options.condition,
        arm: 'treatment',
        repeat,
        seed,
        model: options.model,
        memory,
        timeoutMs,
        runId,
        keepWork: options.keepWork === true,
        ...(options.code === undefined ? {} : { code: options.code }),
      });
      options.onProgress?.(2 * repeat, 2 * options.repeats, `repeat-${repeat}-treatment`);
      const { divergence, consequences } = compareArms(
        repeat,
        seed,
        baselineRun.result,
        treatmentRun.result,
      );
      repeatsResults.push({
        repeat,
        seed,
        baseline: baselineRun.result,
        treatment: treatmentRun.result,
        divergence,
        consequences,
      });
    }
    const sourceAfter = townFileDigests(options.archiveRoot);
    const sourceDigestAfter = listingDigest(sourceAfter);
    if (sourceDigestAfter !== sourceDigestBefore)
      throw new Error('ablation-source-archive-changed');
    const summaryArms = repeatsResults.flatMap((item) => [item.baseline, item.treatment]);
    const baselineArms = repeatsResults.map((item) => item.baseline);
    const treatmentArms = repeatsResults.map((item) => item.treatment);
    const representativeExcerpts = repeatsResults
      .filter(
        (item) =>
          item.baseline.transcriptExcerpts.length > 0 ||
          item.treatment.transcriptExcerpts.length > 0,
      )
      .slice(0, 2)
      .map((item) => ({
        repeat: item.repeat,
        seed: item.seed,
        baseline: item.baseline.transcriptExcerpts.slice(0, 8),
        treatment: item.treatment.transcriptExcerpts.slice(0, 8),
      }));
    const partial: Omit<AblationBenchResult, 'reportMarkdown'> = {
      version: ABLATION_BENCH_VERSION,
      archiveRoot: options.archiveRoot,
      actorId: options.actorId,
      atMs: options.atMs,
      condition: options.condition,
      backend: options.model.kind,
      modelName:
        summaryArms.find((arm) => arm.modelName !== 'stub->heuristic-v1')?.modelName ??
        resolveDriverModelName(options.model),
      memory,
      repeats: options.repeats,
      seed: options.seed,
      timeoutMs,
      elapsedMs: (options.now ?? Date.now)() - started,
      sourceFiles: sourceBefore.length,
      sourceDigestBefore,
      sourceDigestAfter,
      sourceUnchanged: sourceDigestAfter === sourceDigestBefore,
      fork: forkSummary,
      actionDistribution: {
        baseline: mergeActionCounts(baselineArms),
        treatment: mergeActionCounts(treatmentArms),
      },
      keyDecisionDivergence: repeatsResults.map((item) => item.divergence),
      consequenceComparisons: repeatsResults.map((item) => item.consequences),
      representativeExcerpts,
      repeatsResults,
      disclaimer: ABLATION_DISCLAIMER,
      workRoot: options.keepWork === true ? workRoot : null,
    };
    keepWorkRoot = options.keepWork === true;
    return { ...partial, reportMarkdown: renderAblationBenchReport(partial) };
  } finally {
    if (!keepWorkRoot) rmSync(workRoot, { recursive: true, force: true });
  }
}
