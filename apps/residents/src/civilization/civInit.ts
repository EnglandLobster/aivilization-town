/**
 * `civ init --root CIV_DIR --preset civilization-2024-g2 [--residents-per-town 40..300] [--seed S]
 * [--wake-lookahead-minutes N]`, or `--town-count N` for N towns in rings (RFC W5 §3 建镇入口, §4 文明目录).
 *
 * Founds every member town of the preset under `towns/<townId>/`, each the ordinary way (`init`'s
 * own founding path, the member definition and default life/vitality/reply-wake/social-need
 * terms), plus `scale-engine-v3`. Then it writes `civilization.json`. The ledger file is created by the first
 * epoch. A preset that fails CF1–CF6, or a directory that already holds a civilization, is refused.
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
import { foundingManifest } from '../operator/founding';
import type { OperatorValues } from '../operator/options';
import { openOperatorRuntime } from '../operator/runtime';
import type { CivSubcommand } from './civCli';

/** One member town's founding manifest, exactly as `civ init` founds it. */
export function civMemberManifest(
  civilizationId: string,
  townId: string,
  definition: TownDefinition,
  values: OperatorValues,
): OpenSocietyManifest {
  const {
    count: _count,
    'town-count': _townCount,
    'residents-per-town': _residentsPerTown,
    profile: _profile,
    ...rest
  } = values;
  void _count;
  void _townCount;
  void _residentsPerTown;
  void _profile;
  return foundingManifest(
    {
      ...rest,
      // The member's county seed is the preset's; the town's own seed names the member.
      seed: `${civilizationId}/${townId}:${values.seed ?? 'default'}`,
      engine: 'scale-engine-v3',
    },
    definition,
    COUNTY_G2_PUBLIC_OFFICES,
  );
}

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
  const rawTownCount = values['town-count'];
  const presetName =
    values.preset ??
    values.profile ??
    (rawTownCount !== undefined ? 'civilization-ntown-g2' : undefined);
  if (presetName === undefined) throw new Error('civ-init-needs-preset');
  if (values.definition !== undefined) throw new Error('civ-member-definition-is-the-preset');
  if (values.preset !== undefined && values.profile !== undefined)
    throw new Error('civ-member-definition-is-the-preset');
  assertCivilizationRootFree(root);
  const rawCount = values['residents-per-town'] ?? values.count;
  const preset = civilizationPreset(presetName, {
    ...(rawCount === undefined ? {} : { count: integer(rawCount, 1, 2000) }),
    ...(values.seed === undefined ? {} : { seed: values.seed }),
    ...(rawTownCount === undefined ? {} : { townCount: integer(rawTownCount, 2, 100) }),
  });
  const paths = civilizationPaths(root);
  const keys: string[] = [];
  const towns: Record<string, { residents: number; townDefinition: unknown }> = {};
  for (const [townId, definition] of Object.entries(preset.towns).sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const manifest = civMemberManifest(preset.definition.id, townId, definition, values);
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
