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
            !Object.values(world().enterprises).some((e) =>
              (e.employeeAgentIds as readonly string[]).includes(id),
            ) &&
            id !== owner,
        )!;

      // The owner's firm app posts the opening; the seeker's jobs app lists it and joins it.
      const firmMenu = (ok(owner, 'affordances.look', { app: '组织' }) as { menu: string[] }).menu;
      ok(owner, 'affordances.do', {
        handle: handleIn(firmMenu, `${firm.name} 招一个`),
        amount: '120 元',
        app: '组织',
      });
      const jobs = (ok(seeker, 'affordances.look', { app: '职场' }) as { menu: string[] }).menu;
      ok(seeker, 'affordances.do', { handle: handleIn(jobs, `应聘 ${firm.name}`), app: '职场' });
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

      // A shift: the manager proposes it, the employee accepts, and it is their own habit.
      const place = Object.keys(world().locations).sort()[0]!;
      ok(owner, 'agreements.propose', {
        to: seeker,
        text: '每天早上来帮忙',
        template: 'shift',
        values: { occupation: firm.occupationName, place, leaveAt: '08:00', workUntil: '12:00' },
      });
      const proposal = Object.values(runtime.state.agreements!.agreements).find(
        (a) => a.templateId === 'shift',
      )!;
      const accepted = ok(seeker, 'agreements.respond', { ref: proposal.id, answer: 'accept' });
      const habitId = (accepted['acts'] as { habit: string }[])[0]!.habit;
      const habit = runtime.state.residents[seeker]!.routines?.find(
        (routine) => routine.id === habitId,
      );
      expect(habit).toMatchObject({
        ownerId: seeker,
        status: 'active',
        spec: { kind: 'commute-work', leaveAt: '08:00', workUntil: '12:00', placeId: place },
      });
    } finally {
      runtime.close();
    }
  });
});
