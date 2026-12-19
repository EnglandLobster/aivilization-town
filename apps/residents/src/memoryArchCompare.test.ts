/**
 * Phase-1/2 split-switch replay benchmark: on a tiny archived town it must run all four groups on
 * the same samples, measure actual shared prompt/tool bytes (the lean four-column v28-graph system
 * prompt is shorter than legacy gen2 while adding the graph tool fields), show toggling
 * spontaneous changes neither prefix nor tools, and leave the source archive byte-identical.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { OpenSocietyRuntime, createTownManifest } from '@aivilization/worker';
import { townDefinitionReference } from '@aivilization/world';
import { runMemoryArchCompare } from './memoryArchCompare';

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

describe('memory-arch-compare', () => {
  test('measures graph-only vs off and graph+spontaneous vs graph-only on a read-only archive', async () => {
    const root = tempDir('memory-arch-compare-');
    const current = createTownManifest({ profile: 'county-g2', count: 40, seed: 'mem-wide' });
    const gen2WithoutGraph = { ...current.townDefinition!.gen2! };
    delete gen2WithoutGraph.experienceGraph;
    const oldDefinition = { ...current.townDefinition!, gen2: gen2WithoutGraph };
    const manifest = {
      ...current,
      townDefinition: oldDefinition,
      enabledG2Features: (current.enabledG2Features ?? []).filter(
        (key) => key !== 'resident-experience-graph',
      ),
      toolSet: 'gen2' as const,
      provenance: {
        ...current.provenance,
        townDefinition: townDefinitionReference(oldDefinition),
      },
    };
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
    const result = await runMemoryArchCompare({
      archiveRoot: root,
      samples: 1,
      seed: 'seed-1',
      model: { kind: 'stub' },
      memory: 'resident-memory-v2',
    });
    expect(result.sourceUnchanged).toBe(true);
    expect(result.readOnly).toBe(true);
    expect(result.writeBack).toBe(false);
    expect(result.realModelCalled).toBe(false);
    expect(result.groups.map((group) => group.key)).toEqual([
      'off',
      'graph-only',
      'graph+spontaneous-facts',
      'graph+spontaneous-thought',
    ]);
    expect(result.comparisons.map((pair) => `${pair.base}->${pair.treatment}`)).toEqual([
      'off->graph-only',
      'graph-only->graph+spontaneous-facts',
      'graph-only->graph+spontaneous-thought',
    ]);
    const graphVsOff = result.comparisons[0]!;
    expect(graphVsOff.comparedWakes).toBe(1);
    expect(graphVsOff.prompt.constant).toBe(true);
    const { systemBytes, toolsBytes, totalBytes } = graphVsOff.prompt;
    expect(systemBytes).not.toBeNull();
    expect(toolsBytes).not.toBeNull();
    if (systemBytes === null || toolsBytes === null) throw new Error('expected prompt bytes');
    expect(systemBytes).toBeLessThan(0);
    expect(toolsBytes).toBeGreaterThan(0);
    expect(totalBytes).toBe(systemBytes + toolsBytes);
    for (const pair of result.comparisons.slice(1)) {
      expect(pair.comparedWakes).toBe(1);
      expect(pair.prompt.constant).toBe(true);
      expect(pair.prompt.systemBytes).toBe(0);
      expect(pair.prompt.toolsBytes).toBe(0);
      expect(pair.prompt.totalBytes).toBe(0);
    }
    expect(result.reportMarkdown).toContain('源档案指纹');
    expect(result.reportMarkdown).toContain('未变');
  });
});
