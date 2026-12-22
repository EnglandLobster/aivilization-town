import { createEconomicCompositionPayload } from '../marketMetrics';
import { balanceOfPaymentsOfTown } from './boundary/offline';
import type { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';

/** All money held inside the town, counted account by account. */
export function domesticMoney(state: OpenSocietyState): number {
  const { composition } = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: state.world.clock.now,
  });
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
}

/**
 * What must hold of any town, whatever happened in it; returns what does not:
 * - the accounts add up to the money supply, to the cent;
 * - every change of the money supply since the founding is a named flow across the town's boundary;
 * - the journal replays from its first commit to this very state, and to every snapshot on the way.
 */
export function auditTown(runtime: OpenSocietyRuntime, root: string): readonly string[] {
  const faults: string[] = [];
  const held = domesticMoney(runtime.state);
  const supply = runtime.state.world.moneySupply;
  if (held !== supply) faults.push(`accounts hold ${held} cents, the money supply is ${supply}`);
  const { reconciliation, unclassified } = balanceOfPaymentsOfTown(root);
  if (!reconciliation.reconciled || reconciliation.residual !== 0)
    faults.push(`balance of payments does not reconcile: ${JSON.stringify(reconciliation)}`);
  if (unclassified.count !== 0)
    faults.push(`money crossed the boundary unnamed: ${JSON.stringify(unclassified)}`);
  try {
    runtime.journal.verifyFromGenesis();
  } catch (error) {
    faults.push(`replay: ${error instanceof Error ? error.message : String(error)}`);
  }
  return faults;
}
