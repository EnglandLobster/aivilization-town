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
    manifest: 'b56f2f0942e1138fe06e3a80dccececa673a7ff7b52687e8af67b1858fb31dcd',
    initialWorld: '6c4ab563c07fe3991181b42803e06eee1b2fa05fc859c95f39465c4ca4532f4d',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: 'aa2c4db594d60f859236482181d743ed307fefa4752486a2af830873ebc0f021',
  },
  'town-interdependent-v1': {
    manifest: '63c83cf495d6b8022a00c33b0848d6712b390f7e22b98288dd9016068e4b4b7b',
    initialWorld: '736ab9ee5fe477f9e4eeffadcc8c9f9ceb4dc81249c68a85dec070f2e5b0de8e',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: 'db7f10b6af3dad9c56d9e55c473cd3f90ecc5cfb1f5cfe67217a463a011207a5',
  },
  'town-v1 --infrastructure --districts 2': {
    manifest: '4edbbd924a2a400d8877c8ae7a63eef7fb027be2e019296b99cd7418dd76fb30',
    initialWorld: '68b396b372b3531f037342fcaaf8a9525b90365747adc99fa6bba5817652ae07',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: '6a5615414d71931c59ae5a021514fc078e989d4d25016e2f8be34103757e4917',
    policiesOnOpen: '6a5615414d71931c59ae5a021514fc078e989d4d25016e2f8be34103757e4917',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: '9cd867c755da21100b50dc5070fc05dd3829839c220ffc5351e9a5a4ddce2e35',
  },
  'town-v1 --districts 3': {
    manifest: '8429b38599b04ba0b0750ad163268dee9225391c3fb5fb2471f14e5eb693e427',
    initialWorld: '65992a8b89495a56f5b8164edbf4805816357c38d97560afe04e53324c489554',
    residents: '0e96f3b026c221634111bb6f0911689437f97706eefcb546c4bab87213ca7eda',
    worldPolicies: 'c9e061dd234143b4208e2b7217301b4c3a7ee7a6805693e65082e208ce2c994e',
    policiesOnOpen: 'c9e061dd234143b4208e2b7217301b4c3a7ee7a6805693e65082e208ce2c994e',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: '6f47945f0dbc601bbb57826d896669c14edfe6070c6b6861b7ccb161b644af90',
  },
  'town-v1 --initialization newcomers': {
    manifest: '1807db8411564c276d3a5f16ac017b19e30f2cce3e8c3f6e30e488dabfe19615',
    initialWorld: '66ae6b251d3c902326aee679fcff4b22804641ed67b60a4c475179993f02aa2e',
    residents: '6b40cb6cbb48ec29610547310342b120fc4bf86780edf2fa12179c441231b8ca',
    worldPolicies: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    policiesOnOpen: '6e2f2ff67fbdf8a510035ff9543991053361d28dc4710111b5da3e739c05e65b',
    wages: 'd2604a28b2b27bfbb213bfd34fe3b935ac7513e78010a2c811dd24de34ad6280',
    stateAtInit: 'a93155ddaaa5357f906a6a07871d62a1a21e5a52f78811433c69f4ec5f8f4321',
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
