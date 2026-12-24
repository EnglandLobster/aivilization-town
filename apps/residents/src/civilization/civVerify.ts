/**
 * `civ status` and `civ verify` (RFC W5 §6 S13, §4 CV5). Block Ⅰ owns this file. Both read a
 * stopped civilization directory and commit nothing.
 *
 * - `status`: the manifest, the ledger head, envelope counts by kind, the last checkpoint (each
 *   town's world sequence and chain head, the custody).
 * - `verify`: audits each town by itself (`operator/audit.ts`: books and replay), opens the ledger
 *   (the hash chain is checked from `genesis:<definition digest>`), then
 *   checks every envelope (CF1 latency, CV5b), every checkpoint's custody against the fold before
 *   it, and the ledger against each town's own journal (CV5a). Exits 1 on any failure.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  CIVILIZATION_MANIFEST_VERSION,
  civHistoryFailures,
  civLedgerEnvelopes,
  civLedgerGenesisHash,
  civilizationPaths,
  openCivLedger,
  townOutboxFromJournal,
  type CivilizationManifest,
} from '@aivilization/worker';
import { auditAt } from '../operator/audit';
import { print } from '../operator/command';
import type { CivSubcommand } from './civCli';

function openCivilization(root: string) {
  const paths = civilizationPaths(root);
  if (!existsSync(paths.manifest)) throw new Error('civ-manifest-missing');
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8')) as CivilizationManifest;
  if (manifest.version !== CIVILIZATION_MANIFEST_VERSION) throw new Error('civ-manifest-version');
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(manifest.definitionDigest),
    path: paths.ledger,
  });
  return { paths, manifest, ledger };
}

export const civStatus: CivSubcommand = ({ root }) => {
  const { manifest, ledger } = openCivilization(root);
  const records = ledger.records();
  const byKind: Record<string, number> = {};
  for (const envelope of civLedgerEnvelopes(records))
    byKind[envelope.kind] = (byKind[envelope.kind] ?? 0) + 1;
  const last = [...records].reverse().find((record) => record.kind === 'epoch');
  const townIds = Object.keys(manifest.towns).sort();
  print({
    definitionId: manifest.definitionId,
    towns: townIds,
    townCount: manifest.townCount ?? townIds.length,
    enabledKeys: manifest.enabledKeys,
    epochMs: manifest.epochMs,
    records: records.length,
    head: ledger.head(),
    envelopes: byKind,
    lastCheckpoint:
      last === undefined
        ? null
        : { epoch: last.epoch, endsAt: last.endsAt, towns: last.towns, custody: last.custody },
  });
};

export const civVerify: CivSubcommand = ({ root }) => {
  const { paths, manifest, ledger } = openCivilization(root);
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
