/**
 * A brief that is over its limit moves facts behind `recall_memory(…)` calls. In a real county,
 * every such call a brief writes finds something when the resident makes it as written.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  buildAuthorizedFactProjection,
  createTownManifest,
  legalCapacityOf,
  OpenSocietyRuntime,
  queryNecessaryFacts,
  townLifeFeatures,
} from '@aivilization/worker';
import { loadWorkingMemory } from '../memory/memoryLog';
import { createResidentMemorySession } from '../memory/memorySession';
import { MEMORY_SHADOW_VERSION, prepareResidentMemoryGraph } from '../memory/shadowRecall';
import { buildStructuredDossierMemory } from '../memory/structuredScene';
import { executeResidentAgentTool } from '../residentAgentTools';
import { layoutResidentBrief } from './residentBrief';

let root: string;
let runtime: OpenSocietyRuntime;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'recall-routes-'));
  runtime = new OpenSocietyRuntime(
    join(root, 'town'),
    createTownManifest({ profile: 'county-g2', count: 40, seed: 'routes', ...townLifeFeatures(1) }),
  );
});
afterAll(() => {
  runtime.close();
  rmSync(root, { recursive: true, force: true });
});

test('every recall_memory call a brief writes finds what it stands for', async () => {
  const connection = { endpoint: 'http://in-process.test', token: 't' };
  const empty: string[] = [];
  let followed = 0;
  for (const actorId of Object.keys(runtime.state.world.agents).sort()) {
    if (legalCapacityOf(runtime.state, actorId) !== 'full') continue;
    const { state, manifest } = runtime;
    const directory = join(root, actorId);
    const context = runtime.context(actorId);
    const memory = loadWorkingMemory(directory);
    const prepared = await prepareResidentMemoryGraph({
      connection,
      context,
      memory,
      actorId,
      turnId: 'routes',
      directory,
      loadShadowProjection: () =>
        Promise.resolve({
          version: MEMORY_SHADOW_VERSION,
          townId: manifest.simulationId,
          simTime: state.world.clock.now,
          revision: state.revision,
          projection: buildAuthorizedFactProjection(state, manifest, actorId),
          necessary: queryNecessaryFacts({
            state,
            manifest,
            viewerId: actorId,
            decisionType: '普通醒来',
          }),
        }),
      loadShadowDetail: () => Promise.resolve(null),
    });
    const brief = layoutResidentBrief({
      context,
      mode: 'opening',
      structured: buildStructuredDossierMemory({
        graph: prepared!.memoryGraph,
        snapshot: prepared!.wakeSnapshot,
        context,
        now: state.world.clock.now,
      }),
      necessary: prepared!.necessary!,
      limitTokens: 300,
    });
    const session = createResidentMemorySession({
      directory,
      context,
      memory,
      turnId: 'routes',
      experienceGraph: true,
      memoryGraph: prepared!.memoryGraph,
      wakeSnapshot: prepared!.wakeSnapshot,
      recallDetailLookup: prepared!.recallDetailLookup,
    });
    for (const [call, name, value] of brief.text.matchAll(/recall_memory\((\w+)="([^"]+)"\)/gu)) {
      followed += 1;
      const answer = await executeResidentAgentTool(
        { name: 'recall_memory', arguments: JSON.stringify({ [name!]: value }) },
        connection,
        () => Promise.reject(new Error('recall stays with the resident')),
        { memory: session },
      );
      expect(answer.content).not.toMatch(/sourceKey|lookupBasis|recordKind/u);
      if (!answer.ok || !/rows=[1-9]/u.test(answer.content))
        empty.push(`${actorId} ${call}: ${answer.content.slice(0, 160)}`);
    }
  }
  expect(followed).toBeGreaterThan(20);
  expect(empty).toEqual([]);
}, 60_000);
