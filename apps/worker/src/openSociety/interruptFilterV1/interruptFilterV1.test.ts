import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import { createOpenSocietyManifest } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { TOWN_BODY_TERMS } from '../townBodyTerms';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import { assembleFeatureCapabilityCatalog } from '../featureCatalogFragments';
import { featureRegistration } from '../featureRegistry';
import { createInterruptFilterPort } from '../interrupts/interruptFilter';
import { consumeDeliveredInterrupts } from '../interrupts/interruptDelivery';
import { runInterruptFilterScenario } from './scenario';

const HOUR = 3_600_000;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

const scenario = runInterruptFilterScenario();

describe('interrupt-filter-v1 on the 24-person golden town v2', () => {
  test('the opening exception list is the resident’s family only', () => {
    expect(scenario.people).toBe(24);
    expect(scenario.version).toBe('interrupt-filter-v1-scenario');
    expect(scenario.exceptions).toEqual(['r-chen-xiaoman', 'r-chen-ya']);
    expect(scenario.exceptions).not.toContain('r-wu-tang');
  });

  test('family, ward-in-danger and court summons wake; ordinary messages batch to natural wake', () => {
    expect(scenario.woken).toEqual(['msg-court-1', 'msg-family-1', 'msg-ward-1']);
    expect(scenario.batched).toEqual(['msg-work-1', 'msg-work-2', 'msg-work-3']);
    expect(scenario.batchDeliverAt).toEqual([scenario.sleepEnd]);
    for (const message of scenario.messages) {
      if (message.category === 'ordinary' && !message.id.startsWith('msg-family'))
        expect(message.decision).toMatchObject({ action: 'hold', deliverAt: scenario.sleepEnd });
    }
  });

  test('the real port answers from the person’s list, not from code judging who matters', () => {
    expect(scenario.portWakesFamily).toBe(true);
    expect(scenario.portWakesEmergency).toBe(true);
    expect(scenario.portWakesOrdinary).toBe(false);
  });

  test('the person can add or remove exceptions and categories; every edit is a new revision', () => {
    expect(scenario.editedRevision).toBe(2);
    expect(scenario.editedExceptions).toEqual(['r-chen-xiaoman', 'r-wu-tang']);
  });
});

