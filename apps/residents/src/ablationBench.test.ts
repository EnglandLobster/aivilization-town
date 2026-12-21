import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient } from '@aivilization/llm';
import {
  createOpenSocietyManifest,
  forEachCommittedRecord,
  OpenSocietyRuntime,
} from '@aivilization/worker';
import {
  ABLATION_DISCLAIMER,
  runAblationBench,
  type AblationBenchModel,
  type AblationCondition,
} from './ablationBench';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { isBackgroundMemoryRequest } from './memory/backgroundRequest';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const cleanup: string[] = [];
const rememberWork = (root: string | null) => {
  if (root !== null) cleanup.push(root);
};
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
};

function sourceTown(input: {
  readonly prefix: string;
  readonly count?: number;
  readonly household?: boolean;
  readonly seed?: string;
}) {
  const root = tempDir(input.prefix);
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: input.count ?? 2,
    seed: input.seed ?? input.prefix,
    ...(input.household === true ? { household: true } : {}),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  const actorId = manifest.residents[0]!.id;
  const otherId = manifest.residents[1]!.id;
  const turn = runtime.beginTurn(actorId);
  runtime.finishTurn(actorId, { summary: '准备分叉对照。', status: 'completed' });
  const atMs = runtime.state.world.clock.now;
  const turnId = turn.id;
  runtime.close();
  return { root, manifest, actorId, otherId, atMs, turnId };
}

const noToolClient: ChatCompletionClient = {
  url: 'http://offline.invalid/v1/chat/completions',
  complete: (request) => {
    const fold = isBackgroundMemoryRequest(request);
    return Promise.resolve({
      model: 'offline-test',
      message: {
        role: 'assistant',
        content: fold ? '没有需要整理的新经历。' : '先记录当前情况，暂不行动。',
      },
      finishReason: 'stop' as const,
      usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
      attempts: 1,
    });
  },
};

const offlineModel: AblationBenchModel = {
  kind: 'real',
  client: noToolClient,
  model: 'offline-test',
};

function journalEvents(forkRoot: string): {
  world: string[];
  household: string[];
} {
  const world: string[] = [];
  const household: string[] = [];
  forEachCommittedRecord(forkRoot, (commit) => {
    for (const event of commit.worldEvents ?? []) world.push(event.type);
    for (const event of commit.householdEvents ?? []) household.push(event.type);
  });
  return { world, household };
}

async function runInjection(input: {
  readonly source: ReturnType<typeof sourceTown>;
  readonly condition: AblationCondition;
}) {
  const before = listingDigest(townFileDigests(input.source.root));
  const result = await runAblationBench({
    archiveRoot: input.source.root,
    actorId: input.source.actorId,
    atMs: input.source.atMs,
    condition: input.condition,
    repeats: 1,
    seed: 'injection-pairing',
    model: offlineModel,
    memory: 'memory-continuity-v1',
    timeoutMs: 30_000,
    keepWork: true,
  });
  const after = listingDigest(townFileDigests(input.source.root));
  rememberWork(result.workRoot);
  expect(after).toBe(before);
  expect(result.sourceUnchanged).toBe(true);
  expect(result.sourceDigestBefore).toBe(before);
  expect(result.sourceDigestAfter).toBe(after);
  expect(result.repeatsResults).toHaveLength(1);
  expect(result.reportMarkdown).toContain(ABLATION_DISCLAIMER);
  expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
  const repeat = result.repeatsResults[0]!;
  expect(repeat.baseline.injection).toBeNull();
  expect(repeat.baseline.modelName).toBe('offline-test');
  expect(repeat.treatment.modelName).toBe('offline-test');
  expect(repeat.baseline.status).not.toBeNull();
  expect(repeat.treatment.status).not.toBeNull();
  return { result, repeat, workRoot: result.workRoot! };
}

