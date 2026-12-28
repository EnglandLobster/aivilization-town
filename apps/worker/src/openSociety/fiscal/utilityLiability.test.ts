import { enterprisePartyId, utilityNetworkLedgerOf } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { bootTown, closeTowns } from '../testFixtures/townForTools';
import { advanceFiscalCadences } from './cadences';

afterEach(closeTowns);

test('an unpaid business meter follows the shop into its debts, never the manager’s household', () => {
  const { runtime, manifest } = bootTown({ count: 40, withLife: true });
  const { world } = runtime.state;
  const network = utilityNetworkLedgerOf(world)!;
  const firm = world.enterprises['noodle-shop']!;
  const now = network.law.periodDays * 86_400_000;
  const effects = advanceFiscalCadences({
    state: {
      ...runtime.state,
      world: {
        ...world,
        clock: { ...world.clock, now },
        treasury: (world.treasury ?? 0) + firm.balance,
        enterprises: { ...world.enterprises, [firm.enterpriseId]: { ...firm, balance: 0 } },
      },
    },
    manifest,
    requestId: 'empty-business-meter',
    from: now - 1,
    now,
  });
  const debts =
    effects?.agreementEvents?.flatMap((e) =>
      e.type === 'ObligationChanged' &&
      e.obligation.source.kind === 'utility' &&
      network.connections[e.obligation.source.id]?.accountId === firm.enterpriseId
        ? [e.obligation]
        : [],
    ) ?? [];
  expect(debts.length).toBeGreaterThan(0);
  for (const debt of debts) expect(debt.debtorId).toBe(enterprisePartyId(firm.enterpriseId));
});
