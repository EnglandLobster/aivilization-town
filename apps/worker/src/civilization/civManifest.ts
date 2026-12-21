/**
 * The civilization directory and its manifest (W5 Wave 0, RFC W5 §4 文明目录, §6 S12).
 *
 * `<civ-root>/civilization.json` names the definition (id and digest), each member town's
 * directory, the enabled keys, `epochMs` and the founding instant. The coordinator is the one
 * writer; while it runs, nothing else may open any town below it. Each `towns/<townId>/` is an
 * ordinary open-society town directory that can be copied out and replayed alone (CV5).
 */
import { join } from 'node:path';

export const CIVILIZATION_MANIFEST_VERSION = 'civilization-manifest-v1' as const;
export const CIVILIZATION_MANIFEST_FILE = 'civilization.json';
export const CIVILIZATION_LEDGER_FILE = 'civilization-ledger.jsonl';
export const CIVILIZATION_TOWNS_DIR = 'towns';

export type CivilizationManifest = {
  readonly version: typeof CIVILIZATION_MANIFEST_VERSION;
  readonly definitionId: string;
  readonly definitionDigest: string;
  /** Town id → directory relative to the civilization root (`towns/<townId>`). */
  readonly towns: Readonly<Record<string, string>>;
  readonly enabledKeys: readonly string[];
  readonly epochMs: number;
  readonly foundedAt: number;
  /** Total active member towns in the civilization (optional for legacy manifests). */
  readonly townCount?: number;
  /** Active Outside World Node 0 valve scale derived from `townCount` or explicit override. */
  readonly outsideValveScale?: number;
};

export function civilizationPaths(root: string): {
  readonly manifest: string;
  readonly ledger: string;
  readonly town: (townId: string) => string;
} {
  return {
    manifest: join(root, CIVILIZATION_MANIFEST_FILE),
    ledger: join(root, CIVILIZATION_LEDGER_FILE),
    town: (townId) => join(root, CIVILIZATION_TOWNS_DIR, townId),
  };
}
