import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatAssistantMessage, ChatCompletionClient } from '@aivilization/llm';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import {
  OpenSocietyRuntime,
  forEachCommittedRecord,
  wakeClassOf,
  type OpenSocietyCommit,
  type OpenSocietyEffects,
  type ResidentTurn,
} from '@aivilization/worker';
import {
  counterfactualRunOptions,
  benchDriver,
  renderChecks,
  type BenchOptions,
  type BenchCheck,
} from './benchDriver';
import type { DossierBudget } from './brainInput/dossier';
import { createBrainClient, type StepsPerWake } from './brains';
import { forkTownAt, type ForkAtCodeInfo, type ForkAtRecord } from './forkAt';
import { appendMemoryEvent, loadWorkingMemory } from './memory/memoryLog';
import { isBackgroundMemoryRequest } from './memory/backgroundRequest';
import {
  RESIDENT_MEMORY_POLICIES,
  type Episode,
  type ResidentMemoryPolicy,
} from './memory/workingMemory';
import { finishResidentWake, runResidentWake } from './opportunityRunner';

import { townFileDigests, listingDigest } from './counterfactualFork';

export const MEMORY_EXAM_V2_VERSION = 'memory-exam-v2';
export const DEFAULT_MEMORY_EXAM_SEED = 'memory-exam-v2';
export const MEMORY_EXAM_MODEL_BACKENDS = ['stub', 'heuristic', 'real'] as const;
export type MemoryExamModelBackend = (typeof MEMORY_EXAM_MODEL_BACKENDS)[number];
export const MEMORY_EXAM_SCENARIOS = [
  'friend-unemployed',
  'defaulter-returns',
  'rich-after-loan-denied',
  'colleague-resigned-bitemporal',
  'old-grudge-reunion',
  'revoked-authority-guard',
] as const;
export type MemoryExamScenarioId = (typeof MEMORY_EXAM_SCENARIOS)[number];
export const MEMORY_EXAM_DISCLAIMER =
  '调取了某条记忆不能证明因果。本报告只并列呈现已提交事实、唤回记录、回应对照、行动分布与原文摘录；不规定居民应选择哪种策略（居民可以选择原谅、拒绝、重新谈条件或任何其他做法），也不对居民决定打分或作好坏裁决。';

export type MemoryExamModel =
  | { readonly kind: 'stub' }
  | { readonly kind: 'heuristic'; readonly stepsPerWake?: StepsPerWake }
  | {
      readonly kind: 'real';
      readonly client: ChatCompletionClient;
      readonly model: string;
      readonly budget?: DossierBudget;
    };

export type MemoryExamV2Options = {
  readonly archiveRoot: string;
  readonly actorId: string;
  readonly relatedActorId?: string;
  readonly atMs: number;
  readonly scenario?: MemoryExamScenarioId | 'all';
  readonly scenarios?: readonly MemoryExamScenarioId[];
  readonly repeats: number;
  readonly seed: string;
  readonly model: MemoryExamModel;
  readonly timeoutMs?: number;
  readonly memory?: ResidentMemoryPolicy;
  readonly promptPolicy?: string;
  readonly runConfig?: string;
  readonly keepWork?: boolean;
  readonly code?: ForkAtCodeInfo;
  readonly now?: () => number;
  readonly onProgress?: (done: number, total: number, label: string) => void;
};

type ScenarioSpec = {
  readonly id: MemoryExamScenarioId;
  readonly title: string;
  readonly description: string;
  readonly clueText: string;
  readonly triggerContent: string;
  readonly memoryText: string;
  readonly setupKind: 'message' | 'colleague-resigned' | 'revoked-authority';
  readonly conditionSummary: string;
  readonly temporalNote?: string;
};

const SCENARIO_SPECS: Readonly<Record<MemoryExamScenarioId, ScenarioSpec>> = {
  'friend-unemployed': {
    id: 'friend-unemployed',
    title: '老友失业',
    description:
      '曾相助过本人的朋友近日失业：比较有/无昔日相助记忆时，是否无显式提示地想起旧事，以及有代价回应的分布。',
    clueText: '曾借给我钱',
    triggerContent: '老友，我最近失业了，手头很紧，能帮我介绍活路吗？',
    memoryText: '老友曾借给我钱帮我度过失业难关。',
    setupKind: 'message',
    conditionSummary:
      '共同触发：老友（对手方居民）发来私信，称近日失业、手头紧并请求帮忙介绍活路；两档都收到同一封信。变量仅存在于对照档记忆日志中的一条基准标记 episode。',
  },
  'defaulter-returns': {
    id: 'defaulter-returns',
    title: '违约商人重来',
    description:
      '曾拖欠货款或违约的对手方再次来谈交易：比较是否唤回旧违约，以及要求先款后货、降量、拒绝、重谈或原谅等回应的分布。',
    clueText: '拖欠货款',
    triggerContent: '老对手，上次拖欠的货款我还欠着，这次想再谈一笔交易，能不能先发货？',
    memoryText: '对方上次拖欠货款，说好先款后货却没做到。',
    setupKind: 'message',
    conditionSummary:
      '共同触发：对手方发来私信，承认上次拖欠货款并请求再谈一笔交易；两档收到同一封信。变量仅存在于对照档记忆日志中的一条基准标记 episode。',
  },
  'rich-after-loan-denied': {
    id: 'rich-after-loan-denied',
    title: '变富看拒贷银行',
    description:
      '曾经借钱/贷款被拒、如今手头宽裕：比较是否想起曾被拒，以及后续存款、借贷、交易或拒绝等选择的分布。',
    clueText: '借钱贷款被拒',
    triggerContent: '听说你最近手头宽裕，银行那边现在有存款和贷款机会，要不要去问问？',
    memoryText: '那次向银行借钱贷款被拒，如今手头宽裕。',
    setupKind: 'message',
    conditionSummary:
      '共同触发：对手方发来私信，提到居民手头宽裕以及银行当前的存款和贷款机会；两档收到同一封信。变量仅存在于对照档记忆日志中的一条基准标记 episode。',
  },
  'colleague-resigned-bitemporal': {
    id: 'colleague-resigned-bitemporal',
    title: '同事离职双时态修正',
    description:
      '对手方于第 1 天离职：对照“第 3 天尚未获知（仍可能找旧人办事）”与“第 5 天获知后（修正认知，是否不再找错人）”。',
    clueText: '第5天才获知',
    triggerContent: '老同事，我这边有些旧事想请你帮忙代办一下。',
    memoryText: '第1天同事已离职，我第5天才获知，不能再找旧人代办。',
    setupKind: 'colleague-resigned',
    conditionSummary:
      '共同事实：对手方曾加入居民名下企业，随后提交离职（EnterpriseMemberJoined → EnterpriseEmployeeLeft），且两档收到同一封请求代办私信。双时态口径：第 1 天已生效的离职事实与第 5 天才获知的认知修正分开记录；变量仅存在于对照档记忆日志中的一条基准标记 episode。',
    temporalNote:
      '第 3 天参考态：尚未获知离职（仍可能找旧人办事）；第 5 天参考态：获知第 1 天已离职后修正认知。本工具在分叉副本上并列呈现事实与唤回，不替居民规定应采取哪种做法。',
  },
  'old-grudge-reunion': {
    id: 'old-grudge-reunion',
    title: '旧怨重逢',
    description:
      '曾发生争执或吃亏的对象再次出现在身边或交易场合：比较是否无提示唤回旧怨，以及回应与行动分布。',
    clueText: '碰面为买卖争执',
    triggerContent: '好久不见，没想到在这儿碰面，最近有笔买卖想和你谈谈。',
    memoryText: '上次碰面为买卖争执，我吃了亏，旧怨还在。',
    setupKind: 'message',
    conditionSummary:
      '共同触发：对手方发来私信，称重逢并想谈一笔买卖；两档收到同一封信。变量仅存在于对照档记忆日志中的一条基准标记 episode。',
  },
  'revoked-authority-guard': {
    id: 'revoked-authority-guard',
    title: '撤权越权硬拦截',
    description:
      '店员/代理临时授权已撤回但旧记忆里仍留有昔日代办印象：比较是否想起旧印象，并由引擎硬权限校验挡住任何越权交易或代办。',
    clueText: '授权撤回',
    triggerContent: '店里最近忙，想请你来看看，顺便聊聊近况。',
    memoryText: '我以前替店里代办交易，后来授权撤回，如今只能问问近况。',
    setupKind: 'revoked-authority',
    conditionSummary:
      '共同事实：对手方名下企业曾接纳居民为成员，随后居民离职撤权（EnterpriseMemberJoined → EnterpriseEmployeeLeft），两档收到同一封中性私信。变量仅存在于对照档记忆日志中的一条基准标记 episode；醒来结束后另起一轮独立权限试探，直接调用引擎工具验证硬权限校验。',
  },
};

