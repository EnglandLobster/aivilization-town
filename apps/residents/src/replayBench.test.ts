import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { forkTownAt } from './forkAt';
import { CHECKPOINT_HEADINGS } from './memory/workingMemory';
import {
  classifyIdentity,
  loadArchiveWakeSamples,
  renderReplayBenchReport,
  runReplayBench,
  scenarioOf,
  selectReplaySamples,
  type ArchiveWakeSample,
} from './replayBench';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
};

function sample(overrides: Partial<ArchiveWakeSample> & { turnId: string }): ArchiveWakeSample {
  return {
    actorId: 'r1',
    traceFile: '/nowhere',
    day: 1,
    identity: '工人',
    scenario: 'self-wait',
    end: 'waiting',
    steps: 2,
    rejects: 0,
    firstRequestTokens: 100,
    userChars: 100,
    promptVersion: null,
    model: null,
    ...overrides,
  };
}

describe('replay bench sampling', () => {
  test('selection is deterministic, exact and covers identity, day and scenario strata', () => {
    const pool: ArchiveWakeSample[] = [];
    const identities = ['镇长', '法官', '老板', '工人', '老人', '孩子', '外来工', '其他'] as const;
    const scenarios = ['guardrail', 'high-reject', 'self-wait', 'reply', 'other'] as const;
    for (let day = 1; day <= 7; day++) {
      for (const identity of identities) {
        for (const scenario of scenarios) {
          for (let n = 0; n < 3; n++) {
            const turnId = `turn-${day}-${identity}-${scenario}-${n}`;
            pool.push(
              sample({
                turnId,
                day,
                identity,
                scenario,
                end:
                  scenario === 'guardrail'
                    ? 'step-limit'
                    : scenario === 'self-wait'
                      ? 'waiting'
                      : scenario === 'reply'
                        ? 'reply'
                        : 'waiting',
                rejects: scenario === 'high-reject' ? 6 : 1,
              }),
            );
          }
        }
      }
    }
    const first = selectReplaySamples(pool, 300, 'fixed-seed');
    const second = selectReplaySamples([...pool].reverse(), 300, 'fixed-seed');
    expect(first).toHaveLength(300);
    expect(first.map((entry) => entry.turnId)).toEqual(second.map((entry) => entry.turnId));
    expect(new Set(first.map((entry) => entry.day)).size).toBe(7);
    expect(new Set(first.map((entry) => entry.identity)).size).toBe(8);
    expect(new Set(first.map((entry) => entry.scenario)).size).toBe(5);
    expect(new Set(first.map((entry) => entry.turnId)).size).toBe(300);
  });

  test('scenario and identity helpers keep the stated categories', () => {
    expect(scenarioOf('step-limit', 10)).toBe('guardrail');
    expect(scenarioOf('waiting', 5)).toBe('high-reject');
    expect(scenarioOf('waiting', 0)).toBe('self-wait');
    expect(scenarioOf('reply', 0)).toBe('reply');
    const roles = { mayor: new Set(['mayor']), judge: new Set(['judge']), boss: new Set(['boss']) };
    expect(classifyIdentity({ actorId: 'mayor', firstLine: '', fullText: '', roles })).toBe('镇长');
    expect(
      classifyIdentity({
        actorId: 'county-g2-migrants-0001',
        firstLine: '',
        fullText: '你是开镇后迁入这个镇的',
        roles,
      }),
    ).toBe('外来工');
    expect(
      classifyIdentity({
        actorId: 'r010',
        firstLine: '你叫某，今年 9 岁（儿童）。',
        fullText: '你叫某，今年 9 岁（儿童）。',
        roles,
      }),
    ).toBe('孩子');
  });
});

