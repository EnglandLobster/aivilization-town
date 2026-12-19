import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, beforeAll } from 'vitest';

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

import { portDayOf, portGoodOf, portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import type { OpenSocietyManifest } from './types';
import { digest } from './journal';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { yuanText } from './units/humanUnits';
import { outsidePortV3CommandsEnabled, outsidePortV3TermsOf } from './outsidePortV3Commands';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function manifest(): OpenSocietyManifest {
  return createTownManifest({
    profile: 'county-g2',
    count: 150,
    seed: 'port-v3-commands-test',
    ...townV2LifeFeatures(1),
    vitality: true,
  });
}

function runtimeFor(m: OpenSocietyManifest): OpenSocietyRuntime {
  const dir = mkdtempSync(join(tmpdir(), 'g2-port-v3-'));
  roots.push(dir);
  return new OpenSocietyRuntime(dir, m);
}

function adultWithInventory(
  runtime: OpenSocietyRuntime,
  goods: readonly { readonly commodity: string }[],
): { readonly actorId: string; readonly commodity: string } {
  for (const id of Object.keys(runtime.state.residents).sort()) {
    if (legalCapacityOf(runtime.state, id) !== 'full') continue;
    const agent = runtime.state.world.agents[id];
    if (agent === undefined || (agent.balance ?? 0) <= 100_000) continue;
    const good = goods.find((entry) => (agent.inventory[entry.commodity] ?? 0) >= 1);
    if (good !== undefined) return { actorId: id, commodity: good.commodity };
  }
  throw new Error('no adult with cash and any port good inventory');
}

function allMenuLines(
  runtime: OpenSocietyRuntime,
  actorId: string,
  app: string,
  requestId: string,
): string[] {
  const lines: string[] = [];
  let cursor: string | null = null;
  let page = 0;
  do {
    const look = runtime.invoke(actorId, {
      name: 'affordances.look',
      arguments: { app, more: true, ...(cursor === null ? {} : { cursor }) },
      requestId: `${requestId}-${page++}`,
    });
    expect(look.ok, look.error).toBe(true);
    const data = look.data as { menu: string[]; nextCursor?: string | null };
    lines.push(...data.menu);
    cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
  } while (cursor !== null && page < 40);
  return lines;
}

function lastEvents(runtime: OpenSocietyRuntime) {
  return runtime.journal.commitAt(runtime.journal.commitCount).worldEvents ?? [];
}

describe('outside-port-v3 command wiring', () => {
  test('new gen2 manifests settle import/export through port-v3 prices and depth; old manifests keep AMM', () => {
    const current = manifest();
    const terms = outsidePortV3TermsOf(current);
    expect(outsidePortV3CommandsEnabled(current)).toBe(true);
    expect(terms).toBeDefined();
    const initialRuntime = runtimeFor(current);
    const chosen = adultWithInventory(initialRuntime, terms!.goods);
    initialRuntime.close();
    const good = portGoodOf(terms!, chosen.commodity);
    expect(good).toBeDefined();
    const commodity = chosen.commodity;
    const seed = current.townDefinition!.id;
    const day = portDayOf(0);
    const reference = portReferencePriceAt(good!, seed, day);
    const importUnit = portUnitPrice(terms!, good!, 'import', reference);
    const exportUnit = portUnitPrice(terms!, good!, 'export', reference);
    const runtime = runtimeFor(current);
    try {
      const actorId = chosen.actorId;
      runtime.beginTurn(actorId);
      const lines = allMenuLines(runtime, actorId, '外地', 'port-look-import');
      const buy = lines.find((line) => line.includes(`从外地买 ${commodity}，`));
      expect(buy).toBeDefined();
      expect(buy).toContain(`每份约 ${yuanText(Math.round(importUnit))}`);
      expect(buy).toContain('今日还可进');
      const handle = /^\[(h[0-9a-z]+)\]/u.exec(buy!)![1]!;
      const beforeMoney = runtime.state.world.moneySupply;
      const beforeInventory = runtime.state.world.agents[actorId]!.inventory[commodity] ?? 0;
      const imported = runtime.invoke(actorId, {
        name: 'affordances.do',
        arguments: { handle, app: '外地', quantity: '1' },
        requestId: 'port-do-import',
      });
      expect(imported.ok, imported.error).toBe(true);
      const importEvent = lastEvents(runtime).find((e) => e.type === 'PortTradeSettledV3');
      expect(importEvent, 'new town import emits PortTradeSettledV3').toBeDefined();
      if (importEvent?.type !== 'PortTradeSettledV3') throw new Error('unreachable');
      expect(importEvent.payload.direction).toBe('import');
      expect(importEvent.payload.unitPrice).toBeCloseTo(importUnit, 8);
      expect(importEvent.payload.freight).toBeGreaterThan(0);
      expect(importEvent.payload.total).toBe(Math.round(importUnit));
      expect(runtime.state.world.moneySupply).toBe(beforeMoney - Math.round(importUnit));
      expect(runtime.state.world.agents[actorId]!.inventory[commodity]).toBe(beforeInventory + 1);
      expect(runtime.state.w1?.portDay.usage[commodity]?.import).toBe(1);

      const sellLine = allMenuLines(runtime, actorId, '外地', 'port-look-export').find((line) =>
        line.includes(`卖给外地 ${commodity}`),
      );
      expect(sellLine).toBeDefined();
      expect(sellLine).toContain(`每份约 ${yuanText(Math.round(exportUnit))}`);
      const sellHandle = /^\[(h[0-9a-z]+)\]/u.exec(sellLine!)![1]!;
      const moneyBeforeExport = runtime.state.world.moneySupply;
      const exported = runtime.invoke(actorId, {
        name: 'affordances.do',
        arguments: { handle: sellHandle, app: '外地', quantity: '1' },
        requestId: 'port-do-export',
      });
      expect(exported.ok, exported.error).toBe(true);
      const exportEvent = lastEvents(runtime).find((e) => e.type === 'PortTradeSettledV3');
      expect(exportEvent?.type).toBe('PortTradeSettledV3');
      if (exportEvent?.type !== 'PortTradeSettledV3') throw new Error('unreachable');
      expect(exportEvent.payload.direction).toBe('export');
      expect(exportEvent.payload.unitPrice).toBeCloseTo(exportUnit, 8);
      expect(runtime.state.world.moneySupply).toBe(moneyBeforeExport + Math.round(exportUnit));
      expect(runtime.state.w1?.portDay.usage[commodity]?.export).toBe(1);

      // Exhaust today's import depth: the menu no longer offers a buy handle for this good.
      const portDay = runtime.state.w1!.portDay as unknown as {
        usage: Record<string, { import?: number; export?: number }>;
      };
      portDay.usage[commodity] = {
        ...portDay.usage[commodity],
        import: good!.dailyImportDepth,
        export: good!.dailyExportDepth,
      };
      expect(
        allMenuLines(runtime, actorId, '外地', 'port-look-exhausted').some((line) =>
          line.includes(`从外地买 ${commodity}，`),
        ),
      ).toBe(false);
      runtime.finishTurn(actorId, { summary: 'port import export depth' });
    } finally {
      runtime.close();
    }

    const oldManifest = JSON.parse(JSON.stringify(current)) as OpenSocietyManifest;
    delete (oldManifest.provenance as Record<string, string | undefined>).outsidePortV3;
    expect(outsidePortV3CommandsEnabled(oldManifest)).toBe(false);
    expect(outsidePortV3TermsOf(oldManifest)).toBeUndefined();
    const oldRuntime = runtimeFor(oldManifest);
    try {
      const chosenOld = adultWithInventory(oldRuntime, terms!.goods);
      const oldGood = portGoodOf(terms!, chosenOld.commodity)!;
      const oldCommodity = oldGood.commodity;
      const actorId = chosenOld.actorId;
      oldRuntime.beginTurn(actorId);
      const line = allMenuLines(oldRuntime, actorId, '外地', 'old-look').find((entry) =>
        entry.includes(`从外地买 ${oldCommodity}，`),
      );
      expect(line).toBeDefined();
      const handle = /^\[(h[0-9a-z]+)\]/u.exec(line!)![1]!;
      const done = oldRuntime.invoke(actorId, {
        name: 'affordances.do',
        arguments: { handle, app: '外地', quantity: '1' },
        requestId: 'old-import',
      });
      expect(done.ok, done.error).toBe(true);
      const events = lastEvents(oldRuntime);
      expect(events.some((e) => e.type === 'ExternalTradeExecuted')).toBe(true);
      expect(events.some((e) => e.type === 'PortTradeSettledV3')).toBe(false);
      expect(oldRuntime.state.w1?.portDay.usage[oldCommodity]?.import).toBeUndefined();
      oldRuntime.finishTurn(actorId, { summary: 'old import' });
    } finally {
      oldRuntime.close();
    }
  }, 60_000);

  test("reopening a port-v3 town replays the same state and keeps the day's depth usage", () => {
    const m = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'port-v3-replay-test',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const terms = outsidePortV3TermsOf(m)!;
    const dir = mkdtempSync(join(tmpdir(), 'g2-port-v3-replay-'));
    roots.push(dir);
    const probe = new OpenSocietyRuntime(dir, m);
    const chosen = adultWithInventory(probe, terms.goods);
    probe.close();
    rmSync(dir, { recursive: true, force: true });
    const runtimeRoot = mkdtempSync(join(tmpdir(), 'g2-port-v3-replay-'));
    roots.push(runtimeRoot);
    const runtime = new OpenSocietyRuntime(runtimeRoot, m);
    try {
      const { actorId, commodity } = chosen;
      runtime.beginTurn(actorId);
      const imported = runtime.invoke(actorId, {
        name: 'world.import',
        arguments: { commodityName: commodity, quantity: 1 },
        requestId: 'replay-port-import',
      });
      expect(imported.ok, imported.error).toBe(true);
      const exported = runtime.invoke(actorId, {
        name: 'world.export',
        arguments: { commodityName: commodity, quantity: 1 },
        requestId: 'replay-port-export',
      });
      expect(exported.ok, exported.error).toBe(true);
      runtime.finishTurn(actorId, { summary: 'port replay' });
      const liveDigest = digest(runtime.state);
      const liveUsage = runtime.state.w1?.portDay.usage[commodity];
      expect(liveUsage?.import).toBe(1);
      expect(liveUsage?.export).toBe(1);
      runtime.close();
      const reopened = new OpenSocietyRuntime(runtimeRoot);
      try {
        expect(digest(reopened.state)).toBe(liveDigest);
        expect(reopened.state.w1?.portDay.usage[commodity]).toEqual(liveUsage);
        expect(
          reopened.journal
            .readCommits(1, reopened.journal.commitCount)
            .flatMap((commit) => commit.worldEvents ?? [])
            .filter((event) => event.type === 'PortTradeSettledV3').length,
        ).toBe(2);
      } finally {
        reopened.close();
      }
    } finally {
      runtime.close();
    }
  }, 60_000);
});
