/**
 * Track G directive inertia at the runtime checkpoint (integration wiring, W2a batch 3).
 *
 * A compiled in-scope directive becomes an ordinary body intent at the next checkpoint the worker
 * already had; nothing wakes the worker, no turn starts, and the out-of-scope shape (`DirectiveReturned`)
 * never becomes work. Script evidence over a real journal; no model and no live run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { EMPLOYMENT_DIRECTIVE_VERSION } from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import { createTownManifest, TOWN_V2_BODY } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest } from './journal';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function root(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function seedDirective(
  runtime: OpenSocietyRuntime,
  input: {
    readonly directiveId: string;
    readonly managerId: string;
    readonly workerId: string;
    readonly occupation: string;
    readonly placeId: string;
    readonly at: number;
    readonly withinScope: boolean;
  },
) {
  const at = runtime.state.world.clock.now;
  const event = createEventEnvelope({
    id: `directive-${input.directiveId}`,
    simulationId: runtime.manifest.simulationId,
    type: input.withinScope ? 'DirectiveIssued' : 'DirectiveReturned',
    occurredAt: at,
    sequence: runtime.state.worldSequence + 1,
    payload: {
      directiveId: input.directiveId,
      managerId: input.managerId,
      workerId: input.workerId,
      agreementId: `agreement-${input.directiveId}`,
      at,
      withinScope: input.withinScope,
      ...(input.withinScope ? {} : { reason: 'outside-written-scope' }),
      inertia: {
        version: EMPLOYMENT_DIRECTIVE_VERSION,
        directiveId: input.directiveId,
        memorandumId: `directive-inertia-${input.directiveId}`,
        enterpriseId: 'farm-coop',
        workerId: input.workerId,
        managerId: input.managerId,
        occupation: input.occupation,
        placeId: input.placeId,
        from: input.at,
        until: input.at + 3_600_000,
      },
    },
  });
  runtime.journal.commit({
    actorId: input.managerId,
    requestId: `seed-${input.directiveId}`,
    fingerprint: digest(event),
    capability: 'directive-fixture',
    result: { ok: true, revision: runtime.state.revision + 1, simulationTime: at },
    effects: { worldEvents: [event] },
  });
}

describe('directive inertia at the body checkpoint', () => {
  test('an in-scope directive becomes body work with zero wakes and no turn', () => {
    const runtime = new OpenSocietyRuntime(
      root('directive-inertia-'),
      createTownManifest({
        profile: 'county-v2',
        count: 150,
        seed: 'directive-inertia',
        ...TOWN_V2_BODY,
      }),
    );
    try {
      const [residentId, agent] = Object.entries(runtime.state.world.agents).find(
        ([id, entry]) => entry.job != null && runtime.state.residents[id] !== undefined,
      )!;
      const manager = Object.values(runtime.state.world.agents).find(
        (entry) => entry.agentId !== residentId,
      )!;
      const turnsBefore = Object.keys(runtime.state.turns).length;
      const wakeBefore = runtime.state.residents[residentId]!.nextWakeAt;
      seedDirective(runtime, {
        directiveId: 'dir-in-scope',
        managerId: manager.agentId,
        workerId: residentId,
        occupation: agent.job!,
        placeId: agent.locationId!,
        at: runtime.state.world.clock.now,
        withinScope: true,
      });
      runtime.runDueBody();
      const intent = runtime.state.residents[residentId]!.body?.intent;
      expect(intent?.origin).toMatchObject({ kind: 'directive', directiveId: 'dir-in-scope' });
      expect(Object.keys(runtime.state.turns)).toHaveLength(turnsBefore);
      expect(runtime.state.residents[residentId]!.nextWakeAt).toBe(wakeBefore);
      // A second checkpoint does not compile a duplicate while the intent is active.
      const id = intent!.id;
      runtime.runDueBody();
      expect(runtime.state.residents[residentId]!.body?.intent?.id).toBe(id);
    } finally {
      runtime.close();
    }
  });

  test('an out-of-scope directive never becomes work', () => {
    const runtime = new OpenSocietyRuntime(
      root('directive-returned-'),
      createTownManifest({
        profile: 'county-v2',
        count: 150,
        seed: 'directive-returned',
        ...TOWN_V2_BODY,
      }),
    );
    try {
      const [residentId, agent] = Object.entries(runtime.state.world.agents).find(
        ([id, entry]) => entry.job != null && runtime.state.residents[id] !== undefined,
      )!;
      const manager = Object.values(runtime.state.world.agents).find(
        (entry) => entry.agentId !== residentId,
      )!;
      seedDirective(runtime, {
        directiveId: 'dir-out-of-scope',
        managerId: manager.agentId,
        workerId: residentId,
        occupation: agent.job!,
        placeId: agent.locationId!,
        at: runtime.state.world.clock.now,
        withinScope: false,
      });
      runtime.runDueBody();
      expect(runtime.state.residents[residentId]!.body?.intent).toBeUndefined();
    } finally {
      runtime.close();
    }
  });
});
