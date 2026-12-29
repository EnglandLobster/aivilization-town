import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  activeDelegatedManagerIds,
  enterpriseMayOperate,
  evaluatePieceworkBonus,
  isDelegatedManager,
} from '@aivilization/enterprise';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  readEnterpriseDelegatedAuditFor,
  type WorldEvent,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { type AiToolErr, type AiToolOk } from '../aiNative';
import { settlePieceworkBonusesForEvents } from './cadence';
import { createTownManifest } from '../testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshTown = (withLifeRoutines = false) => {
  const root = mkdtempSync(join(tmpdir(), 'enterprise-org-b2-'));
  roots.push(root);
  const manifest = createTownManifest({
    count: 40,
    ...(withLifeRoutines ? townLifeFeatures() : {}),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const adultActors = (runtime: OpenSocietyRuntime): string[] =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');

const totalCirculatingMoney = (runtime: OpenSocietyRuntime): number => {
  const w = runtime.state.world;
  const agents = Object.values(w.agents).reduce((sum, a) => sum + a.balance, 0);
  const firms = Object.values(w.enterprises).reduce((sum, e) => sum + e.balance, 0);
  const treasury = w.treasury ?? 0;
  return agents + firms + treasury;
};

const withTurn = <T>(runtime: OpenSocietyRuntime, actorId: string, fn: () => T): T => {
  runtime.beginTurn(actorId);
  try {
    return fn();
  } finally {
    runtime.finishTurn(actorId, { summary: 'enterprise-org-test' });
  }
};

const pickPrivateFirmWithRecipe = (runtime: OpenSocietyRuntime) => {
  const firms = Object.values(runtime.state.world.enterprises).filter(
    (e) => e.status === 'active' && e.ownership !== 'state-owned',
  );
  const actor = String(firms[0]!.ownerAgentId);
  const biz = withTurn(runtime, actor, () =>
    runtime.invoke(actor, {
      name: 'query_table',
      arguments: { topic: 'business', scope: 'open' },
      requestId: `pick-recipe-firm-${runtime.state.worldSequence}`,
    }),
  );
  const rows = (
    biz as unknown as AiToolOk<{
      readonly firms: readonly {
        readonly enterpriseId: string;
        readonly availableRecipes: readonly { readonly recipeId: string }[];
      }[];
    }>
  ).data.firms;
  const match = firms.find((e) =>
    rows.some((r) => r.enterpriseId === e.enterpriseId && r.availableRecipes.length > 0),
  );
  return match ?? firms[0]!;
};

const ensureEmployee = (runtime: OpenSocietyRuntime, firmId: string, candidateId: string) => {
  const firm = runtime.state.world.enterprises[firmId]!;
  if (firm.employeeAgentIds.some((id) => String(id) === candidateId)) return candidateId;
  const ownerId = String(firm.ownerAgentId);
  withTurn(runtime, ownerId, () => {
    const res = runtime.invoke(ownerId, {
      name: 'job_employment',
      arguments: {
        action: 'post_job',
        firm_id: firmId,
        open_slots: firm.employeeAgentIds.length + 2,
        daily_wage_yuan: 160,
      },
      requestId: `hire-post-${firmId}-${candidateId}`,
    });
    expect(res.ok, res.error).toBe(true);
  });
  withTurn(runtime, candidateId, () => {
    const res = runtime.invoke(candidateId, {
      name: 'job_employment',
      arguments: { action: 'apply', firm_id: firmId },
      requestId: `hire-join-${firmId}-${candidateId}`,
    });
    expect(res.ok, res.error).toBe(true);
  });
  return candidateId;
};

describe('Batch B2: enterprise organization (managers, piecework bonus, B2B supply contracts)', () => {
  test('delegated manager can operate daily tasks, is audited, and is blocked from close/dividend/self-edit', () => {
    const { runtime } = freshTown();
    const firm = pickPrivateFirmWithRecipe(runtime);
    const ownerId = String(firm.ownerAgentId);
    const candidate = adultActors(runtime).find(
      (id) =>
        id !== ownerId &&
        runtime.state.world.agents[id]!.job === null &&
        runtime.state.world.enterprises[firm.enterpriseId]!.employeeAgentIds.every(
          (eid) => String(eid) !== id,
        ),
    )!;
    const outsider = adultActors(runtime).find(
      (id) => id !== ownerId && id !== candidate && runtime.state.world.agents[id]!.job === null,
    )!;

    // Cannot appoint a non-employee as delegated manager.
    withTurn(runtime, ownerId, () => {
      const bad = runtime.invoke(ownerId, {
        name: 'set_shop_policy',
        arguments: { firm_id: firm.enterpriseId, auto_restock: true, manager_ids: [outsider] },
        requestId: 'mgr-appoint-non-emp',
      });
      expect(bad.ok).toBe(false);
      expect((bad as unknown as AiToolErr).error).toContain('delegated-manager-must-be-employee');
    });

    ensureEmployee(runtime, firm.enterpriseId, candidate);

    // Owner appoints employee as delegated manager.
    withTurn(runtime, ownerId, () => {
      const res = runtime.invoke(ownerId, {
        name: 'set_shop_policy',
        arguments: {
          firm_id: firm.enterpriseId,
          auto_restock: true,
          buy_from: 'town-first',
          cash_reserve_yuan: 200,
          manager_ids: [candidate],
          piece_bonus_yuan: 5,
          skus: [{ commodity: '大米', retail_price_yuan: 7.5, target_shelf: 5, target_stock: 10 }],
        },
        requestId: 'mgr-appoint-ok',
      });
      expect(res.ok, res.error).toBe(true);
    });

    const firmAfterAppoint = runtime.state.world.enterprises[firm.enterpriseId]!;
    expect(isDelegatedManager(firmAfterAppoint, candidate)).toBe(true);
    expect(activeDelegatedManagerIds(firmAfterAppoint)).toEqual([asAgentId(candidate)]);
    expect(enterpriseMayOperate(firmAfterAppoint, candidate, 'trade')).toBe(true);
    expect(enterpriseMayOperate(firmAfterAppoint, candidate, 'produce')).toBe(true);
    expect(enterpriseMayOperate(firmAfterAppoint, candidate, 'post-job')).toBe(true);
    expect(enterpriseMayOperate(firmAfterAppoint, candidate, 'close')).toBe(false);
    expect(enterpriseMayOperate(firmAfterAppoint, candidate, 'layoff')).toBe(false);
    // Who only works there gives away neither its money nor its goods.
    const staff = {
      ...firmAfterAppoint,
      employeeAgentIds: [...firmAfterAppoint.employeeAgentIds, asAgentId('staff')],
    };
    for (const act of ['trade', 'import', 'export', 'produce', 'post-job', 'close'] as const)
      expect(enterpriseMayOperate(staff, 'staff', act)).toBe(false);

    // Delegated manager sees the managed enterprise in query(business, scope:"mine") with myRole="manager".
    withTurn(runtime, candidate, () => {
      const bizQuery = runtime.invoke(candidate, {
        name: 'query_table',
        arguments: { topic: 'business', scope: 'mine' },
        requestId: 'mgr-query-biz',
      });
      expect(bizQuery.ok, bizQuery.error).toBe(true);
      const firms = (
        bizQuery as unknown as AiToolOk<{ readonly firms: readonly Record<string, unknown>[] }>
      ).data.firms;
      const mine = firms.find((f) => f.enterprise_id === firm.enterpriseId);
      expect(mine).toBeDefined();
      expect(mine!.my_role).toBe('manager');
      expect(mine!.piece_bonus_yuan).toBe(5);

      // Manager updates daily policy (what is left out stays as it is).
      const reprice = runtime.invoke(candidate, {
        name: 'set_shop_policy',
        arguments: {
          firm_id: firm.enterpriseId,
          auto_restock: true,
          skus: [{ commodity: '大米', retail_price_yuan: 8.2, target_shelf: 6, target_stock: 12 }],
        },
        requestId: 'mgr-set-policy',
      });
      expect(reprice.ok, reprice.error).toBe(true);

      // Manager buys what the shop needs at the port, out of the shop's cash.
      const bought = runtime.invoke(candidate, {
        name: 'port_trade',
        arguments: {
          action: 'import',
          commodity: '大米',
          quantity: 1,
          as_enterprise_id: firm.enterpriseId,
        },
        requestId: 'mgr-import',
      });
      expect(bought.ok, bought.error).toBe(true);

      // Manager posts a job.
      const postJob = runtime.invoke(candidate, {
        name: 'job_employment',
        arguments: {
          action: 'post_job',
          firm_id: firm.enterpriseId,
          open_slots: firmAfterAppoint.employeeAgentIds.length + 1,
          daily_wage_yuan: 180,
        },
        requestId: 'mgr-post-job',
      });
      expect(postJob.ok, postJob.error).toBe(true);

      // Manager sets production line if the firm has recipes.
      const availableRecipes = mine!.available_recipes as readonly { readonly recipe_id: string }[];
      if (availableRecipes.length > 0) {
        const lineRes = runtime.invoke(candidate, {
          name: 'manage_enterprise',
          arguments: {
            action: 'set_line',
            firm_id: firm.enterpriseId,
            recipe_id: availableRecipes[0]!.recipe_id,
          },
          requestId: 'mgr-set-line',
        });
        expect(lineRes.ok, lineRes.error).toBe(true);
      }

      // Manager CANNOT change the managers or the piece bonus.
      const editBonus = runtime.invoke(candidate, {
        name: 'set_shop_policy',
        arguments: {
          firm_id: firm.enterpriseId,
          auto_restock: true,
          piece_bonus_yuan: 20,
        },
        requestId: 'mgr-edit-bonus-deny',
      });
      expect(editBonus.ok).toBe(false);
      expect((editBonus as unknown as AiToolErr).error).toContain(
        'only-owner-may-change-piece-bonus',
      );

      const editMgrs = runtime.invoke(candidate, {
        name: 'set_shop_policy',
        arguments: {
          firm_id: firm.enterpriseId,
          auto_restock: true,
          manager_ids: [outsider],
        },
        requestId: 'mgr-edit-mgrs-deny',
      });
      expect(editMgrs.ok).toBe(false);
      expect((editMgrs as unknown as AiToolErr).error).toContain('only-owner-may-change-managers');

      // Manager CANNOT pay dividend or close the enterprise (both AI-Native and raw world commands).
      const divRes = runtime.invoke(candidate, {
        name: 'manage_enterprise',
        arguments: { action: 'dividend', firm_id: firm.enterpriseId, amount_yuan: 10 },
        requestId: 'mgr-div-deny',
      });
      expect(divRes.ok).toBe(false);
      expect((divRes as unknown as AiToolErr).error).toContain(
        'delegated-manager-forbidden:dividend',
      );

      const closeRes = runtime.invoke(candidate, {
        name: 'manage_enterprise',
        arguments: { action: 'close', firm_id: firm.enterpriseId },
        requestId: 'mgr-close-deny',
      });
      expect(closeRes.ok).toBe(false);
      expect((closeRes as unknown as AiToolErr).error).toContain(
        'delegated-manager-forbidden:close',
      );
    });

    // Owner sees delegated action audit trail in query(business).
    const audit = readEnterpriseDelegatedAuditFor(runtime.state.world, firm.enterpriseId);
    expect(audit.some((e) => e.actorId === candidate && e.action === 'set_policy')).toBe(true);
    expect(audit.some((e) => e.actorId === candidate && e.action === 'post_job')).toBe(true);
    expect(
      runtime.state.world.enterprises[firm.enterpriseId]!.operatingPolicy?.pieceBonusPerBatchCents,
    ).toBe(500);
    expect(
      runtime.state.world.enterprises[firm.enterpriseId]!.operatingPolicy?.skus['大米']
        ?.retailPriceCents,
    ).toBe(820);

    // Owner laying off the manager immediately revokes delegated authority.
    withTurn(runtime, ownerId, () => {
      const layoff = runtime.invoke(ownerId, {
        name: 'job_employment',
        arguments: { action: 'layoff', firm_id: firm.enterpriseId, employee_id: candidate },
        requestId: 'mgr-layoff',
      });
      expect(layoff.ok, layoff.error).toBe(true);
    });
    expect(isDelegatedManager(runtime.state.world.enterprises[firm.enterpriseId]!, candidate)).toBe(
      false,
    );
  });

  test('piecework bonus settles conservatively on labor shift completion, is idempotent, and skips when cash short', () => {
    const { runtime, manifest } = freshTown();
    const firm = pickPrivateFirmWithRecipe(runtime);
    const ownerId = String(firm.ownerAgentId);
    const workerId = adultActors(runtime).find(
      (id) => id !== ownerId && runtime.state.world.agents[id]!.job === null,
    )!;
    ensureEmployee(runtime, firm.enterpriseId, workerId);

    // Ensure enterprise has cash via owner funding if needed.
    if (runtime.state.world.enterprises[firm.enterpriseId]!.balance < 50_000) {
      withTurn(runtime, ownerId, () => {
        runtime.invoke(ownerId, {
          name: 'manage_enterprise',
          arguments: { action: 'fund', firm_id: firm.enterpriseId, amount_yuan: 600 },
          requestId: 'bonus-fund',
        });
      });
    }

    // 12 yuan per completed batch.
    withTurn(runtime, ownerId, () => {
      const res = runtime.invoke(ownerId, {
        name: 'set_shop_policy',
        arguments: {
          firm_id: firm.enterpriseId,
          auto_restock: false,
          piece_bonus_yuan: 12,
        },
        requestId: 'bonus-policy',
      });
      expect(res.ok, res.error).toBe(true);
    });

    // A firm that cannot cover the whole bonus pays none of it.
    expect(
      evaluatePieceworkBonus({
        perBatchCents: 1200,
        completedBatches: 1,
        enterpriseCashCents: 500,
      }),
    ).toEqual({ owedCents: 1200, payableCents: 0 });

    const moneyBefore = totalCirculatingMoney(runtime);
    const firmBefore = runtime.state.world.enterprises[firm.enterpriseId]!;
    const workerBefore = runtime.state.world.agents[workerId]!;
    const now = runtime.state.world.clock.now;

    const syntheticLaborEvent = createEventEnvelope({
      id: 'synth-labor-ev-1',
      simulationId: manifest.simulationId,
      commandId: 'synth-labor-cmd-1',
      type: 'ResidentLaborCommitted',
      occurredAt: now,
      sequence: runtime.state.worldSequence + 1,
      payload: {
        enterpriseId: firm.enterpriseId,
        sessionId: 'sess-bonus-1',
        labor: {
          session: {
            actorId: workerId,
            elapsedMs: 3_600_000,
            startedAt: now - 3_600_000,
            settledAt: now,
          },
        },
        made: {
          recipeId: 'test-recipe',
          units: 2,
          consumed: {},
          produced: { 未知测试成品: 2 },
        },
      },
    }) as unknown as WorldEvent;

    const settled = settlePieceworkBonusesForEvents({
      world: runtime.state.world,
      manifest,
      requestId: 'bonus-settle-1',
      emittedEvents: [syntheticLaborEvent],
      nextSequence: runtime.state.worldSequence + 2,
    });
    expect(settled.events).toHaveLength(1);
    expect((settled.events[0] as { type: string }).type).toBe('EnterprisePieceBonusPaid');
    const bonusCents = (settled.events[0] as unknown as { payload: { bonusCents: number } }).payload
      .bonusCents;
    expect(bonusCents).toBe(2400);

    const firmAfter = settled.world.enterprises[firm.enterpriseId]!;
    const workerAfter = settled.world.agents[workerId]!;
    expect(firmAfter.balance).toBe(firmBefore.balance - bonusCents);
    expect(workerAfter.balance).toBe(workerBefore.balance + bonusCents);
    expect(firmAfter.cumulativeWages).toBe(firmBefore.cumulativeWages + bonusCents);
    expect(firmAfter.retainedEarnings).toBe((firmBefore.retainedEarnings ?? 0) - bonusCents);

    // Money supply conservation.
    const moneyAfter =
      Object.values(settled.world.agents).reduce((sum, a) => sum + a.balance, 0) +
      Object.values(settled.world.enterprises).reduce((sum, e) => sum + e.balance, 0) +
      (settled.world.treasury ?? 0);
    expect(moneyAfter).toBe(moneyBefore);

    // Replay check: applying the bonus event directly onto prior world yields exact same state.
    const replayed = applyWorldEvent(runtime.state.world, settled.events[0]!);
    expect(replayed.enterprises[firm.enterpriseId]!.balance).toBe(firmAfter.balance);
    expect(replayed.agents[workerId]!.balance).toBe(workerAfter.balance);

    // Idempotency: settling the same event again pays nothing extra.
    const again = settlePieceworkBonusesForEvents({
      world: settled.world,
      manifest,
      requestId: 'bonus-settle-2',
      emittedEvents: [syntheticLaborEvent],
      nextSequence: settled.nextSequence,
    });
    expect(again.events).toHaveLength(0);
  });

  test('hiring somebody in words as a manager gives them no say; naming them one does', () => {
    const { runtime } = freshTown(true);
    const firm = pickPrivateFirmWithRecipe(runtime);
    const ownerId = String(firm.ownerAgentId);
    const candidate = adultActors(runtime).find(
      (id) =>
        id !== ownerId &&
        runtime.state.world.agents[id]!.job === null &&
        runtime.state.world.enterprises[firm.enterpriseId]!.employeeAgentIds.every(
          (eid) => String(eid) !== id,
        ),
    )!;
    let agreementId = '';
    // An offer is made to somebody's face.
    Object.assign(runtime.state.world.agents[candidate]!, {
      locationId: runtime.state.world.agents[ownerId]!.locationId,
    });
    withTurn(runtime, ownerId, () => {
      const prop = runtime.invoke(ownerId, {
        name: 'job_employment',
        arguments: {
          action: 'hire',
          employee_id: candidate,
          text: '聘请担任店长负责日常经营',
          occupation_name: '店长',
          daily_wage_yuan: 180,
          payday_days: 7,
          until_time: '第 30 天 18:00',
        },
        requestId: 'employ-mgr-propose',
      });
      expect(prop.ok, prop.error).toBe(true);
      const data = (prop as unknown as AiToolOk<{ readonly proposed?: string }>).data;
      agreementId = data.proposed ?? '';
      expect(agreementId).toBeTruthy();
    });

    withTurn(runtime, candidate, () => {
      const acc = runtime.invoke(candidate, {
        name: 'respond_agreement',
        arguments: { ref_id: agreementId, answer: 'accept' },
        requestId: 'employ-mgr-accept',
      });
      expect(acc.ok, acc.error).toBe(true);
    });

    const updated = runtime.state.world.enterprises[firm.enterpriseId]!;
    expect(updated.employeeAgentIds.some((id) => String(id) === candidate)).toBe(true);
    expect(isDelegatedManager(updated, candidate)).toBe(false);
    withTurn(runtime, ownerId, () => {
      const named = runtime.invoke(ownerId, {
        name: 'set_shop_policy',
        arguments: { firm_id: firm.enterpriseId, manager_ids: [candidate] },
        requestId: 'name-manager',
      });
      expect(named.ok, named.error).toBe(true);
    });
    expect(isDelegatedManager(runtime.state.world.enterprises[firm.enterpriseId]!, candidate)).toBe(
      true,
    );
  });
});
