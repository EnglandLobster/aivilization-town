/**
 * Economy sustainability regression suite (live-run-12 findings):
 * 1. Honest accrual books & recipe unit cost facts: buying/holding opening stock is shown as
 *    inventory & shelf asset value alongside cash flow so owners do not see fake Day-1 losses.
 * 2. Fractional & float-residue stockouts (`0.03` diesel, `1e-13` residue) trigger `firm-stockout`
 *    interrupts (live-run-12: `transport` stalled at 0.03 diesel with 0 interrupts).
 * 3. `firm-stock` lines are placed before verbose agreements/rivals in `stakes.lines`, sold-out
 *    counters with backroom stock report the backroom count & restock path, and retail shops can
 *    always re-import opening/tradable lines even after inventory drops to 0.
 * 4. Remote enterprise procurement & management (`world.import`/`world.export` with
 *    `asEnterpriseId`, `world.set_production_line`, `world.fund_enterprise`) succeed while the
 *    owner is busy mid-shift (live-run-12: 30/38 import & 24/26 export failures were busy), and
 *    an active shift resumes producing immediately after inputs arrive.
 * 5. Live `外地` port quotes reflect trade-balance price impact and display `最多约可买 N 份`
 *    affordable against the real settlement quote (eliminating `insufficient balance` surprises).
 * 6. Full 3-day menu-only closed loop: a scripted owner using ONLY gen2 `look` + `do` handles
 *    depletes a raw material below 1 batch, sees the stockout & restocks from `外地`, keeps
 *    producing across 3 consecutive simulated days, and restocks their counter from backroom.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { firmRecipeUnitsInStock } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { openWorldPolicies } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { withInterruptSignals } from './interrupts/interruptDelivery';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function g2Town(seed: string) {
  const root = mkdtempSync(join(tmpdir(), `economy-sustain-${seed}-`));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed,
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  let seq = 0;
  const invoke = (actorId: string, name: string, args: Record<string, unknown> = {}) =>
    runtime.invoke(actorId, {
      name,
      arguments: args,
      requestId: `req-${seed}-${++seq}`,
    });
  const ok = (actorId: string, name: string, args: Record<string, unknown> = {}) => {
    const res = invoke(actorId, name, args);
    expect(res.ok, `${actorId} ${name} failed: ${res.error} ${JSON.stringify(res.data)}`).toBe(
      true,
    );
    return res;
  };
  const turn = (actorId: string, fn: () => void) => {
    runtime.beginTurn(actorId);
    try {
      fn();
    } finally {
      runtime.finishTurn(actorId, { summary: 'test' });
    }
  };
  const handleMatching = (lines: readonly string[], match: (line: string) => boolean): string => {
    const line = lines.find(match);
    expect(line, `expected menu line in:\n${lines.join('\n')}`).toBeDefined();
    const m = /^\[([a-z0-9]+)\]/u.exec(line!);
    expect(m?.[1], `handle missing in: ${line}`).toBeDefined();
    return m![1]!;
  };
  const policiesOf = () =>
    openWorldPolicies(
      manifest.seed,
      runtime.state.world,
      manifest.rhythm,
      manifest.canonicalPolicyContinuation,
      manifest.townDefinition,
    );
  return { runtime, manifest, invoke, ok, turn, handleMatching, policiesOf };
}

describe('economy sustainability fixes (live-run-12)', () => {
  test('1. honest accrual ledger values opening stock & surfaces unit cost facts without fake Day-1 losses', () => {
    const t = g2Town('accrual-ledger');
    const policies = t.policiesOf();
    const supermarket =
      t.runtime.state.world.enterprises['supermarket'] ??
      Object.values(t.runtime.state.world.enterprises).find((e) => e.industryTag === 'retail')!;
    const producer = Object.values(t.runtime.state.world.enterprises).find((e) => {
      const r = policies.firmRecipes?.find(
        (rec) => rec.id === e.productionRecipeId && rec.industryTag === e.industryTag,
      );
      return (
        r !== undefined &&
        Object.keys(r.outputs).every((good) =>
          Object.values(t.runtime.state.world.marketPools).some((p) => p.commodity === good),
        )
      );
    })!;

    t.turn(supermarket.ownerAgentId, () => {
      const look = t.ok(supermarket.ownerAgentId, 'affordances.look', { app: '组织', more: true });
      const now = ((look.data as { now?: readonly string[] }).now ?? []).join('\n');
      expect(now).toContain('现存库存与货架按市价约值');
      expect(now).toContain('含存货估算盈亏');
      expect(now).toContain('单算现金流');
      expect(now).not.toContain('累计盈亏 亏');
      // Opening stock offsets opening cumulativePurchases so the owner is not shown a giant Day-1 loss.
      const m = /含存货估算盈亏 (赚|亏) ([0-9.]+) 元/u.exec(now);
      expect(m).not.toBeNull();
      expect(Number(m![2])).toBeLessThan(Math.abs(supermarket.retainedEarnings ?? 0) / 100);
    });

    t.turn(producer.ownerAgentId, () => {
      const look = t.ok(producer.ownerAgentId, 'affordances.look', { app: '组织', more: true });
      const now = ((look.data as { now?: readonly string[] }).now ?? []).join('\n');
      expect(now).toContain('按外地价算每份料本约');
      expect(now).toContain('成品外地价约');
    });
    t.runtime.close();
  });

  test('2. fractional residue stockouts (< 1 batch, > 0) and float leftovers trigger firm-stockout interrupts', () => {
    const t = g2Town('fractional-stockout');
    const policies = t.policiesOf();
    const firms = Object.values(t.runtime.state.world.enterprises);
    const producer = firms.find((e) => {
      const r = policies.firmRecipes?.find(
        (rec) => rec.id === e.productionRecipeId && rec.industryTag === e.industryTag,
      );
      return r !== undefined && Object.values(r.inputs).some((v) => v > 0 && v < 1);
    })!;
    const otherFirm = firms.find(
      (e) => e.enterpriseId !== producer.enterpriseId && e.ownerAgentId !== producer.ownerAgentId,
    )!;
    const recipe = policies.firmRecipes!.find((r) => r.id === producer.productionRecipeId)!;
    const [fracGood, fracNeed] = Object.entries(recipe.inputs).find(([, v]) => v > 0 && v < 1)!;

    const stockedInputs = Object.fromEntries(
      Object.entries(recipe.inputs).map(([g, need]) => [g, Math.max(10, need * 20)]),
    );
    // Case A: producer input drops from above 1 batch to half a batch (still > 0, but < need => 0 units).
    // Case B: IEEE-754 float residue 1.965e-13 > 0 (brickworks in live-run-12).
    const beforeA = {
      ...t.runtime.state,
      world: {
        ...t.runtime.state.world,
        enterprises: {
          ...t.runtime.state.world.enterprises,
          [producer.enterpriseId]: {
            ...producer,
            inventory: { ...producer.inventory, ...stockedInputs, [fracGood]: fracNeed * 2 },
          },
          [otherFirm.enterpriseId]: {
            ...otherFirm,
            inventory: { ...otherFirm.inventory, 柴油: 1 },
          },
        },
      },
    };
    const afterA = {
      ...t.runtime.state,
      world: {
        ...t.runtime.state.world,
        enterprises: {
          ...t.runtime.state.world.enterprises,
          [producer.enterpriseId]: {
            ...producer,
            inventory: { ...producer.inventory, ...stockedInputs, [fracGood]: fracNeed * 0.5 },
          },
          [otherFirm.enterpriseId]: {
            ...otherFirm,
            inventory: { ...otherFirm.inventory, 柴油: 1.965e-13 },
          },
        },
      },
    };
    expect(
      firmRecipeUnitsInStock(recipe, beforeA.world.enterprises[producer.enterpriseId]!.inventory),
    ).toBeGreaterThanOrEqual(1);
    expect(
      firmRecipeUnitsInStock(recipe, afterA.world.enterprises[producer.enterpriseId]!.inventory),
    ).toBe(0);

    const effects = withInterruptSignals(
      beforeA,
      t.manifest.policy,
      {},
      'system',
      beforeA.world.clock.now,
      afterA,
      { dayLengthMs: 86_400_000, wakeGridQuantumMs: 300_000 },
      undefined,
      policies.firmRecipes,
    );
    const prodOwner = (effects.residents ?? []).find((r) => r.actorId === producer.ownerAgentId);
    const otherOwner = (effects.residents ?? []).find((r) => r.actorId === otherFirm.ownerAgentId);
    expect(
      prodOwner?.attention?.pending.some(
        (s) => s.type === 'firm-stockout' && s.key.includes(fracGood),
      ),
    ).toBe(true);
    expect(
      otherOwner?.attention?.pending.some(
        (s) => s.type === 'firm-stockout' && s.key.includes('柴油'),
      ),
    ).toBe(true);
    t.runtime.close();
  });

  test('3. firm-stock precedes agreements/rivals, sold-out counters report backroom stock, retail keeps re-import deals', () => {
    const t = g2Town('stakes-and-retail');
    const supermarket = t.runtime.state.world.enterprises['supermarket']!;
    const noodle = t.runtime.state.world.enterprises['noodle-shop']!;

    // Export all 家电 from supermarket so the key disappears from inventory; menu must still allow re-import.
    const initialAppliances = Math.floor(supermarket.inventory['家电'] ?? 0);
    expect(initialAppliances).toBeGreaterThan(0);
    t.turn(supermarket.ownerAgentId, () => {
      t.ok(supermarket.ownerAgentId, 'world.export', {
        commodityName: '家电',
        quantity: initialAppliances,
        asEnterpriseId: 'supermarket',
      });
      const lookOut = t.ok(supermarket.ownerAgentId, 'affordances.look', {
        app: '外地',
        more: true,
      });
      const menu = (lookOut.data as { menu?: readonly string[] }).menu ?? [];
      expect(
        menu.some((l) => l.includes('以惠民超市的名义从外地进 家电') && l.includes('最多约可买')),
      ).toBe(true);
    });

    // Put 1 一碗面 on noodle-shop counter and have a customer buy it so shelf=0 while backroom still has stock.
    const buyer = Object.keys(t.runtime.state.residents)
      .sort()
      .find(
        (id) =>
          id !== noodle.ownerAgentId &&
          !(noodle.employeeAgentIds as readonly string[]).includes(id) &&
          (t.runtime.state.world.agents[id]?.balance ?? 0) >= 5_000,
      )!;
    // Ensure noodle-shop has >= 10 一碗面 in backroom and 1 on counter, then sell out the shelf.
    (t.runtime.state.world.enterprises['noodle-shop']!.inventory as Record<string, number>)[
      '一碗面'
    ] = 10;
    t.turn(noodle.ownerAgentId, () => {
      t.ok(noodle.ownerAgentId, 'offers.publish', {
        id: 'noodle-bowl-counter',
        kind: 'goods',
        commodity: '一碗面',
        description: '现煮一碗面',
        unitPrice: 12,
        maxQuantity: 10,
        placeId: noodle.placeId!,
        asEnterpriseId: 'noodle-shop',
        counter: true,
        shelf: 1,
      });
    });
    // Move buyer to noodle-shop and buy the last bowl using the menu.
    (t.runtime.state.world.agents[buyer] as { locationId: string }).locationId = noodle.placeId!;
    t.turn(buyer, () => {
      const lookBuyer = t.ok(buyer, 'affordances.look', { more: true });
      const bMenu = (lookBuyer.data as { menu?: readonly string[] }).menu ?? [];
      const buyBowl = t.handleMatching(bMenu, (l) => l.includes('买 一碗面'));
      t.ok(buyer, 'affordances.do', { handle: buyBowl, quantity: 1 });
    });

    const ctx = t.runtime.context(noodle.ownerAgentId) as {
      stakes: { lines: readonly { relation?: string; text: string }[] };
    };
    const stockIdx = ctx.stakes.lines.findIndex(
      (l) =>
        l.relation === 'firm-stock' && l.text.includes('柜台售空') && l.text.includes('库房 9'),
    );
    const earningsIdx = ctx.stakes.lines.findIndex((l) => l.text.startsWith('收入：'));
    expect(stockIdx).toBeGreaterThanOrEqual(0);
    // firm-stock appears BEFORE verbose income/agreement/rival tail lines.
    if (earningsIdx >= 0) expect(stockIdx).toBeLessThan(earningsIdx);

    // Looking at 组织 and 此地 (when at shop) both mention backroom bowls available to restock.
    t.turn(noodle.ownerAgentId, () => {
      const lookHere = t.ok(noodle.ownerAgentId, 'affordances.look', {});
      const nowHere = ((lookHere.data as { now?: readonly string[] }).now ?? []).join('\n');
      expect(nowHere).toContain('柜台已卖空');
      expect(nowHere).toContain('库房 9 份');
      const lookOrg = t.ok(noodle.ownerAgentId, 'affordances.look', { app: '组织' });
      const nowOrg = ((lookOrg.data as { now?: readonly string[] }).now ?? []).join('\n');
      expect(nowOrg).toContain('柜台已卖空，但库房还有 9 份');
    });
    t.runtime.close();
  });

  test('4 & 5. mid-shift remote enterprise import/export/line/fund succeed, active shift resumes, and maxQty quote succeeds', () => {
    const t = g2Town('mid-shift-procurement');
    const policies = t.policiesOf();
    const transport =
      t.runtime.state.world.enterprises['transport'] ?? t.runtime.state.world.enterprises['mill']!;
    const firmId = transport.enterpriseId;
    const owner = transport.ownerAgentId;
    const recipe = policies.firmRecipes!.find(
      (r) => r.id === transport.productionRecipeId && r.industryTag === transport.industryTag,
    )!;
    const [inputGood, inputNeed] = Object.entries(recipe.inputs).find(
      ([good, v]) =>
        v > 0 && Object.values(t.runtime.state.world.marketPools).some((p) => p.commodity === good),
    )!;
    const outputGood = Object.keys(recipe.outputs)[0]!;

    // Give firm only enough of `inputGood` for ~10 units (a few minutes), plenty of other inputs.
    const inv = t.runtime.state.world.enterprises[firmId]!.inventory as Record<string, number>;
    for (const [good, need] of Object.entries(recipe.inputs)) {
      if (need > 0) inv[good] = good === inputGood ? inputNeed * 10 : need * 10_000;
    }

    // Owner starts a 4-hour work shift at the firm on `recipe`.
    t.turn(owner, () => {
      const look = t.ok(owner, 'affordances.look', { more: true });
      const menu = (look.data as { menu?: readonly string[] }).menu ?? [];
      const workHandle = t.handleMatching(
        menu,
        (l) => l.includes(`在自家${transport.name}干活`) && l.includes(`做 ${outputGood}`),
      );
      t.ok(owner, 'affordances.do', { handle: workHandle, quantity: 4 });
    });

    // Advance 30 minutes: inputGood runs below 1 batch and production stalls mid-shift.
    t.runtime.advanceTime(30 * 60_000, 'adv-mid-stall');
    const midStock = t.runtime.state.world.enterprises[firmId]!.inventory;
    expect(firmRecipeUnitsInStock(recipe, midStock)).toBe(0);
    const outputAtStall = midStock[outputGood] ?? 0;

    // While STILL busy on the 4-hour shift:
    // (a) personal import without asEnterpriseId is still refused as busy;
    // (b) firm-scoped import (`外地` menu), set_production_line, fund_enterprise ALL succeed!
    t.turn(owner, () => {
      const personalImport = t.invoke(owner, 'world.import', {
        commodityName: inputGood,
        quantity: 1,
      });
      expect(personalImport.ok).toBe(false);
      expect(personalImport.error).toContain('busy with labor');

      const lookOut = t.ok(owner, 'affordances.look', { app: '外地', more: true });
      const menu = (lookOut.data as { menu?: readonly string[] }).menu ?? [];
      const buyInputHandle = t.handleMatching(menu, (l) =>
        l.includes(`以${transport.name}的名义从外地进 ${inputGood}`),
      );
      t.ok(owner, 'affordances.do', { handle: buyInputHandle, quantity: 200 });

      // Enterprise fund & line switch (to another recipe of the same trade) also succeed mid-shift.
      t.ok(owner, 'world.fund_enterprise', { enterpriseId: firmId, amount: 10 });
      const altRecipe = policies.firmRecipes!.find(
        (r) => r.industryTag === transport.industryTag && r.id !== recipe.id,
      );
      if (altRecipe !== undefined) {
        t.ok(owner, 'world.set_production_line', {
          enterpriseId: firmId,
          recipeId: altRecipe.id,
        });
        t.ok(owner, 'world.set_production_line', {
          enterpriseId: firmId,
          recipeId: recipe.id,
        });
      }
    });

    // Advance another 30 minutes of the SAME shift: production immediately resumes!
    t.runtime.advanceTime(30 * 60_000, 'adv-mid-resume');
    const outputAfterRestock =
      t.runtime.state.world.enterprises[firmId]!.inventory[outputGood] ?? 0;
    expect(outputAfterRestock).toBeGreaterThan(outputAtStall + 10);

    // Issue 5 check: after heavy net imports move the port curve, buying the exact `最多约可买 N 份`
    // quoted in the `外地` menu succeeds without `insufficient balance`.
    (t.runtime.state.world.enterprises[firmId] as { balance: number }).balance = 727_005;
    t.turn(owner, () => {
      const lookOut = t.ok(owner, 'affordances.look', { app: '外地', more: true });
      const menu = (lookOut.data as { menu?: readonly string[] }).menu ?? [];
      const line = menu.find((l) => l.includes(`以${transport.name}的名义从外地进 ${inputGood}`))!;
      expect(line).toBeDefined();
      const maxMatch = /最多约可买 (\d+) 份/u.exec(line);
      expect(maxMatch?.[1]).toBeDefined();
      const maxQty = Number(maxMatch![1]);
      expect(maxQty).toBeGreaterThan(100);
      const handle = t.handleMatching(menu, (l) => l === line);
      t.ok(owner, 'affordances.do', { handle, quantity: maxQty });
    });
    t.runtime.close();
  });

  test('6. 3-day menu-only closed loop: scripted boss runs out of stock, restocks via menu, and sustains production across 3 days', () => {
    const t = g2Town('three-day-sustain');
    const policies = t.policiesOf();
    const firm = t.runtime.state.world.enterprises['mill']!;
    const owner = firm.ownerAgentId;
    const recipe = policies.firmRecipes!.find((r) => r.id === 'mill-flour')!;
    const DAY_MS = 86_400_000;

    // Start mill with just enough 小麦 for 20 units so it runs out quickly on Day 1.
    const inv = t.runtime.state.world.enterprises['mill']!.inventory as Record<string, number>;
    inv['小麦'] = recipe.inputs['小麦']! * 20;
    inv['电'] = 2_000;
    inv['运输服务'] = 2_000;
    inv['包装耗材'] = 2_000;
    inv['工具'] = 10;

    const dailyProduced: number[] = [];
    let restockedInputs = 0;
    let shelvedOutput = false;

    for (let day = 0; day < 3; day++) {
      const flourBefore = t.runtime.state.world.enterprises['mill']!.inventory['面粉'] ?? 0;

      // Ensure owner is rested & fed enough to run a 2-hour morning shift (scripted routine).
      const agent = t.runtime.state.world.agents[owner]!;
      (agent as { locationId: string }).locationId = firm.placeId!;
      (agent.physiology as { energy: number; satiety: number }).energy = 90;
      (agent.physiology as { energy: number; satiety: number }).satiety = 90;

      // Step A: Owner checks menu and starts a 2-hour production shift using ONLY `look` + `do`.
      t.turn(owner, () => {
        const ctx = t.runtime.context(owner) as {
          stakes: { lines: readonly { relation?: string; text: string }[] };
        };
        const stockoutLine = ctx.stakes.lines.find(
          (l) => l.relation === 'firm-stock' && l.text.includes('店里缺料'),
        );
        // If already out of stock at shift start, procure missing input from 外地 via menu first.
        if (stockoutLine !== undefined) {
          const lookOut = t.ok(owner, 'affordances.look', { app: '外地', more: true });
          const outMenu = (lookOut.data as { menu?: readonly string[] }).menu ?? [];
          const buyWheat = t.handleMatching(outMenu, (l) =>
            l.includes('以老周磨坊的名义从外地进 小麦'),
          );
          t.ok(owner, 'affordances.do', { handle: buyWheat, quantity: 300 });
          restockedInputs += 1;
        }
        const lookHere = t.ok(owner, 'affordances.look', { more: true });
        const hereMenu = (lookHere.data as { menu?: readonly string[] }).menu ?? [];
        const workHandle = t.handleMatching(
          hereMenu,
          (l) => l.includes('在自家老周磨坊干活') && l.includes('面粉'),
        );
        t.ok(owner, 'affordances.do', { handle: workHandle, quantity: 2 });
      });

      // Step B: Advance 30 minutes — on Day 1, 小麦 depletes mid-shift!
      t.runtime.advanceTime(30 * 60_000, `adv-d${day}-p1`);
      if (
        firmRecipeUnitsInStock(recipe, t.runtime.state.world.enterprises['mill']!.inventory) === 0
      ) {
        // Boss sees `店里缺料` in stakes and restocks mid-shift using ONLY `look app=外地` + `do`.
        const ctx = t.runtime.context(owner) as {
          stakes: { lines: readonly { relation?: string; text: string }[] };
        };
        expect(
          ctx.stakes.lines.some(
            (l) =>
              l.relation === 'firm-stock' && l.text.includes('店里缺料') && l.text.includes('小麦'),
          ),
        ).toBe(true);
        t.turn(owner, () => {
          const lookOut = t.ok(owner, 'affordances.look', { app: '外地', more: true });
          const outMenu = (lookOut.data as { menu?: readonly string[] }).menu ?? [];
          const buyWheat = t.handleMatching(outMenu, (l) =>
            l.includes('以老周磨坊的名义从外地进 小麦'),
          );
          t.ok(owner, 'affordances.do', { handle: buyWheat, quantity: 500 });
          restockedInputs += 1;
        });
      }

      // Step C: Finish the remaining 90 minutes of the 2-hour shift.
      t.runtime.advanceTime(90 * 60_000, `adv-d${day}-p2`);
      const flourAfter = t.runtime.state.world.enterprises['mill']!.inventory['面粉'] ?? 0;
      dailyProduced.push(flourAfter - flourBefore);

      // On Day 1 after producing, put flour on the counter via `look app=组织` + `do`.
      if (!shelvedOutput && flourAfter >= 10) {
        t.turn(owner, () => {
          const lookOrg = t.ok(owner, 'affordances.look', { app: '组织', more: true });
          const orgMenu = (lookOrg.data as { menu?: readonly string[] }).menu ?? [];
          const shelveOrRestock = t.handleMatching(
            orgMenu,
            (l) =>
              l.includes('把老周磨坊的 面粉') && (l.includes('摆上柜台') || l.includes('补上柜台')),
          );
          if (orgMenu.find((l) => l.startsWith(`[${shelveOrRestock}]`))!.includes('摆上柜台')) {
            t.ok(owner, 'affordances.do', { handle: shelveOrRestock, amount: 8, quantity: 10 });
          } else {
            t.ok(owner, 'affordances.do', { handle: shelveOrRestock, quantity: 10 });
          }
          shelvedOutput = true;
        });
      }

      // Advance to the next day.
      t.runtime.advanceTime(DAY_MS - 2 * 3_600_000, `adv-d${day}-next`);
    }

    expect(restockedInputs).toBeGreaterThanOrEqual(1);
    expect(shelvedOutput).toBe(true);
    expect(dailyProduced).toHaveLength(3);
    // Positive, sustained output on all 3 consecutive days (no collapse after Day 1 stockout!).
    for (const produced of dailyProduced) expect(produced).toBeGreaterThan(100);
    t.runtime.close();
  });
});
