/**
 * resident-memory-v2.5 compatibility: an old town founded without `resident-memory-v2` never
 * gains the v2.5 context keys (`memoryVersion`/`lifeSpine`/`peerFacts`) and still replays
 * byte-identically after the new life-spine and peer-fact bridges are present.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { townDefinitionReference, type TownDefinition } from '@aivilization/world';
import { digest } from './jsonCommitments';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const HOUR_MS = 3_600_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function oldTownManifestWithoutMemoryV2() {
  const current = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'memory-v25-old-town',
  });
  const definition = current.townDefinition;
  if (definition?.gen2 === undefined) throw new Error('expected county-g2 gen2 definition');
  // Intentions and experienceGraph require the resident memory contract, so the pre-v2 definition lacks them.
  const gen2 = { ...definition.gen2 };
  delete gen2.memory;
  delete gen2.experienceGraph;
  delete gen2.intentions;
  const oldDefinition: TownDefinition = { ...definition, gen2 };
  const features = current.enabledG2Features?.filter(
    (key) =>
      key !== 'resident-memory-v2' &&
      key !== 'resident-experience-graph' &&
      key !== 'resident-intentions-v1',
  );
  return {
    ...current,
    townDefinition: oldDefinition,
    ...(features === undefined ? {} : { enabledG2Features: features }),
    provenance: {
      ...current.provenance,
      townDefinition: townDefinitionReference(oldDefinition),
    },
  };
}

test('old town without resident-memory-v2 gains no v2.5 context keys and replays byte-identically', () => {
  const root = mkdtempSync(join(tmpdir(), 'memory-v25-old-town-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, oldTownManifestWithoutMemoryV2());
  runtimes.push(runtime);
  expect(runtime.manifest.enabledG2Features ?? []).not.toContain('resident-memory-v2');

  const actor = Object.keys(runtime.state.world.agents)
    .sort()
    .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
  const context = runtime.context(actor) as Record<string, unknown>;
  expect(context.memoryVersion).toBeUndefined();
  expect(context.lifeSpine).toBeUndefined();
  expect(context.peerFacts).toBeUndefined();

  // Advance and commit changes; the old town's context keys stay absent and its replay regenerates
  // the exact same state digest and verified commit chain.
  const advanced = runtime.advanceTime(2 * HOUR_MS, 'old-town-v25-advance');
  expect(advanced.ok, advanced.error).toBe(true);
  const afterContext = runtime.context(actor) as Record<string, unknown>;
  expect(afterContext.memoryVersion).toBeUndefined();
  expect(afterContext.lifeSpine).toBeUndefined();
  expect(afterContext.peerFacts).toBeUndefined();
  const live = digest(runtime.state);
  runtime.close();
  runtimes.length = 0;
  const reopened = new OpenSocietyRuntime(root);
  runtimes.push(reopened);
  expect(digest(reopened.state)).toBe(live);
  expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
}, 60_000);
