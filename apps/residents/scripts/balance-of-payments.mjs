#!/usr/bin/env node
/**
 * Offline balance-of-payments report for an already-recorded town (read-only).
 *
 *   pnpm --filter @aivilization/residents bop:report -- <town-dir> [--out FILE]
 *
 * Folds the committed journal with the same event ACL and economy fold as the live
 * `balance-of-payments-v1` sub-projection. Exits 1 when a window does not reconcile or has an
 * unclassified outside account; evidence level is `脚本` and the report never claims a live run.
 */
import { writeFileSync } from 'node:fs';
import { balanceOfPaymentsOfTown } from '@aivilization/worker';

const args = process.argv.slice(2);
let root;
let out;
for (let index = 0; index < args.length; index++) {
  if (args[index] === '--out') out = args[++index];
  else if (root === undefined) root = args[index];
}
if (!root) {
  process.stderr.write('usage: balance-of-payments.mjs <town-dir> [--out FILE]\n');
  process.exit(2);
}
const report = balanceOfPaymentsOfTown(root);
const text = `${JSON.stringify(report, null, 2)}\n`;
if (out) writeFileSync(out, text);
process.stdout.write(text);
const { reconciliation, unclassified } = report;
process.stderr.write(
  [
    `window ${report.window.from}..${report.window.to}`,
    `moneySupplyChange ${reconciliation.moneySupplyChange}`,
    `boundaryNet ${reconciliation.boundaryNet}`,
    `monetaryAuthorityNet ${reconciliation.monetaryAuthorityNet}`,
    `residual ${reconciliation.residual}`,
    `reconciled ${reconciliation.reconciled}`,
    `unclassified ${unclassified.count}`,
  ].join('\n') + '\n',
);
if (!reconciliation.reconciled || unclassified.count !== 0) process.exit(1);
