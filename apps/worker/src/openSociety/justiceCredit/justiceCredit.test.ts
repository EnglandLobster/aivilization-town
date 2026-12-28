/**
 * Closed-loop tests for Batch B3 / Item 132:
 * 1. Plain-language low-barrier court filing (`gov.case_file`) with NO internal agreement ref:
 *    - Resident name + amountYuan + plain claim -> civil `wrong` case filed!
 *    - Enterprise name + unpaid `earnedPayroll` -> auto-binds `wage:<claimId>` + `enterprise:<id>`!
 *    - Unique open obligation between parties -> auto-binds obligation `ref`!
 * 2. Defendant answer (`gov.case_answer`) + resident-judge dossier in `query(gov).cases`
 *    (claim, answer, evidence, defendantAssets, remedies).
 * 3. Resident judge ruling (`gov.case_rule` with `transfer`):
 *    - Immediate personal cash transfer + enterprise cash sweep + non-essential inventory seizure
 *      (sparing at least 1 edible food item on personal inventory) with 100% money & goods
 *      conservation (`domesticCirculatingMoney === moneySupply`, `moneySupplyDelta === 0`).
 *    - Shortfall recorded as open `judgment-obligation` (dishonest registry).
 * 4. Pure objective fact-only credit record (`computeActorCreditFacts`):
 *    - NO synthetic credit score field.
 *    - Surfaced in `query(bank)`, `query(gov).dishonestRegistry`, `query(people)`, and
 *      `query(agreements)`.
 *    - Blocks unsecured town-bank borrow (`dishonest-judgment-debt-block`) until cleared.
 * 5. Cadence partial sweep automatically pays down judgment debts when debtor earns new cash.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { AgreementsState, Obligation } from '@aivilization/agreements';
import { earnedLaborWithholding, socialPaymentDelta } from '@aivilization/society';
import { heldBySeveral, unpaidEarnedCents } from '@aivilization/enterprise';
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { type WorldProjection } from '@aivilization/world';
import { domesticMoney } from '../townAudit';
import { residentIdentity } from '../residentIdentity';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { applyOpenSocietyEffects } from '../state';
import { computeActorCreditFacts, sweepForJudgments } from './index';
import type { AiToolErr, AiToolOk } from '../aiNative/selfHeal';

const tempDirs: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  while (runtimes.length > 0) runtimes.pop()!.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function freshCountyG2(count: 40 | 150 = 40) {
  const dir = mkdtempSync(join(tmpdir(), 'justice-credit-'));
  tempDirs.push(dir);
  const manifest = createTownManifest({
    count,
    ...townLifeFeatures(),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  runtimes.push(runtime);
  return { dir, runtime, manifest };
}

function seedAgentCash(runtime: OpenSocietyRuntime, agentId: string, balanceCents: number): void {
  const w = runtime.state.world;
  const agent = w.agents[agentId]!;
  const delta = balanceCents - agent.balance;
  (runtime.state as { world: WorldProjection }).world = {
    ...w,
    moneySupply: w.moneySupply + delta,
    agents: {
      ...w.agents,
      [agentId]: { ...agent, balance: balanceCents },
    },
  };
}

function seedFirmCash(runtime: OpenSocietyRuntime, firmId: string, balance: number): void {
  const w = runtime.state.world;
  const firm = w.enterprises[firmId]!;
  (runtime.state as { world: WorldProjection }).world = {
    ...w,
    moneySupply: w.moneySupply + balance - firm.balance,
    enterprises: { ...w.enterprises, [firmId]: { ...firm, balance } },
  };
}

function adultResidents(runtime: OpenSocietyRuntime): string[] {
  return Object.keys(runtime.state.world.agents)
    .filter((id) => {
      const a = runtime.state.world.agents[id]!;
      return (
        runtime.state.residents[id]?.gone === undefined &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'teen'
      );
    })
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function appointJudge(runtime: OpenSocietyRuntime, judgeId: string): void {
  const w = runtime.state.world;
  const gov = w.publicGovernance!;
  const offices = gov.authority.offices!;
  const judgeSeat = offices.seats['judge']!;
  const holder = {
    residentId: judgeId,
    since: w.clock.now,
    until: w.clock.now + 30 * 86_400_000,
  };
  (runtime.state as { world: WorldProjection }).world = {
    ...w,
    publicGovernance: {
      ...gov,
      authority: {
        ...gov.authority,
        offices: {
          ...offices,
          seats: {
            ...offices.seats,
            judge: { ...judgeSeat, holder },
          },
        },
      },
    },
  };
}

function invokeAi(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  const res = runtime.invoke(actorId, { name, arguments: args, requestId });
  runtime.finishTurn(actorId, { summary: requestId });
  return res;
}

describe('Batch B3: plain-language court filing, forced enforcement & objective credit facts', () => {
  test('plain filing -> answer -> judge dossier -> transfer enforcement -> credit block -> repay unlock', () => {
    const { runtime } = freshCountyG2(40);
    const adults = adultResidents(runtime);
    const judge = adults[0]!;
    const plaintiff = adults[1]!;
    // Pick a defendant who does NOT own an enterprise initially so we control exact cash/inventory.
    const ownerSet = new Set<string>(
      Object.values(runtime.state.world.enterprises).map((e) => e.ownerAgentId),
    );
    const defendant = adults.find((id) => id !== judge && id !== plaintiff && !ownerSet.has(id))!;
    expect(defendant).toBeDefined();
    appointJudge(runtime, judge);

    // Ensure plaintiff can afford 20 Yuan filing fee; defendant holds 100 Yuan cash + 0 goods.
    seedAgentCash(runtime, plaintiff, 50_000);
    seedAgentCash(runtime, defendant, 10_000);
    const w0 = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      agents: {
        ...w0.agents,
        [defendant]: { ...w0.agents[defendant]!, inventory: {} },
      },
    };
    const supplyBefore = runtime.state.world.moneySupply;
    expect(domesticMoney(runtime.state)).toBe(supplyBefore);

    const defendantName =
      residentIdentity(runtime.state, runtime.manifest, defendant)?.displayName ?? defendant;

    // 1. Plain-language filing using ONLY defendant display name + amountYuan + plain text (NO A12 ref!).
    const fileRes = invokeAi(
      runtime,
      plaintiff,
      'court_case',
      {
        action: 'file',
        against: defendantName,
        amount_yuan: 500,
        text: '委托修理损坏未赔付，请求判令赔偿 500 元',
      },
      'b3-plain-file',
    );
    expect(fileRes.ok).toBe(true);
    const filedPayload = (fileRes as unknown as AiToolOk<{ case: string; mode: string }>).data;
    expect(filedPayload.mode).toBe('plain-civil-filing');
    const caseId = filedPayload.case;
    expect(caseId).toMatch(/^C\d+$/u);

    // 2. Defendant answers the case.
    const answerRes = invokeAi(
      runtime,
      defendant,
      'court_case',
      {
        action: 'answer',
        case_id: caseId,
        text: '我承认造成部分损失，但目前手头只有 100 元现金。',
      },
      'b3-answer',
    );
    expect(answerRes.ok).toBe(true);

    // 3. Judge queries gov dossier and sees claim, answer, defendantAssets & remedies.
    const govQuery = invokeAi(
      runtime,
      judge,
      'query_table',
      { topic: 'gov', filter: caseId },
      'b3-judge-query',
    );
    expect(govQuery.ok).toBe(true);
    const govData = (govQuery as unknown as AiToolOk<{ cases: Record<string, unknown>[] }>).data;
    expect(govData.cases).toHaveLength(1);
    const dossier = govData.cases[0]!;
    expect(dossier.id).toBe(caseId);
    expect(dossier.answer).toContain('100 元');
    expect((dossier.defendant_assets as { cash_yuan: number }).cash_yuan).toBe(100);
    // The remedies it lists are the ones the court tool takes, in its words.
    expect(dossier.remedies).toContainEqual({ kind: 'transfer', amount_yuan: '<元>' });

    // 4. Judge rules transfer 500 Yuan -> engine immediately moves 100 Yuan cash and registers 400 Yuan judgment debt!
    const ruleRes = invokeAi(
      runtime,
      judge,
      'court_case',
      {
        action: 'rule',
        case_id: caseId,
        text: '事实清楚，判令被告赔偿原告 500 元。',
        remedies: [{ kind: 'transfer', amount_yuan: 500 }],
      },
      'b3-rule',
    );
    expect(ruleRes.ok).toBe(true);
    expect(runtime.state.world.agents[defendant]!.balance).toBe(0);
    expect(runtime.state.world.agents[plaintiff]!.balance).toBe(50_000 - 2_000 + 10_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
    expect(domesticMoney(runtime.state)).toBe(supplyBefore);

    // 5. Objective fact-only credit record: zero synthetic score, exact facts!
    const facts = computeActorCreditFacts(runtime.state, defendant);
    expect('score' in (facts as Record<string, unknown>)).toBe(false);
    expect(facts.courtLostCount).toBe(1);
    expect(facts.unpaidJudgmentDebtCents).toBe(40_000);
    expect(facts.unpaidJudgmentDebtYuan).toBe(400);
    expect(facts.hasDishonestRecord).toBe(true);
    expect(facts.unpaidJudgmentCaseIds).toEqual([caseId]);

    // 6. query(bank), query(people) & query(gov) surface dishonest record objectively.
    const bankQuery = invokeAi(
      runtime,
      defendant,
      'query_table',
      { topic: 'bank' },
      'b3-bank-query',
    );
    const bankData = (
      bankQuery as unknown as AiToolOk<{
        unsecured_loan_blocked_by_judgment_debt: boolean;
        credit_record: { unpaid_judgment_debt_yuan: number; court_lost_count: number };
      }>
    ).data;
    expect(bankData.unsecured_loan_blocked_by_judgment_debt).toBe(true);
    expect(bankData.credit_record.unpaid_judgment_debt_yuan).toBe(400);
    expect(bankData.credit_record.court_lost_count).toBe(1);

    const peopleQuery = invokeAi(
      runtime,
      plaintiff,
      'query_table',
      { topic: 'people', filter: defendant },
      'b3-people-query',
    );
    const peopleData = (
      peopleQuery as unknown as AiToolOk<{
        dishonest_registry: { actor_id: string; unpaid_judgment_debt_yuan: number }[];
      }>
    ).data;
    expect(
      peopleData.dishonest_registry.some(
        (e) => e.actor_id === defendant && e.unpaid_judgment_debt_yuan === 400,
      ),
    ).toBe(true);

    // 7. Unsecured town-bank loan is BLOCKED while unpaid judgment debt exists!
    const blockedBorrow = invokeAi(
      runtime,
      defendant,
      'bank_account',
      { action: 'borrow', amount_yuan: 200 },
      'b3-borrow-blocked',
    );
    expect(blockedBorrow.ok).toBe(false);
    const err = blockedBorrow as unknown as AiToolErr;
    expect(err.error).toBe('dishonest-judgment-debt-block');
    expect(err.message).toContain('400');
    expect(err.next).toContain('collateral_id=');

    // 8. Defendant pays off the judgment debt -> dishonest flag clears & money conserves!
    const judgmentObId = facts.unpaidJudgmentObligationIds[0]!;
    seedAgentCash(runtime, defendant, 50_000);
    const supplyAfterTopup = runtime.state.world.moneySupply;
    const settleRes = invokeAi(
      runtime,
      defendant,
      'obligations.settle',
      { ref: judgmentObId },
      'b3-settle-debt',
    );
    expect(settleRes.ok).toBe(true);
    const clearedFacts = computeActorCreditFacts(runtime.state, defendant);
    expect(clearedFacts.hasDishonestRecord).toBe(false);
    expect(clearedFacts.unpaidJudgmentDebtCents).toBe(0);
    expect(clearedFacts.courtLostCount).toBe(1); // Historical loss stays a permanent fact.
    expect(runtime.state.world.moneySupply).toBe(supplyAfterTopup);
    expect(domesticMoney(runtime.state)).toBe(supplyAfterTopup);
  });

  test('earnedPayroll wage claim auto-binds, commercial inventory seizes with goods conservation, and partial sweep works', () => {
    const { runtime } = freshCountyG2(40);
    const adults = adultResidents(runtime);
    const judge = adults[0]!;
    const plaintiff = adults[1]!;
    const activeFirm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId !== '' &&
        e.ownerAgentId !== 'public' &&
        e.ownerAgentId !== judge &&
        e.ownerAgentId !== plaintiff,
    )!;
    const defendant = activeFirm.ownerAgentId;
    appointJudge(runtime, judge);

    // Seed plaintiff with unpaid earnedPayroll claim (50 Yuan) and firm with 0 cash + sellable Apple stock.
    seedAgentCash(runtime, plaintiff, 50_000);
    seedAgentCash(runtime, defendant, 0);
    const w0 = runtime.state.world;
    const firm0 = w0.enterprises[activeFirm.enterpriseId]!;
    const claimId = 'claim-b3-1';
    const firmDelta = 0 - firm0.balance;
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + firmDelta,
      agents: {
        ...w0.agents,
        [plaintiff]: { ...w0.agents[plaintiff]!, inventory: {} },
        [defendant]: { ...w0.agents[defendant]!, inventory: {} },
      },
      enterprises: {
        ...w0.enterprises,
        [activeFirm.enterpriseId]: {
          ...firm0,
          balance: 0,
          inventory: { ...firm0.inventory, Apple: 20 },
          earnedPayroll: {
            policyVersion: 'enterprise-earned-payroll-v1',
            revision: 1,
            claims: {
              [claimId]: {
                id: claimId,
                actorId: asAgentId(plaintiff),
                laborId: 'labor-b3-1',
                revision: 1,
                startedAt: w0.clock.now,
                settledAt: w0.clock.now,
                plannedMs: 3_600_000,
                totalWageCents: 5_000,
                elapsedMs: 3_600_000,
                earnedCents: 5_000,
                paidCents: 0,
                status: 'active',
              },
            },
          },
        },
      },
    };
    const applesBefore =
      (runtime.state.world.enterprises[activeFirm.enterpriseId]!.inventory['Apple'] ?? 0) +
      (runtime.state.world.agents[plaintiff]!.inventory['Apple'] ?? 0);
    const supplyBefore = runtime.state.world.moneySupply;

    const fileRes = invokeAi(
      runtime,
      plaintiff,
      'court_case',
      {
        action: 'file',
        against: activeFirm.name,
        amount_yuan: 50,
        text: '公司拖欠工资，请求强制执行',
      },
      'b3-wage-file',
    );
    expect(fileRes.ok).toBe(true);
    const filed = (fileRes as unknown as AiToolOk<{ case: string; cited_refs: string[] }>).data;
    expect(filed.cited_refs).toContain(`wage:${claimId}`);

    // Rule transfer 50 Yuan: firm has 0 cash, so engine seizes commercial Apple inventory by title!
    const ruleRes = invokeAi(
      runtime,
      judge,
      'court_case',
      {
        action: 'rule',
        case_id: filed.case,
        text: '确认欠薪事实，判令赔偿 50 元。',
        remedies: [{ kind: 'transfer', amount_yuan: 50 }],
      },
      'b3-wage-rule',
    );
    expect(ruleRes.ok).toBe(true);
    const ruleData = (
      ruleRes as unknown as AiToolOk<{
        enforcement?: { inventory_value_seized_yuan: number; total_recovered_yuan: number };
      }>
    ).data;
    expect(ruleData.enforcement?.inventory_value_seized_yuan ?? 0).toBeGreaterThan(0);
    const applesAfter =
      (runtime.state.world.enterprises[activeFirm.enterpriseId]!.inventory['Apple'] ?? 0) +
      (runtime.state.world.agents[plaintiff]!.inventory['Apple'] ?? 0);
    expect(applesAfter).toBe(applesBefore);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
    expect(domesticMoney(runtime.state)).toBe(supplyBefore);

    // Partial sweep test: create a fresh unpaid judgment obligation and give debtor partial cash.
    const facts = computeActorCreditFacts(runtime.state, defendant);
    if (facts.unpaidJudgmentObligationIds.length > 0) {
      const ob = runtime.state.agreements!.obligations[facts.unpaidJudgmentObligationIds[0]!]!;
      if (ob.content.kind === 'money' && ob.content.amountCents > 100) {
        seedAgentCash(runtime, defendant, 100);
        const sweep = sweepForJudgments({
          state: runtime.state,
          manifest: runtime.manifest,
          policies: runtime['policies'](),
          debtorId: defendant,
          requestId: 'b3-partial-sweep',
        });
        expect(sweep).toBeDefined();
        expect(sweep?.worldEvents?.length).toBeGreaterThan(0);
      }
    }
  });

  const owe = (
    runtime: OpenSocietyRuntime,
    debtorId: string,
    debts: readonly (readonly [id: string, to: string, cents: number, judged: boolean])[],
  ) => {
    const book = runtime.state.agreements!;
    const obligations = Object.fromEntries(
      debts.map(([id, creditorId, amountCents, judged]): [string, Obligation] => [
        id,
        {
          id,
          source: judged ? { kind: 'case', id: 'C1' } : { kind: 'opening', id: 'opening' },
          debtorId,
          creditorId,
          content: { kind: 'money', amountCents },
          dueAt: 0,
          graceUntil: 0,
          status: 'defaulted',
          createdAt: 0,
        },
      ]),
    );
    (runtime.state as { agreements: AgreementsState }).agreements = {
      ...book,
      obligations: { ...book.obligations, ...obligations },
    };
  };
  const sweep = (runtime: OpenSocietyRuntime, debtorId: string) =>
    sweepForJudgments({
      state: runtime.state,
      manifest: runtime.manifest,
      policies: runtime['policies'](),
      debtorId,
      requestId: `sweep-${debtorId}`,
    });

  test('what one partner owes is not taken from the shop another holds a share of', () => {
    const { runtime } = freshCountyG2(40);
    const firms = Object.values(runtime.state.world.enterprises);
    const shared = firms.find((firm) => heldBySeveral(firm))!;
    const alone = firms.find((firm) => !heldBySeveral(firm) && firm.balance > 0)!;
    expect(shared.balance).toBeGreaterThan(0);
    for (const { ownerAgentId } of [shared, alone]) {
      seedAgentCash(runtime, ownerAgentId, 0);
      const other = adultResidents(runtime).find((id) => id !== ownerAgentId)!;
      owe(runtime, ownerAgentId, [[`C1.${ownerAgentId}`, other, 100, true]]);
    }
    expect(sweep(runtime, shared.ownerAgentId)).toBeUndefined();
    expect(sweep(runtime, alone.ownerAgentId)).toBeDefined();
  });

  test('wages come first, then everybody whose debt is due by its size, whoever was heard first', () => {
    const { runtime } = freshCountyG2(40);
    const unpaid = (one: { readonly earnedPayroll?: { readonly claims: object } }) =>
      Object.values(one.earnedPayroll?.claims ?? {}).reduce(
        (sum: number, claim) => sum + unpaidEarnedCents(claim),
        0,
      );
    const { enterpriseId, placeId, employeeAgentIds } = Object.values(
      runtime.state.world.enterprises,
    ).find(
      (one) =>
        one.status === 'active' &&
        !heldBySeveral(one) &&
        one.placeId !== undefined &&
        one.employeeAgentIds.some((id) => String(id) !== one.ownerAgentId),
    )!;
    const worker = String(employeeAgentIds[0]);
    // A day at work for a firm with nothing in the till: earned, and not paid.
    const { world: opening } = runtime.state;
    (runtime.state as { world: WorldProjection }).world = {
      ...opening,
      agents: {
        ...opening.agents,
        [worker]: { ...opening.agents[worker]!, locationId: asLocationId(placeId!) },
      },
    };
    const shift = invokeAi(runtime, worker, 'work_shift', { action: 'start', hours: 8 }, 'day');
    expect(shift.ok, JSON.stringify(shift)).toBe(true);
    seedFirmCash(runtime, enterpriseId, 0);
    for (let hour = 0; hour < 9; hour++)
      expect(runtime.advanceTime(3_600_000, `work-${hour}`).ok).toBe(true);
    const firm = runtime.state.world.enterprises[enterpriseId]!;
    expect(unpaid(firm)).toBeGreaterThan(0);
    const owner = firm.ownerAgentId;
    const [heard, waiting] = adultResidents(runtime).filter(
      (id) => id !== owner && !firm.employeeAgentIds.map(String).includes(id),
    ) as [string, string];
    seedAgentCash(runtime, owner, 0);
    // The employer also contributes on the unpaid part, excluding any wages already paid.
    const employerShare = Object.values(firm.earnedPayroll!.claims).reduce((sum, claim) => {
      const paymentGrossCents = unpaidEarnedCents(claim);
      if (!paymentGrossCents) return sum;
      const terms = runtime.state.world.residentLabor!.termsBySession[claim.laborId]!;
      return (
        sum +
        socialPaymentDelta({
          terms,
          previousPaidCents: claim.paidCents,
          paymentGrossCents,
          paymentTaxCents:
            earnedLaborWithholding(terms, claim.paidCents + paymentGrossCents) -
            earnedLaborWithholding(terms, claim.paidCents),
        }).employerCents
      );
    }, 0);
    seedFirmCash(runtime, enterpriseId, unpaid(firm) + employerShare + 6_000);
    owe(runtime, owner, [
      ['C1.1', heard, 9_000, true],
      ['old', waiting, 3_000, false],
    ]);
    const cash = (id: string) => runtime.state.world.agents[id]!.balance;
    const [heardHad, waitingHad] = [cash(heard), cash(waiting)];
    const supply = runtime.state.world.moneySupply;
    const after = applyOpenSocietyEffects(runtime.state, sweep(runtime, owner)!);
    const { world, agreements } = after;
    expect(unpaid(world.enterprises[firm.enterpriseId]!)).toBe(0);
    expect(world.enterprises[firm.enterpriseId]!.balance).toBe(0);
    expect(world.agents[heard]!.balance - heardHad).toBe(4_500);
    expect(world.agents[waiting]!.balance - waitingHad).toBe(1_500);
    expect(world.moneySupply).toBe(supply);
    // The debt keeps its number and is for what is left.
    expect(agreements!.obligations['C1.1']).toMatchObject({
      status: 'defaulted',
      content: { amountCents: 4_500 },
    });
    expect(agreements!.obligations['old']).toMatchObject({ content: { amountCents: 1_500 } });
  });

  test('enterprise cash sweep & non-essential inventory seizure conserve money and spare 1 meal', () => {
    const { runtime } = freshCountyG2(40);
    const adults = adultResidents(runtime);
    const judge = adults[0]!;
    const plaintiff = adults[1]!;
    const activeFirm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId !== '' &&
        e.ownerAgentId !== 'public' &&
        e.ownerAgentId !== judge &&
        e.ownerAgentId !== plaintiff,
    )!;
    expect(activeFirm).toBeDefined();
    const defendant = activeFirm.ownerAgentId;
    appointJudge(runtime, judge);

    // Defendant personal cash = 0, keeps 2 apples (must spare 1 meal!), owned firm has 150 Yuan cash.
    seedAgentCash(runtime, plaintiff, 50_000);
    seedAgentCash(runtime, defendant, 0);
    const w0 = runtime.state.world;
    const firmBefore = w0.enterprises[activeFirm.enterpriseId]!;
    const firmCashDelta = 15_000 - firmBefore.balance;
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + firmCashDelta,
      agents: {
        ...w0.agents,
        [defendant]: { ...w0.agents[defendant]!, inventory: { Apple: 2 } },
        [plaintiff]: { ...w0.agents[plaintiff]!, inventory: {} },
      },
      enterprises: {
        ...w0.enterprises,
        [activeFirm.enterpriseId]: { ...firmBefore, balance: 15_000 },
      },
    };
    const supplyBefore = runtime.state.world.moneySupply;

    // Plain-language filing by enterprise NAME!
    const fileRes = invokeAi(
      runtime,
      plaintiff,
      'court_case',
      {
        action: 'file',
        against: activeFirm.name,
        amount_yuan: 200,
        text: '商店未结清欠款，申请判令赔付 200 元',
      },
      'b3-firm-file',
    );
    expect(fileRes.ok).toBe(true);
    const caseId = (fileRes as unknown as AiToolOk<{ case: string }>).data.case;

    const ruleRes = invokeAi(
      runtime,
      judge,
      'court_case',
      {
        action: 'rule',
        case_id: caseId,
        text: '判令企业主赔付 200 元。',
        remedies: [{ kind: 'transfer', amount_yuan: 200 }],
      },
      'b3-firm-rule',
    );
    expect(ruleRes.ok).toBe(true);

    const ruleData = (
      ruleRes as unknown as AiToolOk<{
        enforcement?: { enterprise_cash_seized_yuan: number; total_recovered_yuan: number };
      }>
    ).data;
    expect(ruleData.enforcement?.enterprise_cash_seized_yuan).toBe(150);
    expect(runtime.state.world.enterprises[activeFirm.enterpriseId]!.balance).toBe(0);
    // Personal food spared at least 1 meal!
    expect(runtime.state.world.agents[defendant]!.inventory['Apple'] ?? 0).toBeGreaterThanOrEqual(
      1,
    );
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
    expect(domesticMoney(runtime.state)).toBe(supplyBefore);
  });
});
