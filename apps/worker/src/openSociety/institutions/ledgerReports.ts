/**
 * The W2a `report.period` act over the W3 enterprise ledger (RFC W3 §6 base debt
 * `report-entry-ledger-not-committed`): in a town that keeps double-entry ledgers, an owner's
 * period statement is folded from the enterprise's committed entries and nothing else.
 */
import { foldBalanceSheet, foldIncomeStatement } from '@aivilization/enterprise';
import { readW3InstitutionState } from '@aivilization/world';
import type { FeatureOperationContext } from '../featureOperations';

/** Statements for the named enterprises, or undefined when the town keeps no ledger for them. */
export function ledgerStatementsFor(
  context: FeatureOperationContext,
  enterpriseIds: readonly string[],
): readonly unknown[] | undefined {
  if (context.definition.w3?.enterpriseLedger === undefined || enterpriseIds.length === 0)
    return undefined;
  const ledgers = readW3InstitutionState(context.state.world)?.ledgers ?? {};
  const now = context.state.world.clock.now;
  const from = typeof context.payload['from'] === 'number' ? context.payload['from'] : 0;
  const statements = [];
  for (const enterpriseId of enterpriseIds) {
    const ledger = ledgers[enterpriseId];
    if (ledger === undefined || ledger.entries.length === 0) return undefined;
    statements.push({
      enterpriseId,
      balanceSheet: foldBalanceSheet(ledger, now),
      incomeStatement: { from, to: now, ...foldIncomeStatement(ledger, from, now) },
    });
  }
  return statements;
}