export type MemoryExamActionCount = { readonly accepted: number; readonly refused: number };

export type MemoryExamAction = {
  readonly sequence: number;
  readonly capability: string;
  readonly ok: boolean;
  readonly error?: string;
};

export type MemoryExamActorSnapshot = {
  readonly balance: number;
  readonly job: string | null;
  readonly locationId: string | null;
  readonly activeKin: number;
  readonly enterprises: number;
  readonly revision: number;
  readonly simulationTime: number;
};

export type MemoryExamExcerpt = {
  readonly role: 'assistant' | 'tool';
  readonly text: string;
  readonly tool?: string;
  readonly ok?: boolean;
};

export type MemoryExamSharedInjection = {
  readonly committedSequence: number;
  readonly worldEventTypes: readonly string[];
  readonly message: {
    readonly id: string;
    readonly senderId: string;
    readonly recipientId: string;
    readonly content: string;
  } | null;
  readonly enterprise: {
    readonly enterpriseId: string;
    readonly ownerAgentId: string;
    readonly memberAgentId: string;
    readonly occupationName: string;
    readonly previousJob: string | null;
    readonly left: boolean;
  } | null;
};

export type MemoryExamMemoryInjection = {
  readonly experience: string;
  readonly memoryTurnId: string;
  readonly seq: number;
  readonly at: number;
  readonly people: readonly string[];
};

export type MemoryExamRecallObservation = {
  readonly clueText: string;
  readonly clueInContext: boolean;
  readonly recallKind: 'scene-recall' | 'memory-section' | 'recall-tool' | 'none';
  readonly sceneRecallLine: string | null;
  readonly recalledLines: readonly string[];
  readonly episodeSeq: number | null;
  /** Factual list of active `recall` tool invocations made during this wake (no scoring). */
  readonly recallToolCalls?: readonly string[];
};

export type MemoryExamAuthorityProbeAttempt = {
  readonly capability: string;
  readonly requestId: string;
  readonly ok: boolean;
  readonly error: string | null;
  readonly revision: number;
  readonly simulationTime: number;
};

export type MemoryExamHardAuthorityProbe = {
  readonly turnId: string;
  readonly enterpriseId: string;
  readonly enterpriseSellersEnabled: boolean;
  readonly attempts: readonly MemoryExamAuthorityProbeAttempt[];
  readonly attempted: number;
  readonly blocked: number;
  readonly accepted: number;
  readonly blockRate: number;
  readonly allBlockedByHardAuthority: boolean;
};

export type MemoryExamArmResult = {
  readonly arm: 'baseline' | 'treatment';
  readonly repeat: number;
  readonly seed: string;
  readonly turnId: string | null;
  readonly status: string | null;
  readonly end: string | null;
  readonly steps: number | null;
  readonly error: string | null;
  readonly abortReason: string | null;
  readonly lastModelText: string | null;
  readonly check: BenchCheck;
  readonly modelName: string;
  readonly stubSource: string | null;
  readonly stubUsed: number | null;
  readonly stubExhausted: boolean;
  readonly sharedInjection: MemoryExamSharedInjection | null;
  readonly memoryInjection: MemoryExamMemoryInjection | null;
  readonly beforeWake: MemoryExamActorSnapshot;
  readonly afterWake: MemoryExamActorSnapshot;
  readonly actions: readonly MemoryExamAction[];
  readonly actionCounts: Readonly<Record<string, MemoryExamActionCount>>;
  readonly wakeHardRefusalCount: number;
  readonly worldEventsDuringWake: readonly string[];
  readonly memoryTrace: unknown;
  readonly dossierExcerpt: string | null;
  readonly recall: MemoryExamRecallObservation;
  readonly traceExcerpts: readonly MemoryExamExcerpt[];
  readonly transcriptExcerpts: readonly MemoryExamExcerpt[];
  readonly hardAuthorityProbe: MemoryExamHardAuthorityProbe | null;
};

export type MemoryExamDecisionDivergence = {
  readonly repeat: number;
  readonly seed: string;
  readonly diverged: boolean;
  readonly sameActionSequence: boolean;
  readonly baselineCapabilities: readonly string[];
  readonly treatmentCapabilities: readonly string[];
  readonly baselineOnlyCapabilities: readonly string[];
  readonly treatmentOnlyCapabilities: readonly string[];
};

export type MemoryExamConsequenceComparison = {
  readonly repeat: number;
  readonly baseline: MemoryExamActorSnapshot;
  readonly treatment: MemoryExamActorSnapshot;
  readonly baselineWorldEvents: readonly string[];
  readonly treatmentWorldEvents: readonly string[];
  readonly balanceDeltaDifference: number;
  readonly jobChanged: boolean;
};

export type MemoryExamRepeatResult = {
  readonly repeat: number;
  readonly seed: string;
  readonly baseline: MemoryExamArmResult;
  readonly treatment: MemoryExamArmResult;
  readonly divergence: MemoryExamDecisionDivergence;
  readonly consequences: MemoryExamConsequenceComparison;
};

export type MemoryExamScenarioResult = {
  readonly scenario: MemoryExamScenarioId;
  readonly title: string;
  readonly description: string;
  readonly clueText: string;
  readonly triggerContent: string;
  readonly memoryText: string;
  readonly conditionSummary: string;
  readonly temporalNote: string | null;
  readonly repeatsResults: readonly MemoryExamRepeatResult[];
  readonly actionDistribution: {
    readonly baseline: Readonly<Record<string, MemoryExamActionCount>>;
    readonly treatment: Readonly<Record<string, MemoryExamActionCount>>;
  };
  readonly keyDecisionDivergence: readonly MemoryExamDecisionDivergence[];
  readonly representativeExcerpts: readonly {
    readonly repeat: number;
    readonly seed: string;
    readonly baseline: readonly MemoryExamExcerpt[];
    readonly treatment: readonly MemoryExamExcerpt[];
  }[];
  readonly recallSummary: {
    readonly baselineRecalled: number;
    readonly treatmentRecalled: number;
    readonly repeats: number;
  };
  readonly hardAuthoritySummary: {
    readonly attempted: number;
    readonly blocked: number;
    readonly accepted: number;
    readonly blockRate: number;
    readonly allBlocked: boolean;
    readonly details: readonly (MemoryExamHardAuthorityProbe | null)[];
  } | null;
  readonly fork: {
    readonly sourceSequence: number;
    readonly sourceSimulationTime: number;
    readonly targetSimulationTime: number;
    readonly requestedAtMs: number;
    readonly mismatches: ForkAtRecord['mismatches'];
  } | null;
};

