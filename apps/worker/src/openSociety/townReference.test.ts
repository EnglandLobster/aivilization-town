import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { WorldCommandPolicies, WorldProjection } from '@aivilization/world';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { buildTownReference } from './townReference';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
function town(input: Parameters<typeof createTownManifest>[0]) {
  const root = mkdtempSync(join(tmpdir(), 'town-reference-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, createTownManifest(input));
  clean.push(() => runtime.close());
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    runtime.beginTurn(actor);
    const v = runtime.invoke(actor, { name, arguments: args, requestId: `ref-${++n}` });
    runtime.finishTurn(actor, { summary: 'scripted' });
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
  };
  return { runtime, ok, residents: Object.keys(runtime.state.residents) };
}
const bytes = (text: string) => Buffer.byteLength(text);
/** The policies the runtime would use; read through the context's world view to stay public. */
function policiesOf(runtime: OpenSocietyRuntime): WorldCommandPolicies {
  return (runtime as unknown as { policies(): WorldCommandPolicies }).policies();
}

test('every resident at every time gets the same bytes; activity, prices and remaining amounts change nothing', () => {
  const { runtime, ok, residents } = town({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 3,
    residentMemory: true,
    initialization: 'newcomers',
  });
  const [a, b] = residents as [string, string];
  const first = runtime.townReference();
  // Resident a travels, works a raw source and sells; b sleeps; the clock moves an hour.
  ok(a, 'world.move', { targetLocationId: 'workshop' });
  expect(runtime.advanceTime(3_600_000, 'ref-hour').ok).toBe(true);
  ok(a, 'stocks.create', { id: 'shed', title: 'shed', locationId: 'workshop' });
  ok(a, 'production.gather', {
    id: 'g1',
    stockId: 'shed',
    expectedRevision: 1,
    sourceId: 'source-wood',
    sourceRevision: 1,
    quantity: 2,
    productName: 'Wood',
    description: 'wood',
    workers: [a],
  });
  ok(b, 'world.sleep', { durationSeconds: 3600 });
  expect(runtime.state.world.materials?.extraction?.sources['source-wood']?.revision).toBe(2);
  const later = runtime.townReference();
  expect(later.text).toBe(first.text);
  expect(later.digest).toBe(first.digest);
  // Nothing about any resident is in it.
  for (const id of residents) {
    expect(first.text).not.toContain(id);
    const name = runtime.context(id).identity.displayName;
    expect(first.text).not.toContain(name);
  }
  expect(first.text).not.toMatch(/token|credential|balance|spotPrice|remaining/i);
  // Reading it twice builds nothing new and writes nothing.
  const revision = runtime.state.revision;
  expect(runtime.townReference()).toBe(runtime.townReference());
  expect(runtime.state.revision).toBe(revision);
});

test('the reference changes when, and only when, a rule revision it was built from changes', () => {
  const { runtime } = town({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 2 });
  const world = runtime.state.world;
  const policies = policiesOf(runtime);
  const base = buildTownReference(world, policies);
  const at = (w: WorldProjection) => buildTownReference(w, policies);
  // Moving time within a cycle, depleting a source and moving people: same bytes.
  const sources = world.materials!.extraction!.sources;
  const busy: WorldProjection = {
    ...world,
    clock: { ...world.clock, now: world.clock.now + 3_600_000 },
    materials: {
      ...world.materials!,
      extraction: {
        ...world.materials!.extraction!,
        sources: Object.fromEntries(
          Object.entries(sources).map(([id, s]) => [id, { ...s, remaining: 3, revision: 9 }]),
        ),
      },
    },
  };
  expect(at(busy).text).toBe(base.text);
  // A housing revision in force now: new bytes naming the new revision.
  const housing = world.publicHousing!;
  const last = housing.revisions.at(-1)!;
  const repriced: WorldProjection = {
    ...world,
    publicHousing: {
      ...housing,
      revisions: [
        ...housing.revisions,
        {
          ...last,
          revision: last.revision + 1,
          effectiveAt: world.clock.now,
          terms: {
            ...last.terms,
            standards: last.terms.standards.map((s) => ({
              ...s,
              upkeepPerHour: s.upkeepPerHour + 1,
            })),
          },
        },
      ],
    },
  };
  expect(at(repriced).text).not.toBe(base.text);
  expect(at(repriced).revisions.housingRules).toBe(last.revision + 1);
  expect(at(repriced).text).toContain(`housingRules ${last.revision + 1}`);
  // An employment revision recorded for the next cycle: unchanged until that cycle begins.
  const employment = world.publicEmployment!;
  const current = employment.revisions.at(-1)!;
  const rehiring: WorldProjection = {
    ...world,
    publicEmployment: {
      ...employment,
      revisions: [
        ...employment.revisions,
        {
          ...current,
          revision: current.revision + 1,
          effectiveCycle: 1,
          terms: { ...current.terms, defaultOccupationCapacity: 9 },
        },
      ],
    },
  };
  expect(at(rehiring).text).toBe(base.text);
  const nextCycle: WorldProjection = {
    ...rehiring,
    clock: { ...rehiring.clock, now: employment.cycleDurationMs },
  };
  expect(at(nextCycle).text).not.toBe(base.text);
  expect(at(nextCycle).revisions.employmentRules).toBe(current.revision + 1);
});

test('size budget: one district within 6 KB; fifty districts summarised by pattern within 7 KB', () => {
  const one = town({ profile: TOWN_INTERDEPENDENT_PROFILE, count: 2 }).runtime.townReference();
  expect(bytes(one.text)).toBeLessThanOrEqual(6 * 1024);
  const fifty = town({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 2,
    districts: 50,
  }).runtime.townReference();
  expect(bytes(fifty.text)).toBeLessThanOrEqual(7 * 1024);
  // The district template is written once, not fifty times.
  expect(fifty.text.match(/^workshop production/gm)).toHaveLength(1);
  expect(fifty.text.match(/^Wood source-wood/gm)).toHaveLength(1);
  expect(fifty.text).toContain('Places of districts 1-50');
  expect(fifty.text).not.toContain('-d17');
});
