import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  auditBrainLedger,
  readBrainLedger,
  type BrainLedgerLine,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { print, type OperatorCommand } from './command';

/**
 * `brain-tiers show`: the operator's view of heterogeneous-brain-v1 (RFC W4 §6 "Ⅲ（0）").
 *
 * Read-only and for the operator only: residents have no tier operation and never see a tier. It
 * reads the operator ledger beside the journal (`brain-tier-ledger.jsonl`) and, with `--json`
 * omitted, prints the summary; `brain-tiers audit` also replays the journal from genesis and
 * counts disagreements between the ledger and its recomputation (AC6: zero).
 */
export function summarizeBrainLedger(lines: readonly BrainLedgerLine[]) {
  const current = new Map<string, string>();
  const changes: Record<string, number> = {};
  const significant: Record<string, number> = {};
  const wakes = new Map<string, { tier: string; model: string; wakes: number; tokens: number }>();
  let promotions = 0;
  let head = 0;
  for (const line of lines) {
    if (line.kind === undefined || line.kind === 'tier') {
      if (line.basis === 'routing') continue;
      current.set(line.residentId, line.to);
      const key = `${line.from ?? '-'}>${line.to}`;
      changes[key] = (changes[key] ?? 0) + 1;
    } else if (line.kind === 'significant')
      significant[line.event] = (significant[line.event] ?? 0) + 1;
    else if (line.kind === 'promotion') promotions++;
    else if (line.kind === 'head') head = Math.max(head, line.revision);
    else if (line.kind === 'wake') {
      const key = `${line.routingId}|${line.tier}|${line.model}`;
      const row = wakes.get(key) ?? { tier: line.tier, model: line.model, wakes: 0, tokens: 0 };
      row.wakes++;
      row.tokens += (line.promptTokens ?? 0) + (line.completionTokens ?? 0);
      wakes.set(key, row);
    }
  }
  const byTier: Record<string, number> = { A: 0, B: 0, C: 0 };
  for (const tier of current.values()) byTier[tier] = (byTier[tier] ?? 0) + 1;
  return {
    scannedThrough: head,
    residentsByLastTier: byTier,
    tierChanges: changes,
    significantEvents: significant,
    promotions,
    // One row per run configuration: runs with different routing are never pooled (AC7).
    wakes: [...wakes.entries()].map(([key, row]) => ({ routingId: key.split('|')[0], ...row })),
  };
}

export const brainTiersCommand: OperatorCommand = {
  name: 'brain-tiers',
  help: [
    '  brain-tiers show|audit --root DIR',
    '          operator only (heterogeneous-brain-v1): the tier ledger beside the journal; residents never see a tier;',
    '          audit replays the journal from genesis and counts ledger disagreements (expected 0)',
  ],
  run({ root, positionals }) {
    const action = positionals[0] ?? 'show';
    if (action !== 'show' && action !== 'audit') throw new Error('brain-tiers: show or audit');
    const manifest = JSON.parse(
      readFileSync(join(root, 'manifest.json'), 'utf8'),
    ) as OpenSocietyManifest;
    if (manifest.policy.brainTiers === undefined) {
      print({ enabled: false, reason: 'heterogeneous-brain-v1 is not enabled in this town' });
      return;
    }
    const lines = readBrainLedger(root);
    const summary = summarizeBrainLedger(lines);
    print({
      enabled: true,
      policy: manifest.policy.brainTiers,
      ...summary,
      ...(action === 'audit'
        ? { audit: auditBrainLedger({ rootDir: root, manifest, lines }) }
        : {}),
    });
  },
};
