import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertTownDefinition,
  townDefinitionReference,
  verifiedTownDefinition,
  type OpenSocietyManifest,
  type TownDefinition,
} from '@aivilization/worker';

/**
 * Interface parsing for town-definition files (`init --definition FILE`, `definition check`). The
 * file is plain JSON; what makes it a definition is `assertTownDefinition`, whose message is kept
 * whole. Three distinct failures: the file is missing or unreadable, it is not JSON, or it is JSON
 * but not a valid definition.
 */
export function readTownDefinitionFile(path: string): TownDefinition {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error(`town-definition-file-not-found:${path}`);
    throw new Error(`town-definition-file-unreadable:${path}:${code ?? messageOf(error)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`town-definition-file-invalid-json:${path}:${messageOf(error)}`);
  }
  try {
    assertTownDefinition(value as TownDefinition);
  } catch (error) {
    // The validator's own message (`invalid-town-definition:<part>:<detail>`), prefixed by the file.
    throw new Error(`town-definition-file-rejected:${path}:${messageOf(error)}`);
  }
  return value as TownDefinition;
}

/**
 * The definition and effective policy terms a town in `root` records. The definition is verified
 * the way opening it would be; the policies are the manifest's `worldPolicies` (what the audit
 * needs to know a reference wage exists). Reads `manifest.json` only, so it takes no writer lock
 * and is safe while the town runs.
 */
export function readTownDirectoryAuditInput(root: string): {
  readonly definition: TownDefinition;
  readonly policies: Readonly<Record<string, unknown>>;
} {
  const manifest = readTownDirectoryManifest(root);
  return { definition: verifiedTownDefinition(manifest), policies: manifest.worldPolicies };
}

function readTownDirectoryManifest(root: string): OpenSocietyManifest {
  const path = join(root, 'manifest.json');
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error(`town-manifest-not-found:${path}`);
    throw error;
  }
  return JSON.parse(text) as OpenSocietyManifest;
}

/**
 * The definition the town in `root` records, verified the way opening it would be (a tampered or
 * unreferenced definition is refused); a town without one is v0. Reads `manifest.json` only, so it
 * takes no writer lock and is safe while the town runs.
 */
export function readTownDirectoryDefinition(root: string): TownDefinition {
  return verifiedTownDefinition(readTownDirectoryManifest(root));
}

/** What `definition show` prints: the definition as JSON, or only its `<id>@<digest>`. */
export function formatTownDefinition(definition: TownDefinition, digestOnly: boolean): string {
  return digestOnly
    ? `${townDefinitionReference(definition)}\n`
    : `${JSON.stringify(definition, null, 2)}\n`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
