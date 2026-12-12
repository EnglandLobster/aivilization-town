/**
 * `scale-engine-v2` (RFC W4 §10) and `scale-engine-v3` (RFC W5 §7.1): the optimised engines commit
 * exactly what the W2a S2 engine commits. The same scripted town-v2 life run, applied by each
 * engine (and by v3 with each of its four switches turned off in turn), has the same journal chain
 * head, the same state digest and snapshot bytes, and a genesis replay reaches the same state.
 * Script evidence (no model).
 */
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { planResidentRound, postRoundAdvanceMs } from '../roundSchedule';
import { digest, verifyOpenSocietyJournal } from '../journal';
import type { OpenSocietyManifest } from '../types';
import {
  SCALE_ENGINE_V2_ALL_ON,
  SCALE_ENGINE_V3_ALL_ON,
  scaleEnginePolicyOf,
  scaleEngineV3SwitchesOf,
  type ScaleEngineChoice,
  type ScaleEngineV3Switches,
} from './policy';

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
/** Whether any object reachable from `value` is a Proxy (an E3 overlay must never be committed). */
function holdsProxy(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== 'object' || seen.has(value)) return false;
  if (types.isProxy(value)) return true;
  seen.add(value);
  return Object.values(value).some((child) => holdsProxy(child, seen));
}

function run(
  engine: ScaleEngineChoice,
  manifest: OpenSocietyManifest,
  until: number,
  engineSwitches?: Partial<ScaleEngineV3Switches>,
) {
  const root = mkdtempSync(join(tmpdir(), `scale-engine-${engine}-`));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, manifest, {
    engine,
    ...(engineSwitches === undefined ? {} : { engineSwitches }),
  });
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
    proxies: holdsProxy(runtime.state),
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

  // One town and one reference run for every comparison below.
  const manifest = manifestOf(8);
  let reference: ReturnType<typeof run> | undefined;
  const off = () => (reference ??= run('w2a-s2', manifest, 1.25 * DAY));

  test(
    'E1 on vs off: same chain head, state digest and snapshot bytes; genesis replays agree',
    { timeout: 120_000 },
    () => {
      const off = (reference ??= run('w2a-s2', manifest, 1.25 * DAY));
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

  test('v3 policy seam: the founding policy or the operator turns v3 on, never a v2 town', () => {
    expect(scaleEngineV3SwitchesOf({}, undefined)).toBeUndefined();
    expect(scaleEngineV3SwitchesOf({}, 'scale-engine-v2')).toBeUndefined();
    expect(
      scaleEngineV3SwitchesOf({ scaleEngine: { version: 'scale-engine-v3' } }, undefined),
    ).toEqual(SCALE_ENGINE_V3_ALL_ON);
    // The operator's A/B choice wins for this process; it is never persisted.
    expect(
      scaleEngineV3SwitchesOf({ scaleEngine: { version: 'scale-engine-v3' } }, 'w2a-s2'),
    ).toBeUndefined();
    expect(scaleEngineV3SwitchesOf({}, 'scale-engine-v3', { dueIndexes: false })).toEqual({
      ...SCALE_ENGINE_V3_ALL_ON,
      dueIndexes: false,
    });
  });

  test(
    'v3 (E3–E6 all on): same bytes as the historical engine, no overlay committed, replays agree',
    { timeout: 120_000 },
    () => {
      const v3 = run('scale-engine-v3', manifest, 1.25 * DAY);
      expect(v3.engine).toBe('scale-engine-v3');
      expect(v3.proxies).toBe(false);
      expect([v3.commits, v3.head, v3.digest, v3.stateSha]).toEqual([
        off().commits,
        off().head,
        off().digest,
        off().stateSha,
      ]);
      // A v3 town reopened from its journal by v3 replays to the same bytes.
      const reopened = new OpenSocietyRuntime(v3.root, undefined, { engine: 'scale-engine-v3' });
      expect(sha(reopened.state)).toBe(off().stateSha);
      reopened.close();
    },
  );

  test.each(Object.keys(SCALE_ENGINE_V3_ALL_ON) as (keyof ScaleEngineV3Switches)[])(
    'v3 with %s off: the same bytes again',
    { timeout: 120_000 },
    (name) => {
      const v3 = run('scale-engine-v3', manifest, 1.25 * DAY, { [name]: false });
      expect(v3.proxies).toBe(false);
      expect([v3.commits, v3.head, v3.stateSha]).toEqual([
        off().commits,
        off().head,
        off().stateSha,
      ]);
    },
  );
});