describe('interrupt-filter-v1 through the single interruptDelivery call site', () => {
  const town = (exceptions: readonly string[]) => {
    const root = mkdtempSync(join(tmpdir(), 'resident-filter-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const manifest = createOpenSocietyManifest({
      count: 3,
      continuity: true,
      elapsedRest: true,
      messagePacing: true,
      wakeGrid: true,
      addressedWake: true,
      interrupts: true,
    });
    const ids = manifest.residents.map((resident) => resident.id);
    const [a, b] = ids as [string, string, string];
    const policy: OpenAgentInterruptsPolicy = {
      ...TOWN_BODY_TERMS.interrupts,
      interruptFilter: {
        version: 'interrupt-filter-v1',
        preferences: ids.map((id) => ({
          version: 'interrupt-filter-v1' as const,
          residentId: id,
          exceptionIds: id === b ? exceptions : [],
          emergencyCategories: ['medical-emergency', 'court-summons', 'ward-in-danger'] as const,
          revision: 1,
        })),
      },
    };
    const runtime = new OpenSocietyRuntime(root, {
      ...manifest,
      policy: { ...manifest.policy, interrupts: policy },
    });
    clean.push(() => runtime.close());
    let call = 0;
    const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, {
        name,
        arguments: args,
        requestId: `request-${++call}`,
      });
      expect(result.ok, `${name}: ${result.error}`).toBe(true);
      runtime.finishTurn(actor, { summary: 'test' });
      return result;
    };
    return { runtime, manifest, ids, a, b, turn };
  };

  test('ordinary private messages neither wake nor drop; they arrive together at natural wake', () => {
    const t = town([]);
    const sleepStart = t.runtime.state.world.clock.now;
    const sleepEnd = sleepStart + 4 * HOUR;
    t.turn(t.b, 'world.sleep', { durationSeconds: 4 * 3600 });
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'first' });
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'second' });
    const attention = t.runtime.state.residents[t.b]!.attention!;
    expect(attention.pending).toHaveLength(2);
    for (const signal of attention.pending) {
      expect(signal.filterBatch).toBe(true);
      expect(signal.deliverAt).toBeGreaterThanOrEqual(sleepEnd);
    }
    expect(t.runtime.state.residents[t.b]!.nextWakeAt).toBeGreaterThanOrEqual(sleepEnd);
    expect(t.runtime.state.residents[t.b]!.wakeReason).not.toMatch(/^interrupt:addressed/);
    const consumed = consumeDeliveredInterrupts(
      t.runtime.state,
      t.b,
      sleepEnd,
      t.manifest.policy,
      'turn-batch',
      { wakeGridQuantumMs: 300_000, dayLengthMs: 24 * HOUR },
    );
    expect(consumed?.delivered).toHaveLength(2);
    expect(consumed?.experiences[0]?.summary).toContain('Addressed to you');
  });

  test('a person on the sleeper’s own exception list wakes them at once', () => {
    const root = mkdtempSync(join(tmpdir(), 'resident-filter-exception-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const manifest = createOpenSocietyManifest({
      count: 3,
      continuity: true,
      elapsedRest: true,
      messagePacing: true,
      wakeGrid: true,
      addressedWake: true,
      interrupts: true,
    });
    const ids = manifest.residents.map((resident) => resident.id);
    const [a, b] = ids as [string, string, string];
    const policy: OpenAgentInterruptsPolicy = {
      ...TOWN_BODY_TERMS.interrupts,
      interruptFilter: {
        version: 'interrupt-filter-v1',
        preferences: ids.map((id) => ({
          version: 'interrupt-filter-v1' as const,
          residentId: id,
          exceptionIds: id === b ? [a] : [],
          emergencyCategories: ['medical-emergency', 'court-summons', 'ward-in-danger'] as const,
          revision: 1,
        })),
      },
    };
    const runtime = new OpenSocietyRuntime(root, {
      ...manifest,
      policy: { ...manifest.policy, interrupts: policy },
    });
    clean.push(() => runtime.close());
    let call = 0;
    const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, {
        name,
        arguments: args,
        requestId: `request-${++call}`,
      });
      expect(result.ok, result.error).toBe(true);
      runtime.finishTurn(actor, { summary: 'test' });
    };
    const sleepStart = runtime.state.world.clock.now;
    turn(b, 'world.sleep', { durationSeconds: 4 * 3600 });
    turn(a, 'messages.send', { recipientId: b, content: 'family note' });
    const attention = runtime.state.residents[b]!.attention!;
    expect(attention.pending).toHaveLength(1);
    expect(attention.pending[0]?.filterBatch).toBeUndefined();
    expect(runtime.state.residents[b]!.nextWakeAt).toBeLessThan(sleepStart + 4 * HOUR);
  });

  test('the port is a real binding of w2aPorts’ InterruptFilterPort', () => {
    const policy: OpenAgentInterruptsPolicy = {
      ...TOWN_BODY_TERMS.interrupts,
      interruptFilter: {
        version: 'interrupt-filter-v1',
        preferences: [
          {
            version: 'interrupt-filter-v1',
            residentId: 'resident-1',
            exceptionIds: ['friend-1'],
            emergencyCategories: ['medical-emergency'],
            revision: 1,
          },
        ],
      },
    };
    const port = createInterruptFilterPort(policy);
    expect(
      port.shouldWake({
        residentId: 'resident-1',
        senderId: 'friend-1',
        category: 'ordinary',
        asleep: true,
      }),
    ).toBe(true);
    expect(
      port.shouldWake({
        residentId: 'resident-1',
        senderId: 'stranger-1',
        category: 'court-summons',
        asleep: true,
      }),
    ).toBe(false);
    expect(
      port.shouldWake({
        residentId: 'resident-1',
        senderId: 'stranger-1',
        category: 'medical-emergency',
        asleep: true,
      }),
    ).toBe(true);
  });

  test('no filter policy and no messages is the historical path', () => {
    expect(
      (TOWN_BODY_TERMS.interrupts as { interruptFilter?: unknown }).interruptFilter,
    ).toBeUndefined();
    expect(featureRegistration('interrupt-filter-v1').enabledByDefault).toBe(false);
    expect(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['interrupt-filter-v1'])).toEqual(
      OPEN_SOCIETY_TOOLS,
    );
  });
});
