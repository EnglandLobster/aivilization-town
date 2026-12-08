import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BalanceOfPaymentsReport } from '@aivilization/economy';
import { forEachCommittedRecord } from '../journal';
import { digest } from '../jsonCommitments';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../state';
import type { OpenSocietyManifest } from '../types';
import { BALANCE_OF_PAYMENTS_POLICY } from './policy';
import { balanceOfPaymentsReportOf } from './committed';

/**
 * Offline BoP for an already-recorded town, read-only. The journal is folded with exactly the same
 * event ACL and the same economy fold as a live town; the manifest is only used to replay and its
 * digest is the original one, never the in-memory copy that carries the switch.
 *
 * This helper is deliberately outside the feature barrel so `state.ts` (which the journal imports)
 * never imports the journal back.
 */
export function replayBalanceOfPayments(input: {
  readonly manifest: OpenSocietyManifest;
  readonly commits: Iterable<Parameters<typeof applyOpenSocietyCommit>[1]>;
}): BalanceOfPaymentsReport {
  const manifest = input.manifest;
  const enabled: OpenSocietyManifest = {
    ...manifest,
    ...(manifest.balanceOfPaymentsPolicy === undefined
      ? { balanceOfPaymentsPolicy: BALANCE_OF_PAYMENTS_POLICY }
      : {}),
  };
  let state = initialOpenSocietyState(enabled);
  for (const commit of input.commits) state = applyOpenSocietyCommit(state, commit);
  if (state.balanceOfPayments === undefined)
    throw new Error('balance-of-payments-replay-unavailable');
  const originalDigest = digest(manifest);
  return {
    ...balanceOfPaymentsReportOf(state.balanceOfPayments),
    evidence: 'replay',
    source: {
      ...state.balanceOfPayments.source,
      manifestDigest: originalDigest,
    },
  };
}

/** Read a town directory and fold its committed journal; never writes to the directory. */
export function balanceOfPaymentsOfTown(root: string): BalanceOfPaymentsReport {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const commits: Parameters<typeof applyOpenSocietyCommit>[1][] = [];
  forEachCommittedRecord(root, (commit) => commits.push(commit));
  return replayBalanceOfPayments({ manifest, commits });
}
