import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  beginProjectionDraft,
  endProjectionDraft,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { createTownManifest } from './runProfile';

/**
 * Differential proof for the commit copy-on-write: events applied one at a time to a fresh copy
 * and applied in one commit draft must be byte-identical in field order as well as value.
 */
function sampleEvents(world: WorldProjection): WorldEvent[] {
  const agents = Object.keys(world.agents).sort();
  const a0 = agents[0]!;
  const a1 = agents[1]!;
  const loc = Object.keys(world.locations).sort()[0]!;
  const ev: WorldEvent[] = [];
  for (let i = 0; i < 60; i += 1) {
    ev.push(
      createEventEnvelope({
        id: `draft-eq-${i}`,
        simulationId: 'draft-eq',
        sequence: i + 1,
        type: 'AgentLocationChanged',
        occurredAt: i * 1000,
        payload: {
          agentId: i % 2 === 0 ? a0 : a1,
          previousLocationId: null,
          nextLocationId: loc,
          reason: 'draft-eq-test',
        },
      }) as WorldEvent,
    );
  }
  return ev;
}

test('draft and per-event application produce the same projection bytes', () => {
  const initialWorld = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'draft-eq',
  }).initialWorld;
  const events = sampleEvents(initialWorld);
  const perEvent = events.reduce<WorldProjection>(
    (projection, event) => applyWorldEvent(projection, event),
    structuredClone(initialWorld),
  );
  const draft = beginProjectionDraft();
  let batched = structuredClone(initialWorld);
  try {
    for (const event of events) batched = applyWorldEvent(batched, event);
  } finally {
    endProjectionDraft(draft);
  }
  expect(JSON.stringify(batched)).toBe(JSON.stringify(perEvent));
});

test('a rejected commit drops its draft and leaves the committed projection untouched', () => {
  const initialWorld = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'draft-eq-reject',
  }).initialWorld;
  const events = sampleEvents(initialWorld).slice(0, 3);
  const before = JSON.stringify(initialWorld);
  const draft = beginProjectionDraft();
  let projection = initialWorld;
  try {
    for (const event of events) projection = applyWorldEvent(projection, event);
    expect(JSON.stringify(projection)).not.toBe(before);
    const forged = JSON.parse(JSON.stringify({ ...events[0], payload: {} })) as WorldEvent;
    expect(() => applyWorldEvent(projection, forged)).toThrow();
  } finally {
    endProjectionDraft(draft);
  }
  expect(JSON.stringify(initialWorld)).toBe(before);
  const afterRejection = events.reduce<WorldProjection>(
    (world, event) => applyWorldEvent(world, event),
    initialWorld,
  );
  expect(JSON.stringify(afterRejection)).not.toBe(before);
});
