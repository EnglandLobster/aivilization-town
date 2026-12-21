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
  civilization2024V5,
  CIVILIZATION_2024_V5_ID,
  CIV_V5_DEFAULT_TOWN_SIZE,
} from '@aivilization/content/civilization2024V5';
import {
  civilization10TownG2,
  civilization2024G2,
  civilization2024G2V2,
  civilization2024G2X10,
  civilizationNTownG2,
  CIVILIZATION_10TOWN_G2_ID,
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_2024_G2_V2_ID,
  CIVILIZATION_2024_G2_X10_ID,
  CIVILIZATION_NTOWN_G2_ID,
  CIVILIZATION_NTOWN_G2_PREFIX,
  CIV_G2_DEFAULT_SEED,
  CIV_G2_TOWN_SIZE,
  DEFAULT_TEN_TOWN_RESIDENTS_PER_TOWN,
} from '@aivilization/content/civilization2024G2';
import { COUNTY_V2_DEFAULT_SEED, type CountyV2Size } from '@aivilization/content/countyTown2024V2';
import {
  civilizationDefinitionDigest,
  civilizationFoundingFailures,
  computeOutsideValveScale,
  type CivilizationDefinition,
  type TownDefinition,
} from '@aivilization/world';
import {
  CIVILIZATION_MANIFEST_VERSION,
  CIVILIZATION_TOWNS_DIR,
  civilizationPaths,
  type CivilizationManifest,
} from './civManifest';

export {
  CIVILIZATION_10TOWN_G2_ID,
  CIVILIZATION_2024_G2_V2_ID,
  CIVILIZATION_2024_G2_X10_ID,
  CIVILIZATION_NTOWN_G2_ID,
  CIVILIZATION_NTOWN_G2_PREFIX,
};

export const CIV_PRESETS = [
  CIVILIZATION_2024_V5_ID,
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_2024_G2_V2_ID,
  CIVILIZATION_2024_G2_X10_ID,
  CIVILIZATION_10TOWN_G2_ID,
  CIVILIZATION_NTOWN_G2_ID,
] as const;
/** Member sizes the civ-v5 preset supports (its members derive from the county opening). */
export const CIV_V5_MEMBER_SIZES: readonly number[] = [150, 300];

export type CivilizationPreset = {
  readonly definition: CivilizationDefinition;
  readonly digest: string;
  readonly towns: Readonly<Record<string, TownDefinition>>;
};

/** A preset by name, for `count` people per town and a county seed; refuses CF1–CF6 failures. */
export function civilizationPreset(
  name: string,
  options: {
    readonly count?: number;
    readonly seed?: string;
    readonly townCount?: number;
    readonly outsideValveScale?: number;
  } = {},
): CivilizationPreset {
  if (name === CIVILIZATION_10TOWN_G2_ID) {
    const residentsPerTown = options.count ?? DEFAULT_TEN_TOWN_RESIDENTS_PER_TOWN;
    if (options.townCount !== undefined && options.townCount !== 10) {
      const built = civilizationNTownG2(options.townCount, {
        residentsPerTown,
        ...(options.seed === undefined ? {} : { seed: options.seed }),
        ...(options.outsideValveScale === undefined
          ? {}
          : { outsideValveScale: options.outsideValveScale }),
      });
      const failures = civilizationFoundingFailures(built.definition, Object.values(built.towns));
      if (failures.length > 0) throw new Error(`civ-founding-refused:${failures.join(',')}`);
      return {
        definition: built.definition,
        digest: civilizationDefinitionDigest(built.definition),
        towns: built.towns,
      };
    }
    const built = civilization10TownG2({
      residentsPerTown,
      ...(options.seed === undefined ? {} : { seed: options.seed }),
      ...(options.outsideValveScale === undefined
        ? {}
        : { outsideValveScale: options.outsideValveScale }),
    });
    const failures = civilizationFoundingFailures(built.definition, Object.values(built.towns));
    if (failures.length > 0) throw new Error(`civ-founding-refused:${failures.join(',')}`);
    return {
      definition: built.definition,
      digest: civilizationDefinitionDigest(built.definition),
      towns: built.towns,
    };
  }
  if (name === CIVILIZATION_NTOWN_G2_ID) {
    const townCount = options.townCount ?? 10;
    const residentsPerTown = options.count ?? DEFAULT_TEN_TOWN_RESIDENTS_PER_TOWN;
    const built = civilizationNTownG2(townCount, {
      residentsPerTown,
      ...(options.seed === undefined ? {} : { seed: options.seed }),
      ...(options.outsideValveScale === undefined
        ? {}
        : { outsideValveScale: options.outsideValveScale }),
    });
    const failures = civilizationFoundingFailures(built.definition, Object.values(built.towns));
    if (failures.length > 0) throw new Error(`civ-founding-refused:${failures.join(',')}`);
    return {
      definition: built.definition,
      digest: civilizationDefinitionDigest(built.definition),
      towns: built.towns,
    };
  }
  if (
    name === CIVILIZATION_2024_G2_ID ||
    name === CIVILIZATION_2024_G2_V2_ID ||
    name === CIVILIZATION_2024_G2_X10_ID
  ) {
    const count = options.count ?? CIV_G2_TOWN_SIZE;
    if (count !== CIV_G2_TOWN_SIZE) throw new Error(`civ-g2-unsupported-size:${count}`);
    const seed = options.seed ?? CIV_G2_DEFAULT_SEED;
    const { definition, towns } =
      name === CIVILIZATION_2024_G2_X10_ID
        ? civilization2024G2X10(seed)
        : name === CIVILIZATION_2024_G2_V2_ID
          ? civilization2024G2V2(seed)
          : civilization2024G2(seed);
    const failures = civilizationFoundingFailures(definition, Object.values(towns));
    if (failures.length > 0) throw new Error(`civ-founding-refused:${failures.join(',')}`);
    return { definition, digest: civilizationDefinitionDigest(definition), towns };
  }
  if (name !== CIVILIZATION_2024_V5_ID) throw new Error(`unknown-civ-preset:${name}`);
  const count = options.count ?? CIV_V5_DEFAULT_TOWN_SIZE;
  if (!CIV_V5_MEMBER_SIZES.includes(count)) throw new Error(`civ-v5-unsupported-size:${count}`);
  const { definition, towns } = civilization2024V5(
    count as CountyV2Size,
    options.seed ?? COUNTY_V2_DEFAULT_SEED,
  );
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
  const outsideValveScale =
    preset.definition.outsideValveScale ?? computeOutsideValveScale(townCount);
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
    outsideValveScale,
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
