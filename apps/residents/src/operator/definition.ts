import { resolve } from 'node:path';
import {
  auditTownDefinition,
  auditTownDefinitionV2,
  formatDefinitionAuditReport,
  formatDefinitionAuditV2Report,
  TOWN_DEFINITION_V0,
} from '@aivilization/worker';
import {
  formatTownDefinition,
  readTownDefinitionFile,
  readTownDirectoryAuditInput,
  readTownDirectoryDefinition,
} from '../townDefinitionFile';
import type { OperatorCommand } from './command';

/** `definition show|check|audit` — exports, verifies and statically audits town definitions. */
export const definitionCommand: OperatorCommand = {
  name: 'definition',
  help: [
    '  definition show v0 [--digest]       (print the built-in aivilization-v0 definition as JSON: the starting point for a new one)',
    '  definition show --root DIR [--digest] (the definition a town records, verified as on open; aivilization-v0 when it records',
    '                                      none; reads manifest.json only, safe while the town runs)',
    '  definition check FILE               (validate a definition file without founding a town)',
    '  definition audit v0 | FILE [--json] (static findings only: process graph, units, no-arbitrage, demand reachability,',
    '                                      materials and premises references; never blocks loading; a definition that',
    '                                      declares w1.auditGate is audited with definition-audit-v2 instead)',
    '  definition audit --root DIR [--json] (audit the definition plus the effective terms a founded town records;',
    '                                      reads manifest.json only, safe while the town runs)',
    "          --digest, and check, print id@digest (sha256 of the definition's canonical JSON) instead of the JSON",
  ],
  run({ root, positionals, values }) {
    const [action, argument, extra] = positionals;
    if (values.json === true && action !== 'audit')
      throw new Error('json-option-requires-definition-audit');
    if (action === 'show' && (argument === undefined || argument === 'v0') && extra === undefined) {
      const definition = argument === 'v0' ? TOWN_DEFINITION_V0 : readTownDirectoryDefinition(root);
      process.stdout.write(formatTownDefinition(definition, values.digest === true));
      return;
    }
    if (action === 'check' && argument !== undefined && extra === undefined) {
      process.stdout.write(formatTownDefinition(readTownDefinitionFile(resolve(argument)), true));
      return;
    }
    if (action === 'audit' && extra === undefined) {
      if (values.digest === true)
        throw new Error('definition-audit-usage: --digest is for show/check');
      const auditInput =
        argument === 'v0'
          ? { definition: TOWN_DEFINITION_V0 }
          : argument !== undefined
            ? { definition: readTownDefinitionFile(resolve(argument)) }
            : readTownDirectoryAuditInput(root);
      // A definition that declares the gate is audited with the rules the gate enforces.
      const report =
        auditInput.definition.w1?.auditGate === undefined
          ? auditTownDefinition(auditInput)
          : auditTownDefinitionV2(auditInput);
      process.stdout.write(
        values.json === true
          ? `${JSON.stringify(report, null, 2)}\n`
          : report.version === 'definition-audit-v2'
            ? formatDefinitionAuditV2Report(report)
            : formatDefinitionAuditReport(report),
      );
      return;
    }
    throw new Error(
      'definition-usage: definition show v0 [--digest] | definition show --root DIR [--digest] | definition check FILE | definition audit v0 | FILE | --root DIR [--json]',
    );
  },
};
