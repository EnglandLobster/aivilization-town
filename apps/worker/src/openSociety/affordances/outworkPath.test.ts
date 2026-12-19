/** Out-of-town work facts appear in the wake brief and 外地 menu in definition order. */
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

import { readOutworkByAgent } from '@aivilization/world';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), 'outwork-path-test-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150 }),
  );
  runtimes.push(runtime);
  return runtime;
};
let seq = 0;

describe('outwork path facts', () => {
  test('eligible unemployed adult sees the facts in wake and destination menu with day units', () => {
    const runtime = fresh();
    const w = runtime.state.world;
    const terms = runtime.manifest.townDefinition?.gen2?.outwork;
    expect(terms).toBeDefined();
    const actor = Object.keys(w.agents)
      .sort()
      .find((id) => {
        const agent = w.agents[id];
        if (agent === undefined || agent.job !== null) return false;
        if (legalCapacityOf(runtime.state, id) !== 'full') return false;
        if (runtime.state.lifeCourse?.residents[id]?.stage !== 'adult') return false;
        if (w.transitByAgent?.[id] !== undefined) return false;
        const busy = w.activityTimeByAgent?.[id];
        if (busy !== undefined && busy.availableAt > w.clock.now) return false;
        return terms!.destinations.some((dest) => agent.balance >= dest.oneWayFareCents);
      });
    expect(actor).toBeDefined();
    runtime.beginTurn(actor!);
    const wake = runtime.invoke(actor!, {
      name: 'affordances.look',
      arguments: { more: true },
      requestId: `outwork-wake-${++seq}`,
    });
    expect(wake.ok, wake.error).toBe(true);
    const now = (wake.data as { now?: string[] }).now ?? [];
    const path = now.find((line) => line.startsWith('外出打工（在「外地」App 菜单里看'));
    expect(path).toContain('「外地」App');
    expect(path).not.toContain('汇款费');
    const names = terms!.destinations
      .filter((dest) => w.agents[actor!]!.balance >= dest.oneWayFareCents)
      .map((dest) => dest.name);
    let cursor = -1;
    for (const name of names) {
      const at = path!.indexOf(name);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
    const menu = runtime.invoke(actor!, {
      name: 'affordances.look',
      arguments: { app: '外地', more: true },
      requestId: `outwork-menu-${++seq}`,
    });
    expect(menu.ok, menu.error).toBe(true);
    const lines = (menu.data as { menu: string[] }).menu;
    const depart = lines.find((line) => line.includes('去外地打工：地级市电子厂'));
    expect(depart).toContain('quantity=1 天');
    expect(depart).not.toContain('quantity=1 小时');
    // An explicit app stays inside that menu: a stale 外地 work handle cannot start outwork while
    // the caller says it came from 市集 (lr31 r073 accidentally signed a 90-day contract this way).
    const handle = /^\[(h[0-9a-z]{6,})\]/u.exec(depart!)?.[1];
    expect(handle).toBeDefined();
    const wrongMenu = runtime.invoke(actor!, {
      name: 'affordances.do',
      arguments: { app: '市集', handle: handle!, quantity: '5' },
      requestId: `outwork-wrong-menu-${++seq}`,
    });
    expect(wrongMenu.ok).toBe(false);
    expect(wrongMenu.error).toBe('handle-not-here');
    expect(readOutworkByAgent(runtime.state.world)?.[actor!]).toBeUndefined();
    runtime.finishTurn(actor!, { summary: 'looked' });
  });

  test('a resident with a local job does not see the outwork path', () => {
    const runtime = fresh();
    const w = runtime.state.world;
    const worker = Object.keys(w.agents)
      .sort()
      .find(
        (id) =>
          w.agents[id]?.job !== null &&
          w.agents[id]?.job !== undefined &&
          legalCapacityOf(runtime.state, id) === 'full',
      );
    expect(worker).toBeDefined();
    runtime.beginTurn(worker!);
    const wake = runtime.invoke(worker!, {
      name: 'affordances.look',
      arguments: { more: true },
      requestId: `outwork-worker-${++seq}`,
    });
    expect(wake.ok, wake.error).toBe(true);
    const now = (wake.data as { now?: string[] }).now ?? [];
    expect(now.some((line) => line.startsWith('外出打工（在「外地」App 菜单里看'))).toBe(false);
    runtime.finishTurn(worker!, { summary: 'looked' });
  });
});
