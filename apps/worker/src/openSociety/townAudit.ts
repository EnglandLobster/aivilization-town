import { commerceEscrowBalance } from '@aivilization/commerce';
import { estateCashBalance } from '@aivilization/economy';
import { logisticsBountyEscrowBalance, publicLaborEscrowBalance } from '@aivilization/society';
import {
  readSocialInsuranceState,
  residentStudyEscrowBalance,
  w3PropertyHeldMoney,
} from '@aivilization/world';
import { balanceOfPaymentsOfTown } from './boundary/offline';
import type { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState, OpenSocietyCommit } from './types';

const sum = <T>(all: Iterable<T>, cents: (one: T) => number): number => {
  let total = 0;
  for (const one of all) total += cents(one);
  return total;
};

/** All money held inside the town, counted account by account. */
export function domesticMoney({ world }: Pick<OpenSocietyState, 'world'>): number {
  return (
    sum(Object.values(world.agents), (agent) => agent.balance) +
    sum(Object.values(world.enterprises), (enterprise) => enterprise.balance) +
    (world.treasury ?? 0) +
    readSocialInsuranceState(world).balanceCents +
    (world.bank?.balance ?? 0) +
    (world.residentExits ? estateCashBalance(world.residentExits.cash) : 0) +
    sum(Object.values(world.publicBudget?.serviceBalances ?? {}), (balance) => balance) +
    // Held for somebody until what it is for is done.
    (world.residentCommerce ? commerceEscrowBalance(world.residentCommerce) : 0) +
    logisticsBountyEscrowBalance(world.residentLogistics) +
    residentStudyEscrowBalance(world.residentStudy) +
    publicLaborEscrowBalance(world.publicLabor?.process) +
    w3PropertyHeldMoney(world)
  );
}

/**
 * What must hold of any town, whatever happened in it; returns what does not:
 * - the accounts add up to the money supply, to the cent;
 * - whoever has a contract of employment in force is on that firm's staff;
 * - every change of the money supply since the founding is a named flow across the town's boundary;
 * - the journal replays from its first commit to this very state, and to every snapshot on the way.
 */
export function auditTown(
  runtime: OpenSocietyRuntime,
  root: string,
  beforeApply?: (state: OpenSocietyState, commit: OpenSocietyCommit) => void,
): readonly string[] {
  const faults: string[] = [];
  const held = domesticMoney(runtime.state);
  const supply = runtime.state.world.moneySupply;
  if (held !== supply) faults.push(`accounts hold ${held} cents, the money supply is ${supply}`);
  const { agreements, world } = runtime.state;
  for (const { id, status, legs } of Object.values(agreements?.agreements ?? {}))
    for (const leg of legs)
      if (
        status === 'accepted' &&
        leg.kind === 'employ' &&
        world.enterprises[leg.enterpriseId]?.employeeAgentIds.some((one) => one === leg.to) !== true
      )
        faults.push(`${id} employs ${leg.to} at ${leg.enterpriseId}, where they do not work`);
  const { reconciliation, unclassified } = balanceOfPaymentsOfTown(root);
  if (!reconciliation.reconciled || reconciliation.residual !== 0)
    faults.push(`balance of payments does not reconcile: ${JSON.stringify(reconciliation)}`);
  if (unclassified.count !== 0)
    faults.push(`money crossed the boundary unnamed: ${JSON.stringify(unclassified)}`);
  try {
    runtime.journal.verifyFromGenesis(beforeApply);
  } catch (error) {
    faults.push(`replay: ${error instanceof Error ? error.message : String(error)}`);
  }
  return faults;
}