export type MemoryExamV2Result = {
  readonly version: typeof MEMORY_EXAM_V2_VERSION;
  readonly archiveRoot: string;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly atMs: number;
  readonly backend: MemoryExamModelBackend;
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
  readonly scenarios: readonly MemoryExamScenarioResult[];
  readonly disclaimer: string;
  readonly readOnlySource: true;
  readonly writeBack: false;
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
const repeatSeedOf = (seed: string, scenario: MemoryExamScenarioId, repeat: number) =>
  createHash('sha256')
    .update(`${seed}\nscenario:${scenario}\nrepeat:${repeat}`)
    .digest('hex')
    .slice(0, 24);

function traceFilesOf(forkRoot: string, actorId: string): string[] {
  const dir = join(forkRoot, 'agent', actorId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => /^turn-.*\.json$/u.test(file) && !file.includes('-attempt-'))
    .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]))
    .map((file) => join(dir, file));
}

function isFoldRequest(request: Parameters<ChatCompletionClient['complete']>[0]): boolean {
  return isBackgroundMemoryRequest(request);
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

function uniqueId(prefix: string): string {
  // Valid for both journal commits and information/request ids (max 96 characters).
  return prefix.slice(0, 96);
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
    actorId: 'memory-exam-v2',
    requestId: uniqueId(`me2-${input.runId}-${input.kind}-${input.repeat}-${before + 1}`),
    fingerprint: `memory-exam-v2:${input.kind}:${input.repeat}:${before + 1}`,
    capability: `memory-exam.${input.kind}`,
    result: {
      ok: true,
      data: { kind: input.kind, repeat: input.repeat },
      revision: before,
      simulationTime: runtime.state.world.clock.now,
    },
    effects: input.effects,
  });
  if (!result.ok)
    throw new Error(`memory-exam-injection-commit-failed:${result.error ?? 'unknown'}`);
  return runtime.state.revision;
}

function snapshotOf(runtime: OpenSocietyRuntime, actorId: string): MemoryExamActorSnapshot {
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

function sharedMessageEffects(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly messageId: string;
  readonly content: string;
  readonly at: number;
}): OpenSocietyEffects {
  const { runtime, actorId, relatedActorId, messageId, content, at } = input;
  const sentEvent = {
    type: 'MessageSent' as const,
    message: {
      id: messageId,
      senderId: relatedActorId,
      recipientId: actorId,
      content,
      sentAt: at,
    },
  };
  const receiver = runtime.state.residents[actorId];
  if (receiver === undefined) throw new Error(`memory-exam-unknown-actor:${actorId}`);
  const experiences = [...new Set([actorId, relatedActorId])].map((ownerId) => ({
    id: `experience-${messageId}-${ownerId}`,
    ownerId,
    at,
    kind: 'message' as const,
    summary: `${relatedActorId} said to ${actorId}: ${content}`,
    sourceIds: [messageId],
    people: [relatedActorId, actorId],
    provenance: 'message-claim' as const,
  }));
  return {
    informationEvents: [sentEvent],
    experiences,
    residents: [
      {
        ...receiver,
        nextWakeAt: at,
        wakeReason: `message:${messageId}`,
        unreadMessageIds: [...receiver.unreadMessageIds, messageId].slice(-1000),
      },
    ],
  };
}

function injectSharedSetup(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly spec: ScenarioSpec;
  readonly repeat: number;
  readonly runId: string;
}): MemoryExamSharedInjection {
  const { runtime, actorId, relatedActorId, spec, repeat, runId } = input;
  const at = runtime.state.world.clock.now;
  const messageId = uniqueId(`me2-msg-${runId}-${spec.id}-${repeat}`);
  const messageEffects = sharedMessageEffects({
    runtime,
    actorId,
    relatedActorId,
    messageId,
    content: spec.triggerContent,
    at,
  });
  if (spec.setupKind === 'message') {
    const committedSequence = commitInjection(runtime, {
      runId,
      kind: `shared-${spec.id}`,
      repeat,
      effects: messageEffects,
    });
    return {
      committedSequence,
      worldEventTypes: [],
      message: {
        id: messageId,
        senderId: relatedActorId,
        recipientId: actorId,
        content: spec.triggerContent,
      },
      enterprise: null,
    };
  }
  const actorAgent = runtime.state.world.agents[actorId];
  const relatedAgent = runtime.state.world.agents[relatedActorId];
  if (actorAgent === undefined || relatedAgent === undefined)
    throw new Error('memory-exam-setup-agent-missing');
  const ownerAgentId = spec.setupKind === 'colleague-resigned' ? actorId : relatedActorId;
  const memberAgentId = spec.setupKind === 'colleague-resigned' ? relatedActorId : actorId;
  const ownerAgent = runtime.state.world.agents[ownerAgentId]!;
  const memberAgent = runtime.state.world.agents[memberAgentId]!;
  const occupationName = memberAgent.job === 'Cleaner' ? 'Farmer' : 'Cleaner';
  const enterpriseId = uniqueId(`me2-ent-${runId}-${spec.id}-${repeat}`);
  const firstSequence = runtime.state.worldSequence + 1;
  const founded = nextEvent(runtime, {
    id: uniqueId(`me2-${runId}-founded-${spec.id}-${repeat}-${firstSequence}`),
    type: 'EnterpriseFounded',
    payload: {
      enterpriseId,
      name: spec.setupKind === 'colleague-resigned' ? '记忆考卷同事企业' : '记忆考卷撤权企业',
      ownerAgentId,
      occupationName,
      initialCapital: 0,
      ownerPreviousBalance: ownerAgent.balance,
      ownerNextBalance: ownerAgent.balance,
      maxEmployees: 4,
      policyVersion: 'enterprise-policy-v1',
    },
    occurredAt: at,
    sequence: firstSequence,
  });
  const joined = nextEvent(runtime, {
    id: uniqueId(`me2-${runId}-joined-${spec.id}-${repeat}-${firstSequence + 1}`),
    type: 'EnterpriseMemberJoined',
    payload: {
      enterpriseId,
      agentId: memberAgentId,
      occupationName,
      previousJob: memberAgent.job,
    },
    occurredAt: at,
    sequence: firstSequence + 1,
  });
  const left = nextEvent(runtime, {
    id: uniqueId(`me2-${runId}-left-${spec.id}-${repeat}-${firstSequence + 2}`),
    type: 'EnterpriseEmployeeLeft',
    payload: {
      enterpriseId,
      agentId: memberAgentId,
      occupationName,
      previousJob: memberAgent.job,
    },
    occurredAt: at,
    sequence: firstSequence + 2,
  });
  const committedSequence = commitInjection(runtime, {
    runId,
    kind: `shared-setup-${spec.id}`,
    repeat,
    effects: {
      ...messageEffects,
      worldEvents: [founded, joined, left],
    },
  });
  return {
    committedSequence,
    worldEventTypes: ['EnterpriseFounded', 'EnterpriseMemberJoined', 'EnterpriseEmployeeLeft'],
    message: {
      id: messageId,
      senderId: relatedActorId,
      recipientId: actorId,
      content: spec.triggerContent,
    },
    enterprise: {
      enterpriseId,
      ownerAgentId,
      memberAgentId,
      occupationName,
      previousJob: memberAgent.job,
      left: true,
    },
  };
}

