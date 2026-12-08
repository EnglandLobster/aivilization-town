import {
  addBoundaryFlow,
  balanceOfPaymentsReportFromFold,
  type BoundaryFlow,
} from '@aivilization/economy';
import type { WorldEvent, WorldProjection } from '@aivilization/world';
import { committedWorldEventFlows } from '../moneyBoundaryFlows';
import type { BalanceOfPaymentsState } from './types';

export { committedWorldEventFlows };

/** One applied event updates the fold by its own entries; O(entries), never a population scan. */
export function applyCommittedWorldEvent(
  state: BalanceOfPaymentsState,
  input: {
    readonly event: WorldEvent;
    readonly before: WorldProjection;
    readonly after: WorldProjection;
  },
): BalanceOfPaymentsState {
  const flows: BoundaryFlow[] = committedWorldEventFlows(input);
  if (flows.length === 0 && input.after.moneySupply === input.before.moneySupply) {
    return state;
  }
  let fold = state.fold;
  for (const flow of flows) fold = addBoundaryFlow(fold, flow);
  return {
    ...state,
    fold,
    moneySupplyChange:
      state.moneySupplyChange + (input.after.moneySupply - input.before.moneySupply),
    window: {
      from: state.window.from,
      to: Math.max(state.window.to, input.event.occurredAt),
    },
  };
}

/** The report a resident reads through the government app, derived from the stored fold. */
export function balanceOfPaymentsReportOf(state: BalanceOfPaymentsState) {
  return balanceOfPaymentsReportFromFold({
    fold: state.fold,
    source: state.source,
    evidence: 'live-town',
    window: state.window,
    currency: state.currency,
    moneySupplyChange: state.moneySupplyChange,
  });
}
