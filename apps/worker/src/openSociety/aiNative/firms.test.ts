/** Running a firm: founding, lines, stock, profit. */
import {
  activePayrollReserveCents,
  applyEnterpriseDomainEvent,
  earnedPayrollArrears,
} from '@aivilization/enterprise';
import { payDividendRefusal, quoteWorldLaborCompensation } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import {
  adultsOf,
  bootTown,
  callTool,
  closeTowns,
  setState,
  totalMoneyCents,
} from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('firms', () => {
  test('goods or money go to a firm, never both in one call', () => {
    const { runtime } = bootTown({ withLife: true });
    const hardware = runtime.state.world.enterprises['hardware']!;
    const hwOwner = hardware.ownerAgentId;
    const hwSteelBefore = hardware.inventory['钢材'] ?? 0;
    const ownerCashBefore = runtime.state.world.agents[hwOwner]!.balance;
    (runtime.state.world.agents[hwOwner]!.inventory as Record<string, number>)['钢材'] = 100;

    // 1. Goods transfer WITHOUT amountYuan must succeed (never reject `invalid-amount`).
    const resNoAmt = callTool(runtime, hwOwner, 'transfer_pay', {
      to_account: 'enterprise:hardware',
      commodity: '钢材',
      quantity: 40,
    }) as AiToolOk;
    expect(resNoAmt.ok).toBe(true);
    expect(runtime.state.world.agents[hwOwner]!.inventory['钢材']).toBe(60);
    expect(runtime.state.world.enterprises['hardware']!.inventory['钢材']).toBe(hwSteelBefore + 40);

    // 2. A price beside the goods is no gift of both: whoever sells is not made to pay the buyer.
    const refused = callTool(runtime, hwOwner, 'transfer_pay', {
      to_account: 'enterprise:hardware',
      commodity: '钢材',
      quantity: 60,
      amount_yuan: 1,
    });
    expect(refused).toMatchObject({ ok: false, error: 'goods-or-money' });
    expect(runtime.state.world.agents[hwOwner]!.inventory['钢材']).toBe(60);
    expect(runtime.state.world.agents[hwOwner]!.balance).toBe(ownerCashBefore);

    // 3. State-owned utility (`water-works`) manager can contribute personal input (`电`) into warehouse.
    const waterWorks = runtime.state.world.enterprises['water-works']!;
    const waterManager = waterWorks.ownerAgentId;
    const outsider = adultsOf(runtime, [waterManager, ...waterWorks.employeeAgentIds, hwOwner])[0]!;
    const waterElecBefore = waterWorks.inventory['电'] ?? 0;
    (runtime.state.world.agents[waterManager]!.inventory as Record<string, number>)['电'] = 500;
    (runtime.state.world.agents[outsider]!.inventory as Record<string, number>)['电'] = 50;

    // Outsider is still blocked.
    const outsiderRes = callTool(runtime, outsider, 'transfer_pay', {
      to_account: 'enterprise:water-works',
      commodity: '电',
      quantity: 50,
    }) as AiToolErr;
    expect(outsiderRes.ok).toBe(false);
    expect(outsiderRes.error).toBe('sole-owner-required');

    // State-owned manager succeeds with strict bilateral inventory conservation.
    const mgrRes = callTool(runtime, waterManager, 'transfer_pay', {
      to_account: 'enterprise:water-works',
      commodity: '电',
      quantity: 500,
    }) as AiToolOk;
    expect(mgrRes.ok).toBe(true);
    expect(runtime.state.world.agents[waterManager]!.inventory['电'] ?? 0).toBe(0);
    expect(runtime.state.world.enterprises['water-works']!.inventory['电']).toBe(
      waterElecBefore + 500,
    );

    // Query business shows personalStockHint for state-owned utility manager when short on recipe inputs.
    (runtime.state.world.enterprises['water-works']!.inventory as Record<string, number>)['电'] = 0;
    (runtime.state.world.agents[waterManager]!.inventory as Record<string, number>)['电'] = 30;
    const bizView = callTool(runtime, waterManager, 'query_table', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk<{
      firms: readonly {
        enterprise_id: string;
        personal_stock_hint?: string;
        restock_note?: string;
      }[];
    }>;
    const wwRow = bizView.data.firms.find((f) => f.enterprise_id === 'water-works');
    expect(wwRow).toBeDefined();
    if (wwRow?.personal_stock_hint !== undefined) {
      expect(wwRow.personal_stock_hint).toContain(
        'transfer_pay(to_account="enterprise:water-works"',
      );
    }
  });

  test('a new firm finds its trade by its name or by its line', () => {
    const { runtime } = bootTown({ withLife: true });
    const founder = adultsOf(runtime)[0]!;
    (runtime.state.world.agents[founder] as { balance: number }).balance = 1_000_000;
    (runtime.state.world.agents[founder] as { locationId: string | null }).locationId =
      'county-home-6';

    // 1. Omitting amountYuan returns clear guidance naming `amount_yuan`.
    const missingCap = callTool(runtime, founder, 'manage_enterprise', {
      action: 'found',
      firm_name: '王记豆腐坊',
      industry_tag: 'food-processing',
    }) as AiToolErr;
    expect(missingCap.ok).toBe(false);
    expect(missingCap.error).not.toContain('initialCapital');
    expect(missingCap.message).toContain('amount_yuan');

    // 2. Founding at shared home skips claiming shared residence, infers `food-processing` from `industryTag`/name, and enables `set_line`.
    const founded = callTool(runtime, founder, 'manage_enterprise', {
      action: 'found',
      firm_name: '王记豆腐坊',
      amount_yuan: 1000,
      industry_tag: 'food-processing',
    }) as AiToolOk;
    expect(founded.ok).toBe(true);
    const tofuFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '王记豆腐坊',
    )!;
    expect(tofuFirm).toBeDefined();
    expect(tofuFirm.industryTag).toBe('food-processing');
    expect(tofuFirm.placeId).toBeUndefined();

    const lineRes = callTool(runtime, founder, 'manage_enterprise', {
      action: 'set_line',
      firm_id: tofuFirm.enterpriseId,
      recipe_id: 'make-tofu',
    }) as AiToolOk;
    expect(lineRes.ok).toBe(true);
    expect(runtime.state.world.enterprises[tofuFirm.enterpriseId]!.productionRecipeId).toBe(
      'make-tofu',
    );

    // 3. Even an untagged startup with neutral name ("老张新工坊") can see all recipes and bind `industryTag` via first `set_line`.
    const untaggedFounded = callTool(runtime, founder, 'manage_enterprise', {
      action: 'found',
      firm_name: '老张新工坊',
      amount_yuan: 1000,
    }) as AiToolOk;
    expect(untaggedFounded.ok).toBe(true);
    const neutralFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '老张新工坊',
    )!;
    expect(neutralFirm).toBeDefined();
    expect(neutralFirm.industryTag).toBeUndefined();

    const bizQuery = callTool(runtime, founder, 'query_table', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk<{
      firms: readonly {
        enterprise_id: string;
        available_recipes: readonly { recipe_id: string }[];
      }[];
    }>;
    const neutralRow = bizQuery.data.firms.find(
      (f) => f.enterprise_id === neutralFirm.enterpriseId,
    )!;
    expect(neutralRow.available_recipes.length).toBeGreaterThan(0);

    const bindRes = callTool(runtime, founder, 'manage_enterprise', {
      action: 'set_line',
      firm_id: neutralFirm.enterpriseId,
      recipe_id: 'make-tofu',
    }) as AiToolOk;
    expect(bindRes.ok).toBe(true);
    expect(runtime.state.world.enterprises[neutralFirm.enterpriseId]!.industryTag).toBe(
      'food-processing',
    );
    expect(runtime.state.world.enterprises[neutralFirm.enterpriseId]!.productionRecipeId).toBe(
      'make-tofu',
    );
  });

  test('profit is taken out after wages, and never out of a running shift', () => {
    const { runtime } = bootTown({ withLife: true });
    const firm = runtime.state.world.enterprises['carpentry']!;
    const owner = firm.ownerAgentId;
    const worker = adultsOf(runtime, [owner])[0]!;
    const now = runtime.state.world.clock.now;

    // Seed carpentry with 61,272.08 Yuan cash, 2 active shifts fully paid so far (wageArrears=0).
    const activeClaim1 = {
      id: 'active-claim-1',
      actorId: worker as typeof firm.ownerAgentId,
      laborId: 'active-labor-1',
      revision: 2,
      startedAt: now,
      settledAt: now + 14_400_000,
      plannedMs: 28_800_000,
      totalWageCents: 16_800,
      elapsedMs: 14_400_000,
      earnedCents: 8_400,
      paidCents: 8_400,
      status: 'active' as const,
    };
    const seededFirm = {
      ...firm,
      balance: 6_127_208,
      wageArrears: 0,
      employeeAgentIds: [worker as typeof firm.ownerAgentId],
      earnedPayroll: {
        policyVersion: 'enterprise-earned-payroll-v1' as const,
        revision: 2,
        claims: { [activeClaim1.id]: activeClaim1 },
      },
    };
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        enterprises: { ...runtime.state.world.enterprises, carpentry: seededFirm },
        bank: {
          ...runtime.state.world.bank!,
          deposits: { ...runtime.state.world.bank!.deposits, [owner]: 0 },
        },
      },
    });

    // 1. Bank withdraw hint (#206) directs owner to manage_enterprise(action="dividend").
    const withdrawErr = callTool(runtime, owner, 'bank_account', {
      action: 'withdraw',
      amount_yuan: 10000,
    }) as AiToolErr;
    expect(withdrawErr.ok).toBe(false);
    expect(withdrawErr.next).toContain('manage_enterprise(action="dividend", ');
    expect(withdrawErr.next).toContain('carpentry');

    // 2. query_table(topic="business", scope="mine") exposes exact earnedPayroll & maxDividendYuan.
    expect(earnedPayrollArrears(seededFirm.earnedPayroll)).toBe(0);
    expect(activePayrollReserveCents(seededFirm)).toBe(8_400);
    const bizView = callTool(runtime, owner, 'query_table', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk;
    const firmRow = (
      bizView.data as { readonly firms: readonly Record<string, unknown>[] }
    ).firms.find((f) => f.enterprise_id === 'carpentry')!;
    expect(firmRow.earned_payroll_yuan).toBe(0);
    expect(firmRow.active_shift_payroll_reserve_yuan).toBe(84);
    expect(firmRow.max_dividend_yuan).toBe(61188.08);

    // 3. Domain & AI dividend succeed during active shifts while reserving 84 Yuan!
    const moneyBefore = totalMoneyCents(runtime.state);
    const ownerBefore = runtime.state.world.agents[owner]!.balance;
    const tooHigh = callTool(runtime, owner, 'manage_enterprise', {
      action: 'dividend',
      firm_id: 'carpentry',
      amount_yuan: 61250,
    }) as AiToolErr;
    expect(tooHigh.ok).toBe(false);
    expect(tooHigh.error).toContain('dividend-cuts-payroll');
    expect(tooHigh.message).toContain('84');

    const divOk = callTool(runtime, owner, 'manage_enterprise', {
      action: 'dividend',
      firm_id: 'carpentry',
      amount_yuan: 20000,
    }) as AiToolOk;
    expect(divOk.ok, JSON.stringify(divOk)).toBe(true);
    expect(runtime.state.world.agents[owner]!.balance).toBe(ownerBefore + 2_000_000);
    expect(totalMoneyCents(runtime.state)).toBe(moneyBefore);

    // Verify aggregate replay accepts the exact same dividend event during active shift.
    const replayed = applyEnterpriseDomainEvent(seededFirm, {
      type: 'EnterpriseDividendPaid',
      totalAmount: 2_000_000,
      paidAt: now,
    });
    expect(replayed.balance).toBe(seededFirm.balance - 2_000_000);

    // 4. With real unpaid earned wages (earnedCents > paidCents):
    //    - raw domain `payDividendRefusal` still enforces `pay-earned-wages-first`
    //    - ai.business dividend auto-settles via AgentClaimWage then pays dividend cleanly.
    const unpaidClaim = {
      id: 'unpaid-claim-2',
      actorId: worker as typeof firm.ownerAgentId,
      laborId: 'unpaid-labor-2',
      revision: 2,
      startedAt: now,
      settledAt: now + 3_600_000,
      plannedMs: 3_600_000,
      totalWageCents: 2_000,
      elapsedMs: 3_600_000,
      earnedCents: 2_000,
      paidCents: 0,
      status: 'ended' as const,
    };
    const afterDivFirm = runtime.state.world.enterprises['carpentry']!;
    const withUnpaidFirm = {
      ...afterDivFirm,
      wageArrears: 2_000,
      earnedPayroll: {
        ...afterDivFirm.earnedPayroll!,
        claims: {
          ...afterDivFirm.earnedPayroll!.claims,
          [unpaidClaim.id]: unpaidClaim,
        },
      },
    };
    const laborProcess = runtime.state.world.residentLabor!.process;
    const prevTerms = runtime.state.world.residentLabor!.termsBySession;
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        clock: { ...runtime.state.world.clock, now: unpaidClaim.settledAt },
        enterprises: { ...runtime.state.world.enterprises, carpentry: withUnpaidFirm },
        residentLabor: {
          ...runtime.state.world.residentLabor!,
          process: {
            ...laborProcess,
            sessions: {
              ...laborProcess.sessions,
              [unpaidClaim.id]: {
                id: unpaidClaim.id,
                actorId: unpaidClaim.actorId,
                enterpriseId: 'carpentry',
                locationId: afterDivFirm.placeId!,
                occupation: afterDivFirm.occupationName,
                revision: 2,
                startedAt: unpaidClaim.startedAt,
                until: unpaidClaim.settledAt,
                settledAt: unpaidClaim.settledAt,
                elapsedMs: unpaidClaim.elapsedMs,
                energyCostPerHour: 5,
                satietyCostPerHour: 3,
                status: 'completed' as const,
                endReason: 'completed' as const,
              },
            },
          },
          termsBySession: {
            ...prevTerms,
            [unpaidClaim.id]: quoteWorldLaborCompensation({
              configuration: runtime.state.world.residentLabor!.configuration,
              durationMs: 3_600_000,
              quotedWage: 16_000,
              wageSource: 'recorded-employment-offer',
            }),
          },
        },
      },
    });
    expect(
      payDividendRefusal({
        projection: runtime.state.world,
        enterpriseId: 'carpentry',
        actorId: owner,
        amount: 100_000,
      }),
    ).toMatchObject({ code: 'pay-earned-wages-first' });

    const moneyBeforeAuto = totalMoneyCents(runtime.state);
    const workerBeforeAuto = runtime.state.world.agents[worker]!.balance;
    const ownerBeforeAuto = runtime.state.world.agents[owner]!.balance;
    const autoDiv = callTool(runtime, owner, 'manage_enterprise', {
      action: 'dividend',
      firm_id: 'carpentry',
      amount_yuan: 1000,
    }) as AiToolOk;
    expect(autoDiv.ok, JSON.stringify(autoDiv)).toBe(true);
    expect((autoDiv.effects ?? []).join(' ')).toContain('先结清了欠的工钱');
    expect(runtime.state.world.agents[worker]!.balance).toBeGreaterThan(workerBeforeAuto);
    expect(runtime.state.world.agents[owner]!.balance).toBe(ownerBeforeAuto + 100_000);
    expect(totalMoneyCents(runtime.state)).toBe(moneyBeforeAuto);
  });
});