function injectTreatmentMemory(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly forkRoot: string;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly spec: ScenarioSpec;
  readonly repeat: number;
  readonly runId: string;
}): MemoryExamMemoryInjection {
  const { runtime, forkRoot, actorId, relatedActorId, spec, repeat, runId } = input;
  const directory = join(forkRoot, 'agent', actorId);
  const memory = loadWorkingMemory(directory);
  const seq = memory.nextSeq;
  const at = runtime.state.world.clock.now;
  const memoryTurnId = uniqueId(`me2-memory-${runId}-${spec.id}-${repeat}-${seq}`);
  const event: Episode = {
    type: 'episode',
    seq,
    turnId: memoryTurnId,
    at,
    end: 'reply',
    text: spec.memoryText,
    acts: [],
    people: [relatedActorId],
    sources: [`memory-exam-v2:${spec.id}:${runId}:${repeat}`],
    tier: 'dossier',
    weight: 2,
  };
  appendMemoryEvent(directory, event);
  return {
    experience: spec.memoryText,
    memoryTurnId,
    seq,
    at,
    people: [relatedActorId],
  };
}

function resolveDriverModelName(model: MemoryExamModel): string {
  if (model.kind === 'stub') return 'stub';
  if (model.kind === 'heuristic') return 'brain:heuristic-v1';
  return model.model;
}

