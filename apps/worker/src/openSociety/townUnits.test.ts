/**
 * Units on display: a town definition's `currencyUnit` and its goods' `unit` reach the town
 * reference and the resident context. v0 names neither, so neither changes for it; amounts stay
 * plain numbers everywhere (presentation only, no decision reads a unit).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { assertTownDefinition, type TownDefinition } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

const v0 = TOWN_DEFINITION_V0;
const UNITS: Readonly<Record<string, string>> = { Apple: '个', Wheat: '斤', Flour: '斤' };
function withUnits(currencyUnit?: string): TownDefinition {
  return {
    ...v0,
    id: currencyUnit === undefined ? 'units-goods-only-test-v1' : 'units-yuan-test-v1',
    economy: {
      ...v0.economy,
      goods: {
        ...v0.economy.goods,
        goods: v0.economy.goods.goods.map((good) =>
          UNITS[good.name] === undefined ? good : { ...good, unit: UNITS[good.name]! },
        ),
      },
    },
    ...(currencyUnit === undefined ? {} : { currencyUnit }),
  };
}

function town(definition: TownDefinition) {
  const created = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    definition,
    count: 2,
    seed: 'units',
    initialization: 'settled',
  });
  const [first] = created.residents.map((resident) => resident.id);
  const initialWorld = {
    ...created.initialWorld,
    agents: {
      ...created.initialWorld.agents,
      [first!]: { ...created.initialWorld.agents[first!]!, inventory: { Apple: 3, Flour: 2 } },
    },
  };
  const manifest = {
    ...created,
    initialWorld,
    worldPolicies: serializableWorldPolicy(
      created.seed,
      initialWorld,
      created.rhythm,
      undefined,
      definition,
    ),
  };
  const root = mkdtempSync(join(tmpdir(), 'units-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return { runtime, first: first!, manifest };
}

test('v0: no units section, no units in the context', () => {
  const { runtime, first } = town(v0);
  expect(runtime.townReference().text).not.toContain('UNITS:');
  expect(Object.keys(runtime.context(first))).not.toContain('units');
});

test('a yuan town with goods units: the reference and the context name them', () => {
  const { runtime, first, manifest } = town(withUnits('元'));
  const text = runtime.townReference().text;
  expect(text).toContain(
    'UNITS: money is counted in 元 (every amount of money here and in command results); goods are counted in Apple 个, Flour 斤, Wheat 斤.',
  );
  // Recipe quantities of goods with a unit carry it.
  expect(manifest.initialWorld.materials?.policy.recipes.some((r) => 'Wheat' in r.inputs)).toBe(
    true,
  );
  expect(text).toMatch(/\d+ 斤 Wheat/);
  expect(runtime.context(first).units).toEqual({
    money: '元',
    goods: { Apple: '个', Flour: '斤' },
    note: 'Amounts of money and quantities of goods are plain numbers counted in these units.',
  });
  // Amounts stay numbers: the balance is the same number it is without units.
  const plain = town(withUnits());
  expect(runtime.context(first).self).toEqual(plain.runtime.context(plain.first).self);
  // The currency is presentation: it is not part of the recorded world policies.
  expect(JSON.stringify(manifest.worldPolicies)).not.toContain('元');
});

test('goods units without a currency: goods named, money as before', () => {
  const { runtime, first } = town(withUnits());
  const text = runtime.townReference().text;
  expect(text).toContain('UNITS: goods are counted in Apple 个, Flour 斤, Wheat 斤.');
  expect(text).not.toContain('money is counted');
  expect(runtime.context(first).units).toEqual({
    goods: { Apple: '个', Flour: '斤' },
    note: 'Amounts of money and quantities of goods are plain numbers counted in these units.',
  });
});

test('a currency unit must be a short single line', () => {
  expect(() => assertTownDefinition(withUnits('元'))).not.toThrow();
  for (const bad of ['', ' 元', '元 ', 'a\nb', 'x'.repeat(17)])
    expect(() => assertTownDefinition({ ...v0, id: 'bad-unit', currencyUnit: bad })).toThrow(
      'invalid-town-definition:currency-unit',
    );
});
