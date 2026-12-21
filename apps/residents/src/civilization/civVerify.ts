/**
 * `civ status` and `civ verify` (RFC W5 §6 S13, §4 CV5). Block Ⅰ owns this file. Both read a
 * stopped civilization directory and write nothing.
 *
 * - `status`: the manifest, the ledger head, envelope counts by kind, the last checkpoint (each
 *   town's world sequence and chain head, the custody).
 * - `verify`: opens the ledger (the hash chain is checked from `genesis:<definition digest>`), then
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
    outsideValveScale: manifest.outsideValveScale ?? null,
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
  const townOutboxes = Object.fromEntries(
    Object.keys(manifest.towns)
      .sort()
      .filter((townId) => existsSync(paths.town(townId)))
      .map((townId) => [townId, townOutboxFromJournal(paths.town(townId))]),
  );
  const failures = civHistoryFailures({
    epochMs: manifest.epochMs,
    records: ledger.records(),
    townOutboxes,
  });
  print({
    ok: failures.length === 0,
    records: ledger.records().length,
    head: ledger.head(),
    townsChecked: Object.keys(townOutboxes),
    failures,
  });
  if (failures.length > 0) process.exitCode = 1;
};
