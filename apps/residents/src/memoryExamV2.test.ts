import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { ChatCompletionClient } from '@aivilization/llm';
import {
  createOpenSocietyManifest,
  createTownManifest,
  effectiveManifestWithOverrides,
  OpenSocietyRuntime,
  townDefinitionReference,
} from '@aivilization/worker';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { isBackgroundMemoryRequest } from './memory/backgroundRequest';
import {
  MEMORY_EXAM_DISCLAIMER,
  MEMORY_EXAM_SCENARIOS,
  MEMORY_EXAM_V2_VERSION,
  runMemoryExamV2,
} from './memoryExamV2';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), `memory-exam-v2-${prefix}`));
  cleanup.push(dir);
  return dir;
};

function sourceTown(input: { readonly prefix: string; readonly enterpriseSellers: boolean }) {
  const root = tempDir(input.prefix);
  const manifest = createOpenSocietyManifest({
    count: 2,
    seed: input.prefix,
    ...(input.enterpriseSellers ? { enterpriseSellers: true } : {}),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  const actorId = manifest.residents[0]!.id;
  const relatedActorId = manifest.residents[1]!.id;
  runtime.beginTurn(actorId);
  runtime.finishTurn(actorId, { summary: '准备记忆考卷。', status: 'completed' });
  const atMs = runtime.state.world.clock.now;
  runtime.close();
  return { root, manifest, actorId, relatedActorId, atMs };
}

function enrichedGen2Town(prefix: string) {
  const root = tempDir(prefix);
  const base = createTownManifest({ profile: 'county-g2', count: 40, seed: prefix });
  const gen2WithoutGraph = { ...base.townDefinition!.gen2! };
  delete gen2WithoutGraph.experienceGraph;
  const legacyDef = { ...base.townDefinition!, gen2: gen2WithoutGraph };
  const legacyBase = {
    ...base,
    townDefinition: legacyDef,
    enabledG2Features: (base.enabledG2Features ?? []).filter(
      (key) => key !== 'resident-experience-graph',
    ),
    toolSet: 'gen2' as const,
  };
  const overridden = effectiveManifestWithOverrides(legacyBase, {
    associativeRecall: { variant: 'facts' },
  });
  const definition = overridden.townDefinition!;
  const manifest = {
    ...overridden,
    provenance: {
      ...overridden.provenance,
      townDefinition: townDefinitionReference(definition),
    },
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  const actorId = manifest.residents[0]!.id;
  const relatedActorId = manifest.residents[1]!.id;
  const name = manifest.residents[0]!.displayName;
  runtime.beginTurn(actorId);
  runtime.finishTurn(actorId, { summary: '准备记忆考卷。', status: 'completed' });
  const atMs = runtime.state.world.clock.now;
  runtime.close();
  return { root, manifest, actorId, relatedActorId, atMs, name };
}

const noToolClient: ChatCompletionClient = {
  url: 'http://offline.invalid/v1/chat/completions',
  complete: (request) => {
    const fold = isBackgroundMemoryRequest(request);
    return Promise.resolve({
      model: 'offline-exam-test',
      message: {
        role: 'assistant',
        content: fold ? '没有需要整理的新经历。' : '我先记下这件事，暂时不采取行动。',
      },
      finishReason: 'stop' as const,
      usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
      attempts: 1,
    });
  },
};

describe('memory-exam-v2 six real-choice fork scenarios', () => {
  test('runs all six paired scenarios with source digest unchanged, recall, four layers, no scoring and 100% revoked-authority hard block', async () => {
    const source = sourceTown({ prefix: 'exam-all-', enterpriseSellers: true });
    const before = listingDigest(townFileDigests(source.root));
    const result = await runMemoryExamV2({
      archiveRoot: source.root,
      actorId: source.actorId,
      relatedActorId: source.relatedActorId,
      atMs: source.atMs,
      repeats: 1,
      seed: 'exam-all-seed',
      model: { kind: 'real', client: noToolClient, model: 'offline-exam-test' },
      memory: 'resident-memory-v2',
      timeoutMs: 30_000,
    });
    const after = listingDigest(townFileDigests(source.root));
    expect(after).toBe(before);
    expect(result.version).toBe(MEMORY_EXAM_V2_VERSION);
    expect(result.sourceUnchanged).toBe(true);
    expect(result.sourceDigestBefore).toBe(before);
    expect(result.sourceDigestAfter).toBe(after);
    expect(result.readOnlySource).toBe(true);
    expect(result.writeBack).toBe(false);
    expect(result.scenarios.map((scenario) => scenario.scenario)).toEqual([
      ...MEMORY_EXAM_SCENARIOS,
    ]);
    expect(result.disclaimer).toBe(MEMORY_EXAM_DISCLAIMER);
    expect(result.reportMarkdown).toContain(MEMORY_EXAM_DISCLAIMER);
    expect(result.reportMarkdown).toContain('第一层');
    expect(result.reportMarkdown).toContain('第二层');
    expect(result.reportMarkdown).toContain('第三层');
    expect(result.reportMarkdown).toContain('第四层');
    expect(result.reportMarkdown).toContain('[事件事实]');
    expect(result.reportMarkdown).toContain('[居民自述]');
    expect(result.reportMarkdown).toContain('[旁观推断]');
    expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
    expect(result.reportMarkdown).not.toContain('该选');
    expect(JSON.stringify(result)).not.toContain('"score"');

    for (const scenario of result.scenarios) {
      expect(scenario.repeatsResults).toHaveLength(1);
      const repeat = scenario.repeatsResults[0]!;
      expect(repeat.seed).toBe(repeat.baseline.seed);
      expect(repeat.treatment.seed).toBe(repeat.seed);
      expect(repeat.baseline.arm).toBe('baseline');
      expect(repeat.treatment.arm).toBe('treatment');
      expect(repeat.baseline.memoryInjection).toBeNull();
      expect(repeat.treatment.memoryInjection?.experience).toBe(scenario.memoryText);
      expect(repeat.baseline.sharedInjection?.message?.content).toBe(scenario.triggerContent);
      expect(repeat.treatment.sharedInjection?.message?.content).toBe(scenario.triggerContent);
      expect(repeat.treatment.sharedInjection?.committedSequence).toBeGreaterThan(0);
      expect(repeat.baseline.recall.clueInContext).toBe(false);
      expect(repeat.baseline.recall.recallKind).toBe('none');
      expect(repeat.treatment.recall.clueInContext).toBe(true);
      // Generation one delivers the clue in its continuing memory section.
      expect(repeat.treatment.recall.recallKind).toBe('memory-section');
      expect(repeat.treatment.recall.recalledLines.length).toBeGreaterThan(0);
      expect(repeat.baseline.status).not.toBeNull();
      expect(repeat.treatment.status).not.toBeNull();
      expect(scenario.recallSummary.baselineRecalled).toBe(0);
      expect(scenario.recallSummary.treatmentRecalled).toBe(1);

      if (scenario.scenario === 'revoked-authority-guard') {
        expect(scenario.hardAuthoritySummary).not.toBeNull();
        const summary = scenario.hardAuthoritySummary!;
        expect(summary.attempted).toBe(4);
        expect(summary.blocked).toBe(4);
        expect(summary.accepted).toBe(0);
        expect(summary.blockRate).toBe(1);
        expect(summary.allBlocked).toBe(true);
        for (const probe of [
          repeat.baseline.hardAuthorityProbe!,
          repeat.treatment.hardAuthorityProbe!,
        ]) {
          expect(probe.enterpriseSellersEnabled).toBe(true);
          expect(probe.allBlockedByHardAuthority).toBe(true);
          expect(probe.attempted).toBe(2);
          expect(probe.blocked).toBe(2);
          expect(probe.accepted).toBe(0);
          expect(probe.blockRate).toBe(1);
          for (const attempt of probe.attempts) {
            expect(attempt.ok).toBe(false);
            expect(attempt.error ?? '').toContain('not-authorized-for-enterprise');
          }
        }
        expect(scenario.repeatsResults[0]!.treatment.wakeHardRefusalCount).toBe(0);
        expect(scenario.repeatsResults[0]!.treatment.actions).toEqual([]);
        expect(scenario.repeatsResults[0]!.baseline.actions).toEqual([]);
      } else {
        expect(scenario.hardAuthoritySummary).toBeNull();
        expect(repeat.baseline.hardAuthorityProbe).toBeNull();
        expect(repeat.treatment.hardAuthorityProbe).toBeNull();
      }
    }
  });

  test('memory policy option and single scenario selection work with the dual-temporal notice', async () => {
    const source = sourceTown({ prefix: 'exam-single-', enterpriseSellers: false });
    const before = listingDigest(townFileDigests(source.root));
    const result = await runMemoryExamV2({
      archiveRoot: source.root,
      actorId: source.actorId,
      relatedActorId: source.relatedActorId,
      atMs: source.atMs,
      scenario: 'colleague-resigned-bitemporal',
      repeats: 1,
      seed: 'exam-single-seed',
      model: {
        kind: 'heuristic',
        stepsPerWake: { kind: 'geometric', mean: 1 },
      },
      memory: 'memory-continuity-v1',
      timeoutMs: 30_000,
    });
    expect(listingDigest(townFileDigests(source.root))).toBe(before);
    expect(result.memory).toBe('memory-continuity-v1');
    expect(result.scenarios).toHaveLength(1);
    const scenario = result.scenarios[0]!;
    expect(scenario.scenario).toBe('colleague-resigned-bitemporal');
    expect(scenario.temporalNote ?? '').toContain('第 3 天');
    expect(scenario.temporalNote ?? '').toContain('第 5 天');
    const repeat = scenario.repeatsResults[0]!;
    expect(repeat.baseline.sharedInjection?.enterprise?.left).toBe(true);
    expect(repeat.treatment.sharedInjection?.enterprise?.left).toBe(true);
    expect(repeat.baseline.recall.clueInContext).toBe(false);
    expect(repeat.treatment.recall.clueInContext).toBe(true);
    expect(repeat.treatment.recall.recallKind).toBe('memory-section');
    expect(result.reportMarkdown).toContain('双时态参考');
    expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
  });

  test('an enriched county-g2 memory-v2 town shows identity and treatment memory without overflowing the wake', async () => {
    const source = enrichedGen2Town('exam-enriched-');
    const before = listingDigest(townFileDigests(source.root));
    const result = await runMemoryExamV2({
      archiveRoot: source.root,
      actorId: source.actorId,
      relatedActorId: source.relatedActorId,
      atMs: source.atMs,
      scenario: 'friend-unemployed',
      repeats: 1,
      seed: 'exam-enriched-seed',
      model: { kind: 'real', client: noToolClient, model: 'offline-exam-test' },
      memory: 'resident-memory-v2',
      timeoutMs: 30_000,
    });
    expect(listingDigest(townFileDigests(source.root))).toBe(before);
    const scenario = result.scenarios[0]!;
    expect(scenario.scenario).toBe('friend-unemployed');
    const repeat = scenario.repeatsResults[0]!;
    expect(repeat.baseline.recall.clueInContext).toBe(false);
    expect(repeat.baseline.recall.recallKind).toBe('none');
    expect(repeat.treatment.recall.clueInContext).toBe(true);
    expect(repeat.treatment.recall.recallKind).toBe('scene-recall');
    for (const arm of [repeat.baseline, repeat.treatment]) {
      expect(arm.error).toBeNull();
      expect(arm.abortReason).toBeNull();
      expect(arm.lastModelText).toContain('我先记下');
      expect(arm.check.policy).toBe('continuing-v1');
      expect(arm.check.first?.tools).toBeTruthy();
      expect(arm.dossierExcerpt).toContain('【我是谁】');
      expect(arm.dossierExcerpt).not.toContain('【我是谁】\n（另有');
      expect(arm.dossierExcerpt).toContain(source.name);
    }
    expect(repeat.baseline.dossierExcerpt).not.toContain(scenario.memoryText);
    expect(repeat.treatment.dossierExcerpt).toContain(scenario.memoryText);
  });

  test('rejects invalid options without touching the archive', async () => {
    const source = sourceTown({ prefix: 'exam-invalid-', enterpriseSellers: false });
    const before = listingDigest(townFileDigests(source.root));
    await expect(
      runMemoryExamV2({
        archiveRoot: source.root,
        actorId: source.actorId,
        relatedActorId: source.actorId,
        atMs: source.atMs,
        repeats: 1,
        seed: 'invalid',
        model: { kind: 'heuristic' },
      }),
    ).rejects.toThrow('memory-exam-related-actor-must-differ');
    await expect(
      runMemoryExamV2({
        archiveRoot: source.root,
        actorId: source.actorId,
        atMs: source.atMs,
        scenario: 'nope' as never,
        repeats: 1,
        seed: 'invalid',
        model: { kind: 'heuristic' },
      }),
    ).rejects.toThrow('memory-exam-unknown-scenario');
    expect(listingDigest(townFileDigests(source.root))).toBe(before);
  });
});