describe('ablation bench single-variable conditions', () => {
  test('price shock injects only on the treatment fork and leaves the source archive unchanged', async () => {
    const source = sourceTown({ prefix: 'ablation-price-' });
    const { repeat, workRoot } = await runInjection({
      source,
      condition: { kind: 'price', shockRatio: 1.5 },
    });
    const injection = repeat.treatment.injection;
    expect(injection?.kind).toBe('price');
    if (injection?.kind !== 'price') throw new Error('expected price injection');
    expect(injection.after.commodityReserve).not.toBe(injection.before.commodityReserve);
    expect(injection.commodityReserveDelta).toBeCloseTo(
      injection.after.commodityReserve - injection.before.commodityReserve,
      8,
    );
    expect(injection.committedSequence).toBeGreaterThan(repeat.treatment.beforeWake.revision - 1);
    const baselineEvents = journalEvents(join(workRoot, 'repeat-1-baseline'));
    const treatmentEvents = journalEvents(join(workRoot, 'repeat-1-treatment'));
    expect(baselineEvents.world).not.toContain('ExternalMarketRebalanced');
    expect(treatmentEvents.world).toContain('ExternalMarketRebalanced');
  });

  test('memory injection appends one labelled episode to the treatment fork and renders it', async () => {
    const source = sourceTown({ prefix: 'ablation-memory-' });
    const experience = '曾创业失败，投入的资金几乎亏光，此后格外谨慎。';
    const { repeat, workRoot } = await runInjection({
      source,
      condition: { kind: 'memory', experience },
    });
    const injection = repeat.treatment.injection;
    expect(injection?.kind).toBe('memory');
    if (injection?.kind !== 'memory') throw new Error('expected memory injection');
    expect(injection.experience).toBe(experience);
    const baselineMemory = join(
      workRoot,
      'repeat-1-baseline',
      'agent',
      source.actorId,
      'memory.jsonl',
    );
    const treatmentMemory = join(
      workRoot,
      'repeat-1-treatment',
      'agent',
      source.actorId,
      'memory.jsonl',
    );
    // Both wakes append their own episode under memory-continuity-v1; only the treatment fork has
    // the injected benchmark episode before its wake.
    expect(existsSync(baselineMemory)).toBe(true);
    expect(readFileSync(baselineMemory, 'utf8')).not.toContain(experience);
    expect(readFileSync(treatmentMemory, 'utf8')).toContain(experience);
    expect(repeat.baseline.dossierExcerpt ?? '').not.toContain(experience);
  });

  test('kin relationship injection registers the family fact only on the treatment fork', async () => {
    const source = sourceTown({ prefix: 'ablation-kin-', household: true });
    const { repeat, workRoot } = await runInjection({
      source,
      condition: { kind: 'relationship', relation: 'kin', relatedActorId: source.otherId },
    });
    const injection = repeat.treatment.injection;
    expect(injection?.kind).toBe('relationship');
    if (injection?.kind !== 'relationship' || injection.relation !== 'kin')
      throw new Error('expected kin injection');
    expect(repeat.baseline.beforeWake.activeKin).toBe(0);
    expect(repeat.treatment.beforeWake.activeKin).toBeGreaterThanOrEqual(1);
    expect(journalEvents(join(workRoot, 'repeat-1-baseline')).household).not.toContain(
      'HouseholdKinAccepted',
    );
    const treatmentHousehold = journalEvents(join(workRoot, 'repeat-1-treatment')).household;
    expect(treatmentHousehold).toContain('HouseholdProposed');
    expect(treatmentHousehold).toContain('HouseholdKinAccepted');
  });

  test('employment relationship injection hires the actor only on the treatment fork', async () => {
    const source = sourceTown({ prefix: 'ablation-employment-' });
    const { repeat, workRoot } = await runInjection({
      source,
      condition: { kind: 'relationship', relation: 'employment', relatedActorId: source.otherId },
    });
    const injection = repeat.treatment.injection;
    expect(injection?.kind).toBe('relationship');
    if (injection?.kind !== 'relationship' || injection.relation !== 'employment')
      throw new Error('expected employment injection');
    expect(injection.occupationName).not.toBe(injection.actorPreviousJob);
    expect(repeat.baseline.beforeWake.job).toBe(injection.actorPreviousJob);
    expect(repeat.treatment.beforeWake.job).toBe(injection.occupationName);
    expect(journalEvents(join(workRoot, 'repeat-1-baseline')).world).not.toContain(
      'EnterpriseFounded',
    );
    const treatmentWorld = journalEvents(join(workRoot, 'repeat-1-treatment')).world;
    expect(treatmentWorld).toContain('EnterpriseFounded');
    expect(treatmentWorld).toContain('EnterpriseMemberJoined');
  });
});

