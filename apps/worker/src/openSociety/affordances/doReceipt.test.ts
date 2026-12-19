/**
 * `affordances.do` receipts and the delivered-line price consent: every successful exit (including
 * a `feature.invoke` handle) returns the same concise receipt shape with menuNow, and a do runs
 * only on terms from a complete line the model was actually sent (`seenLines`).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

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

import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { yuanText } from '../units/humanUnits';
import { compactDoResult, DO_RECEIPT_RESULT_CHARS } from './doReceipt';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), 'do-receipt-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150 }),
  );
  runtimes.push(runtime);
  return runtime;
};
let seq = 0;
const reqId = (prefix: string) => `${prefix}-${++seq}`;

describe('do receipt', () => {
  test('a feature.invoke handle through do uses the shared receipt and carries menuNow', () => {
    const runtime = fresh();
    const adults = Object.keys(runtime.state.world.agents)
      .sort()
      .filter((id) => legalCapacityOf(runtime.state, id) === 'full');
    let picked: { actor: string; handle: string } | undefined;
    for (const actor of adults) {
      runtime.beginTurn(actor);
      const look = runtime.invoke(actor, {
        name: 'affordances.look',
        arguments: { more: true },
        requestId: reqId('look'),
      });
      const lines = (look.data as { menu?: string[] } | undefined)?.menu ?? [];
      const line = lines.find((entry) => entry.includes('贴一张告示'));
      if (line !== undefined) {
        picked = { actor, handle: /^\[([^\]]+)\]/u.exec(line)![1]! };
        break;
      }
      runtime.finishTurn(actor, { summary: 'next' });
    }
    expect(picked).toBeDefined();
    const done = runtime.invoke(picked!.actor, {
      name: 'affordances.do',
      arguments: { handle: picked!.handle, text: '今晚合作社招零工一人。' },
      requestId: reqId('do'),
    });
    expect(done.ok, done.error).toBe(true);
    const data = done.data as Record<string, unknown>;
    expect(data.source).toBe('feature:notice.post');
    expect(Array.isArray(data.menuNow)).toBe(true);
    expect(Array.isArray(data.differences)).toBe(true);
    expect(typeof data.at).toBe('string');
    // The result fields lead the receipt and the metadata/menu follow in order.
    expect(Object.keys(data)[0]).not.toBe('at');
    const text = JSON.stringify(data);
    expect(text.indexOf('"at"')).toBeLessThan(text.indexOf('"differences"'));
    expect(text.indexOf('"differences"')).toBeLessThan(text.indexOf('"source"'));
    expect(text.indexOf('"source"')).toBeLessThan(text.indexOf('"menuNow"'));
    runtime.finishTurn(picked!.actor, { summary: 'posted' });
  });

  test('long result lists are compacted and point to the full read', () => {
    const value = {
      spaceId: 'app-community',
      items: Array.from({ length: 40 }, (_, i) => ({
        id: `doc-${i}`,
        title: `帖子 ${i} `.repeat(20),
        body: '内容'.repeat(200),
      })),
      total: 40,
    };
    const compact = compactDoResult(value);
    expect((JSON.stringify(compact) ?? '').length).toBeLessThanOrEqual(DO_RECEIPT_RESULT_CHARS);
    expect(JSON.stringify(compact)).toContain('另有');
  });

  test('a firm with a non-catalog occupation name does not turn 组织 look into an HTTP 400', () => {
    const runtime = fresh();
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId !== undefined &&
        legalCapacityOf(runtime.state, e.ownerAgentId) === 'full',
    );
    expect(firm).toBeDefined();
    const mutable = firm as unknown as { occupationName: string; jobPosting?: unknown };
    mutable.occupationName = '商贸';
    delete mutable.jobPosting;
    const owner = firm!.ownerAgentId;
    runtime.beginTurn(owner);
    const look = runtime.invoke(owner, {
      name: 'affordances.look',
      arguments: { app: '组织' },
      requestId: reqId('org-look'),
    });
    expect(look.ok, look.error).toBe(true);
    runtime.finishTurn(owner, { summary: 'checked' });
  });

  test('price consent uses only complete delivered menu lines (seenLines), not generated ones', () => {
    const runtime = fresh();
    const mechanics = runtime.state.world.residentCommerce!;
    const offer = Object.values(mechanics.offers).find(
      (o) =>
        o.active &&
        o.counter === true &&
        (o.shelf ?? 0) >= 2 &&
        o.placeId !== undefined &&
        // Keep the +1 元 raise below the 999 元 ceiling this test gives.
        o.unitPrice < 90_000,
    );
    expect(offer).toBeDefined();
    const buyer = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => {
        if (id === offer!.sellerId) return false;
        if (legalCapacityOf(runtime.state, id) !== 'full') return false;
        const agent = runtime.state.world.agents[id]!;
        if (agent.balance < 10_000) return false;
        if (offer!.sellerAccount?.kind === 'enterprise') {
          const firm = runtime.state.world.enterprises[offer!.sellerAccount.id];
          if (firm?.ownerAgentId === id) return false;
          if ((firm?.employeeAgentIds as readonly string[] | undefined)?.includes(id) === true)
            return false;
        }
        return true;
      });
    expect(buyer).toBeDefined();
    (runtime.state.world.agents as unknown as Record<string, { locationId: string | null }>)[
      buyer!
    ]!.locationId = offer!.placeId!;
    runtime.beginTurn(buyer!);
    const look = runtime.invoke(buyer!, {
      name: 'affordances.look',
      arguments: { more: true },
      requestId: reqId('look'),
    });
    expect(look.ok, look.error).toBe(true);
    const line = (look.data as { menu: string[] }).menu.find((entry) =>
      entry.includes(`买 ${offer!.commodity}，每份 ${yuanText(Math.round(offer!.unitPrice))}`),
    );
    expect(line).toBeDefined();
    const handle = /^\[([^\]]+)\]/u.exec(line!)![1]!;
    const notDelivered = runtime.invoke(buyer!, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: reqId('do-not-seen'),
      seenLines: [],
    });
    expect(notDelivered.ok).toBe(false);
    expect(notDelivered.error).toBe('terms-not-seen');
    const partial = runtime.invoke(buyer!, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: reqId('do-partial'),
      seenLines: [line!.slice(0, 20)],
    });
    expect(partial.ok).toBe(false);
    expect(partial.error).toBe('terms-not-seen');
    const allowed = runtime.invoke(buyer!, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: reqId('do-seen'),
      seenLines: [line!],
    });
    expect(allowed.ok, allowed.error).toBe(true);
    // A sibling call in the same reply (before the new line reached the model) cannot consent.
    const raised = (
      runtime.state.world.residentCommerce!.offers as unknown as Record<
        string,
        { unitPrice: number }
      >
    )[offer!.id]!;
    raised.unitPrice += 100;
    const stale = runtime.invoke(buyer!, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1' },
      requestId: reqId('do-stale'),
      seenLines: [line!],
    });
    expect(stale.ok).toBe(false);
    expect(['terms-changed', 'terms-not-seen']).toContain(stale.error);
    const ceilingYuan = Math.ceil(raised.unitPrice / 100) + 1;
    const ceiling = runtime.invoke(buyer!, {
      name: 'affordances.do',
      arguments: { handle, quantity: '1', maxPrice: `${ceilingYuan} 元` },
      requestId: reqId('do-ceiling'),
      seenLines: [],
    });
    expect(ceiling.ok, ceiling.error).toBe(true);
    runtime.finishTurn(buyer!, { summary: 'bought' });
  });
});
