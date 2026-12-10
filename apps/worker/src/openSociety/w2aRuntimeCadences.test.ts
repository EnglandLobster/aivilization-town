/**
 * Runtime cadences wired in the W2a batch-3 integration: Track P retirement -> Track V pension,
 * and Track H's remind-only low-cash scan at a time advance. Script evidence on a real county-v2
 * journal; no model and no live run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { countyTownV2Opening } from '@aivilization/content/countyTown2024V2';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { lowCashReminderProjectionOf } from '@aivilization/world';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest, forEachCommittedRecord } from './journal';

const DAY = 86_400_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function root(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function committedTypes(dir: string): string[] {
  const types: string[] = [];
  forEachCommittedRecord(dir, (commit) => {
    for (const event of (commit as { worldEvents?: readonly { type: string }[] }).worldEvents ?? [])
      types.push(event.type);
  });
  return types;
}

describe('life-course retirement posts the definition pension', () => {
  test('an elder reaching the definition age retires and the pension is a boundary transfer', () => {
    const dir = root('life-course-pension-');
    const seed = 'pension-integration';
    const manifest = createTownManifest({ profile: 'county-v2', count: 150, seed });
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      const opening = countyTownV2Opening(150, seed);
      const elder = opening.residents.find((resident) => resident.ageDays >= 60 * 365)!;
      expect(elder).toBeDefined();
      const moneyBefore = runtime.state.world.moneySupply;
      const balanceBefore = runtime.state.world.agents[elder.id]!.balance;
      const result = runtime.advanceTime(DAY, 'advance-one-day');
      expect(result.ok).toBe(true);
      // Retirement is Track P's fact; the pension is Track V's TransferSchedulePosted.
      expect(runtime.state.lifeCourse?.retirements[elder.id]).toBeDefined();
      const types = committedTypes(dir);
      expect(types).toContain('ResidentRetired');
      expect(types).toContain('TransferSchedulePosted');
      // The boundary pension rises circulating money by its amount and credits the retiree.
      expect(runtime.state.world.moneySupply).toBeGreaterThan(moneyBefore);
      expect(runtime.state.world.agents[elder.id]!.balance).toBeGreaterThan(balanceBefore);
    } finally {
      runtime.close();
    }
  });
});

describe('low-cash reminders at a time advance', () => {
  test('a firm below the county threshold gets one owner-only reminder and is never closed', () => {
    const dir = root('low-cash-remind-');
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-v2', count: 150, seed: 'low-cash-integration' }),
    );
    try {
      const [enterpriseId, enterprise] = Object.entries(runtime.state.world.enterprises)[0]!;
      const ownerId = enterprise.ownerAgentId;
      const drain = enterprise.balance - 100;
      const at = runtime.state.world.clock.now;
      const event = createEventEnvelope({
        id: 'drain-enterprise',
        simulationId: runtime.manifest.simulationId,
        type: 'EnterpriseDividendPaid',
        occurredAt: at,
        sequence: runtime.state.worldSequence + 1,
        payload: {
          enterpriseId,
          totalAmount: drain,
          payments: [{ agentId: asAgentId(ownerId), amount: drain }],
          previousBalance: enterprise.balance,
          nextBalance: enterprise.balance - drain,
          previousRetainedEarnings: 0,
          nextRetainedEarnings: 0,
          paidAt: at,
          policyVersion: 'enterprise-dividend-v1',
        },
      });
      runtime.journal.commit({
        actorId: 'operator',
        requestId: 'drain-enterprise',
        fingerprint: digest(event),
        capability: 'low-cash-fixture',
        result: { ok: true, revision: runtime.state.revision + 1, simulationTime: at },
        effects: { worldEvents: [event] },
      });
      expect(runtime.state.world.enterprises[enterpriseId]!.balance).toBeLessThan(5_000);
      const result = runtime.advanceTime(DAY, 'advance-low-cash');
      expect(result.ok).toBe(true);
      const reminders = lowCashReminderProjectionOf(runtime.state.world);
      expect(reminders?.lastRemindedAt[enterpriseId]).toBe(runtime.state.world.clock.now);
      expect(runtime.state.world.enterprises[enterpriseId]!.status).not.toBe('bankrupt');
      expect(runtime.state.world.enterprises[enterpriseId]!.status).not.toBe('closed');
      expect(committedTypes(dir)).toContain('LowCashReminded');
    } finally {
      runtime.close();
    }
  });
});
