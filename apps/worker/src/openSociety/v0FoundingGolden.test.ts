/**
 * Golden digests of v0 founding (town-definition refactor, step 0 guard rails): what `pnpm
 * residents init` writes for a fixed seed and count, and the world policies a town is checked
 * against when it opens. Every refactoring step must leave these bytes unchanged for v0 towns.
 *
 * HOW TO UPDATE THESE PINS. Only a change that is meant to alter what a new v0 town is may move
 * them, and it is then not a refactoring step: say so in the commit and explain each moved pin.
 * Captured at e7fd90ed (scale-foundation). The manifest pin leaves out the capability catalog and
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
    manifest: '5548dc23ec49098b15b003e8c69b335ad426cc1a4462bcf9dde30d1b6f1b435a',
    initialWorld: '6c4ab563c07fe3991181b42803e06eee1b2fa05fc859c95f39465c4ca4532f4d',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: '7e93440f850cfc172e7324692f81a3b3046cf73ac2b2aca20a695c5d5b9a55bc',
  },
  'town-interdependent-v1': {
    manifest: 'ecf551bb83316e8d5e02e27f7e15893b66fb91f3eb0c8e9a4e4877c349f63cbd',
    initialWorld: '736ab9ee5fe477f9e4eeffadcc8c9f9ceb4dc81249c68a85dec070f2e5b0de8e',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: 'd0c4b71bfd8e44048ae3337a12f9bbedbc9fdb1542458b4f7dde0aac9836ca42',
  },
  'town-v1 --infrastructure --districts 2': {
    manifest: '53e805b1dfb836a5073064ab90d2b48dce867d895677ba1008a94f128d404467',
    initialWorld: '68b396b372b3531f037342fcaaf8a9525b90365747adc99fa6bba5817652ae07',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6a5615414d71931c59ae5a021514fc078e989d4d25016e2f8be34103757e4917',
    policiesOnOpen: '6a5615414d71931c59ae5a021514fc078e989d4d25016e2f8be34103757e4917',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: 'f0a3a2aef6f6018df7a0899343f605251ffee059ce326cba703020c3a91c4a4d',
  },
  'town-v1 --districts 3': {
    manifest: 'd517a83eb20fa2beab041a21107dcf6a520e1edb91dc5a1ec8730c0c6b07e7cc',
    initialWorld: '65992a8b89495a56f5b8164edbf4805816357c38d97560afe04e53324c489554',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: 'c9e061dd234143b4208e2b7217301b4c3a7ee7a6805693e65082e208ce2c994e',
    policiesOnOpen: 'c9e061dd234143b4208e2b7217301b4c3a7ee7a6805693e65082e208ce2c994e',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: '96da9a35ab80f0b1d3e2ef4d7858149a3c3fed303ad4a326a4470fdd18ee789c',
  },
  'town-v1 --initialization newcomers': {
    manifest: 'befb4f7c8ca64fc809a307b4c65d58636fcbedd9e8579049e8f4814bb330fb55',
    initialWorld: '66ae6b251d3c902326aee679fcff4b22804641ed67b60a4c475179993f02aa2e',
    residents: '6b40cb6cbb48ec29610547310342b120fc4bf86780edf2fa12179c441231b8ca',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: '5f8b5dae718c6e4a8023a21d9314c5f39753412d4f9294a2f49ac3daddeee9cf',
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