describe('ablation bench offline runs', () => {
  test('heuristic backend completes a paired run and reports neutral distributions with the disclaimer', async () => {
    const source = sourceTown({ prefix: 'ablation-heuristic-' });
    const before = listingDigest(townFileDigests(source.root));
    const result = await runAblationBench({
      archiveRoot: source.root,
      actorId: source.actorId,
      atMs: source.atMs,
      condition: { kind: 'memory', experience: '昨天听到市场里有人说近期粮价可能变化。' },
      repeats: 1,
      seed: 'heuristic-pair',
      model: { kind: 'heuristic', stepsPerWake: { kind: 'geometric', mean: 1 } },
      memory: 'memory-continuity-v1',
      timeoutMs: 30_000,
    });
    const after = listingDigest(townFileDigests(source.root));
    expect(after).toBe(before);
    expect(result.sourceUnchanged).toBe(true);
    expect(result.backend).toBe('heuristic');
    expect(result.modelName).toBe('brain:heuristic-v1');
    const repeat = result.repeatsResults[0]!;
    expect(repeat.baseline.seed).toBe(repeat.seed);
    expect(repeat.treatment.seed).toBe(repeat.seed);
    expect(repeat.baseline.turnId).not.toBeNull();
    expect(repeat.treatment.turnId).not.toBeNull();
    expect(repeat.baseline.error).toBeNull();
    expect(repeat.treatment.error).toBeNull();
    expect(result.reportMarkdown).toContain('同档单变量对照报告');
    expect(result.reportMarkdown).toContain('行动分布');
    expect(result.reportMarkdown).toContain('代表性转录片段');
    expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
    expect(result.reportMarkdown).not.toContain('该选');
  });

  test('stub backend reuses an archived trace reply on the forked towns', async () => {
    const source = sourceTown({ prefix: 'ablation-stub-' });
    const agentDir = join(source.root, 'agent', source.actorId);
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, `${source.turnId}.json`),
      JSON.stringify({
        turnId: source.turnId,
        actorId: source.actorId,
        status: 'completed',
        end: 'reply',
        model: 'old-stub',
        promptVersion: 'old-prompt',
        requests: [1],
        steps: [{}],
        messages: [
          { role: 'user', content: '【我是谁】\n测试居民。' },
          { role: 'assistant', content: '旧档里的回答：今天先这样。' },
        ],
      }),
    );
    const before = listingDigest(townFileDigests(source.root));
    const result = await runAblationBench({
      archiveRoot: source.root,
      actorId: source.actorId,
      atMs: source.atMs,
      condition: { kind: 'memory', experience: '曾创业失败，此后谨慎。' },
      repeats: 1,
      seed: 'stub-pair',
      model: { kind: 'stub' },
      memory: 'memory-continuity-v1',
      timeoutMs: 30_000,
    });
    const after = listingDigest(townFileDigests(source.root));
    expect(after).toBe(before);
    expect(result.sourceUnchanged).toBe(true);
    expect(result.backend).toBe('stub');
    const repeat = result.repeatsResults[0]!;
    expect(repeat.baseline.modelName).toBe('stub');
    expect(repeat.treatment.modelName).toBe('stub');
    expect(repeat.baseline.stubSource ?? '').toContain('archived-trace:');
    expect(repeat.treatment.stubSource ?? '').toContain('archived-trace:');
    expect(repeat.baseline.stubUsed).toBe(1);
    expect(repeat.treatment.stubUsed).toBe(1);
    expect(repeat.baseline.error).toBeNull();
    expect(repeat.treatment.error).toBeNull();
    expect(repeat.baseline.traceExcerpts.some((entry) => entry.text.includes('旧档里的回答'))).toBe(
      true,
    );
    expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
  });
});
