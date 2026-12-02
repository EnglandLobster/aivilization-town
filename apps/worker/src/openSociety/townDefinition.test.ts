import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyManifest } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

const base = () => createTownManifest({ count: 2, seed: 'definition', initialization: 'settled' });

/** A manifest recording `definition`, with the world policies that definition gives. */
function recording(definition: TownDefinition): OpenSocietyManifest {
  const m = base();
  return {
    ...m,
    townDefinition: definition,
    worldPolicies: serializableWorldPolicy(m.seed, m.initialWorld, m.rhythm, undefined, definition),
    provenance: { ...m.provenance, townDefinition: townDefinitionReference(definition) },
  };
}

function open(manifest: OpenSocietyManifest) {
  const root = mkdtempSync(join(tmpdir(), 'town-definition-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return runtime;
}

/** v0 with a higher trade tax and a higher base wage for its first occupation. */
function variant(): TownDefinition {
  const v0 = structuredClone(TOWN_DEFINITION_V0);
  return {
    ...v0,
    id: 'aivilization-v0-variant',
    society: {
      ...v0.society,
      tax: { ...v0.society.tax, tradeTaxRate: 0.06 },
      occupations: {
        ...v0.society.occupations,
        occupations: v0.society.occupations.occupations.map((o, i) =>
          i === 0 ? { ...o, baseWage: o.baseWage + 7 } : o,
        ),
      },
    },
  };
}

describe('a town opens on the definition its manifest records', () => {
  test('a town founded today records no definition and opens as v0', () => {
    const manifest = base();
    expect('townDefinition' in manifest).toBe(false);
    expect(manifest.provenance.townDefinition).toBeUndefined();
    expect(open(manifest).townDefinition).toBe(TOWN_DEFINITION_V0);
  });

  test('a recorded copy of v0 opens with v0’s digest', () => {
    const runtime = open(recording(structuredClone(TOWN_DEFINITION_V0)));
    expect(townDefinitionDigest(runtime.townDefinition)).toBe(
      townDefinitionDigest(TOWN_DEFINITION_V0),
    );
  });

  test('a recorded variant opens, and its policies and wages come from it', () => {
    const definition = variant();
    const manifest = recording(definition);
    expect(manifest.worldPolicies).not.toEqual(base().worldPolicies);
    const runtime = open(manifest);
    expect(runtime.townDefinition).toEqual(definition);
    const policies = (d: TownDefinition) =>
      openWorldPolicies(manifest.seed, runtime.state.world, manifest.rhythm, undefined, d);
    const first = definition.society.occupations.occupations[0]!.name;
    expect(policies(runtime.townDefinition).tax?.tradeTaxRate).toBe(0.06);
    expect(policies(runtime.townDefinition).wageCalculator(first)).toBeGreaterThan(
      policies(TOWN_DEFINITION_V0).wageCalculator(first),
    );
  });

  test('a town whose recorded policies were computed from another definition is refused', () => {
    const m = base();
    const definition = variant();
    expect(() =>
      open({
        ...m,
        townDefinition: definition,
        provenance: { ...m.provenance, townDefinition: townDefinitionReference(definition) },
      }),
    ).toThrow('world-policy-version-mismatch');
  });

  test('a tampered definition is refused', () => {
    const manifest = recording(variant());
    const tampered: OpenSocietyManifest = {
      ...manifest,
      townDefinition: {
        ...manifest.townDefinition!,
        credit: { bank: { ...manifest.townDefinition!.credit.bank, reserveRatio: 0.01 } },
      },
    };
    expect(() => open(tampered)).toThrow('town-definition-digest-mismatch');
  });

  test('a provenance reference without its definition is refused', () => {
    const m = base();
    expect(() =>
      open({
        ...m,
        provenance: {
          ...m.provenance,
          townDefinition: townDefinitionReference(TOWN_DEFINITION_V0),
        },
      }),
    ).toThrow('town-definition-missing');
  });

  test('an invalid definition is refused even when its digest matches', () => {
    const v0 = structuredClone(TOWN_DEFINITION_V0);
    const broken: TownDefinition = {
      ...v0,
      id: 'broken',
      society: {
        ...v0.society,
        survival: {
          ...v0.society.survival,
          physiologicalSafetyNet: {
            ...v0.society.survival.physiologicalSafetyNet,
            essentialInventoryTargets: { Mooncake: 2 },
          },
        },
      },
    };
    const m = base();
    expect(() =>
      open({
        ...m,
        townDefinition: broken,
        provenance: { ...m.provenance, townDefinition: townDefinitionReference(broken) },
      }),
    ).toThrow('invalid-town-definition:unknown-good:safety-net-basket:Mooncake');
  });
});