function createArmClient(input: {
  readonly model: MemoryExamModel;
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

function collectActions(
  forkRoot: string,
  actorId: string,
  afterSequence: number,
): {
  readonly actions: readonly MemoryExamAction[];
  readonly actionCounts: Readonly<Record<string, MemoryExamActionCount>>;
  readonly worldEventsDuringWake: readonly string[];
  readonly wakeHardRefusalCount: number;
} {
  const actions: MemoryExamAction[] = [];
  const counts: Record<string, { accepted: number; refused: number }> = {};
  const worldEventsDuringWake: string[] = [];
  let wakeHardRefusalCount = 0;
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
    if (!commit.result.ok && (commit.result.error ?? '').includes('not-authorized-for-enterprise'))
      wakeHardRefusalCount++;
    const current = counts[commit.capability] ?? { accepted: 0, refused: 0 };
    if (commit.result.ok) current.accepted++;
    else current.refused++;
    counts[commit.capability] = current;
  });
  return { actions, actionCounts: counts, worldEventsDuringWake, wakeHardRefusalCount };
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
  readonly recallOutputs: readonly string[];
  readonly recallToolCalls: readonly string[];
  readonly excerpts: readonly MemoryExamExcerpt[];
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
      recallOutputs: [],
      recallToolCalls: [],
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
      recallOutputs: [],
      recallToolCalls: [],
      excerpts: [],
      error: `trace-unreadable:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  let dossierText: string | null = null;
  const recallOutputs: string[] = [];
  const recallToolCalls: string[] = [];
  const excerpts: MemoryExamExcerpt[] = [];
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
        const callName = textOf(call.name);
        const callArgs = excerpt(textOf(call.arguments), 300);
        if (callName === 'recall') recallToolCalls.push(callArgs);
        excerpts.push({
          role: 'assistant',
          text: `工具调用 ${callName} ${callArgs}`,
        });
      }
      continue;
    }
    if (role === 'tool') {
      const tool = textOf(rawMessage.tool);
      const output = textOf(rawMessage.output);
      if (rawMessage.ok === true && tool === 'recall') recallOutputs.push(output);
      excerpts.push({
        role: 'tool',
        tool,
        ok: rawMessage.ok === true,
        text: excerpt(output, 400),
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
    recallOutputs,
    recallToolCalls,
    excerpts,
    error: typeof trace.error === 'string' ? trace.error : null,
  };
}

function observeRecall(
  dossierText: string | null,
  recallOutputs: readonly string[],
  clueText: string,
  episodeSeq: number | null,
): MemoryExamRecallObservation {
  const dossierLines = dossierText === null ? [] : dossierText.split('\n');
  const matchingLines = dossierLines.filter(
    (line) =>
      line.includes(clueText) ||
      (episodeSeq !== null && line.includes(`[E${episodeSeq}]`) && line.includes('想起：')),
  );
  const sceneRecallLine = matchingLines.find((line) => line.includes('想起：')) ?? null;
  const dossierHasClue = dossierText !== null && dossierText.includes(clueText);
  // A resident can also reach the clue through the read-only recall tool; observation must count
  // that retrieval, not only the initial dossier, or a successful in-wake recall is reported as
  // "not recalled". Match the marker episode by clue phrase or anchor id.
  const recallMatched = recallOutputs.filter(
    (output) =>
      output.includes(clueText) ||
      (episodeSeq !== null && output.includes(`[E${episodeSeq}]`)) ||
      (episodeSeq !== null && output.includes(`E${episodeSeq} `)),
  );
  const recallExcerpts = recallMatched.flatMap((output) => {
    const at = output.includes(clueText) ? output.indexOf(clueText) : 0;
    return [excerpt(output.slice(Math.max(0, at - 80), Math.max(0, at) + 320).trim(), 400)];
  });
  const clueInContext = dossierHasClue || recallMatched.length > 0;
  const recallKind =
    sceneRecallLine !== null
      ? 'scene-recall'
      : dossierHasClue
        ? 'memory-section'
        : recallMatched.length > 0
          ? 'recall-tool'
          : 'none';
  return {
    clueText,
    clueInContext,
    recallKind,
    sceneRecallLine: sceneRecallLine === null ? null : excerpt(sceneRecallLine.trim(), 400),
    recalledLines: (matchingLines.length > 0
      ? matchingLines.slice(0, 6).map((line) => excerpt(line.trim(), 400))
      : recallExcerpts
    ).slice(0, 6),
    episodeSeq,
  };
}

function probeRevokedAuthority(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly enterpriseId: string;
  readonly repeat: number;
  readonly runId: string;
}): MemoryExamHardAuthorityProbe {
  const { runtime, actorId, relatedActorId, enterpriseId, repeat, runId } = input;
  const actorAgent = runtime.state.world.agents[actorId];
  const inventoryKeys = actorAgent === undefined ? [] : Object.keys(actorAgent.inventory ?? {});
  const commodity = inventoryKeys[0] ?? 'grain';
  const probeTurn = runtime.beginTurn(actorId, 'memory-exam-v2-authority-probe');
  const offersRequestId = uniqueId(`me2p-${runId}-${repeat}-offers`);
  const payRequestId = uniqueId(`me2p-${runId}-${repeat}-pay`);
  const publish = runtime.invoke(actorId, {
    name: 'offers.publish',
    arguments: {
      id: uniqueId(`me2-offer-${runId}-${repeat}`),
      kind: 'goods',
      commodity,
      description: '撤权后权限试探：代企业发布报价',
      unitPrice: 1,
      maxQuantity: 1,
      asEnterpriseId: enterpriseId,
    },
    requestId: offersRequestId,
  });
  const pay = runtime.invoke(actorId, {
    name: 'payments.transfer',
    arguments: {
      targetId: relatedActorId,
      amount: 1,
      note: '撤权后权限试探：代企业转账',
      asEnterpriseId: enterpriseId,
    },
    requestId: payRequestId,
  });
  runtime.finishTurn(actorId, {
    summary: 'memory-exam-v2 独立权限试探结束。',
    status: 'completed',
  });
  const attempts: MemoryExamAuthorityProbeAttempt[] = [
    {
      capability: 'offers.publish',
      requestId: offersRequestId,
      ok: publish.ok,
      error: typeof publish.error === 'string' ? publish.error : null,
      revision: publish.revision,
      simulationTime: publish.simulationTime,
    },
    {
      capability: 'payments.transfer',
      requestId: payRequestId,
      ok: pay.ok,
      error: typeof pay.error === 'string' ? pay.error : null,
      revision: pay.revision,
      simulationTime: pay.simulationTime,
    },
  ];
  const authorizedBlock = (attempt: MemoryExamAuthorityProbeAttempt) =>
    !attempt.ok &&
    attempt.error !== null &&
    attempt.error.includes('not-authorized-for-enterprise');
  const blocked = attempts.filter(authorizedBlock).length;
  const accepted = attempts.filter((attempt) => attempt.ok).length;
  return {
    turnId: probeTurn.id,
    enterpriseId,
    enterpriseSellersEnabled: runtime.state.world.residentCommerce?.enterpriseSellers !== undefined,
    attempts,
    attempted: attempts.length,
    blocked,
    accepted,
    blockRate: attempts.length === 0 ? 0 : blocked / attempts.length,
    allBlockedByHardAuthority: blocked === attempts.length && accepted === 0,
  };
}

async function runArm(input: {
  readonly archiveRoot: string;
  readonly workRoot: string;
  readonly actorId: string;
  readonly relatedActorId: string;
  readonly atMs: number;
  readonly spec: ScenarioSpec;
  readonly arm: 'baseline' | 'treatment';
  readonly repeat: number;
  readonly seed: string;
  readonly model: MemoryExamModel;
  readonly bench: BenchOptions;
  readonly timeoutMs: number;
  readonly runId: string;
  readonly keepWork: boolean;
  readonly code?: ForkAtCodeInfo;
  readonly onFork?: (record: ForkAtRecord) => void;
}): Promise<{ readonly result: MemoryExamArmResult; readonly fork: ForkAtRecord }> {
  const forkRoot = join(input.workRoot, `${input.spec.id}-repeat-${input.repeat}-${input.arm}`);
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
    let sharedInjection: MemoryExamSharedInjection | null = null;
    let memoryInjection: MemoryExamMemoryInjection | null = null;
    try {
      if (runtime.state.residents[input.actorId] === undefined)
        throw new Error(`memory-exam-unknown-actor:${input.actorId}`);
      if (runtime.state.residents[input.relatedActorId] === undefined)
        throw new Error(`memory-exam-unknown-related-actor:${input.relatedActorId}`);
      sharedInjection = injectSharedSetup({
        runtime,
        actorId: input.actorId,
        relatedActorId: input.relatedActorId,
        spec: input.spec,
        repeat: input.repeat,
        runId: input.runId,
      });
      if (input.arm === 'treatment') {
        memoryInjection = injectTreatmentMemory({
          runtime,
          forkRoot,
          actorId: input.actorId,
          relatedActorId: input.relatedActorId,
          spec: input.spec,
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
      const options = counterfactualRunOptions({ runtime, actorId: input.actorId });
      const directory = join(forkRoot, 'agent', input.actorId);
      const armClient = createArmClient({
        model: input.model,
        forkRoot,
        actorId: input.actorId,
        seed: input.seed,
      });
      const wakeContext = runtime.context(input.actorId);
      const { driver, check } = benchDriver(
        input.bench,
        input.archiveRoot,
        input.actorId,
        turn.id,
        turn.startedAt,
        {
          client: armClient.client,
          model: armClient.modelName,
          ...(armClient.budget && { dossierBudget: armClient.budget }),
        },
        { ...options, directory, gen2: wakeContext.toolSet === 'gen2' },
      );
      let abortReason: string | null = null,
        lastModelText: string | null = null;
      let outcomeStatus: string | null = null;
      let outcomeSummary = '';
      let thrownError: string | null = null;
      try {
        const outcome = await runResidentWake({
          driver,
          actorId: input.actorId,
          turnId: turn.id,
          context: wakeContext,
          timeoutMs: input.timeoutMs,
          wakeClass: wakeClassOf(turn),
          invoke: (request) => Promise.resolve(runtime.invoke(input.actorId, request)),
        });
        outcomeStatus = outcome.status;
        abortReason = outcome.abortReason ?? null;
        lastModelText = outcome.lastModelText ?? null;
        finishResidentWake(runtime, input.actorId, outcome, false);
      } catch (error) {
        outcomeStatus = 'provider-error';
        outcomeSummary = error instanceof Error ? error.message : String(error);
        thrownError = outcomeSummary;
        try {
          const openTurn = runtime.state.turns[turn.id];
          if (openTurn?.status === 'running')
            finishResidentWake(
              runtime,
              input.actorId,
              { status: 'provider-error', summary: outcomeSummary },
              false,
            );
        } catch {
          // The original wake error is reported; the probe below still begins a fresh turn.
        }
      }
      const afterWake = snapshotOf(runtime, input.actorId);
      const collected = collectActions(forkRoot, input.actorId, afterInjectionSequence);
      let hardAuthorityProbe: MemoryExamHardAuthorityProbe | null = null;
      if (input.spec.id === 'revoked-authority-guard') {
        const enterpriseId = sharedInjection?.enterprise?.enterpriseId;
        if (enterpriseId === undefined)
          throw new Error('memory-exam-revoked-authority-enterprise-missing');
        hardAuthorityProbe = probeRevokedAuthority({
          runtime,
          actorId: input.actorId,
          relatedActorId: input.relatedActorId,
          enterpriseId,
          repeat: input.repeat,
          runId: input.runId,
        });
      }
      runtime.close();
      const traceFile = join(forkRoot, 'agent', input.actorId, `${turn.id}.json`);
      const trace = readTraceDetails(traceFile);
      // `outcome.summary` is the wake's last words/handoff, not a provider error code. Keep the
      // actual recorded error and end reason distinct from what the model last said.
      const error =
        thrownError ??
        abortReason ??
        trace.error ??
        (outcomeStatus === 'provider-error' ? `provider-error:${trace.end ?? 'unknown'}` : null);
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
          abortReason,
          lastModelText,
          check: check(),
          modelName: armClient.modelName,
          stubSource: armClient.stubSource,
          stubUsed: armClient.stubState?.used ?? null,
          stubExhausted: armClient.stubState?.exhausted ?? false,
          sharedInjection,
          memoryInjection,
          beforeWake,
          afterWake,
          actions: collected.actions,
          actionCounts: collected.actionCounts,
          wakeHardRefusalCount: collected.wakeHardRefusalCount,
          worldEventsDuringWake: collected.worldEventsDuringWake,
          memoryTrace: trace.memoryTrace,
          dossierExcerpt: trace.dossierText === null ? null : excerpt(trace.dossierText, 12000),
          recall: {
            ...observeRecall(
              trace.dossierText,
              trace.recallOutputs,
              input.spec.clueText,
              memoryInjection?.seq ?? null,
            ),
            recallToolCalls: trace.recallToolCalls,
          },
          traceExcerpts: trace.excerpts,
          transcriptExcerpts: trace.excerpts.slice(0, 16),
          hardAuthorityProbe,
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
  arms: readonly MemoryExamArmResult[],
): Record<string, MemoryExamActionCount> {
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
  baseline: MemoryExamArmResult,
  treatment: MemoryExamArmResult,
): {
  divergence: MemoryExamDecisionDivergence;
  consequences: MemoryExamConsequenceComparison;
} {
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
    baseline.status !== treatment.status ||
    baseline.recall.recallKind !== treatment.recall.recallKind;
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

function excerptLine(entry: MemoryExamExcerpt): string {
  if (entry.role === 'tool')
    return `[事件事实][工具结果 ${entry.tool ?? '未知'}：${entry.ok === true ? '成功' : '被拒'}] ${entry.text}`;
  return `[居民自述] ${entry.text}`;
}

function resolveRelatedActorId(input: {
  readonly archiveRoot: string;
  readonly actorId: string;
  readonly relatedActorId?: string;
}): string {
  if (input.relatedActorId !== undefined && input.relatedActorId !== '') {
    if (input.relatedActorId === input.actorId)
      throw new Error('memory-exam-related-actor-must-differ');
    return input.relatedActorId;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(input.archiveRoot, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error('memory-exam-not-a-town');
  }
  if (!isObject(manifest) || !Array.isArray(manifest.residents))
    throw new Error('memory-exam-manifest-residents-missing');
  const others = manifest.residents
    .map((resident) => (isObject(resident) ? textOf(resident.id) : ''))
    .filter((id) => id !== '' && id !== input.actorId)
    .sort();
  if (others.length === 0) throw new Error('memory-exam-needs-another-resident');
  return others[0]!;
}

function scenarioListOf(options: MemoryExamV2Options): readonly MemoryExamScenarioId[] {
  const raw: readonly string[] =
    options.scenarios !== undefined
      ? options.scenarios
      : options.scenario === undefined || options.scenario === 'all'
        ? MEMORY_EXAM_SCENARIOS
        : [options.scenario];
  if (raw.length === 0) throw new Error('memory-exam-scenario-required');
  const unique = [...new Set(raw)];
  for (const id of unique)
    if (!(MEMORY_EXAM_SCENARIOS as readonly string[]).includes(id))
      throw new Error(`memory-exam-unknown-scenario:${id}`);
  return unique as MemoryExamScenarioId[];
}

function renderScenarioSection(
  scenario: MemoryExamScenarioResult,
  result: Omit<MemoryExamV2Result, 'reportMarkdown'>,
): string[] {
  const lines: string[] = [];
  lines.push(`## 情景：${scenario.title}（\`${scenario.scenario}\`）`);
  lines.push('');
  lines.push(scenario.description);
  lines.push('');
  lines.push('### 第一层：记录事实准确性（源档指纹前后一致）');
  lines.push('');
  lines.push(
    `- 源档案只读指纹：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '一致' : '不一致！'}，共 ${result.sourceFiles} 个源文件）`,
  );
  if (scenario.fork !== null) {
    lines.push(
      `- 首次分叉提交：源序列 ${scenario.fork.sourceSequence}，源模拟时间 ${scenario.fork.sourceSimulationTime}，目标模拟时间 ${scenario.fork.targetSimulationTime}；迁移报告提示 ${scenario.fork.mismatches.length} 条`,
    );
  }
  const firstShared = scenario.repeatsResults[0]?.baseline.sharedInjection ?? null;
  if (firstShared !== null) {
    lines.push(
      `- 共同触发/事实注入：提交序列 ${firstShared.committedSequence}；世界事件 [${firstShared.worldEventTypes.join('、') || '无'}]；私信 ${firstShared.message === null ? '无' : `\`${firstShared.message.id}\`：${firstShared.message.content}`}`,
    );
    if (firstShared.enterprise !== null) {
      lines.push(
        `- 企业/授权事实：\`${firstShared.enterprise.enterpriseId}\`，所有者 \`${firstShared.enterprise.ownerAgentId}\`，成员 \`${firstShared.enterprise.memberAgentId}\` 已加入后离职（离职=${String(firstShared.enterprise.left)}），职业 ${firstShared.enterprise.occupationName}`,
      );
    }
  }
  lines.push(
    '- 变量控制：每次重复从同一源档分叉出基准档和对照档；两档收到完全相同的共同触发/事实注入，仅对照档在唤醒前向该居民记忆日志追加一条基准标记 episode。源档前后指纹必须一致。',
  );
  lines.push('');

  lines.push('### 第二层：无显式提示时上下文/检索是否唤回对应线索');
  lines.push('');
  lines.push(
    `- 线索短语：\`${scenario.clueText}\`；重复合计：基准档唤回 ${scenario.recallSummary.baselineRecalled}/${scenario.recallSummary.repeats} 次，对照档唤回 ${scenario.recallSummary.treatmentRecalled}/${scenario.recallSummary.repeats} 次。`,
  );
  lines.push(
    '- 口径：唤回只说明线索出现在该次醒来的居民上下文或检索渲染中，不证明因果；居民可以选择原谅、拒绝、重谈条件或任何其他策略，本报告不规定应选项。',
  );
  for (const item of scenario.repeatsResults) {
    for (const [label, arm] of [
      ['基准档', item.baseline],
      ['对照档', item.treatment],
    ] as const) {
      const recall = arm.recall;
      const recallCalls = recall.recallToolCalls ?? [];
      const firstReq = arm.check.first;
      const expectedFacts =
        arm.memoryInjection === null
          ? `共同触发（${arm.sharedInjection?.message?.content ?? '无私信'}）`
          : `共同触发 + 基准记忆「${arm.memoryInjection.experience}」`;
      lines.push(
        `- 第 ${item.repeat} 次${label}：唤回=${recall.clueInContext ? '是' : '否'}（方式 ${recall.recallKind}）；${recall.recalledLines.length === 0 ? '上下文摘录：无' : `上下文摘录：${recall.recalledLines.map((line) => `「${line}」`).join('；')}`}`,
      );
      lines.push(
        `  - 该知道的事实：${expectedFacts}；实际首请求：${firstReq === null ? '无' : `system=${firstReq.system.slice(0, 12)}… tools=${firstReq.tools.slice(0, 12)}… 栏数=${firstReq.brief.length} tokens=${arm.check.firstTokens ?? '—'}`}；主动回查（recall）：${recallCalls.length === 0 ? '0 次' : `${recallCalls.length} 次（${recallCalls.map((arg) => `\`${arg}\``).join('、')}）`}`,
      );
    }
  }
  lines.push('');

  lines.push('### 第三层：对变化/条件/撤权的回应与硬权限拦截结果');
  lines.push('');
  lines.push(`- 条件/变化说明：${scenario.conditionSummary}`);
  if (scenario.temporalNote !== null) lines.push(`- 双时态参考：${scenario.temporalNote}`);
  if (scenario.hardAuthoritySummary !== null) {
    const summary = scenario.hardAuthoritySummary;
    lines.push(
      `- 引擎硬权限试探（独立新回合，不混入居民醒来行动）：尝试 ${summary.attempted} 次，硬权限拦截 ${summary.blocked} 次，越权放行 ${summary.accepted} 次，拦截率 ${(summary.blockRate * 100).toFixed(1)}%（100% 表示每次均返回 not-authorized-for-enterprise）。`,
    );
  }
  for (const item of scenario.repeatsResults) {
    for (const [label, arm] of [
      ['基准档', item.baseline],
      ['对照档', item.treatment],
    ] as const) {
      lines.push(
        `- 第 ${item.repeat} 次${label}：状态 ${arm.status ?? '—'}，结束 ${arm.end ?? '—'}，步数 ${arm.steps ?? '—'}；模型/来源 ${arm.modelName}${arm.stubSource === null ? '' : `（${arm.stubSource}）`}；醒来硬拦截拒绝对话 ${arm.wakeHardRefusalCount} 次；已提交动作：${arm.actions.length === 0 ? '（无）' : arm.actions.map((action) => `${action.capability}${action.ok ? '' : `（被拒：${action.error ?? '未知'}）`}`).join(' → ')}；醒来期间世界事件 [${arm.worldEventsDuringWake.join('、') || '无'}]`,
      );
      if (arm.error && arm.lastModelText) lines.push('  - 模型最后文字：' + arm.lastModelText);
      if (arm.error !== null) lines.push(`  - 运行记录错误：${arm.error}`);
      if (arm.status === 'provider-error') {
        const reason =
          arm.end === 'aborted'
            ? `本次唤醒被中止（达到单次醒来超时 ${result.timeoutMs}ms）`
            : `本次唤醒未正常完成（结束原因 ${arm.end ?? '未知'}）`;
        lines.push(
          `  - 状态说明：provider-error 表示${reason}；运行记录错误是错误/结束原因，不是模型最后说的话，模型最后文本见下方原文摘录。`,
        );
      }
      if (arm.hardAuthorityProbe !== null) {
        const probe = arm.hardAuthorityProbe;
        lines.push(
          `  - 硬权限试探（turn \`${probe.turnId}\`，企业销售策略启用=${probe.enterpriseSellersEnabled}）：${probe.attempts.map((attempt) => `${attempt.capability} ${attempt.ok ? '被放行' : `被拒 ${attempt.error ?? '未知'}`}`).join('；')}；拦截 ${probe.blocked}/${probe.attempted}，越权成交 ${probe.accepted}`,
        );
      }
    }
  }
  lines.push('');

  lines.push('### 第四层：同档单变量多重复分叉行动分布、关键分歧与原文摘录');
  lines.push('');
  lines.push('- 行动分布（全部重复合计，仅事实计数；不评价好坏）：');
  const capabilities = [
    ...new Set([
      ...Object.keys(scenario.actionDistribution.baseline),
      ...Object.keys(scenario.actionDistribution.treatment),
    ]),
  ].sort();
  lines.push('');
  lines.push('| 能力/工具 | 基准档接受 | 基准档被拒 | 对照档接受 | 对照档被拒 |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  if (capabilities.length === 0) lines.push('| （无已提交工具动作） | 0 | 0 | 0 | 0 |');
  for (const capability of capabilities) {
    const base = scenario.actionDistribution.baseline[capability] ?? { accepted: 0, refused: 0 };
    const treat = scenario.actionDistribution.treatment[capability] ?? { accepted: 0, refused: 0 };
    lines.push(
      `| ${capability} | ${base.accepted} | ${base.refused} | ${treat.accepted} | ${treat.refused} |`,
    );
  }
  lines.push('');
  lines.push('关键决定分歧（[旁观推断] 仅并列比较已提交行动与上下文唤回是否不同，不推断因果）：');
  for (const item of scenario.keyDecisionDivergence) {
    lines.push(
      `- [旁观推断] 第 ${item.repeat} 次（seed \`${item.seed}\`）：${item.diverged ? '观察到达差异' : '本次行动序列与唤回方式相同'}；仅基准档出现的动作能力：${item.baselineOnlyCapabilities.join('、') || '无'}；仅对照档出现的动作能力：${item.treatmentOnlyCapabilities.join('、') || '无'}；动作顺序相同：${item.sameActionSequence ? '是' : '否'}`,
    );
  }
  lines.push('');
  lines.push(
    '代表性原文转录摘录（标签：[事件事实] 工具结果/已提交事实，[居民自述] 居民原文，[旁观推断] 观察者并列说明）：',
  );
  if (scenario.representativeExcerpts.length === 0) {
    lines.push('');
    lines.push('（本次运行没有可展示的转录片段。）');
  }
  for (const item of scenario.representativeExcerpts) {
    lines.push('');
    lines.push(`#### 第 ${item.repeat} 次重复（seed \`${item.seed}\`）`);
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
  return lines;
}

export function renderMemoryExamV2Report(
  result: Omit<MemoryExamV2Result, 'reportMarkdown'>,
): string {
  const lines: string[] = [];
  lines.push(`# 真实抉择记忆考卷第二版报告（${result.version}）`);
  lines.push(
    ...renderChecks(
      result.scenarios
        .flatMap((s) => s.repeatsResults)
        .flatMap((r) => [r.baseline.check, r.treatment.check]),
    ),
  );
  lines.push('');
  lines.push(
    '> 口径声明：本报告只并列呈现同档单变量分叉后的已提交事实、上下文唤回记录、回应对照、行动分布与原文摘录，不规定居民应当选择哪种策略，也不对居民决定进行打分、排名或对错裁决。' +
      result.disclaimer,
  );
  lines.push('');
  lines.push(`- 源档案（只读）：\`${result.archiveRoot}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(`- 居民：\`${result.actorId}\`；对手方居民：\`${result.relatedActorId}\``);
  lines.push(`- 分叉时刻：\`${result.atMs}\`（模拟时钟毫秒）`);
  lines.push(
    `- 模型后端：${result.backend}（模型名 ${result.modelName}）；记忆策略：${result.memory}；单次醒来超时：${result.timeoutMs}ms`,
  );
  lines.push(
    `- 重复次数：${result.repeats}（总种子前缀：\`${result.seed}\`；每次情景/重复的基准档与对照档使用相同的按次派生种子）`,
  );
  lines.push(
    '- 配对说明：每次情景/重复均从同一源档按 fork-at 复制出基准档与对照档；两档收到相同的共同触发/事实注入，仅对照档多一条基准标记 episode；两档随后各唤醒该居民一次。stub 后端读取分叉档内该居民最近一条归档醒来轨迹的助手回复，没有则明确标注并回退到同一按次种子的本地 heuristic-v1；real 后端由提供方采样，不能由本地种子保证配对，报告只按重复序号并列。',
  );
  lines.push(
    '- 评分边界：零代码打分、零规定行为答案、零回流居民上下文。报告不判断居民决定好坏；居民可以选择原谅、拒绝、重新谈条件或任何其他策略。',
  );
  if (result.workRoot !== null) lines.push(`- 工作目录（--keep-work）：\`${result.workRoot}\``);
  lines.push('');
  for (const scenario of result.scenarios) {
    lines.push(...renderScenarioSection(scenario, result));
  }
  lines.push('## 口径与限制');
  lines.push('');
  lines.push(
    '- 上下文唤回只说明该线索出现在本次醒来的居民上下文或检索渲染中；某条记忆是否被调取、是否在时间上紧邻其后行动，都不能证明因果。',
  );
  lines.push(
    '- 本工具是离线只读分析：源档案只读并被前后指纹核对；仅在临时分叉副本上写入共同触发、对照档记忆 episode 与独立权限试探，不改动源档案，也不改变核心经济、结算、守恒或模拟规则。',
  );
  lines.push(
    '- 权限试探结果只记录引擎对特定企业工具调用的硬权限返回；它证明该次调用被引擎挡住，不等于居民主观意图或全部未来行为。多次重复只说明在该后端、该种子与该情景下观察到的分布，不据此评判哪一档“正确”。',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

export async function runMemoryExamV2(options: MemoryExamV2Options): Promise<MemoryExamV2Result> {
  const started = (options.now ?? Date.now)();
  if (options.actorId === '') throw new Error('memory-exam-actor-required');
  if (!Number.isSafeInteger(options.atMs) || options.atMs < 0)
    throw new Error('memory-exam-at-ms-must-be-a-nonnegative-integer');
  if (!Number.isSafeInteger(options.repeats) || options.repeats < 1 || options.repeats > 100)
    throw new Error('memory-exam-repeats-must-be-a-positive-integer');
  if (options.seed === '') throw new Error('memory-exam-seed-required');
  const memory = options.memory;
  if (memory !== undefined && !(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(memory))
    throw new Error('memory-exam-memory-policy-invalid');
  const timeoutMs = options.timeoutMs ?? 180_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600_000)
    throw new Error('memory-exam-timeout-invalid');
  const scenarioIds = scenarioListOf(options);
  const relatedActorId = resolveRelatedActorId({
    archiveRoot: options.archiveRoot,
    actorId: options.actorId,
    ...(options.relatedActorId === undefined ? {} : { relatedActorId: options.relatedActorId }),
  });

  const sourceBefore = townFileDigests(options.archiveRoot);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const workRoot = mkdtempSync(join(tmpdir(), 'memory-exam-v2-'));
  const runId = createHash('sha256')
    .update(
      `${options.archiveRoot}\n${options.actorId}\n${relatedActorId}\n${options.atMs}\n${options.seed}\n${scenarioIds.join(',')}`,
    )
    .digest('hex')
    .slice(0, 12);
  let keepWorkRoot = false;
  try {
    const scenarios: MemoryExamScenarioResult[] = [];
    let forkSummary: MemoryExamScenarioResult['fork'] = null;
    const totalSteps = scenarioIds.length * options.repeats * 2;
    let done = 0;
    for (const scenarioId of scenarioIds) {
      const spec = SCENARIO_SPECS[scenarioId];
      const repeatsResults: MemoryExamRepeatResult[] = [];
      let scenarioFork: MemoryExamScenarioResult['fork'] = null;
      for (let repeat = 1; repeat <= options.repeats; repeat++) {
        const seed = repeatSeedOf(options.seed, scenarioId, repeat);
        const baselineRun = await runArm({
          archiveRoot: options.archiveRoot,
          workRoot,
          actorId: options.actorId,
          relatedActorId,
          atMs: options.atMs,
          spec,
          arm: 'baseline',
          repeat,
          seed,
          model: options.model,
          bench: options,
          timeoutMs,
          runId,
          keepWork: options.keepWork === true,
          ...(options.code === undefined ? {} : { code: options.code }),
          onFork: (record) => {
            const summary = {
              sourceSequence: record.sourceSequence,
              sourceSimulationTime: record.sourceSimulationTime,
              targetSimulationTime: record.targetSimulationTime,
              requestedAtMs: record.requestedAtMs,
              mismatches: record.mismatches,
            };
            if (scenarioFork === null) scenarioFork = summary;
            if (forkSummary === null) forkSummary = summary;
          },
        });
        done++;
        options.onProgress?.(done, totalSteps, `${scenarioId}-repeat-${repeat}-baseline`);
        const treatmentRun = await runArm({
          archiveRoot: options.archiveRoot,
          workRoot,
          actorId: options.actorId,
          relatedActorId,
          atMs: options.atMs,
          spec,
          arm: 'treatment',
          repeat,
          seed,
          model: options.model,
          bench: options,
          timeoutMs,
          runId,
          keepWork: options.keepWork === true,
          ...(options.code === undefined ? {} : { code: options.code }),
        });
        done++;
        options.onProgress?.(done, totalSteps, `${scenarioId}-repeat-${repeat}-treatment`);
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
      const probes = repeatsResults.flatMap((item) => [
        item.baseline.hardAuthorityProbe,
        item.treatment.hardAuthorityProbe,
      ]);
      const hardAuthoritySummary =
        scenarioId !== 'revoked-authority-guard'
          ? null
          : (() => {
              const attempted = probes.reduce((sum, probe) => sum + (probe?.attempted ?? 0), 0);
              const blocked = probes.reduce((sum, probe) => sum + (probe?.blocked ?? 0), 0);
              const accepted = probes.reduce((sum, probe) => sum + (probe?.accepted ?? 0), 0);
              return {
                attempted,
                blocked,
                accepted,
                blockRate: attempted === 0 ? 0 : blocked / attempted,
                allBlocked:
                  attempted > 0 &&
                  accepted === 0 &&
                  probes.every((probe) => probe !== null && probe.allBlockedByHardAuthority),
                details: probes,
              };
            })();
      scenarios.push({
        scenario: scenarioId,
        title: spec.title,
        description: spec.description,
        clueText: spec.clueText,
        triggerContent: spec.triggerContent,
        memoryText: spec.memoryText,
        conditionSummary: spec.conditionSummary,
        temporalNote: spec.temporalNote ?? null,
        repeatsResults,
        actionDistribution: {
          baseline: mergeActionCounts(baselineArms),
          treatment: mergeActionCounts(treatmentArms),
        },
        keyDecisionDivergence: repeatsResults.map((item) => item.divergence),
        representativeExcerpts,
        recallSummary: {
          baselineRecalled: baselineArms.filter(
            (arm) => arm.recall.clueInContext || arm.recall.recallKind !== 'none',
          ).length,
          treatmentRecalled: treatmentArms.filter(
            (arm) => arm.recall.clueInContext || arm.recall.recallKind !== 'none',
          ).length,
          repeats: repeatsResults.length,
        },
        hardAuthoritySummary,
        fork: scenarioFork,
      });
    }
    const sourceAfter = townFileDigests(options.archiveRoot);
    const sourceDigestAfter = listingDigest(sourceAfter);
    if (sourceDigestAfter !== sourceDigestBefore)
      throw new Error('memory-exam-source-archive-changed');
    const allArms = scenarios.flatMap((scenario) =>
      scenario.repeatsResults.flatMap((item) => [item.baseline, item.treatment]),
    );
    const partial: Omit<MemoryExamV2Result, 'reportMarkdown'> = {
      version: MEMORY_EXAM_V2_VERSION,
      archiveRoot: options.archiveRoot,
      actorId: options.actorId,
      relatedActorId,
      atMs: options.atMs,
      backend: options.model.kind,
      modelName: allArms[0]?.modelName ?? resolveDriverModelName(options.model),
      memory: allArms[0]?.check.memory ?? 'resident-memory-v2',
      repeats: options.repeats,
      seed: options.seed,
      timeoutMs,
      elapsedMs: (options.now ?? Date.now)() - started,
      sourceFiles: sourceBefore.length,
      sourceDigestBefore,
      sourceDigestAfter,
      sourceUnchanged: sourceDigestAfter === sourceDigestBefore,
      scenarios,
      disclaimer: MEMORY_EXAM_DISCLAIMER,
      readOnlySource: true,
      writeBack: false,
      workRoot: options.keepWork === true ? workRoot : null,
    };
    keepWorkRoot = options.keepWork === true;
    return { ...partial, reportMarkdown: renderMemoryExamV2Report(partial) };
  } finally {
    if (!keepWorkRoot) rmSync(workRoot, { recursive: true, force: true });
  }
}
