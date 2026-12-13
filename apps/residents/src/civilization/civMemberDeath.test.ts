/**
 * W5.F P0 regression (the W5 civ soak): a `civilization-2024-v5` member's resident ids carry the
 * town's namespace (`bl:ctv2-r052`), and the first death in a member town threw
 * `invalid-control-actor-or-time` from the estate's stock control, so no later advance could close
 * an epoch. Here a real Beiling member, founded exactly as `civ init` founds it, loses a resident
 * holding goods; the estate settles into a stock made in the dead resident's namespaced name and
 * passed to the town, the town keeps advancing hour by hour, and a replay from genesis with no snapshot reproduces it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { afterEach, expect, test } from 'vitest';
import {
  civilizationPreset,
  digest,
  legalCapacityOf,
  OpenSocietyRuntime,
  serializableWorldPolicy,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import { OPERATOR_OPTIONS } from '../operator/options';
import { civMemberManifest } from './civInit';

const HOUR = 3_600_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});

test('a namespaced member resident dies, the estate settles and the town replays from genesis', () => {
  const preset = civilizationPreset('civilization-2024-v5', {});
  // `civ init` with no options: the values its argument parser gives.
  const { values } = parseArgs({ args: [], options: OPERATOR_OPTIONS, allowPositionals: true });
  const founded = civMemberManifest(preset.definition.id, 'beiling', preset.towns.beiling!, values);
  const ids = founded.residents.map((r) => r.id);
  const [victim, living] = ids;
  expect(victim).toMatch(/^bl:/u);
  expect(living).toMatch(/^bl:/u);
  // The victim starves (no food to eat) while holding goods, so the estate needs a stock.
  const agents = { ...founded.initialWorld.agents };
  agents[victim!] = {
    ...agents[victim!]!,
    physiology: { energy: 100, satiety: 0, health: 3 },
    inventory: { 钢材: 2 },
  };
  const initialWorld = { ...founded.initialWorld, agents };
  const manifest = {
    ...founded,
    initialWorld,
    worldPolicies: serializableWorldPolicy(
      founded.seed,
      initialWorld,
      founded.rhythm,
      undefined,
      preset.towns.beiling,
    ),
  };
  const root = mkdtempSync(join(tmpdir(), 'civ-member-death-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest, { snapshotBytes: 1 });
  cleanup.push(() => runtime.close());

  // Six one-hour epochs: the death lands in the second (an advance stops at a death and the next
  // one carries on), and every later epoch still closes.
  let request = 0;
  for (let epoch = 1; epoch <= 6; epoch++) {
    const end = founded.initialWorld.clock.now + epoch * HOUR;
    while (runtime.state.world.clock.now < end) {
      const advanced = runtime.advanceTime(end - runtime.state.world.clock.now, `t-${++request}`);
      expect(advanced.ok, advanced.error).toBe(true);
    }
  }
  expect(runtime.state.residents[victim!]?.deceased?.cause).toBe('starvation');
  const estate = Object.values(runtime.state.world.materials?.stocks ?? {}).find(
    (stock) => stock.ownerId === victim,
  );
  // Made in the dead resident's namespaced name (the step that threw), then passed to the town.
  expect(estate).toMatchObject({ contributors: [victim], inventory: { 钢材: 2 } });
  expect(estate?.control).toMatchObject({
    controller: { kind: 'public', id: 'town' },
    authorization: { principal: { kind: 'resident', id: victim } },
  });

  // A living namespaced resident still acts in the town after the death (an adult: the first
  // residents of the opening are infants, who are never woken).
  const actor = ids.find((id) => id !== victim && legalCapacityOf(runtime.state, id) === 'full')!;
  expect(actor).toMatch(/^bl:/u);
  runtime.beginTurn(actor);
  const observed = runtime.invoke(actor, {
    name: 'world.observe',
    arguments: { view: 'self' },
    requestId: 'after-death',
  });
  runtime.finishTurn(actor, { summary: 'scripted' });
  expect(observed.ok, observed.error).toBe(true);

  const live = digest(runtime.state);
  runtime.close();
  const verified = verifyOpenSocietyJournal(root);
  expect(verified.stateDigest).toBe(live);
  expect(verified.snapshots.length).toBeGreaterThan(0);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
});
