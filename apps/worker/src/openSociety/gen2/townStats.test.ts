import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { createEconomicCompositionPayload } from '../../marketMetrics';
import { balanceOfPaymentsOfTown } from '../boundary/offline';
import { createTownObserver } from '../observation/live';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { householdResolver } from './petitions';
import { townNumbers } from './townNumbers';
import { countWorkingAgeEmployment, TOWN_STATS_PERIOD_DAYS } from './townStats';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

let advSeq = 0;
function advanceTo(runtime: OpenSocietyRuntime, targetMs: number): void {
  while (runtime.state.world.clock.now < targetMs) {
    const remaining = targetMs - runtime.state.world.clock.now;
    const outcome = runtime.advanceTime(Math.min(12 * HOUR_MS, remaining), `adv-${++advSeq}`);
    expect(outcome.ok, outcome.error).toBe(true);
  }
}

describe('gen2 town statistics bulletin, unemployment fix, and mayor bank control', () => {
  test(
    'publishes 2-day bulletins reconciled to the cent, fixes unemployed=0, exposes mayor bank lever, hides bulletin from ordinary resident briefs, and replays identically',
    { timeout: 120_000 },
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'g2-town-stats-'));
      try {
        const manifest = createTownManifest({
          profile: 'county-g2',
          count: 40,
          ...townV2LifeFeatures(1),
        });
        const runtime = new OpenSocietyRuntime(dir, manifest);
        try {
          // 1. Founding lifeStage populated on world.agents and real working-age unemployed > 0.
          const agents = Object.values(runtime.state.world.agents);
          expect(agents.some((a) => a.lifeStage === 'adult')).toBe(true);
          const emp0 = countWorkingAgeEmployment(runtime.state);
          expect(emp0.workingAgeCount).toBeGreaterThan(0);
          expect(emp0.unemployedCount).toBeGreaterThan(0);
          expect(townNumbers(runtime.state, householdResolver(manifest)).unemployed).toBe(
            emp0.unemployedCount,
          );

          // Advance slightly so county appoints mayor and judge.
          advanceTo(runtime, 60_000);
          const seats = runtime.state.world.publicGovernance?.authority.offices?.seats;
          const mayorId = seats?.['mayor']?.holder?.residentId;
          const judgeId = seats?.['judge']?.holder?.residentId;
          expect(mayorId).toBeDefined();
          expect(judgeId).toBeDefined();

          // Pick an ordinary working-age adult who holds no office and is not a child.
          const ordinaryId = Object.keys(runtime.state.world.agents)
            .sort()
            .find(
              (id) =>
                id !== mayorId &&
                id !== judgeId &&
                runtime.state.world.agents[id]?.lifeStage === 'adult' &&
                (runtime.state.world.agents[id]?.balance ?? 0) >= 50_000,
            )!;
          expect(ordinaryId).toBeDefined();

          // Record Period 1 bank deposit + loan via resident tools to verify M2 & loan accounting.
          runtime.beginTurn(ordinaryId);
          const bankLook = runtime.invoke(ordinaryId, {
            name: 'affordances.look',
            arguments: { app: '银行' },
            requestId: 'look-bank-1',
          });
          expect(bankLook.ok, bankLook.error).toBe(true);
          const bankLines = (bankLook.data as { menu: readonly string[] }).menu;
          const depositLine = bankLines.find((l) => l.includes('存钱到镇银行'));
          expect(depositLine).toBeDefined();
          const depositHandle = /^\[([^\]]+)\]/u.exec(depositLine!)![1]!;
          const depRes = runtime.invoke(ordinaryId, {
            name: 'affordances.do',
            arguments: { handle: depositHandle, amount: '500 元', app: '银行' },
            requestId: 'do-deposit-1',
          });
          expect(depRes.ok, depRes.error).toBe(true);

          const borrowLine = bankLines.find((l) => l.includes('向镇银行借钱'));
          expect(borrowLine).toBeDefined();
          const borrowHandle = /^\[([^\]]+)\]/u.exec(borrowLine!)![1]!;
          const borrowRes = runtime.invoke(ordinaryId, {
            name: 'affordances.do',
            arguments: { handle: borrowHandle, amount: '300 元', app: '银行' },
            requestId: 'do-borrow-1',
          });
          expect(borrowRes.ok, borrowRes.error).toBe(true);
          runtime.finishTurn(ordinaryId, { summary: 'deposit-and-borrow' });

          const treasuryAtStart = Math.round(runtime.state.world.treasury ?? 0);

          // 2. Advance through Period 1 (2 simulated days = 48h).
          advanceTo(runtime, TOWN_STATS_PERIOD_DAYS * DAY_MS);

          const p1 = runtime.state.townStats?.bulletins[0];
          expect(p1).toBeDefined();
          expect(p1!.period).toBe(1);
          expect(p1!.fromDay).toBe(1);
          expect(p1!.toDay).toBe(2);
          expect(p1!.delta).toBeUndefined();

          // M2 == resident cash + enterprise cash + demand deposits + term deposits (to the exact cent).
          const w1 = runtime.state.world;
          const expectedResidentCash = Object.values(w1.agents).reduce(
            (s, a) => s + Math.round(a.balance),
            0,
          );
          const expectedEnterpriseCash = Object.values(w1.enterprises).reduce(
            (s, e) => s + Math.round(e.balance),
            0,
          );
          const expectedDeposits = Object.values(w1.bank?.deposits ?? {}).reduce(
            (s, v) => s + Math.round(v),
            0,
          );
          expect(p1!.monetary.m0Cents).toBe(expectedResidentCash + expectedEnterpriseCash);
          expect(p1!.monetary.demandDepositsCents).toBe(expectedDeposits);
          expect(p1!.monetary.termDepositsCents).toBe(0);
          expect(p1!.monetary.m1Cents).toBe(p1!.monetary.m0Cents + expectedDeposits);
          expect(p1!.monetary.m2Cents).toBe(
            expectedResidentCash + expectedEnterpriseCash + expectedDeposits,
          );
          expect(p1!.monetary.newLoansCents).toBeGreaterThanOrEqual(30_000);
          expect(p1!.monetary.newLoanCount).toBeGreaterThanOrEqual(1);
          expect(p1!.monetary.depositAnnualRateBps).toBe(150);
          expect(p1!.monetary.loanAnnualRateBps).toBe(450);

          // Unemployment matches real working-age count.
          const empP1 = countWorkingAgeEmployment(runtime.state);
          expect(p1!.livelihood.unemployedCount).toBe(empP1.unemployedCount);
          expect(p1!.livelihood.workingAgeCount).toBe(empP1.workingAgeCount);
          expect(p1!.livelihood.unemployedCount).toBeGreaterThan(0);

          // Fiscal revenue - spending reconciles with treasury balance change to the cent.
          expect(p1!.fiscal.balanceCents).toBe(Math.round(w1.treasury ?? 0));
          expect(treasuryAtStart + p1!.fiscal.revenueCents - p1!.fiscal.spendingCents).toBe(
            p1!.fiscal.balanceCents,
          );

          // Visibility: mayor and judge see bulletin in stakes briefing; ordinary resident does NOT.
          const stakesText = (id: string) =>
            (
              runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }
            ).stakes?.lines.map((l) => l.text) ?? [];
          expect(stakesText(mayorId!).some((t) => t.includes('统计公报第1期'))).toBe(true);
          expect(stakesText(judgeId!).some((t) => t.includes('统计公报第1期'))).toBe(true);
          expect(stakesText(ordinaryId).some((t) => /统计公报|全镇底数/u.test(t))).toBe(false);

          // Plaza notice: posted as public document in app-community and visible in 广场 status lines.
          runtime.beginTurn(ordinaryId);
          const squareLook = runtime.invoke(ordinaryId, {
            name: 'affordances.look',
            arguments: { app: '广场' },
            requestId: 'look-square-1',
          });
          runtime.finishTurn(ordinaryId, { summary: 'check-square' });
          expect(squareLook.ok, squareLook.error).toBe(true);
          const squareStatus = (squareLook.data as { now?: readonly string[] }).now ?? [];
          expect(squareStatus.some((s) => s.includes('统计公报第1期'))).toBe(true);
          const boardDoc = runtime.state.information.documents['app-community/town-stats-p1.md'];
          expect(boardDoc).toBeDefined();
          expect(boardDoc!.title).toContain('第 1 期镇统计公报');

          // 3. Mayor lowers deposit annual interest rate to 0.50% in 政务 menu.
          runtime.beginTurn(mayorId!);
          const govMenu: string[] = [];
          let govCursor: string | null = null;
          let govPage = 0;
          let govNow: readonly string[] = [];
          do {
            const govLook = runtime.invoke(mayorId!, {
              name: 'affordances.look',
              arguments: {
                app: '政务',
                more: true,
                ...(govCursor === null ? {} : { cursor: govCursor }),
              },
              requestId: `look-gov-${govPage++}`,
            });
            expect(govLook.ok, govLook.error).toBe(true);
            const govData = govLook.data as {
              menu: readonly string[];
              now?: readonly string[];
              nextCursor?: string | null;
            };
            govMenu.push(...govData.menu);
            if (govNow.length === 0) govNow = govData.now ?? [];
            govCursor = typeof govData.nextCursor === 'string' ? govData.nextCursor : null;
          } while (govCursor !== null && govPage < 30);
          expect(govNow.some((s) => s.includes('镇银行利率：存款年息 1.50%'))).toBe(true);
          const depRateLine = govMenu.find((l) => l.includes('调整镇银行存款年利率'));
          expect(depRateLine).toBeDefined();
          const depRateHandle = /^\[([^\]]+)\]/u.exec(depRateLine!)![1]!;
          const supplyBeforeAct = runtime.state.world.moneySupply;
          const rateAct = runtime.invoke(mayorId!, {
            name: 'affordances.do',
            arguments: { handle: depRateHandle, quantity: '0.5', app: '政务' },
            requestId: 'do-lower-deposit-rate',
          });
          runtime.finishTurn(mayorId!, { summary: 'lower-deposit-rate' });
          expect(rateAct.ok, rateAct.error).toBe(true);
          expect(runtime.state.world.moneySupply).toBe(supplyBeforeAct);
          // Notice period is 2h: rate not yet changed before notice elapses.
          expect(runtime.state.world.publicBank?.revision).toBe(1);

          // Advance past 2h notice -> takes effect!
          advanceTo(runtime, runtime.state.world.clock.now + 3 * HOUR_MS);
          expect(runtime.state.world.publicBank?.revision).toBe(2);
          expect(
            Math.round(
              (runtime.state.world.publicBank?.terms.depositDailyInterestRate ?? 0) * 365 * 10_000,
            ),
          ).toBe(50);

          // 4. Advance through Period 2 (Day 4 end = 96h).
          advanceTo(runtime, 2 * TOWN_STATS_PERIOD_DAYS * DAY_MS);

          const p2 = runtime.state.townStats?.bulletins[1];
          expect(p2).toBeDefined();
          expect(p2!.period).toBe(2);
          expect(p2!.fromDay).toBe(3);
          expect(p2!.toDay).toBe(4);
          expect(p2!.monetary.depositAnnualRateBps).toBe(50);
          expect(p2!.delta?.depositAnnualRateBps).toBe(-100);

          // Balance-sheet & BoP conservation across the full 4-day run (zero residual).
          const { composition } = createEconomicCompositionPayload({
            projection: runtime.state.world,
            recordedAt: runtime.state.world.clock.now,
          });
          const domestic =
            composition.agents +
            composition.enterprises +
            composition.treasury +
            composition.bank +
            (composition.collectives ?? 0) +
            (composition.estates ?? 0) +
            (composition.publicServices ?? 0);
          expect(domestic).toBe(runtime.state.world.moneySupply);
          const bop = balanceOfPaymentsOfTown(dir);
          expect(bop.reconciliation.reconciled).toBe(true);
          expect(bop.reconciliation.residual).toBe(0);
          expect(bop.unclassified.count).toBe(0);

          // Exact M2 check again on Period 2.
          const w2 = runtime.state.world;
          const m0P2 =
            Object.values(w2.agents).reduce((s, a) => s + Math.round(a.balance), 0) +
            Object.values(w2.enterprises).reduce((s, e) => s + Math.round(e.balance), 0);
          const depP2 = Object.values(w2.bank?.deposits ?? {}).reduce(
            (s, v) => s + Math.round(v),
            0,
          );
          expect(p2!.monetary.m2Cents).toBe(m0P2 + depP2);

          // 5. Observer API exposes townStats on atlas, observation document, and townStats().
          const observer = createTownObserver({ root: dir });
          observer.refresh();
          const atlas = observer.atlas();
          expect(atlas.townStats?.latest?.period).toBe(2);
          expect(atlas.townStats?.bulletins).toHaveLength(2);
          const doc = observer.document();
          expect(doc.townStats?.latest?.monetary.depositAnnualRateBps).toBe(50);
          expect(observer.townStats()?.latest?.period).toBe(2);

          // 6. Replay from journal reproduces identical townStats state.
          const liveStats = structuredClone(runtime.state.townStats);
          runtime.close();
          const replayed = new OpenSocietyRuntime(dir, manifest);
          try {
            expect(replayed.state.townStats).toEqual(liveStats);
          } finally {
            replayed.close();
          }
        } finally {
          runtime.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
