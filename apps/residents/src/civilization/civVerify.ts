/**
 * `civ verify`: audits each town of a stopped civilization by itself (`operator/audit.ts`: books and
 * replay), opens the ledger (the hash chain is checked from the definition's digest), then checks every
 * envelope, every checkpoint's custody against the fold before it, and the ledger against each
 * town's own journal. Exits 1 on any failure; commits nothing.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  CIVILIZATION_MANIFEST_VERSION,
  civHistoryFailures,
  civLedgerGenesisHash,
  civilizationPaths,
  openCivLedger,
  townOutboxFromJournal,
  type CivilizationManifest,
} from '@aivilization/worker';
import { auditAt } from '../operator/audit';
import { print } from '../operator/command';
import type { CivSubcommand } from './civCli';

export const civVerify: CivSubcommand = ({ root }) => {
  const paths = civilizationPaths(root);
  if (!existsSync(paths.manifest)) throw new Error('civ-manifest-missing');
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8')) as CivilizationManifest;
  if (manifest.version !== CIVILIZATION_MANIFEST_VERSION) throw new Error('civ-manifest-version');
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(manifest.definitionDigest),
    path: paths.ledger,
  });
  const townIds = Object.keys(manifest.towns).sort();
  const towns = Object.fromEntries(townIds.map((townId) => [townId, auditAt(paths.town(townId))]));
  const failures = [
    ...townIds.flatMap((townId) => towns[townId]!.faults.map((fault) => `${townId}: ${fault}`)),
    ...civHistoryFailures({
      epochMs: manifest.epochMs,
      records: ledger.records(),
      townOutboxes: Object.fromEntries(
        townIds.map((townId) => [townId, townOutboxFromJournal(paths.town(townId))]),
      ),
    }),
  ];
  print({
    ok: failures.length === 0,
    records: ledger.records().length,
    head: ledger.head(),
    towns,
    failures,
  });
  if (failures.length > 0) process.exitCode = 1;
};
