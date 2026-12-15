import type { OpenSocietyManifest } from '@aivilization/worker';
import { OpenSocietyRuntime, residentIds } from '@aivilization/worker';
import { loadResidentCredentials } from '../credentials';

/**
 * Opens a town for one operator command and loads its credentials, closing the runtime again if
 * loading fails (the same lifetime the CLI had before the command registry).
 *
 * A command that founds a town passes the manifest; every other command opens the town from its
 * files, and the runtime verifies it on open. Commands that only read committed records
 * (`metrics`, `verify-journal`) do not use this: they take no writer lock.
 */
export function openOperatorRuntime(
  root: string,
  manifest?: OpenSocietyManifest,
  options?: { readonly wakeStepGuardrail?: number },
) {
  const runtime = new OpenSocietyRuntime(root, manifest, undefined, options);
  try {
    const credentials = loadResidentCredentials(root, residentIds(runtime.state));
    return { runtime, credentials };
  } catch (error) {
    runtime.close();
    throw error;
  }
}
