/**
 * Golden digests of v0 founding (town-definition refactor, step 0 guard rails): what `pnpm
 * residents init` writes for a fixed seed and count, and the world policies a town is checked
 * against when it opens. Every refactoring step must leave these bytes unchanged for v0 towns.
 *
 * HOW TO UPDATE THESE PINS. Only a change that is meant to alter what a new v0 town is may move
 * them, and it is then not a refactoring step: say so in the commit and explain each moved pin.
 * Captured at e7fd90ed (scale-foundation); re-pinned once by money-cents-v1 (every amount a new
 * town founds is whole cents, and its manifest records the unit). The manifest pin leaves out the capability catalog and
 * Skill versions it names (as the `immigrationOff` block of immigration.test.ts does), so a catalog
 * bump does not move it; the policy pins cover everything else.
 *
 * Nothing here depends on time or randomness: founding takes no clock (the world starts at 0) and
 * every draw is seeded from `seed`. The cases use the CLI's own builder (`createTownManifest`, as
 * `init` calls it) and open the result in a runtime, as `init` does.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { occupations } from '@aivilization/content';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INFRASTRUCTURE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyManifest } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

const BASE = { count: 4, seed: 'town-definition-v0-golden', initialization: 'settled' } as const;
/** `init` flags per case. The infrastructure umbrella includes transit, which needs two districts. */
const CASES = {
  'town-v1': {},
  'town-interdependent-v1': { profile: 'town-interdependent-v1' },
  'town-v1 --infrastructure --districts 2': { ...TOWN_INFRASTRUCTURE, districts: 2 },
  'town-v1 --districts 3': { districts: 3 },
  'town-v1 --initialization newcomers': { initialization: 'newcomers' },
} as const satisfies Record<string, Parameters<typeof createTownManifest>[0]>;

type Pins = {
  /** The whole manifest, without the catalog and Skill version names. */
  manifest: string;
  initialWorld: string;
  residents: string;
  /** `worldPolicies` as recorded at founding. */
  worldPolicies: string;
  /** `serializableWorldPolicy` recomputed on the initial world, as the runtime does on open. */
  policiesOnOpen: string;
  /** `wageCalculator` is a callback, dropped from the JSON pins: each occupation's wage. */
  wages: string;
  /** The runtime state right after `init` opened the town. */
  stateAtInit: string;
};

function founding(flags: Parameters<typeof createTownManifest>[0]): Pins {
  const manifest = createTownManifest({ ...BASE, ...flags });
  const { capabilityCatalog, residentSkill, ...provenance } = manifest.provenance as Record<
    string,
    unknown
  >;
  void capabilityCatalog;
  void residentSkill;
  const onOpen = (m: OpenSocietyManifest) =>
    serializableWorldPolicy(m.seed, m.initialWorld, m.rhythm, m.canonicalPolicyContinuation);
  const policies = openWorldPolicies(manifest.seed, manifest.initialWorld, manifest.rhythm);
  const wages = Object.fromEntries(
    occupations.map(({ name }): [string, number | string] => {
      try {
        return [name, policies.wageCalculator(name)];
      } catch (error) {
        return [name, `throws: ${(error as Error).message}`];
      }
    }),
  );
  const root = mkdtempSync(join(tmpdir(), 'v0-founding-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return {
    manifest: digest({ ...manifest, provenance }),
    initialWorld: digest(manifest.initialWorld),
    residents: digest(manifest.residents),
    worldPolicies: digest(manifest.worldPolicies),
    policiesOnOpen: digest(onOpen(manifest)),
    wages: digest(wages),
    stateAtInit: digest(runtime.state),
  };
}

const PINNED: Record<keyof typeof CASES, Pins> = {
  'town-v1': {
    manifest: 'c0c9d830b59d56828a418d302d96b8e34d76c1822e478d678bf7d1ad235acd16',
    initialWorld: 'f654234440fc75616d7074e88aee6441c034f2a64c7c54c8dcbacd3cf45efafc',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    policiesOnOpen: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    wages: '1b5a412101a6fa404c1c04ad84ccec46546fe06e82c1b4f4cb1c3612b82141ff',
    stateAtInit: '63754963664284285462652fcac0d3807e6c1276551958639daaa2f40741794a',
  },
  'town-interdependent-v1': {
    manifest: 'b54c97e17c1b97ebd43e96734e2bd7ef27f638f0f21c08c5c654baa0921b5279',
    initialWorld: 'b4d8ed122aa166660f42513c40b47293c3a7ae00be3ca0c3c5c9db5bad8e00c2',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    policiesOnOpen: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    wages: '1b5a412101a6fa404c1c04ad84ccec46546fe06e82c1b4f4cb1c3612b82141ff',
    stateAtInit: '1ad3b332288acd6cd6fa6cc983b9f61c26122052b292955f9b48a32d953f99f2',
  },
  'town-v1 --infrastructure --districts 2': {
    manifest: '93e11f1d87c51ef3539b52504ff70f403702ba7c4397388068a80765913e9d07',
    initialWorld: '25d2be01cd3781398e69dcb641c1f9925f831c9acce06beaa1b4bf14f4de48c7',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: 'aecef5ed10471f72cc14914fec56661fb4ae7d27319fb9f906ab6d19bdbfcdc5',
    policiesOnOpen: 'aecef5ed10471f72cc14914fec56661fb4ae7d27319fb9f906ab6d19bdbfcdc5',
    wages: '1b5a412101a6fa404c1c04ad84ccec46546fe06e82c1b4f4cb1c3612b82141ff',
    stateAtInit: 'c2f07e1e3a5659d28cd6ec6586b75d84b58fef2e18de9be8236f8057947f7cef',
  },
  'town-v1 --districts 3': {
    manifest: '0b19460be033897407f3552d1336e39d932594299db251e21679eb4958f197fd',
    initialWorld: 'f2c633c927efd6f36551cb1790df901a259090c2fe08d83428936a5f45473efe',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '774c4bca44db047ed95fe63877c17381f8950741096183a5ad6ca88ef924d361',
    policiesOnOpen: '774c4bca44db047ed95fe63877c17381f8950741096183a5ad6ca88ef924d361',
    wages: '1b5a412101a6fa404c1c04ad84ccec46546fe06e82c1b4f4cb1c3612b82141ff',
    stateAtInit: '22f90b8446532c88744ffc4ff17b3db3a227ef26c0766603724dc4e4b3129112',
  },
  'town-v1 --initialization newcomers': {
    manifest: '9dd9fa7711f993501ae7daf30cc9df209ae3684c55e875065274a0972434f563',
    initialWorld: '0b148f904e83ede5b4fbcdc54fd9adaece13c70d29247123b2e507a159944911',
    residents: '6b40cb6cbb48ec29610547310342b120fc4bf86780edf2fa12179c441231b8ca',
    worldPolicies: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    policiesOnOpen: 'f9d85aa05300d8caa3465ab2e4826836afd728d1ff441107f6e84913b6d23e44',
    wages: '1b5a412101a6fa404c1c04ad84ccec46546fe06e82c1b4f4cb1c3612b82141ff',
    stateAtInit: 'f82a96fa156fe4121d14ad30b72eb86f6294d7efb1596d693b3f94d69005f968',
  },
};

test.each(Object.keys(CASES) as (keyof typeof CASES)[])(
  'v0 founding is byte-stable: %s',
  (name) => {
    const pins = founding(CASES[name]);
    // The runtime refuses to open a town whose recorded policies differ from the recomputed ones.
    expect(pins.policiesOnOpen).toBe(pins.worldPolicies);
    expect(pins).toEqual(PINNED[name]);
  },
);
