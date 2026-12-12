import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  beginProjectionDraft,
  endProjectionDraft,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyCommit } from './types';

/**
 * Differential proof for the commit copy-on-write (RFC W1 D15): a real journal's world events,
 * applied one at a time to a fresh copy, and applied in one commit draft, are byte-identical in
 * field order as well as value. The v0 fixture is historical data whose replay digest is pinned
 * elsewhere; this test compares the two projection paths on its event stream.
 */
const fixture = () => {
  const dir = join(__dirname, 'testFixtures', 'v0TownCents');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    initialWorld: WorldProjection;
  };
  const commits = readFileSync(join(dir, 'journal.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as OpenSocietyCommit);
  return { initialWorld: manifest.initialWorld, commits };
};
const worldEvents = (commits: readonly OpenSocietyCommit[]): WorldEvent[] =>
  commits.flatMap((commit) => commit.worldEvents ?? []);

test('draft and per-event application produce the same projection bytes', () => {
  const { initialWorld, commits } = fixture();
  const events = worldEvents(commits);
  expect(events.length).toBeGreaterThan(50);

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

  // Plain JSON, not a sorted digest: key order inside every record must match too.
  expect(JSON.stringify(batched)).toBe(JSON.stringify(perEvent));
});

test('a rejected commit drops its draft and leaves the committed projection untouched', () => {
  const { initialWorld, commits } = fixture();
  const events = worldEvents(commits).slice(0, 3);
  expect(events.length).toBe(3);
  const before = JSON.stringify(initialWorld);

  const draft = beginProjectionDraft();
  let projection = initialWorld;
  try {
    for (const event of events) projection = applyWorldEvent(projection, event);
    expect(JSON.stringify(projection)).not.toBe(before);
    const source = worldEvents(commits).find(
      (event) => event.type === 'AgentLocationChanged' || event.type === 'PhysiologyChanged',
    );
    expect(source).toBeDefined();
    const forged = JSON.parse(JSON.stringify({ ...source, payload: {} })) as WorldEvent;
    expect(() => applyWorldEvent(projection, forged)).toThrow();
  } finally {
    endProjectionDraft(draft);
  }
  expect(JSON.stringify(initialWorld)).toBe(before);
  // A later commit copies from the untouched source rather than from the discarded draft.
  const afterRejection = events.reduce<WorldProjection>(
    (world, event) => applyWorldEvent(world, event),
    initialWorld,
  );
  expect(JSON.stringify(afterRejection)).not.toBe(before);
});
