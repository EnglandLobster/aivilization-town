/**
 * Verifies the loop-breakpoint detection section added to `scripts/harness-probe.mjs`
 * (`pnpm --filter @aivilization/residents analyze:harness`) on a minimal synthetic town archive.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('harness-probe loop breakpoint detection', () => {
  test('reports zero-sale shops, drained stock, unemployed, unused menus, one-way goods and money', () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-probe-bp-'));
    roots.push(root);
    mkdirSync(join(root, 'agent', 'g2-r01'), { recursive: true });
    mkdirSync(join(root, 'journal-snapshots'), { recursive: true });

    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({
        residents: [
          { id: 'g2-r01', displayName: '张三' },
          { id: 'g2-r02', displayName: '李四' },
        ],
        initialWorld: {
          agents: {
            'g2-r01': { agentId: 'g2-r01', job: '店主', balance: 50_000 },
            'g2-r02': { agentId: 'g2-r02', job: null, balance: 30_000 },
          },
          enterprises: {
            shopA: {
              enterpriseId: 'shopA',
              name: '甲店',
              ownerAgentId: 'g2-r01',
              balance: 100_000,
              inventory: { 大米: 5 },
            },
            shopB: {
              enterpriseId: 'shopB',
              name: '乙店',
              ownerAgentId: 'g2-r01',
              balance: 80_000,
              inventory: { 蔬菜: 10 },
            },
          },
          bank: { balance: 200_000 },
          treasury: 150_000,
        },
      }),
    );

    const commits = [
      {
        at: 3_600_000,
        actorId: 'g2-r01',
        capability: 'offers.publish',
        result: { ok: true },
        turns: [{ id: 'turn-1', startedAt: 3_600_000 }],
        worldEvents: [
          {
            type: 'ResidentCommerceCommitted',
            payload: {
              events: [
                {
                  type: 'OfferChanged',
                  offer: {
                    id: 'o1',
                    counter: true,
                    active: true,
                    shelf: 5,
                    commodity: '大米',
                    sellerAccount: { kind: 'enterprise', id: 'shopA' },
                  },
                },
              ],
              stockTransfers: [
                { from: 'shopA', fromKind: 'enterprise', commodity: '大米', quantity: 5 },
              ],
            },
          },
        ],
      },
      {
        at: 7_200_000,
        actorId: 'g2-r02',
        capability: 'orders.buy-now',
        result: { ok: true },
        worldEvents: [
          {
            type: 'ResidentCommerceCommitted',
            payload: {
              events: [
                {
                  type: 'OfferChanged',
                  offer: {
                    id: 'o1',
                    counter: true,
                    active: true,
                    shelf: 0,
                    commodity: '大米',
                    sellerAccount: { kind: 'enterprise', id: 'shopA' },
                  },
                },
                {
                  type: 'OrderChanged',
                  order: {
                    id: 'ord1',
                    offerId: 'o1',
                    status: 'completed',
                    commodity: '大米',
                    quantity: 5,
                    total: 4_000,
                    sellerAccount: { kind: 'enterprise', id: 'shopA' },
                  },
                },
              ],
              stockTransfers: [],
            },
          },
        ],
      },
      {
        at: 10_800_000,
        actorId: 'g2-r02',
        capability: 'world.eat',
        result: { ok: true },
        worldEvents: [
          { type: 'ResidentMealRecorded', payload: { commodityName: '大米', quantity: 2 } },
        ],
      },
      {
        at: 14_400_000,
        actorId: 'g2-r02',
        capability: 'world.import',
        result: { ok: true },
        worldEvents: [
          {
            type: 'ExternalTradeExecuted',
            payload: { direction: 'import', commodityName: '电', quantity: 20 },
          },
        ],
      },
      {
        at: 18_000_000,
        actorId: 'g2-r02',
        capability: 'production.recipes',
        result: { ok: true },
        worldEvents: [
          { type: 'ResidentIllnessChanged', payload: { agentId: 'g2-r02', status: 'started' } },
        ],
      },
    ];
    writeFileSync(
      join(root, 'journal.jsonl'),
      `${commits.map((c) => JSON.stringify(c)).join('\n')}\n`,
    );

    writeFileSync(
      join(root, 'agent', 'g2-r01', 'turn-1.json'),
      JSON.stringify({
        turnId: 'turn-1',
        end: 'stop',
        steps: [1],
        messages: [
          { role: 'user', content: '【此处可做】\n[h123456] 测试' },
          {
            role: 'tool',
            tool: 'look',
            arguments: JSON.stringify({ app: '政务' }),
            output: JSON.stringify({ ok: true, data: { menu: [] } }),
            ok: true,
          },
        ],
      }),
    );

    const jsonOut = join(root, 'probe.json');
    const mdOut = join(root, 'probe.md');
    const script = resolve(import.meta.dirname, '../scripts/harness-probe.mjs');
    execFileSync(process.execPath, [script, root, '--json', jsonOut, '--md', mdOut], {
      encoding: 'utf8',
    });

    const parsed = JSON.parse(readFileSync(jsonOut, 'utf8')) as [
      {
        breakpoints: {
          backroomZeroed: { enterpriseId: string; commodity: string }[];
          shelvesZeroed: { offerId: string; commodity: string }[];
          zeroSaleEnterprises: { enterpriseId: string }[];
          unemployed: { id: string }[];
          untreatedIllnesses: { id: string }[];
          alwaysEmptyApps: { app: string }[];
          oneWayCommodities: {
            outOnly: { commodity: string }[];
            inOnly: { commodity: string }[];
          };
          production: { totalProduced: number; productionRecipesReads: number };
        };
      },
    ];
    const bp = parsed[0].breakpoints;
    expect(bp.backroomZeroed.map((z) => `${z.enterpriseId}:${z.commodity}`)).toEqual([
      'shopA:大米',
    ]);
    expect(bp.shelvesZeroed.map((s) => s.offerId)).toEqual(['o1']);
    expect(bp.zeroSaleEnterprises.map((e) => e.enterpriseId)).toEqual(['shopB']);
    expect(bp.unemployed.map((u) => u.id)).toEqual(['g2-r02']);
    expect(bp.untreatedIllnesses.map((u) => u.id)).toEqual(['g2-r02']);
    expect(bp.alwaysEmptyApps.map((a) => a.app)).toEqual(['政务']);
    expect(bp.oneWayCommodities.outOnly.map((c) => c.commodity)).toEqual(['大米']);
    expect(bp.oneWayCommodities.inOnly.map((c) => c.commodity)).toEqual(['电']);
    expect(bp.production).toEqual({ totalProduced: 0, productionRecipesReads: 1 });

    const md = readFileSync(mdOut, 'utf8');
    expect(md).toContain('### 闭环断点探测');
    expect(md).toContain('乙店(shopB');
    expect(md).toContain('大米[吃2/出0]');
    expect(md).toContain('电[进20/产0]');
  });
});
