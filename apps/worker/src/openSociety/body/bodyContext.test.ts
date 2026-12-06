import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest, TOWN_V2_BODY } from '../runProfile';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
function open(extra: Parameters<typeof createTownManifest>[0] = {}) {
  const root = mkdtempSync(join(tmpdir(), 'body-context-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    profile: 'town-v2',
    count: 2,
    ...extra,
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const [a] = manifest.residents.map((resident) => resident.id) as [string, string];
  let n = 0;
  const call = (name: string, args: Record<string, unknown>) => {
    runtime.beginTurn(a);
    const result = runtime.invoke(a, { name, arguments: args, requestId: `context-${++n}` });
    runtime.finishTurn(a, { summary: 'context test' });
    return result;
  };
  return { runtime, a, call };
}

test('a body town carries body, routines, interrupts and a readable clock; plan is replaced', () => {
  const { runtime, a } = open(TOWN_V2_BODY);
  const context = runtime.context(a);
  expect(context).toHaveProperty('body');
  expect(context).toHaveProperty('routines');
  expect(context).toHaveProperty('interrupts');
  expect(context).toHaveProperty('clock');
  expect(context).not.toHaveProperty('plan');
  expect(context).not.toHaveProperty('planWith');
  expect(context).not.toHaveProperty('plannable');
  const view = context as unknown as Record<string, unknown>;
  expect((view.body as { intent: unknown }).intent).toBeNull();
  expect((view.routines as { count: number }).count).toBe(0);
  expect((view.interrupts as { pending: readonly unknown[] }).pending).toEqual([]);
  expect(view.clock).toMatchObject({
    now: 'Day 1 · 00:00',
    nowMs: 0,
    dayLengthMs: 86_400_000,
  });
  expect((view.livingRules as { note: string }).note).toContain('24 simulated hours');
});

test('a town without the body layer keeps every new key absent', () => {
  const { runtime, a } = open();
  const context = runtime.context(a);
  for (const key of ['body', 'routines', 'interrupts', 'clock'])
    expect(context).not.toHaveProperty(key);
});

test('body.plan accepts a readable validUntil and status/preview label it', () => {
  const { runtime, a, call } = open(TOWN_V2_BODY);
  const agent = runtime.state.world.agents[a]!;
  expect(
    call('body.plan', {
      note: '吃一个苹果',
      validUntil: 'Day 1 · 01:00',
      legs: [{ kind: 'eat', commodity: 'Wheat', quantity: 1 }],
    }).ok,
  ).toBe(true);
  const state = runtime.state;
  expect(state.residents[a]!.body?.intent?.validUntil).toBe(3_600_000);
  const status = call('body.status', {}).data as Record<string, unknown>;
  expect(status).toMatchObject({
    intent: { validUntil: 3_600_000, validUntilLabel: 'Day 1 · 01:00' },
  });
  expect(agent).toBeDefined();
});

test('schedule.remind accepts atTime only in a readable-time town and labels the reminder', () => {
  const body = open(TOWN_V2_BODY);
  expect(body.call('schedule.remind', { atTime: 'Day 1 · 09:00', text: '喝水' }).ok).toBe(true);
  const context = body.runtime.context(body.a) as {
    reminders: { at: number; atLabel?: string }[];
    clock: unknown;
  };
  expect(context.reminders[0]).toMatchObject({ at: 32_400_000, atLabel: 'Day 1 · 09:00' });
  expect(context.clock).toBeDefined();

  const plain = open();
  const refused = plain.call('schedule.wait', { untilTime: 'Day 1 · 09:00', summary: 'x' });
  expect(refused.ok).toBe(false);
  expect(refused.error).toBe('readable-time-not-enabled');
});
