/**
 * `civ init --root CIV_DIR --preset civilization-2024-g2 [--count 40..300] [--seed S]`, or
 * `--town-count N` for N towns in rings: every member under `towns/<townId>/`, each founded as `init`
 * founds one, and `civilization.json`. The ledger is created by the first epoch. A directory that
 * already holds a civilization is refused.
 */
import {
  assertCivilizationRootFree,
  COUNTY_G2_PUBLIC_OFFICES,
  civilizationManifestFor,
  civilizationPaths,
  civilizationPreset,
  writeCivilizationManifest,
  type OpenSocietyManifest,
  type TownDefinition,
} from '@aivilization/worker';
import { integer, print } from '../operator/command';
import { foundingManifest } from '../operator/init';
import { openOperatorRuntime } from '../operator/runtime';
import type { CivSubcommand } from './civCli';

/** One member town's founding manifest, exactly as `civ init` founds it. */
export const civMemberManifest = (
  civilizationId: string,
  townId: string,
  definition: TownDefinition,
  seed?: string,
): OpenSocietyManifest =>
  foundingManifest({
    definition,
    // The member's county seed is the preset's; the town's own seed names the member.
    seed: `${civilizationId}/${townId}:${seed ?? 'default'}`,
    engine: 'scale-engine-v3',
    ...COUNTY_G2_PUBLIC_OFFICES,
  });

function civEnabledKeysOf(
  definition: TownDefinition,
  manifest: OpenSocietyManifest,
): readonly string[] {
  const result: string[] = [];
  const civ = definition.civ;
  if (civ?.trade?.federation !== undefined) result.push('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined) result.push('inter-town-trade-v2');
  if (civ?.migration?.migration !== undefined) result.push('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) result.push('town-gazette-v1');
  if (manifest.policy.bankDistribution !== undefined) result.push('bank-capital-distribution-v1');
  if (manifest.policy.scaleEngine !== undefined) result.push('scale-engine-v3');
  return result;
}

export const civInit: CivSubcommand = ({ root, values }) => {
  const { count, preset: named, seed, 'town-count': townCount } = values;
  const presetName = named ?? (townCount === undefined ? undefined : 'civilization-ntown-g2');
  if (presetName === undefined) throw new Error('civ-init-needs-preset');
  assertCivilizationRootFree(root);
  const preset = civilizationPreset(presetName, {
    ...(count === undefined ? {} : { count: integer(count, 1, 2000) }),
    ...(seed === undefined ? {} : { seed }),
    ...(townCount === undefined ? {} : { townCount: integer(townCount, 2, 100) }),
  });
  const paths = civilizationPaths(root);
  const keys: string[] = [];
  const towns: Record<string, { residents: number; townDefinition: unknown }> = {};
  for (const [townId, definition] of Object.entries(preset.towns).sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const manifest = civMemberManifest(preset.definition.id, townId, definition, seed);
    const { runtime } = openOperatorRuntime(paths.town(townId), manifest);
    try {
      keys.push(...civEnabledKeysOf(definition, runtime.manifest));
      towns[townId] = {
        residents: runtime.manifest.residents.length,
        townDefinition: runtime.manifest.provenance.townDefinition ?? null,
      };
    } finally {
      runtime.close();
    }
  }
  const manifest = civilizationManifestFor(preset, keys);
  writeCivilizationManifest(root, manifest);
  print({ root, civilization: manifest, towns });
};
