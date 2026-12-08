import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSocietyMetrics, forEachCommittedRecord } from '@aivilization/worker';
import type { OpenSocietyManifest } from '@aivilization/worker';
import { print, type OperatorCommand } from './command';

/**
 * `metrics` — read-only emergence metrics from the journal.
 *
 * Takes no writer lock and never changes the town: committed lines only, and an incomplete tail
 * written by a live writer is not yet a fact (reading stops before it).
 */
export const metricsCommand: OperatorCommand = {
  name: 'metrics',
  help: [
    '  metrics --root DIR                  (read-only emergence metrics from the journal; safe while a town runs)',
  ],
  run({ root }) {
    const manifest = JSON.parse(
      readFileSync(join(root, 'manifest.json'), 'utf8'),
    ) as OpenSocietyManifest;
    const metrics = createSocietyMetrics(manifest);
    forEachCommittedRecord(root, (commit) => metrics.add(commit));
    print(metrics.result());
  },
};
