/**
 * Read-only benchmark for the private experience graph. Run explicitly against a frozen snapshot:
 *
 *   MEMARCH_BENCH_SNAPSHOT=/tmp/opencode/memarch-p1-snapshots/lr38-14d \
 *     pnpm --filter @aivilization/residents exec vitest run src/memory/experienceGraph.bench.test.ts
 *
 * The archive is only read; the test never writes to it. Without the env var it is skipped so
 * normal test runs stay hermetic.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { MemoryWakeSnapshot } from '@aivilization/memory';
import { buildExperienceGraph, type ExperienceGraphProjection } from './experienceGraph';
import { parseMemoryLines } from './memoryLog';
import type { MemoryEvent } from './workingMemory';

const snapshotRoot = process.env.MEMARCH_BENCH_SNAPSHOT;

type Timing = { readonly ms: number };

function stats(values: readonly number[]): { mean: number; p95: number; max: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  const p95 = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
  return {
    mean: sorted.length === 0 ? 0 : sum / sorted.length,
    p95,
    max: sorted.at(-1) ?? 0,
  };
}

function memoryFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name === 'memory.jsonl') out.push(path);
    }
  };
  walk(root);
  return out.sort();
}

function time<T>(fn: () => T): { readonly result: T; readonly timing: Timing } {
  const start = performance.now();
  const result = fn();
  return { result, timing: { ms: performance.now() - start } };
}

test.skipIf(snapshotRoot === undefined)(
  'benchmark graph build and query on a read-only snapshot',
  () => {
    const root = snapshotRoot!;
    const files = memoryFiles(root);
    expect(files.length).toBeGreaterThan(0);

    const buildTimes: number[] = [];
    const queryTimes: number[] = [];
    const queryLaneTimes: Record<'voluntary' | 'scene' | 'spontaneous', number[]> = {
      voluntary: [],
      scene: [],
      spontaneous: [],
    };
    let totalEvents = 0;
    let totalNodes = 0;
    let totalEdges = 0;
    let totalQueryItems = 0;

    for (const file of files) {
      const events: MemoryEvent[] = parseMemoryLines(readFileSync(file, 'utf8').split('\n')).events;
      totalEvents += events.length;
      if (events.length === 0) continue;
      const residentId = file.split(/[\\/]/u).at(-2) ?? 'resident';
      const maxAt = events.reduce((max, event) => {
        const at = 'at' in event && typeof event.at === 'number' ? event.at : 0;
        return Math.max(max, at);
      }, 0);
      const snapshot: MemoryWakeSnapshot = {
        version: 'memory-wake-snapshot-v1',
        townId: 'lr38-14d-bench',
        residentId,
        simTime: maxAt + 86_400_000,
        worldCommitSequence: Number.MAX_SAFE_INTEGER,
        privateSequence: events.length,
        policyVersion: 'bench-p1',
        wakeId: `bench-${residentId}`,
      };
      const built = time(() => buildExperienceGraph({ snapshot, events }));
      const graph: ExperienceGraphProjection = built.result;
      buildTimes.push(built.timing.ms);
      totalNodes += graph.data.nodes.length;
      totalEdges += graph.data.edges.length;

      const firstEpisode = events.find((event) => event.type === 'episode');
      const person =
        firstEpisode !== undefined && firstEpisode.type === 'episode'
          ? (firstEpisode.people[0] ?? Object.values(firstEpisode.names ?? {})[0])
          : undefined;
      const place =
        firstEpisode !== undefined && firstEpisode.type === 'episode'
          ? firstEpisode.places?.[0]
          : undefined;
      const text =
        firstEpisode !== undefined && firstEpisode.type === 'episode'
          ? firstEpisode.text.slice(0, 4)
          : '经历';

      for (const [lane, request] of [
        ['voluntary', { snapshot, lane: 'voluntary' as const, text, limit: 10 }],
        ['voluntary', { snapshot, lane: 'voluntary' as const, limit: 7 }],
        [
          'scene',
          {
            snapshot,
            lane: 'scene' as const,
            scene: {
              ...(person === undefined ? {} : { people: [person] }),
              ...(place === undefined ? {} : { place }),
              goods: [],
            },
            limit: 6,
          },
        ],
        [
          'spontaneous',
          {
            snapshot,
            lane: 'spontaneous' as const,
            scene: {
              ...(person === undefined ? {} : { people: [person] }),
              ...(place === undefined ? {} : { place }),
            },
            limit: 1,
          },
        ],
      ] as const) {
        const measured = time(() => graph.query(request));
        queryTimes.push(measured.timing.ms);
        if (lane === 'voluntary' || lane === 'scene' || lane === 'spontaneous')
          queryLaneTimes[lane].push(measured.timing.ms);
        totalQueryItems += measured.result.items.length;
      }
    }

    const result = {
      snapshot: root,
      residents: files.length,
      events: totalEvents,
      nodes: totalNodes,
      edges: totalEdges,
      queries: queryTimes.length,
      queryItems: totalQueryItems,
      buildMs: stats(buildTimes),
      queryMs: stats(queryTimes),
      queryLaneMs: {
        voluntary: stats(queryLaneTimes.voluntary),
        scene: stats(queryLaneTimes.scene),
        spontaneous: stats(queryLaneTimes.spontaneous),
      },
    };
    process.stdout.write(`MEMARCH_BENCH ${JSON.stringify(result, null, 2)}\n`);
    expect(buildTimes.length).toBeGreaterThan(0);
    expect(queryTimes.length).toBeGreaterThan(0);
  },
);
