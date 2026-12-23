/**
 * Founding a civilization directory (W5.F, RFC W5 §3 建镇入口, §4 文明目录). Pure data plus two
 * small file helpers; the operator CLI (`civ init`) founds each member town the ordinary way.
 *
 * A preset names the civilization definition and its member town definitions for one size and
 * seed. Founding refuses a preset that fails CF1–CF6 (`civilizationFoundingFailures`), and a
 * directory that already holds a civilization: a civilization is never re-founded in place.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  CIVILIZATION_PRESETS,
  civilizationOf,
  type CivilizationPresetId,
} from '@aivilization/content/civilization2024G2';
import {
  civilizationDefinitionDigest,
  civilizationFoundingFailures,
  type CivilizationDefinition,
  type TownDefinition,
} from '@aivilization/world';
import {
  CIVILIZATION_MANIFEST_VERSION,
  CIVILIZATION_TOWNS_DIR,
  civilizationPaths,
  type CivilizationManifest,
} from './civManifest';

export type CivilizationPreset = {
  readonly definition: CivilizationDefinition;
  readonly digest: string;
  readonly towns: Readonly<Record<string, TownDefinition>>;
};

/** A preset by name, for `count` people per town and a seed; refuses CF1–CF6 failures. */
export function civilizationPreset(
  name: string,
  options: {
    readonly count?: number;
    readonly seed?: string;
    readonly townCount?: number;
  } = {},
): CivilizationPreset {
  if (!(CIVILIZATION_PRESETS as readonly string[]).includes(name))
    throw new Error(`unknown-civ-preset:${name}`);
  const { count, seed, townCount } = options;
  const { definition, towns } = civilizationOf(name as CivilizationPresetId, {
    ...(count === undefined ? {} : { residentsPerTown: count }),
    ...(seed === undefined ? {} : { seed }),
    ...(townCount === undefined ? {} : { townCount }),
  });
  const failures = civilizationFoundingFailures(definition, Object.values(towns));
  if (failures.length > 0) throw new Error(`civ-founding-refused:${failures.join(',')}`);
  return { definition, digest: civilizationDefinitionDigest(definition), towns };
}

/** The manifest of a civilization whose member towns are founded under `root`. */
export function civilizationManifestFor(
  preset: CivilizationPreset,
  enabledKeys: readonly string[],
): CivilizationManifest {
  const townCount = preset.definition.townCount ?? preset.definition.towns.length;
  return {
    version: CIVILIZATION_MANIFEST_VERSION,
    definitionId: preset.definition.id,
    definitionDigest: preset.digest,
    towns: Object.fromEntries(
      Object.keys(preset.towns)
        .sort()
        .map((townId) => [townId, `${CIVILIZATION_TOWNS_DIR}/${townId}`]),
    ),
    enabledKeys: [...new Set(enabledKeys)].sort(),
    epochMs: preset.definition.epochMs,
    foundedAt: preset.definition.startsAt,
    townCount,
  };
}

/** Refuses a directory that already holds a civilization manifest. */
export function assertCivilizationRootFree(root: string): void {
  if (existsSync(civilizationPaths(root).manifest)) throw new Error('civ-already-founded');
}

export function writeCivilizationManifest(root: string, manifest: CivilizationManifest): void {
  const path = civilizationPaths(root).manifest;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
}

export function readCivilizationManifest(root: string): CivilizationManifest {
  const path = civilizationPaths(root).manifest;
  if (!existsSync(path)) throw new Error('civ-manifest-missing');
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as CivilizationManifest;
  if (manifest.version !== CIVILIZATION_MANIFEST_VERSION) throw new Error('civ-manifest-version');
  return manifest;
}
