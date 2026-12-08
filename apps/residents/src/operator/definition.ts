import { resolve } from 'node:path';
import { TOWN_DEFINITION_V0 } from '@aivilization/worker';
import {
  formatTownDefinition,
  readTownDefinitionFile,
  readTownDirectoryDefinition,
} from '../townDefinitionFile';
import type { OperatorCommand } from './command';

/** `definition show|check` — exports, verifies and validates town definitions. */
export const definitionCommand: OperatorCommand = {
  name: 'definition',
  help: [
    '  definition show v0 [--digest]       (print the built-in aivilization-v0 definition as JSON: the starting point for a new one)',
    '  definition show --root DIR [--digest] (the definition a town records, verified as on open; aivilization-v0 when it records',
    '                                      none; reads manifest.json only, safe while the town runs)',
    '  definition check FILE               (validate a definition file without founding a town)',
    "          --digest, and check, print id@digest (sha256 of the definition's canonical JSON) instead of the JSON",
  ],
  run({ root, positionals, values }) {
    const [action, argument, extra] = positionals;
    if (action === 'show' && (argument === undefined || argument === 'v0') && extra === undefined) {
      const definition = argument === 'v0' ? TOWN_DEFINITION_V0 : readTownDirectoryDefinition(root);
      process.stdout.write(formatTownDefinition(definition, values.digest === true));
      return;
    }
    if (action === 'check' && argument !== undefined && extra === undefined) {
      process.stdout.write(formatTownDefinition(readTownDefinitionFile(resolve(argument)), true));
      return;
    }
    throw new Error(
      'definition-usage: definition show v0 [--digest] | definition show --root DIR [--digest] | definition check FILE',
    );
  },
};
