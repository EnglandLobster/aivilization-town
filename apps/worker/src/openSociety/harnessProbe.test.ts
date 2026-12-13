/**
 * Regressions from the live-run-1 harness probe (county-g2, a small model):
 * - a resident's stay (`presence`) follows their arrival: a resident record a later packet of the
 *   same commit carried put it back at the opening place, and face-to-face talk then found nobody;
 * - a handle read in an app runs without naming the app;
 * - a shop's owner can put the firm's stock on its counter from the 组织 app, and the 市集 app of
 *   another resident lists it (the first run's market was empty: no menu let anyone sell).
 * And from live run 2: the jobs app lists only public posts with room, with one's own applications;
 * a place written as words is refused with the places meant.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test(
  'presence follows movement; handles and shop counters through the menus',
  { timeout: 120_000 },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-probe-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
    );
    try {
      let n = 0;
      const ok = (actor: string, name: string, args: Record<string, unknown>) => {
        runtime.beginTurn(actor);
        const result = runtime.invoke(actor, { name, arguments: args, requestId: `probe-${++n}` });
        runtime.finishTurn(actor, { summary: 'test' });
        expect(result.ok, `${name}: ${result.error} ${JSON.stringify(result.data)}`).toBe(true);
        return result.data as { menu?: string[] };
      };
      const handleIn = (lines: readonly string[] | undefined, text: string) =>
        /^\[(h[0-9a-z]+)\]/u.exec(lines?.find((line) => line.includes(text)) ?? '')?.[1];

      // A walk that arrives during a time advance moves the stay too.
      const walker = 'g2-r02';
      const target = Object.keys(runtime.state.world.locations).find(
        (id) => id !== runtime.state.world.agents[walker]!.locationId && id === 'county-market',
      )!;
      ok(walker, 'world.move', { targetLocationId: target });
      for (let i = 0; i < 12 && runtime.state.world.agents[walker]!.locationId !== target; i += 1)
        runtime.advanceTime(300_000, `advance-${i}`);
      expect(runtime.state.world.agents[walker]!.locationId).toBe(target);
      expect(runtime.state.residents[walker]!.presence?.locationId).toBe(target);

      // The owner shelves the firm's stock from 组织; the market app of another resident lists it,
      // and that line's handle runs without naming 市集.
      const firm = Object.values(runtime.state.world.enterprises).find(
        (e) => e.status === 'active' && Object.values(e.inventory ?? {}).some((q) => q >= 1),
      )!;
      const owner = firm.ownerAgentId as string;
      const shelve = handleIn(
        ok(owner, 'affordances.look', { app: '组织', more: true }).menu,
        '摆上柜台',
      );
      expect(shelve).toBeDefined();
      // Round 3: the owner says how many go on the shelf (quantity) and the price (amount).
      const shelved = ok(owner, 'affordances.do', {
        handle: shelve,
        amount: '30 元',
        quantity: '2',
      }) as { shelf?: number };
      expect(shelved.shelf).toBe(2);
      const buyer = Object.keys(runtime.state.residents).find(
        (id) =>
          id !== owner &&
          runtime.state.world.agents[id]!.locationId !==
            runtime.state.world.agents[owner]!.locationId,
      )!;
      const market = ok(buyer, 'affordances.look', { app: '市集' }).menu;
      const go = handleIn(market, '有 ');
      expect(go, JSON.stringify(market)).toBeDefined();
      ok(buyer, 'affordances.do', { handle: go });

      // Live run 2: the jobs app listed 28 public posts, 27 of which admit nobody this cycle (49
      // of 52 applications refused at its end). It lists only posts with room, and the resident's
      // own applications with when they are decided, here and in 职场.
      const seeker = Object.keys(runtime.state.residents)
        .sort()
        .find(
          (id) =>
            runtime.state.world.agents[id]!.job === null &&
            !Object.values(runtime.state.world.enterprises).some((e) =>
              (e.employeeAgentIds as readonly string[]).includes(id),
            ),
        )!;
      const jobs = ok(seeker, 'affordances.look', { app: '职场', more: true }).menu ?? [];
      const posts = jobs.filter((line) => line.includes('申请公岗'));
      expect(posts.length, JSON.stringify(jobs)).toBeGreaterThan(0);
      for (const line of posts) expect(line).toMatch(/本轮收 [1-9]/u);
      ok(seeker, 'affordances.do', { handle: handleIn(posts, '申请公岗') });
      const now = ok(seeker, 'affordances.look', {}) as { now?: string[] };
      expect(now.now?.join('\n')).toMatch(/你申请的公岗：.+放榜/u);

      // A place that is not one is refused with the places meant, never rewritten (live run 2).
      runtime.beginTurn(seeker);
      const gone = runtime.invoke(seeker, {
        name: 'body.plan',
        arguments: {
          note: 'go',
          validUntil: '6 小时后',
          legs: [{ kind: 'go', to: 'county-grocery market', travel: { mode: 'walk' } }],
          replace: true,
        },
        requestId: `probe-${++n}`,
      });
      runtime.finishTurn(seeker, { summary: 'test' });
      expect(gone.error).toBe('unknown-place');
      expect(JSON.stringify(gone.data)).toContain('（county-grocery）');
    } finally {
      runtime.close();
    }
  },
);