describe('archive replay and fork-at', () => {
  test('replay-bench replays a recorded wake on a fork and compares old vs current', async () => {
    const root = tempDir('replay-bench-archive-');
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 1,
    });
    const actorId = manifest.residents[0]!.id;
    const runtime = new OpenSocietyRuntime(root, manifest);
    const turn = runtime.beginTurn(actorId);
    runtime.close();
    const agentDir = join(root, 'agent', actorId);
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, `${turn.id}.json`),
      JSON.stringify({
        turnId: turn.id,
        end: 'reply',
        model: 'old-stub',
        promptVersion: 'old-prompt',
        requests: [100],
        steps: [{}],
        messages: [
          { role: 'user', content: '【我是谁】\n你叫测试居民。今天是第 1 天。' },
          { role: 'assistant', content: '今天就先这样。' },
        ],
      }),
    );
    expect(loadArchiveWakeSamples(root)).toHaveLength(1);
    const result = await runReplayBench({
      archiveRoot: root,
      samples: 1,
      seed: 'seed-1',
      model: { kind: 'stub' },
    });
    expect(result.selectedSamples).toBe(1);
    expect(result.comparedSamples).toBe(1);
    expect(result.modelBackend).toBe('stub');
    const { reportMarkdown: stubReport, ...partial } = result;
    expect(stubReport).toContain('桩模型固定回放旧档案');
    expect(stubReport).toContain('桩模型只回放旧回答');
    const realReport = renderReplayBenchReport({
      ...partial,
      model: '真模型 test-model',
      modelBackend: 'real',
    });
    expect(realReport).toContain('真模型在新代码分叉出来的世界副本上');
    expect(realReport).not.toContain('桩模型固定回放');
    expect(realReport).not.toContain('桩模型只回放旧回答');
    expect(realReport).toContain('真模型每个醒来重新决策');
    const wake = result.samples[0]!;
    expect(wake.error).toBeNull();
    expect(wake.oldEnd).toBe('reply');
    expect(wake.newEnd).toBe('reply');
    expect(wake.newSteps).toBeGreaterThanOrEqual(1);
    expect(wake.newPromptVersion).not.toBe('old-prompt');
    expect(readFileSync(join(root, 'journal.jsonl'), 'utf8')).toContain(actorId);
  });

  test('replay-bench replays an old archived fold reply although new requests send no tool_choice none', async () => {
    const root = tempDir('replay-bench-old-fold-');
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 1,
    });
    const actorId = manifest.residents[0]!.id;
    const runtime = new OpenSocietyRuntime(root, manifest);
    const turn = runtime.beginTurn(actorId);
    runtime.close();
    const agentDir = join(root, 'agent', actorId);
    mkdirSync(agentDir, { recursive: true });
    const foldReply = [
      CHECKPOINT_HEADINGS[0],
      '- 旧经历 [E1]',
      CHECKPOINT_HEADINGS[1],
      '（无）',
      CHECKPOINT_HEADINGS[2],
      '（无）',
      CHECKPOINT_HEADINGS[3],
      '（无）',
      CHECKPOINT_HEADINGS[4],
      '- 旧经过 [E1]',
      CHECKPOINT_HEADINGS[5],
      '（无）',
    ].join('\n');
    const episodes = Array.from({ length: 7 }, (_, index) => ({
      type: 'episode',
      seq: index + 1,
      turnId: `old-turn-${index + 1}`,
      at: -1 - index,
      end: 'reply',
      text: `旧交接 ${index + 1}`,
      acts: [],
      people: [],
      sources: [],
      tier: 'dossier',
    }));
    writeFileSync(
      join(agentDir, 'memory.jsonl'),
      `${episodes.map((episode) => JSON.stringify(episode)).join('\n')}\n`,
    );
    writeFileSync(
      join(agentDir, `${turn.id}.json`),
      JSON.stringify({
        turnId: turn.id,
        end: 'reply',
        model: 'old-stub',
        promptVersion: 'old-prompt',
        requests: [100],
        steps: [{}],
        memory: { fold: { reply: foldReply, kept: true } },
        messages: [
          { role: 'user', content: '【我是谁】\n你叫测试居民。今天是第 1 天。' },
          { role: 'assistant', content: '今天就先这样。' },
        ],
      }),
    );
    const result = await runReplayBench({
      archiveRoot: root,
      samples: 1,
      seed: 'seed-old-fold',
      promptPolicy: 'dossier-v1',
      model: { kind: 'stub' },
    });
    const wake = result.samples[0]!;
    expect(wake.error).toBeNull();
    expect(wake.check?.policy).toBe('continuing-v1');
    expect(wake.stubExhausted).toBe(false);
    expect(wake.stubMessagesUsed).toBe(1);
  });

  test('replay-bench runs new code under resident-memory-v2 when asked', async () => {
    const root = tempDir('replay-bench-memory-v2-');
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 1,
    });
    const actorId = manifest.residents[0]!.id;
    const runtime = new OpenSocietyRuntime(root, manifest);
    const turn = runtime.beginTurn(actorId);
    runtime.close();
    const agentDir = join(root, 'agent', actorId);
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, `${turn.id}.json`),
      JSON.stringify({
        turnId: turn.id,
        end: 'reply',
        model: 'old-stub',
        promptVersion: 'old-prompt',
        requests: [100],
        steps: [{}],
        messages: [
          { role: 'user', content: '【我是谁】\n你叫测试居民。今天是第 1 天。' },
          { role: 'assistant', content: '今天就先这样。' },
        ],
      }),
    );
    const result = await runReplayBench({
      archiveRoot: root,
      samples: 1,
      seed: 'seed-1',
      model: { kind: 'stub' },
      memory: 'resident-memory-v2',
    });
    expect(result.selectedSamples).toBe(1);
    expect(result.comparedSamples).toBe(1);
    expect(result.samples[0]!.error).toBeNull();
  });

  test('fork-at copies the prefix at a quiescent instant and leaves the source untouched', () => {
    const source = tempDir('fork-at-source-');
    const target = tempDir('fork-at-target-');
    rmSync(target, { recursive: true, force: true });
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 1,
    });
    const actorId = manifest.residents[0]!.id;
    const runtime = new OpenSocietyRuntime(source, manifest);
    const turn = runtime.beginTurn(actorId);
    runtime.finishTurn(actorId, { summary: '第一觉', status: 'completed' });
    runtime.advanceTime(1000, 'advance-1');
    runtime.beginTurn(actorId);
    runtime.finishTurn(actorId, { summary: '第二觉', status: 'completed' });
    const expectedSequence = runtime.state.revision;
    const expectedTime = runtime.state.world.clock.now;
    runtime.close();
    const before = readFileSync(join(source, 'manifest.json'));
    const record = forkTownAt({
      sourceRoot: source,
      targetRoot: target,
      atMs: expectedTime,
      code: { commit: 'test-commit', dirty: false, promptVersion: 'current' },
    });
    expect(record.sourceSequence).toBe(expectedSequence);
    expect(record.targetSimulationTime).toBe(expectedTime);
    expect(record.code.commit).toBe('test-commit');
    expect(readFileSync(join(source, 'manifest.json')).equals(before)).toBe(true);
    const fork = JSON.parse(readFileSync(join(target, 'fork.json'), 'utf8')) as typeof record;
    expect(fork.sourceSequence).toBe(expectedSequence);
    expect(fork.targetSimulationTime).toBe(expectedTime);
    const migration = JSON.parse(readFileSync(join(target, 'migration.json'), 'utf8')) as {
      applied: boolean;
      mismatches: unknown[];
    };
    expect(migration.applied).toBe(true);
    const reopened = new OpenSocietyRuntime(target);
    expect(reopened.state.revision).toBe(expectedSequence);
    expect(reopened.state.world.clock.now).toBe(expectedTime);
    reopened.close();
    const sourceReopened = new OpenSocietyRuntime(source);
    expect(sourceReopened.state.revision).toBe(expectedSequence);
    sourceReopened.close();
    expect(turn.id).toContain(actorId);
  });
});
