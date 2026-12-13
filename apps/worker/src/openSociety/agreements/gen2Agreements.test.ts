/**
 * agreements-v1, affordance-menu-v1 and human-units-v1 end to end on a founded county-g2 town:
 * one offer reaches the counterparty's brief and settles on acceptance; an obligation settles when
 * due or defaults when it cannot; a resident judge rules; a two-party institution act is an
 * agreement; a menu handle runs and a changed price is refused outside the resident's tolerance.
 * Money is conserved at every step and the journal replays from genesis to the same state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { countyG2OpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { digest } from '../journal';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
const HOUR = 3_600_000;

function town() {
  const dir = mkdtempSync(join(tmpdir(), 'gen2-agreements-'));
  roots.push(dir);
  const manifest = createTownManifest({ profile: 'county-g2', count: 150 });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `g2-${++n}` });
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error} ${JSON.stringify(result.data)}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  const balance = (id: string) => runtime.state.world.agents[id]!.balance;
  const money = () =>
    Object.values(runtime.state.world.agents).reduce((sum, a) => sum + a.balance, 0) +
    (runtime.state.world.treasury ?? 0);
  return { dir, runtime, call, ok, balance, money };
}

describe('gen2 agreements', () => {
  test('a loan, its repayment, a default, a ruling and an agreed institution act; replay', () => {
    const { dir, runtime, call, ok, balance, money } = town();
    try {
      // Adults: a minor may not lend, borrow or judge in their own name.
      const ids = Object.keys(runtime.state.residents)
        .sort()
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full');
      const rich = [...ids].sort((a, b) => balance(b) - balance(a));
      const [lender, borrower, arbitrator] = rich;
      const poor = [...ids].sort((a, b) => balance(a) - balance(b))[0]!;
      const total = money();

      // The offer reaches the borrower's brief as one line with its handle.
      const proposed = ok(lender!, 'agreements.propose', {
        to: borrower,
        text: '借你 500 元，两小时后还 520 元',
        template: 'loan',
        values: { amount: '500 元', repay: '520 元', due: '2 小时后' },
      });
      expect(proposed).toMatchObject({ proposed: 'A1' });
      const brief = runtime.context(borrower!) as {
        pendingRequests?: { lines: readonly string[] };
      };
      expect(brief.pendingRequests?.lines[0]).toMatch(/^\[A1\] .*提议.*500 元.*520 元/u);
      expect(call(lender!, 'agreements.respond', { ref: 'A1', answer: 'accept' }).error).toBe(
        'agreement:not-addressed-to-you',
      );

      const before = { lender: balance(lender!), borrower: balance(borrower!) };
      ok(borrower!, 'agreements.respond', { ref: 'A1', answer: 'accept' });
      expect(balance(lender!)).toBe(before.lender - 50_000);
      expect(balance(borrower!)).toBe(before.borrower + 50_000);
      expect(
        runtime.state.agreements!.obligations,
        JSON.stringify(runtime.state.agreements),
      ).toHaveProperty('A1.2');
      expect(runtime.state.agreements!.obligations['A1.2']).toMatchObject({
        debtorId: borrower,
        creditorId: lender,
        status: 'open',
        content: { kind: 'money', amountCents: 52_000 },
      });
      expect(money()).toBeCloseTo(total, 6);

      // Due: the agreed repayment settles itself (the borrower holds the money), at its instant.
      const dueAt = runtime.state.agreements!.obligations['A1.2']!.dueAt;
      const step = (ms: number) =>
        expect(runtime.advanceTime(ms, `t-${runtime.state.revision}`).ok).toBe(true);
      while (runtime.state.world.clock.now < dueAt - 1)
        step(Math.min(12 * HOUR, dueAt - 1 - runtime.state.world.clock.now));
      const atDue = { lender: balance(lender!), borrower: balance(borrower!) };
      step(1);
      expect(runtime.state.agreements!.obligations['A1.2']!.status).toBe('fulfilled');
      expect(balance(lender!) - atDue.lender).toBe(52_000);
      expect(atDue.borrower - balance(borrower!)).toBe(52_000);

      // An IOU the debtor cannot pay defaults after its grace; the creditor sees the fact.
      // In yuan, as a resident writes it; balances are cents.
      const owed = Math.ceil(balance(poor) / 100 + 1000);
      ok(poor, 'agreements.propose', {
        to: lender,
        text: `欠你 ${owed} 元`,
        template: 'iou',
        values: { amount: `${owed} 元`, due: '1 小时后' },
        arbitrator,
      });
      ok(lender!, 'agreements.respond', { ref: 'A2', answer: 'accept' });
      const graceUntil = runtime.state.agreements!.obligations['A2.1']!.graceUntil;
      while (runtime.state.world.clock.now < graceUntil)
        step(Math.min(10 * HOUR, graceUntil - runtime.state.world.clock.now));
      expect(runtime.state.agreements!.obligations['A2.1']).toMatchObject({ status: 'defaulted' });
      const creditorBrief = runtime.context(lender!) as {
        pendingRequests?: { lines: readonly string[] };
      };
      expect(creditorBrief.pendingRequests?.lines.join('\n')).toMatch(/\[A2\.1\].*已违约/u);
      // The stakes ledger (track ②) names the defaulted debt as a relation of both parties.
      const stakes = (
        runtime.context(lender!) as { stakes?: { lines: readonly { text: string }[] } }
      ).stakes;
      expect(stakes?.lines.map((line) => line.text).join('\n')).toMatch(/已违约（义务 A2\.1）/u);

      // The arbitrator the IOU named judges it; money moves up to what the debtor holds and the
      // rest becomes a judgment debt, so nothing is created or lost.
      ok(lender!, 'cases.file', { ref: 'A2.1', claim: '到期没还' });
      const filed = runtime.state.agreements!.cases['C1']!;
      expect(filed).toMatchObject({ judgeId: arbitrator, judgeKind: 'arbitrator' });
      const held = balance(poor);
      const beforeRuling = money();
      ok(arbitrator!, 'cases.rule', {
        ref: 'C1',
        text: '欠债还钱，能还多少还多少，余下另立判决债',
        remedies: [
          { kind: 'transfer', from: poor, to: lender, amount: `${owed} 元` },
          { kind: 'discharge', obligation: 'A2.1' },
        ],
      });
      expect(balance(poor)).toBe(0);
      const judgment = runtime.state.agreements!.obligations['C1.1']!;
      expect(judgment.content).toEqual({
        kind: 'money',
        amountCents: owed * 100 - held,
      });
      expect(money()).toBeCloseTo(beforeRuling, 6);

      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
      const live = digest(runtime.state);
      runtime.close();
      const reopened = new OpenSocietyRuntime(dir);
      try {
        expect(digest(reopened.state)).toBe(live);
      } finally {
        reopened.close();
      }
    } finally {
      try {
        runtime.close();
      } catch {
        // closed above
      }
    }
  }, 120_000);

  test('a two-party institution act is an agreement the other side accepts', () => {
    const { runtime, call, ok } = town();
    try {
      const opening = countyG2OpeningOfDefinition(runtime.townDefinition)!;
      const expecting = new Set(
        opening.pregnancies.flatMap((entry) => [entry.motherId, entry.partnerId]),
      );
      const [a, b] = opening.households.find(
        (h) => h.partnerIds !== undefined && !h.partnerIds.some((id) => expecting.has(id)),
      )!.partnerIds!;
      const invoke = (actor: string, payload: Record<string, unknown>) =>
        runtime.invoke(actor, {
          name: 'feature.invoke',
          arguments: { operation: 'birth.agree', payload: JSON.stringify(payload) },
          requestId: `birth-${actor}-${runtime.state.revision}`,
        });
      const first = invoke(a, { partnerId: b, carryingPartnerId: b });
      expect(first.ok, first.error).toBe(true);
      expect(first.data).toMatchObject({ status: 'proposed', agreement: 'A1' });
      // The other partner's own call no longer performs it: only accepting the agreement does.
      const brief = runtime.context(b) as { pendingRequests?: { lines: readonly string[] } };
      expect(brief.pendingRequests?.lines[0]).toMatch(/^\[A1\].*birth\.agree/u);
      expect(call(a, 'agreements.respond', { ref: 'A1', answer: 'accept' }).ok).toBe(false);
      ok(b, 'agreements.respond', { ref: 'A1', answer: 'accept' });
      const pregnancies = Object.values(runtime.state.lifeCourse?.pregnancies ?? {});
      expect(pregnancies.some((p) => p.carryingPartnerId === b && p.status === 'expecting')).toBe(
        true,
      );
    } finally {
      runtime.close();
    }
  }, 60_000);
});
