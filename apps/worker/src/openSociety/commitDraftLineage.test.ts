import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { snapshotJson } from './journalStorage';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { planResidentRound, postRoundAdvanceMs } from './roundSchedule';
import {
  applyOpenSocietyCommit,
  applyOpenSocietyEffects,
  CommitLineage,
  initialOpenSocietyState,
} from './state';
import type { OpenSocietyCommit, OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * Differential proof for the commit-scoped draft and the replay lineage (RFC W2a D15(f)).
 *
 * A scripted town-v2 life town (ordered effects, study, rest, movement, messages, turns) writes a
 * real journal. Its commits are then applied three ways and compared as plain JSON, key order
 * included (the bytes a snapshot holds):
 *
 * - the copy-on-write chain: every commit from a state nobody else writes, checking that the state
 *   it started from is left exactly as it was;
 * - the journal's commit lineage: the same chain writing the turns table it owns in place from
 *   one commit to the next once each commit is accepted, as opening and committing do;
 * - for every ordered commit, the per-packet form the draft replaced: each packet applied on its
 *   own (its own draft), then the delivery metadata.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

function scriptedTown() {
  const root = mkdtempSync(join(tmpdir(), 'commit-draft-lineage-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    initialization: 'settled',
    ...townV2LifeFeatures(1),
    publicRegistries: true,
    marketStreet: true,
  });
  const r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  const ids = Object.keys(r.state.residents);
  const locations = Object.keys(manifest.initialWorld.locations);
  const school = locations.find((id) => manifest.initialWorld.locations[id]?.kind === 'education');
  let n = 0;
  // Hours 0..6 produce sleep (`ResidentRestSessionChanged`); hours 6..10 produce school study
  // (`ResidentStudyCommitted`) and plenty of multi-packet ordered commits without taking >15s.
  const end = r.state.world.clock.now + 10 * 3_600_000;
  let advances = 0;
  for (let round = 0; r.state.world.clock.now < end && round < 400; round += 1) {
    const plan = planResidentRound(r.state, r.manifest.policy, ids.length);
    if (plan.kind === 'idle') break;
    if (plan.kind !== 'round') {
      if (plan.kind === 'advance')
        expect(r.advanceTime(plan.deltaMs, `advance-${(advances += 1)}`).ok).toBe(true);
      continue;
    }
    for (const actorId of plan.actorIds) r.beginTurn(actorId);
    for (const actorId of plan.actorIds) {
      const turn = (n += 1);
      const here = r.state.world.agents[actorId]!.locationId;
      let calls = 0;
      const call = (name: string, args: Record<string, unknown>) =>
        r.invoke(actorId, { name, arguments: args, requestId: `t-${turn}-${(calls += 1)}` });
      call('world.observe', { view: 'self' });
      if (turn % 3 === 0)
        call('messages.send', {
          recipientId: ids[(ids.indexOf(actorId) + 1) % ids.length],
          content: `hello ${turn}`,
        });
      const hour = Math.floor(r.state.world.clock.now / 3_600_000) % 24;
      if (hour >= 22 || hour < 6) call('world.sleep', { durationSeconds: 6 * 3600 });
      else if (school !== undefined && here === school)
        call('world.study', { durationSeconds: 3600 });
      else if (school !== undefined) call('world.move', { targetLocationId: school });
    }
    for (const actorId of plan.actorIds) r.finishTurn(actorId, { summary: 'scripted' });
    const cadence = postRoundAdvanceMs(r.manifest.policy);
    if (cadence !== undefined)
      expect(r.advanceTime(cadence, `advance-${(advances += 1)}`).ok).toBe(true);
  }
  const commits: OpenSocietyCommit[] = [];
  for (let sequence = 1; sequence <= r.journal.commitCount; sequence += 1)
    commits.push(r.journal.commitAt(sequence));
  return { r, manifest, commits };
}

/** The ordered path before the commit-scoped draft: one draft per packet, then the metadata. */
function perPacket(state: OpenSocietyState, effects: OpenSocietyEffects): OpenSocietyState {
  if (effects.worldSequenceThrough !== undefined) {
    const { worldSequenceThrough, ...recorded } = effects;
    return { ...perPacket(state, recorded), worldSequence: worldSequenceThrough };
  }
  if (effects.effectOrder === undefined) return applyOpenSocietyEffects(state, effects);
  let working = state;
  for (const ref of effects.effectOrder.entries)
    working = applyOpenSocietyEffects(working, {
      [ref.family]: [effects[ref.family]![ref.index]!],
    });
  return applyOpenSocietyEffects(working, {
    ...(effects.cityChannels === undefined ? {} : { cityChannels: effects.cityChannels }),
    ...(effects.householdEvents ? { householdEvents: effects.householdEvents } : {}),
    ...(effects.experiences ? { experiences: effects.experiences } : {}),
    ...(effects.residents ? { residents: effects.residents } : {}),
    ...(effects.reminders ? { reminders: effects.reminders } : {}),
    ...(effects.turns ? { turns: effects.turns } : {}),
  });
}

const executesPrograms = (commit: OpenSocietyCommit) =>
  (commit.coordinationEvents ?? []).some(
    (event) => event.type === 'ProgramRunRecorded' && event.run.execution !== undefined,
  );

test(
  'the commit draft, the replay lineage and per-packet drafts build the same bytes',
  { timeout: 60_000 },
  () => {
    const { r, commits } = scriptedTown();
    // The town as the journal holds it (canonical field order), the form every replay starts from.
    const manifest = r.manifest;
    const live = snapshotJson(r.state);
    const ordered = commits.filter((c) => (c.effectOrder?.entries.length ?? 0) > 1);
    expect(ordered.length).toBeGreaterThan(5);
    const types = new Set(commits.flatMap((c) => (c.worldEvents ?? []).map((e) => e.type)));
    expect(types).toContain('ResidentStudyCommitted');
    expect(types).toContain('ResidentRestSessionChanged');

    let copied = initialOpenSocietyState(manifest);
    let replayed = initialOpenSocietyState(manifest);
    let previousTurns = structuredClone(replayed.turns);
    const lineage = new CommitLineage();
    let comparedPackets = 0;
    for (const commit of commits) {
      const before = snapshotJson(copied);
      const next = applyOpenSocietyCommit(copied, commit);
      // A commit never writes the state it started from, whatever its draft shares across packets.
      expect(snapshotJson(copied)).toBe(before);
      if (commit.effectOrder !== undefined && !executesPrograms(commit)) {
        const { sequence, ...effects } = commit;
        void sequence;
        expect(snapshotJson(perPacket(copied, effects))).toBe(
          snapshotJson(applyOpenSocietyEffects(copied, effects)),
        );
        comparedPackets += 1;
      }
      copied = next;
      const previous = replayed;
      replayed = applyOpenSocietyCommit(replayed, commit, { lineage });
      // Until the lineage accepts the commit, the state it started from is untouched.
      expect(previous.turns).toEqual(previousTurns);
      lineage.accept();
      previousTurns = structuredClone(replayed.turns);
      expect(replayed.revision).toBe(copied.revision);
    }
    expect(comparedPackets).toBeGreaterThan(5);
    expect(snapshotJson(copied)).toBe(live);
    expect(snapshotJson(replayed)).toBe(live);
    // Opening the journal replays with its own lineage and verifies from genesis with another.
    const verified = r.journal.verifyFromGenesis();
    expect(verified.commits).toBe(commits.length);
  },
);

test(
  'a commit the lineage discards leaves the turns table exactly as it was',
  { timeout: 60_000 },
  () => {
    const { r, commits } = scriptedTown();
    const lineage = new CommitLineage();
    let state = initialOpenSocietyState(r.manifest);
    // Two accepted commits that change turns: the second writes the table the first one made.
    const changing = commits.filter((c) => (c.turns?.length ?? 0) > 0);
    let applied = 0;
    for (const commit of commits) {
      state = applyOpenSocietyCommit(state, commit, { lineage });
      lineage.accept();
      if (commit === changing[3]) break;
      applied += 1;
    }
    expect(applied).toBeGreaterThan(3);
    const next = commits[state.revision]!;
    expect(next.turns?.length ?? 0).toBeGreaterThan(0);
    const before = JSON.stringify(state);
    const candidate = applyOpenSocietyCommit(state, next, { lineage });
    // Applied but not accepted: the shared table still holds the previous commit's turns.
    expect(candidate.turns).toBe(state.turns);
    expect(JSON.stringify(state)).toBe(before);
    expect(() => applyOpenSocietyCommit(state, next, { lineage })).toThrow(
      'commit-lineage-unsettled',
    );
    lineage.discard();
    expect(JSON.stringify(state)).toBe(before);
    // After a discard the same commit applies again, now accepted, to the copy-on-write result.
    const accepted = applyOpenSocietyCommit(state, next, { lineage });
    lineage.accept();
    expect(snapshotJson(accepted)).toBe(
      snapshotJson(applyOpenSocietyCommit(JSON.parse(before) as OpenSocietyState, next)),
    );
  },
);
