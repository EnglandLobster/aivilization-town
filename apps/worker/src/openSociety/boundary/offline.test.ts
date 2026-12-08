import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { isBopReport } from '@aivilization/observability';
import { balanceOfPaymentsOfTown } from './offline';

/**
 * Offline reconciliation against real journals. The roots are supplied by the operator so the
 * repository never contains a real town directory (it holds credentials and private records):
 *
 *   BOP_TOWN_ROOTS=/tmp/copy-of-town-f,/tmp/golden-sample pnpm vitest run .../offline.test.ts
 *
 * Every window is folded by the same event ACL and economy fold as the live sub-projection.
 */
const roots = (process.env.BOP_TOWN_ROOTS ?? '')
  .split(',')
  .map((root) => root.trim())
  .filter((root) => root.length > 0 && existsSync(join(root, 'manifest.json')));

test.skipIf(roots.length === 0)(
  'every supplied real journal reconciles with unclassified 0',
  () => {
    for (const root of roots) {
      const report = balanceOfPaymentsOfTown(root);
      expect(isBopReport(report), root).toBe(true);
      expect(report.unclassified.count, root).toBe(0);
      expect(report.unclassified.accounts, root).toEqual([]);
      expect(report.reconciliation.reconciled, root).toBe(true);
      expect(Math.abs(report.reconciliation.residual), root).toBeLessThan(1e-6);
      expect(report.reconciliation.moneySupplyChange, root).toBeCloseTo(
        report.reconciliation.boundaryNet + report.reconciliation.monetaryAuthorityNet,
        6,
      );
      expect(report.window.to, root).toBeGreaterThanOrEqual(report.window.from);
    }
  },
);
