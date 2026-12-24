import { describe, expect, test } from 'vitest';
import { createCommandEnvelope, createEventEnvelope, replayEvents } from './index';

describe('replayEvents', () => {
  test('replays ordered event envelopes into a deterministic projection', () => {
    const command = createCommandEnvelope({
      id: 'cmd-1',
      simulationId: 'sim-1',
      actorId: 'agent-1',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: 1000 },
      issuedAt: 0,
    });

    const event = createEventEnvelope({
      id: 'evt-1',
      simulationId: command.simulationId,
      commandId: command.id,
      type: 'SimulationTimeAdvanced',
      payload: { now: 1000 },
      occurredAt: 1000,
      sequence: 1,
    });

    const first = replayEvents(
      { now: 0, appliedEventIds: [] as string[] },
      [event],
      (projection, current) => ({
        now: current.payload.now,
        appliedEventIds: [...projection.appliedEventIds, current.id],
      }),
    );
    const second = replayEvents(
      { now: 0, appliedEventIds: [] as string[] },
      [event],
      (projection, current) => ({
        now: current.payload.now,
        appliedEventIds: [...projection.appliedEventIds, current.id],
      }),
    );

    expect(command.idempotencyKey).toBe('cmd-1');
    expect(second).toEqual(first);
    expect(first).toEqual({ now: 1000, appliedEventIds: ['evt-1'] });
  });
});
