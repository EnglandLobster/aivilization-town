import { createHash } from 'node:crypto';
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
  readStandingSupplyAlerts,
  readStandingSupplyContracts,
  type WorldEvent,
} from '@aivilization/world';
import { AI_NATIVE_RESIDENT_TOOLS } from '../../../../residents/src/residentAgentTools';
import { RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE } from '../../../../residents/src/residentAgentPrompt';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { type AiToolErr, type AiToolOk } from '../aiNative';
import { advanceEnterpriseOrgCadences, settlePieceworkBonusesForEvents } from './cadence';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const freshTown = (withLifeRoutines = false) => {
  const root = mkdtempSync(join(tmpdir(), 'enterprise-org-b2-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    ...(withLifeRoutines ? townV2LifeFeatures(1) : {}),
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
      name: 'ai.query',
      arguments: { topic: 'business', scope: 'open' },
      requestId: `pick-recipe-firm-${runtime.state.worldSequence}`,
    }),
  );
  const rows = (
    biz.data as AiToolOk<{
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

const findTwoPrivateFirms = (runtime: OpenSocietyRuntime) => {
  const firms = Object.values(runtime.state.world.enterprises).filter(
    (e) => e.status === 'active' && e.ownership !== 'state-owned',
  );
  const seller = firms[0]!;
  const buyer = firms.find(
    (e) => e.enterpriseId !== seller.enterpriseId && e.ownerAgentId !== seller.ownerAgentId,
  )!;
  return { seller, buyer };
};

const ensureEmployee = (runtime: OpenSocietyRuntime, firmId: string, candidateId: string) => {
  const firm = runtime.state.world.enterprises[firmId]!;
  if (firm.employeeAgentIds.some((id) => String(id) === candidateId)) return candidateId;
  const ownerId = String(firm.ownerAgentId);
  withTurn(runtime, ownerId, () => {
    const res = runtime.invoke(ownerId, {
      name: 'ai.business',
      arguments: {
        act: 'post_job',
        firmId,
        quantity: Math.min(firm.maxEmployees, firm.employeeAgentIds.length + 2),
        amountYuan: 160,
      },
      requestId: `hire-post-${firmId}-${candidateId}`,
    });
    expect(res.ok, res.error).toBe(true);
  });
  withTurn(runtime, candidateId, () => {
    const res = runtime.invoke(candidateId, {
      name: 'ai.business',
      arguments: { act: 'join', firmId },
      requestId: `hire-join-${firmId}-${candidateId}`,
    });
    expect(res.ok, res.error).toBe(true);
  });
  return candidateId;
};

describe('Batch B2: enterprise organization (managers, piecework bonus, B2B supply contracts)', () => {
  test('16-tool schema SHA-256 and system prompt SHA-256 remain locked', () => {
    expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(
      '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275',
    );
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE).toBe(
      'bf6c2bf4c3c571603575d5d5bf7dd0cd209aedc86b99ca2288e16ef7b6723614',
    );
  });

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
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: { autoRestock: true, managerIds: [outsider] },
        },
        requestId: 'mgr-appoint-non-emp',
      });
      expect(bad.ok).toBe(false);
      expect((bad.data as AiToolErr).error).toContain('delegated-manager-must-be-employee');
    });

    ensureEmployee(runtime, firm.enterpriseId, candidate);

    // Owner appoints employee as delegated manager.
    withTurn(runtime, ownerId, () => {
      const res = runtime.invoke(ownerId, {
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: {
            autoRestock: true,
            preferLocal: true,
            cashReserveYuan: 200,
            managerIds: [candidate],
            pieceBonusBps: 500,
            skus: { 大米: { retailPriceYuan: 7.5, targetShelf: 5, targetStock: 10 } },
          },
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

    // Delegated manager sees the managed enterprise in query(business, scope:"mine") with myRole="manager".
    withTurn(runtime, candidate, () => {
      const bizQuery = runtime.invoke(candidate, {
        name: 'ai.query',
        arguments: { topic: 'business', scope: 'mine' },
        requestId: 'mgr-query-biz',
      });
      expect(bizQuery.ok, bizQuery.error).toBe(true);
      const firms = (
        bizQuery.data as AiToolOk<{ readonly firms: readonly Record<string, unknown>[] }>
      ).data.firms;
      const mine = firms.find((f) => f.enterpriseId === firm.enterpriseId);
      expect(mine).toBeDefined();
      expect(mine!.myRole).toBe('manager');
      expect(mine!.pieceBonusBps).toBe(500);

      // Manager updates daily policy (omitting managerIds/pieceBonusBps preserves them).
      const reprice = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: {
            autoRestock: true,
            skus: { 大米: { retailPriceYuan: 8.2, targetShelf: 6, targetStock: 12 } },
          },
        },
        requestId: 'mgr-set-policy',
      });
      expect(reprice.ok, reprice.error).toBe(true);

      // Manager posts a job.
      const postJob = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: {
          act: 'post_job',
          firmId: firm.enterpriseId,
          quantity: Math.min(
            firmAfterAppoint.maxEmployees,
            firmAfterAppoint.employeeAgentIds.length + 1,
          ),
          amountYuan: 180,
        },
        requestId: 'mgr-post-job',
      });
      expect(postJob.ok, postJob.error).toBe(true);

      // Manager sets production line if the firm has recipes.
      const availableRecipes =
        (mine!.availableRecipes as readonly { readonly recipeId: string }[] | undefined) ?? [];
      if (availableRecipes.length > 0) {
        const lineRes = runtime.invoke(candidate, {
          name: 'ai.business',
          arguments: {
            act: 'set_line',
            firmId: firm.enterpriseId,
            target: availableRecipes[0]!.recipeId,
          },
          requestId: 'mgr-set-line',
        });
        expect(lineRes.ok, lineRes.error).toBe(true);
      }

      // Manager CANNOT change managerIds or pieceBonusBps.
      const editBonus = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: { autoRestock: true, pieceBonusBps: 2000, skus: {} },
        },
        requestId: 'mgr-edit-bonus-deny',
      });
      expect(editBonus.ok).toBe(false);
      expect((editBonus.data as AiToolErr).error).toContain('only-owner-may-change-piece-bonus');

      const editMgrs = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: { autoRestock: true, managerIds: [outsider], skus: {} },
        },
        requestId: 'mgr-edit-mgrs-deny',
      });
      expect(editMgrs.ok).toBe(false);
      expect((editMgrs.data as AiToolErr).error).toContain('only-owner-may-change-managers');

      // Manager CANNOT pay dividend or close the enterprise (both AI-Native and raw world commands).
      const divRes = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: { act: 'dividend', firmId: firm.enterpriseId, amountYuan: 10 },
        requestId: 'mgr-div-deny',
      });
      expect(divRes.ok).toBe(false);
      expect((divRes.data as AiToolErr).error).toContain('delegated-manager-forbidden:dividend');

      const rawDiv = runtime.invoke(candidate, {
        name: 'world.pay_dividend',
        arguments: { enterpriseId: firm.enterpriseId, amount: 10 },
        requestId: 'mgr-raw-div-deny',
      });
      expect(rawDiv.ok).toBe(false);

      const closeRes = runtime.invoke(candidate, {
        name: 'ai.business',
        arguments: { act: 'close', firmId: firm.enterpriseId },
        requestId: 'mgr-close-deny',
      });
      expect(closeRes.ok).toBe(false);
      expect((closeRes.data as AiToolErr).error).toContain('delegated-manager-forbidden:close');

      const rawClose = runtime.invoke(candidate, {
        name: 'world.close_enterprise',
        arguments: { enterpriseId: firm.enterpriseId },
        requestId: 'mgr-raw-close-deny',
      });
      expect(rawClose.ok).toBe(false);
    });

    // Owner sees delegated action audit trail in query(business).
    const audit = readEnterpriseDelegatedAuditFor(runtime.state.world, firm.enterpriseId);
    expect(audit.some((e) => e.actorId === candidate && e.action === 'set_policy')).toBe(true);
    expect(audit.some((e) => e.actorId === candidate && e.action === 'post_job')).toBe(true);
    expect(runtime.state.world.enterprises[firm.enterpriseId]!.operatingPolicy?.pieceBonusBps).toBe(
      500,
    );
    expect(
      runtime.state.world.enterprises[firm.enterpriseId]!.operatingPolicy?.skus['大米']
        ?.retailPriceCents,
    ).toBe(820);

    // Owner laying off the manager immediately revokes delegated authority.
    withTurn(runtime, ownerId, () => {
      const layoff = runtime.invoke(ownerId, {
        name: 'ai.business',
        arguments: { act: 'layoff', firmId: firm.enterpriseId, target: candidate },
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
          name: 'ai.business',
          arguments: { act: 'fund', firmId: firm.enterpriseId, amountYuan: 600 },
          requestId: 'bonus-fund',
        });
      });
    }

    // Configure 500 bps (5%) + 12 yuan per completed batch.
    withTurn(runtime, ownerId, () => {
      const res = runtime.invoke(ownerId, {
        name: 'ai.business',
        arguments: {
          act: 'set_policy',
          firmId: firm.enterpriseId,
          policy: {
            autoRestock: false,
            pieceBonusBps: 500,
            pieceBonusPerBatchYuan: 12,
            skus: {},
          },
        },
        requestId: 'bonus-policy',
      });
      expect(res.ok, res.error).toBe(true);
    });

    // Pure math check: insufficient cash returns payableBonusCents=0.
    const shortQuote = evaluatePieceworkBonus({
      policy: { pieceBonusBps: 500, pieceBonusPerBatchCents: 1200 },
      baseAmountCents: 10_000,
      completedBatches: 1,
      enterpriseCashCents: 500,
    });
    expect(shortQuote.rawBonusCents).toBe(1700);
    expect(shortQuote.payableBonusCents).toBe(0);
    expect(shortQuote.cashInsufficient).toBe(true);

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
      dayLengthMs: 86_400_000,
    });
    expect(settled.events).toHaveLength(1);
    expect((settled.events[0] as { type: string }).type).toBe('EnterprisePieceBonusPaid');
    const bonusCents = (settled.events[0] as unknown as { payload: { bonusCents: number } }).payload
      .bonusCents;
    expect(bonusCents).toBeGreaterThanOrEqual(2400); // At least 2 * 12元 per-batch bonus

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
      dayLengthMs: 86_400_000,
    });
    expect(again.events).toHaveLength(0);
  });

  test('standing B2B supply contract settles automatically across cycles and emits breach alert on short stock', () => {
    const { runtime, manifest } = freshTown();
    const { seller, buyer } = findTwoPrivateFirms(runtime);
    const sellerOwner = String(seller.ownerAgentId);
    const buyerOwner = String(buyer.ownerAgentId);
    const commodity = '面粉';

    // Seed seller warehouse inventory and buyer cash through valid committed events.
    const seedEvents: WorldEvent[] = [
      createEventEnvelope({
        id: 'seed-seller-stock',
        simulationId: manifest.simulationId,
        commandId: 'seed-b2b',
        type: 'EnterprisePurchaseRecorded',
        occurredAt: runtime.state.world.clock.now,
        sequence: runtime.state.worldSequence + 1,
        payload: {
          enterpriseId: seller.enterpriseId,
          agentId: sellerOwner,
          commodityName: commodity,
          quantity: 12,
          amount: 0,
          previousBalance: seller.balance,
          nextBalance: seller.balance,
        },
      }) as unknown as WorldEvent,
    ];
    // Apply stock directly via Inventory snapshot on a test world if EnterprisePurchaseRecorded rejects 0,
    // or fund buyer via owner account cleanly.
    void seedEvents;
    withTurn(runtime, buyerOwner, () => {
      if (runtime.state.world.agents[buyerOwner]!.balance >= 50_000) {
        runtime.invoke(buyerOwner, {
          name: 'ai.business',
          arguments: { act: 'fund', firmId: buyer.enterpriseId, amountYuan: 300 },
          requestId: 'b2b-fund-buyer',
        });
      }
    });

    // Buyer proposes standing supply contract (10 units @ 8元 every 1 day, 3 cycles).
    let agreementId = '';
    let contractId = '';
    withTurn(runtime, buyerOwner, () => {
      const prop = runtime.invoke(buyerOwner, {
        name: 'ai.propose',
        arguments: {
          to: sellerOwner,
          template: 'supply-contract',
          text: '长期面粉供货契约',
          values: {
            sellerEnterpriseId: seller.enterpriseId,
            buyerEnterpriseId: buyer.enterpriseId,
            commodity,
            quantity: 10,
            priceYuan: 8,
            everyDays: 1,
            cycles: 3,
          },
        },
        requestId: 'b2b-propose',
      });
      expect(prop.ok, prop.error).toBe(true);
      const data = (prop.data as AiToolOk<{ contractId: string; agreementId: string }>).data;
      agreementId = data.agreementId;
      contractId = data.contractId;
      expect(contractId).toBeTruthy();
      expect(agreementId).toBeTruthy();
    });

    // Seller sees proposed contract in query(agreements, scope:"open") and accepts.
    withTurn(runtime, sellerOwner, () => {
      const agView = runtime.invoke(sellerOwner, {
        name: 'ai.query',
        arguments: { topic: 'agreements', scope: 'open' },
        requestId: 'b2b-seller-ag-view',
      });
      expect(agView.ok, agView.error).toBe(true);
      const scRows = (
        agView.data as AiToolOk<{ readonly supplyContracts?: readonly Record<string, unknown>[] }>
      ).data.supplyContracts;
      expect(scRows?.some((r) => r.contractId === contractId && r.status === 'proposed')).toBe(
        true,
      );

      const acc = runtime.invoke(sellerOwner, {
        name: 'ai.respond',
        arguments: { ref: agreementId, answer: 'accept' },
        requestId: 'b2b-accept',
      });
      expect(acc.ok, acc.error).toBe(true);
    });

    expect(readStandingSupplyContracts(runtime.state.world)[contractId]!.status).toBe('active');

    // Prepare seller stock = 12 (enough for cycle 1 of 10 units, leaving 2 -> short on cycle 2!)
    // and ensure buyer balance >= 16000 cents (160元).
    const baseState = runtime.state;
    const sellerWithStock = {
      ...baseState.world.enterprises[seller.enterpriseId]!,
      inventory: {
        ...baseState.world.enterprises[seller.enterpriseId]!.inventory,
        [commodity]: 12,
      },
    };
    const buyerWithCash = {
      ...baseState.world.enterprises[buyer.enterpriseId]!,
      balance: Math.max(baseState.world.enterprises[buyer.enterpriseId]!.balance, 20_000),
    };
    const seededState = {
      ...baseState,
      world: {
        ...baseState.world,
        enterprises: {
          ...baseState.world.enterprises,
          [seller.enterpriseId]: sellerWithStock,
          [buyer.enterpriseId]: buyerWithCash,
        },
      },
    };
    const moneyBefore =
      Object.values(seededState.world.agents).reduce((s, a) => s + a.balance, 0) +
      Object.values(seededState.world.enterprises).reduce((s, e) => s + e.balance, 0) +
      (seededState.world.treasury ?? 0);
    const totalGoodsBefore =
      (sellerWithStock.inventory[commodity] ?? 0) + (buyerWithCash.inventory[commodity] ?? 0);

    // Cycle 1: settles automatically (10 units, 80元 = 8000 cents).
    const activeContract = readStandingSupplyContracts(seededState.world)[contractId]!;
    const cycle1Effects = advanceEnterpriseOrgCadences({
      state: seededState,
      manifest,
      requestId: 'b2b-cycle-1',
      from: seededState.world.clock.now,
      now: activeContract.nextDueAt,
    });
    expect(cycle1Effects?.worldEvents).toHaveLength(1);
    const worldAfter1 = cycle1Effects!.worldEvents!.reduce(applyWorldEvent, seededState.world);
    const sellerAfter1 = worldAfter1.enterprises[seller.enterpriseId]!;
    const buyerAfter1 = worldAfter1.enterprises[buyer.enterpriseId]!;
    expect(sellerAfter1.inventory[commodity]).toBe(2);
    expect(buyerAfter1.inventory[commodity]).toBe(totalGoodsBefore - 2);
    expect(sellerAfter1.balance).toBe(sellerWithStock.balance + 8000);
    expect(buyerAfter1.balance).toBe(buyerWithCash.balance - 8000);
    expect(readStandingSupplyContracts(worldAfter1)[contractId]!.completedCycles).toBe(1);
    expect(readStandingSupplyContracts(worldAfter1)[contractId]!.remainingCycles).toBe(2);

    const moneyAfter1 =
      Object.values(worldAfter1.agents).reduce((s, a) => s + a.balance, 0) +
      Object.values(worldAfter1.enterprises).reduce((s, e) => s + e.balance, 0) +
      (worldAfter1.treasury ?? 0);
    expect(moneyAfter1).toBe(moneyBefore);

    // Cycle 2: seller only has 2 units (< 10) -> emits StandingSupplyContractAlerted + notifies BOTH sides!
    const contractAfter1 = readStandingSupplyContracts(worldAfter1)[contractId]!;
    const cycle2Effects = advanceEnterpriseOrgCadences({
      state: { ...seededState, world: worldAfter1, worldSequence: seededState.worldSequence + 1 },
      manifest,
      requestId: 'b2b-cycle-2',
      from: activeContract.nextDueAt,
      now: contractAfter1.nextDueAt,
    });
    expect(cycle2Effects?.worldEvents).toHaveLength(1);
    expect((cycle2Effects!.worldEvents![0] as { type: string }).type).toBe(
      'StandingSupplyContractAlerted',
    );
    expect(cycle2Effects?.informationEvents).toHaveLength(2);
    const worldAfter2 = cycle2Effects!.worldEvents!.reduce(applyWorldEvent, worldAfter1);
    expect(readStandingSupplyContracts(worldAfter2)[contractId]!.defaultedCycles).toBe(1);
    expect(readStandingSupplyContracts(worldAfter2)[contractId]!.lastAlertReason).toBe(
      'seller-short-stock',
    );
    const alerts = readStandingSupplyAlerts(worldAfter2);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.neededQty).toBe(10);
    expect(alerts[0]!.availableQty).toBe(2);
    // Cash & goods unchanged on failed cycle.
    expect(worldAfter2.enterprises[seller.enterpriseId]!.balance).toBe(sellerAfter1.balance);
    expect(worldAfter2.enterprises[buyer.enterpriseId]!.balance).toBe(buyerAfter1.balance);

    // Cycle 3: restock seller to 20, drain buyer cash below 8000 -> buyer-insufficient-cash breach alert!
    const worldBefore3 = {
      ...worldAfter2,
      enterprises: {
        ...worldAfter2.enterprises,
        [seller.enterpriseId]: {
          ...worldAfter2.enterprises[seller.enterpriseId]!,
          inventory: {
            ...worldAfter2.enterprises[seller.enterpriseId]!.inventory,
            [commodity]: 20,
          },
        },
        [buyer.enterpriseId]: {
          ...worldAfter2.enterprises[buyer.enterpriseId]!,
          balance: 1000,
        },
      },
    };
    const contractAfter2 = readStandingSupplyContracts(worldBefore3)[contractId]!;
    const cycle3Effects = advanceEnterpriseOrgCadences({
      state: { ...seededState, world: worldBefore3, worldSequence: seededState.worldSequence + 2 },
      manifest,
      requestId: 'b2b-cycle-3',
      from: contractAfter1.nextDueAt,
      now: contractAfter2.nextDueAt,
    });
    expect(cycle3Effects?.worldEvents).toHaveLength(1);
    const worldAfter3 = cycle3Effects!.worldEvents!.reduce(applyWorldEvent, worldBefore3);
    expect(readStandingSupplyContracts(worldAfter3)[contractId]!.lastAlertReason).toBe(
      'buyer-insufficient-cash',
    );
    expect(readStandingSupplyContracts(worldAfter3)[contractId]!.defaultedCycles).toBe(2);
  });

  test('propose(template="employ", role="店长", manager=true) auto-grants delegated manager on accept', () => {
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
    withTurn(runtime, ownerId, () => {
      const prop = runtime.invoke(ownerId, {
        name: 'ai.propose',
        arguments: {
          to: candidate,
          template: 'employ',
          text: '聘请担任店长负责日常经营',
          values: {
            place: firm.placeId ?? firm.enterpriseId,
            occupation: '店长',
            role: '店长',
            manager: true,
            leaveAt: '08:00',
            workUntil: '16:00',
            wage: 180,
            payEvery: 7,
            until: '第 30 天 18:00',
          },
        },
        requestId: 'employ-mgr-propose',
      });
      expect(prop.ok, prop.error).toBe(true);
      const data = (prop.data as AiToolOk<{ readonly proposed?: string }>).data;
      agreementId = data.proposed ?? '';
      expect(agreementId).toBeTruthy();
    });

    withTurn(runtime, candidate, () => {
      const acc = runtime.invoke(candidate, {
        name: 'ai.respond',
        arguments: { ref: agreementId, answer: 'accept' },
        requestId: 'employ-mgr-accept',
      });
      expect(acc.ok, acc.error).toBe(true);
    });

    const updated = runtime.state.world.enterprises[firm.enterpriseId]!;
    expect(updated.employeeAgentIds.some((id) => String(id) === candidate)).toBe(true);
    expect(isDelegatedManager(updated, candidate)).toBe(true);
    expect(
      readEnterpriseDelegatedAuditFor(runtime.state.world, firm.enterpriseId).some(
        (e) => e.action === 'appoint_manager' && e.detail.includes(candidate),
      ),
    ).toBe(true);
  });
});
