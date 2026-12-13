/**
 * Regression (W2a county soak §6.2): county-v2 enables `interrupt-filter-v1` in its definition, but
 * the founded manifest never carried `policy.interrupts.interruptFilter`, so the single delivery
 * branch never ran and no signal was ever held for a natural-wake batch. The founding now writes
 * the definition's filter into the policy; this test founds a real county town (no hand-injected
 * policy) and watches a sleeper's messages through `interruptDelivery`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('a founded county-v2 town carries the filter and holds a stranger’s message for the batch', () => {
  const manifest = createTownManifest({
    profile: 'county-v2',
    count: 150,
    seed: 'filter-wiring',
    addressedWake: true,
    ...townV2LifeFeatures(1),
  });
  expect(manifest.enabledW2aFeatures).toContain('interrupt-filter-v1');
  const filter = manifest.policy.interrupts?.interruptFilter;
  expect(filter?.version).toBe('interrupt-filter-v1');
  expect(filter?.preferences).toHaveLength(manifest.residents.length);
  expect(filter?.sourceCategories?.['body-threshold']).toBe('medical-emergency');

  // A sleeper with family in town, a family member, and a stranger who is neither: adults, as
  // children without a mind are never woken (the founding ledger knows their ages).
  const ledger = new OpenSocietyRuntime(
    mkdtempSync(join(tmpdir(), 'county-filter-ages-')),
    manifest,
  );
  const adult = (id: string) => legalCapacityOf(ledger.state, id) === 'full';
  ledger.close();
  const sleeper = manifest.residents.find(
    (resident) => (resident.acquaintances ?? []).length > 0 && adult(resident.id),
  )!;
  const family = sleeper.acquaintances!.find(adult)!;
  const stranger = manifest.residents.find(
    (resident) =>
      resident.id !== sleeper.id &&
      !(sleeper.acquaintances ?? []).includes(resident.id) &&
      adult(resident.id),
  )!.id;
  const own = filter!.preferences.find((preference) => preference.residentId === sleeper.id)!;
  expect(own.exceptionIds).toContain(family);
  expect(own.exceptionIds).not.toContain(stranger);

  const root = mkdtempSync(join(tmpdir(), 'county-filter-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, manifest);
  try {
    let n = 0;
    const turn = (actor: string, name: string, args: Record<string, unknown>) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, { name, arguments: args, requestId: `f-${++n}` });
      runtime.finishTurn(actor, { summary: 'filter wiring test' });
      expect(result.ok, `${name}: ${result.error}`).toBe(true);
    };
    turn(sleeper.id, 'world.sleep', { durationSeconds: 6 * 3600 });
    turn(stranger, 'messages.send', { recipientId: sleeper.id, content: '明早去茶馆吗？' });
    const pending = runtime.state.residents[sleeper.id]!.attention!.pending;
    const fromStranger = pending.filter((signal) => signal.senderId === stranger);
    expect(fromStranger).toHaveLength(1);
    expect(fromStranger[0]!.filterBatch).toBe(true);
    turn(family, 'messages.send', { recipientId: sleeper.id, content: '家里有事，醒了回我。' });
    const fromFamily = runtime.state.residents[sleeper.id]!.attention!.pending.filter(
      (signal) => signal.senderId === family,
    );
    expect(fromFamily).toHaveLength(1);
    expect(fromFamily[0]!.filterBatch).toBeUndefined();
  } finally {
    runtime.close();
  }

  // A town without the filter in its definition keeps the historical policy byte for byte.
  const plain = createTownManifest({ profile: 'town-v2', count: 3, ...townV2LifeFeatures(1) });
  expect(plain.policy.interrupts?.interruptFilter).toBeUndefined();
});
