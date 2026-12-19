import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { propertyRegistryOf } from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('a resident without a title sees the self-build road, its fee and cash; a title holder does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'g2-self-build-path-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'self-build-path-s0',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  try {
    const holders = new Set(
      Object.values(propertyRegistryOf(runtime.state.world).records)
        .filter((record) => record.rightKind === 'building-title')
        .map((record) => record.holderId),
    );
    const adults = Object.keys(runtime.state.world.agents)
      .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
      .sort();
    const withoutTitle = adults.find((id) => !holders.has(id));
    const withTitle = adults.find((id) => holders.has(id));
    expect(withoutTitle, 'an adult without a home title').toBeDefined();
    expect(withTitle, 'an adult title holder').toBeDefined();

    const contextOf = (id: string) =>
      runtime.context(id) as { placeMenu?: { readonly lines?: readonly string[] } };
    const road = (contextOf(withoutTitle!).placeMenu?.lines ?? []).find((line) =>
      /名下没有自己的房子/u.test(line),
    );
    expect(road).toBeDefined();
    expect(road).toContain('parcel-grant-west-1');
    expect(road).toContain('盖房');
    expect(road).toContain('宅基地');
    expect(road).toContain('现有现金');

    const ownerLines = contextOf(withTitle!).placeMenu?.lines ?? [];
    expect(ownerLines.some((line) => /名下没有自己的房子/u.test(line))).toBe(false);
  } finally {
    runtime.close();
  }
});
