/**
 * The canonical bank loan in `observation-facts-v5` (W3.F; W2b county soak P2-1).
 *
 * A county-v2b resident borrows through the bank and the daily settlement collects a payment. The
 * frozen v4 reader still counts `LoanIssued`/`LoanRepaid` as untranslated (v1–v4 never drift); the
 * v5 reader turns both into `bank-loan` facts, so its untranslated count is zero.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { parseObservationFactStreamV5 } from '@aivilization/observability';
import { forEachCommittedRecord } from '../../journal';
import { createTownManifest } from '../../runProfile';
import { OpenSocietyRuntime } from '../../runtime';
import type { OpenSocietyCommit } from '../../types';
import { observationFactsV4OfCommits, observationFactsV5OfCommits } from './translate';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test(
  'v5 reads LoanIssued and LoanRepaid as bank-loan facts; v4 is unchanged',
  { timeout: 120_000 },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'w3f-loan-'));
    roots.push(root);
    const manifest = createTownManifest({ profile: 'county-v2b', count: 150, seed: 'w3f-loan' });
    const runtime = new OpenSocietyRuntime(root, manifest);
    const borrower = manifest.residents[0]!.id;
    runtime.beginTurn(borrower);
    const borrowed = runtime.invoke(borrower, {
      name: 'world.borrow',
      arguments: { amount: 50 },
      requestId: 'w3f-loan-borrow',
    });
    runtime.finishTurn(borrower, { summary: 'w3f loan test' });
    expect(borrowed.ok, (borrowed as { error?: string }).error).toBe(true);
    for (let step = 0; step < 4; step += 1)
      expect(runtime.advanceTime(6 * 3_600_000, `w3f-loan-advance-${step}`).ok).toBe(true);
    runtime.close();
    const commits: OpenSocietyCommit[] = [];
    forEachCommittedRecord(root, (commit) => commits.push(commit));
    const types = new Set(
      commits.flatMap((commit) => (commit.worldEvents ?? []).map((e) => e.type)),
    );
    expect(types.has('LoanIssued')).toBe(true);
    expect(types.has('LoanRepaid')).toBe(true);

    const v4 = observationFactsV4OfCommits(manifest, commits).stream;
    expect(v4.untranslated.byEventType['LoanIssued']).toBe(1);
    expect(v4.untranslated.byEventType['LoanRepaid']).toBeGreaterThanOrEqual(1);

    const v5 = parseObservationFactStreamV5(observationFactsV5OfCommits(manifest, commits).stream);
    expect(v5.untranslated).toEqual({ total: 0, byEventType: {} });
    const loans = v5.facts.filter((fact) => fact.kind === 'bank-loan') as {
      residentId?: string;
      change?: string;
      amount?: number;
    }[];
    expect(loans[0]).toMatchObject({ residentId: borrower, change: 'issued', amount: 50 });
    expect(loans.slice(1).length).toBeGreaterThanOrEqual(1);
    for (const payment of loans.slice(1)) expect(['payment', 'repaid']).toContain(payment.change);
  },
);
