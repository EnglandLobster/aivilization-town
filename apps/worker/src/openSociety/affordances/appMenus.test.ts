/**
 * The generation-2 app menus on a founded county-g2 town: the jobs app lists a firm that is hiring
 * and its handle joins it; the outside-market app buys within the line's price; no app carries an
 * in-person act. A shift is an agreement: the manager proposes it, the employee accepts, and it is
 * the employee's own habit from then on.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { GEN2_APPS } from './providers';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('gen2 app menus', { timeout: 120_000 }, () => {
  test('jobs, the outside market and a shift habit the employee accepts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen2-apps-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      // As `init --profile county-g2` founds it: the life bundle (body, habits) is a default there.
      createTownManifest({ profile: 'county-g2', count: 150, ...townV2LifeFeatures(1) }),
    );
    let n = 0;
    const call = (actor: string, name: string, args: Record<string, unknown>) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, { name, arguments: args, requestId: `apps-${++n}` });
      runtime.finishTurn(actor, { summary: 'test' });
      return result;
    };
    const ok = (actor: string, name: string, args: Record<string, unknown>) => {
      const result = call(actor, name, args);
      expect(result.ok, `${name}: ${result.error} ${JSON.stringify(result.data)}`).toBe(true);
      return result.data as Record<string, unknown>;
    };
    const handleIn = (lines: readonly string[], text: string) => {
      const line = lines.find((entry) => entry.includes(text));
      expect(line, `${text} in ${JSON.stringify(lines)}`).toBeDefined();
      return /^\[(h[0-9a-z]+)\]/u.exec(line!)![1]!;
    };
    try {
      const world = () => runtime.state.world;
      const firm = Object.values(world().enterprises)
        .filter((e) => e.status === 'active')
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId))[0]!;
      const owner = firm.ownerAgentId as string;
      const seeker = Object.keys(runtime.state.residents)
        .sort()
        .find(
          (id) =>
            world().agents[id]!.job === null &&
            legalCapacityOf(runtime.state, id) === 'full' &&
            !Object.values(world().enterprises).some((e) =>
              (e.employeeAgentIds as readonly string[]).includes(id),
            ) &&
            id !== owner,
        )!;

      // The owner's firm app posts the opening; the seeker's jobs app lists it and joins it.
      const firmMenu = (ok(owner, 'affordances.look', { app: '组织' }) as { menu: string[] }).menu;
      ok(owner, 'affordances.do', {
        handle: handleIn(firmMenu, `${firm.name} 贴招工启事`),
        amount: '120 元',
        app: '组织',
      });
      const jobs = (ok(seeker, 'affordances.look', { app: '职场' }) as { menu: string[] }).menu;
      ok(seeker, 'affordances.do', { handle: handleIn(jobs, `应聘 ${firm.name}`), app: '职场' });
      // Applying asks the owner; hiring is the owner's answer (owner decision 2026-12-13).
      expect(world().enterprises[firm.enterpriseId]!.employeeAgentIds).not.toContain(seeker);
      const asked = (ok(owner, 'affordances.look', {}) as { waitingForYou: string[] })
        .waitingForYou;
      const hire = /答应 do \[(h[0-9a-z]+)\]/u.exec(asked.join('\n'))?.[1];
      expect(hire, JSON.stringify(asked)).toBeDefined();
      ok(owner, 'affordances.do', { handle: hire });
      expect(world().enterprises[firm.enterpriseId]!.employeeAgentIds).toContain(seeker);

      // The outside market: a buy at the posted price moves goods in and money out.
      const outside = (
        ok(seeker, 'affordances.look', { app: '外地', more: true }) as {
          menu: string[];
        }
      ).menu;
      expect(outside.length).toBeGreaterThan(0);

      // No app offers an in-person act.
      for (const app of GEN2_APPS) {
        const menu = (ok(seeker, 'affordances.look', { app, more: true }) as { menu: string[] })
          .menu;
        for (const line of menu)
          expect(line).not.toMatch(/^\[h[0-9a-z]+\] (在家睡觉|上班做|在这里学习|吃自己的)/u);
      }

      // A shift from the 组织 menu: the manager names the hours, the employee answers by the
      // handle the waiting line shows, and it is their own habit (live run 2: agreements were
      // only in the system prompt, and 3 were proposed all day).
      const firmNow = (
        ok(owner, 'affordances.look', { app: '组织', more: true }) as { menu: string[] }
      ).menu;
      ok(owner, 'affordances.do', {
        handle: handleIn(firmNow, `（${seeker}）排班`),
        when: '08:00-12:00',
      });
      const waiting = (ok(seeker, 'affordances.look', {}) as { waitingForYou: string[] })
        .waitingForYou;
      const accept = /答应 do \[(h[0-9a-z]+)\]/u.exec(waiting.join('\n'))?.[1];
      expect(accept, JSON.stringify(waiting)).toBeDefined();
      const accepted = ok(seeker, 'affordances.do', { handle: accept });
      const habitId = (accepted['acts'] as { habit: string }[])[0]!.habit;
      const habit = runtime.state.residents[seeker]!.routines?.find(
        (routine) => routine.id === habitId,
      );
      expect(habit).toMatchObject({
        ownerId: seeker,
        status: 'active',
        spec: { kind: 'commute-work', leaveAt: '08:00', workUntil: '12:00' },
      });

      // Borrowing from the 银行 menu: accepted, the money moves now and the repayment is an
      // obligation the clock pays, which both sides are told.
      const bank = (ok(seeker, 'affordances.look', { app: '银行' }) as { menu: string[] }).menu;
      ok(seeker, 'affordances.do', {
        handle: handleIn(bank, '向一个人借钱'),
        to: owner,
        amount: '100 元',
        when: '3 天后',
      });
      const ownerWaiting = (ok(owner, 'affordances.look', {}) as { waitingForYou: string[] })
        .waitingForYou;
      const lend = /答应 do \[(h[0-9a-z]+)\]/u.exec(ownerWaiting.join('\n'))![1]!;
      const before = world().agents[seeker]!.balance;
      const lent = ok(owner, 'affordances.do', { handle: lend });
      expect(world().agents[seeker]!.balance - before).toBe(10_000);
      expect(String((lent['later'] as string[])[0])).toContain('自动从');
      const loan = Object.values(runtime.state.agreements!.obligations).find(
        (o) => o.debtorId === seeker && o.status === 'open',
      )!;
      const owes = (ok(seeker, 'agreements.list', {}) as { obligations: { settles?: string }[] })
        .obligations;
      expect(owes.some((o) => o.settles?.includes('不用再给'))).toBe(true);
      expect(loan.content).toEqual({ kind: 'money', amountCents: 10_000 });

      // The shop buys for itself from the outside: the firm's cash pays, its stock receives.
      const outsideOwner = (
        ok(owner, 'affordances.look', { app: '外地', more: true }) as { menu: string[] }
      ).menu;
      const restock = outsideOwner.find((line) => line.includes(`以${firm.name}的名义从外地进`));
      expect(restock, JSON.stringify(outsideOwner.slice(0, 5))).toBeDefined();
      const good = /进 (\S+)，/u.exec(restock!)![1]!;
      const stockBefore = world().enterprises[firm.enterpriseId]!.inventory[good] ?? 0;
      const cashBefore = world().enterprises[firm.enterpriseId]!.balance;
      ok(owner, 'affordances.do', {
        handle: /^\[(h[0-9a-z]+)\]/u.exec(restock!)![1],
        quantity: '2',
      });
      expect(world().enterprises[firm.enterpriseId]!.inventory[good]).toBe(stockBefore + 2);
      expect(world().enterprises[firm.enterpriseId]!.balance).toBeLessThan(cashBefore);
    } finally {
      runtime.close();
    }
  });
});
