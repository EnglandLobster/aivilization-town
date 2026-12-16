/**
 * Old archives replay on the new trunk: a definition founded before `gen2.aging` keeps
 * `life-course-aging-v1` and the original opening age table, so its committed retirements apply to
 * the stages it recorded; a new g2 definition runs `life-course-aging-v2`. From-genesis replay
 * must equal the live state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { townDefinitionReference, type TownDefinition } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function legacyManifest() {
  const current = createTownManifest({
    profile: 'county-g2',
    count: 150,
    seed: 'old-archive-replay',
    ...townV2LifeFeatures(1),
    vitality: true,
  });
  const definition = current.townDefinition;
  if (definition?.gen2 === undefined) throw Error('expected county-g2 definition');
  const { aging: _aging, ...gen2 } = definition.gen2;
  void _aging;
  const oldDefinition: TownDefinition = { ...definition, gen2 };
  return {
    ...current,
    townDefinition: oldDefinition,
    enabledG2Features: (current.enabledG2Features ?? []).filter(
      (key) => key !== 'life-course-aging-v2',
    ),
    provenance: {
      ...current.provenance,
      townDefinition: townDefinitionReference(oldDefinition),
    },
  };
}

describe('old archive replay', () => {
  test('a pre-aging archive retires its recorded elder and replays from genesis unchanged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'old-archive-replay-'));
    roots.push(dir);
    const manifest = legacyManifest();
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      const aging = runtime.state.lifeCourse?.aging;
      expect(aging?.version).toBe('life-course-aging-v1');
      expect(runtime.state.lifeCourse?.residents['ctv2-r123']?.stage).toBe('elder');
      const advanced = runtime.advanceTime(60_000, 'old-archive-retire');
      expect(advanced.ok, advanced.error).toBe(true);
      const retired = runtime.journal.commits.some((commit) =>
        (commit.worldEvents ?? []).some(
          (event) => event.type === 'ResidentRetired' && event.payload.residentId === 'ctv2-r123',
        ),
      );
      expect(retired).toBe(true);
      expect(runtime.state.lifeCourse?.retirements['ctv2-r123']).toBeDefined();
      const live = runtime.journal.verifyFromGenesis();
      expect(live.commits).toBe(runtime.state.revision);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('a new g2 town uses the life-table aging policy', () => {
    const dir = mkdtempSync(join(tmpdir(), 'new-town-aging-'));
    roots.push(dir);
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'new-town-aging',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      expect(runtime.state.lifeCourse?.aging.version).toBe('life-course-aging-v2');
    } finally {
      runtime.close();
    }
  }, 60_000);
});
