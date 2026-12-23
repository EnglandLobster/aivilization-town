import { asAgentId, type AgentId } from '@aivilization/sim-core';
import type { Inventory } from '@aivilization/economy';
import {
  assertValidEnterpriseState,
  normalizeEnterpriseState,
  type EnterpriseState,
} from './model';
import { dividedBy, largestOf, sharesOf } from './partners';

export type EnterpriseCapitalDistribution = {
  readonly agentId: AgentId;
  readonly balance: number;
  readonly inventory: Inventory;
};

/**
 * What each holder gets of what a firm leaves, by their share: whole cents and whole goods, together
 * exactly what there is. The odd part of a good that is not whole goes to whoever holds most.
 */
export function enterpriseCapitalDistributions(
  state: EnterpriseState,
): readonly EnterpriseCapitalDistribution[] {
  assertValidEnterpriseState(state);
  const e = normalizeEnterpriseState(state);
  const holders = sharesOf(e);
  const most = largestOf(holders).id;
  const amounts = (total: number): Readonly<Record<string, number>> => {
    const whole = Math.floor(total + 1e-9);
    const rest = total - whole;
    return Object.fromEntries(
      dividedBy(whole, holders).map(({ id, amount }) => [
        id,
        id === most && Math.abs(rest) > 1e-9 ? amount + rest : amount,
      ]),
    );
  };
  const cash = amounts(e.balance);
  const goods = Object.entries(e.inventory).map(([good, units]) => [good, amounts(units)] as const);
  return holders.map(({ id }) => ({
    agentId: asAgentId(id),
    balance: cash[id]!,
    inventory: Object.fromEntries(
      goods.flatMap(([good, by]) => (by[id]! > 0 ? [[good, by[id]!] as const] : [])),
    ),
  }));
}
