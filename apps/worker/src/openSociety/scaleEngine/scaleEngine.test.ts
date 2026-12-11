/**
 * `scale-engine-v2` (RFC W4 §10): the optimised engine commits exactly what the W2a S2 engine
 * commits. The same scripted town-v2 life run, applied by each engine, has the same journal chain
 * head, the same state digest and snapshot bytes, and a genesis replay by either engine reaches the
 * same state. Script evidence (no model).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { planResidentRound, postRoundAdvanceMs } from '../roundSchedule';
import { digest, verifyOpenSocietyJournal } from '../journal';
import type { OpenSocietyManifest } from '../types';
import { SCALE_ENGINE_V2_ALL_ON, scaleEnginePolicyOf } from './policy';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const manifestOf = (count: number): OpenSocietyManifest =>
  createTownManifest({
    profile: 'town-v2',
    count,
    initialization: 'settled',
    ...townV2LifeFeatures(1),
    publicRegistries: true,
    marketStreet: true,
    journalGroupCommit: true,
  });

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The scale bench's scripted residents (observe, message, move, study, sleep), shortened. */
function run(engine: 'w2a-s2' | 'scale-engine-v2', manifest: OpenSocietyManifest, until: number) {
  const root = mkdtempSync(join(tmpdir(), `scale-engine-${engine}-`));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, manifest, { engine });
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const ids = Object.keys(runtime.state.residents).sort();
  const places = Object.keys(manifest.initialWorld.locations);
  const school = places.find(
    (place) => manifest.initialWorld.locations[place]?.kind === 'education',
  );
  let turn = 0;
  while (runtime.state.world.clock.now < until) {
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, ids.length);
    if (plan.kind === 'advance') {
      expect(runtime.advanceTime(plan.deltaMs, id()).ok).toBe(true);
      continue;
    }
    if (plan.kind !== 'round') break;
    runtime.runInCommitGroup(() => {
      for (const actorId of plan.actorIds) runtime.beginTurn(actorId);
      for (const actorId of plan.actorIds) {
        turn++;
        const call = (name: string, args: Record<string, unknown>) =>
          runtime.invoke(actorId, { name, arguments: args, requestId: id() });
        call('world.observe', { view: 'self' });
        if (turn % 3 === 0)
          call('messages.send', {
            recipientId: ids[(ids.indexOf(actorId) + 1) % ids.length],
            content: 'How is the harvest going today?',
          });
        if (turn % 5 === 0)
          call('world.trade', { commodityName: 'Apple', quantity: 1, side: 'buy' });
        const hour = Math.floor((runtime.state.world.clock.now % DAY) / HOUR);
        const here = runtime.state.world.agents[actorId]?.locationId;
        if (hour >= 22 || hour < 6) call('world.sleep', { durationSeconds: 6 * 3600 });
        else if (turn % 2 === 0)
          call('world.move', { targetLocationId: places[turn % places.length] });
        else if (here === school) call('world.study', { durationSeconds: 3600 });
        else if (school !== undefined) call('world.move', { targetLocationId: school });
      }
      for (const actorId of plan.actorIds) runtime.finishTurn(actorId, { summary: 'scripted' });
    });
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) runtime.advanceTime(cadence, id());
  }
  const result = {
    root,
    engine: runtime.journal.engine,
    head: runtime.journal.headHash,
    digest: digest(runtime.state),
    stateSha: sha(runtime.state),
    commits: runtime.journal.commitCount,
  };
  runtime.close();
  return result;
}

describe('scale-engine-v2 is byte-neutral', () => {
  test('policy seam: only an enabled key with terms yields a policy', () => {
    expect(scaleEnginePolicyOf({})).toBeUndefined();
    expect(
      scaleEnginePolicyOf({
        definition: { w4: { brain: { scaleEngine: SCALE_ENGINE_V2_ALL_ON } } },
      }),
    ).toBeUndefined();
    expect(
      scaleEnginePolicyOf({
        enabledW4Features: ['scale-engine-v2'],
        definition: { w4: { brain: { scaleEngine: SCALE_ENGINE_V2_ALL_ON } } },
      }),
    ).toEqual(SCALE_ENGINE_V2_ALL_ON);
  });

  test(
    'E1 on vs off: same chain head, state digest and snapshot bytes; genesis replays agree',
    { timeout: 120_000 },
    () => {
      const manifest = manifestOf(12);
      const off = run('w2a-s2', manifest, 1.25 * DAY);
      const on = run('scale-engine-v2', manifest, 1.25 * DAY);
      expect(off.engine).toBe('w2a-s2');
      expect(on.engine).toBe('scale-engine-v2');
      expect(on.commits).toBe(off.commits);
      expect(on.commits).toBeGreaterThan(500);
      expect(on.head).toBe(off.head);
      expect(on.digest).toBe(off.digest);
      expect(on.stateSha).toBe(off.stateSha);
      // Genesis replay of the E1 journal by the historical engine (verify) and by E1 (reopen).
      expect(verifyOpenSocietyJournal(on.root).stateDigest).toBe(off.digest);
      const reopened = new OpenSocietyRuntime(on.root, undefined, { engine: 'scale-engine-v2' });
      expect(sha(reopened.state)).toBe(off.stateSha);
      reopened.close();
    },
  );
});
