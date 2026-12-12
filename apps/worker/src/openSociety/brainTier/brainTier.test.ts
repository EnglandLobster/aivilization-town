/**
 * heterogeneous-brain-v1 (RFC W4 §4 AC1–AC7): the tier function, the operator ledger and the
 * wake rules on a scripted town-v2 life town (no model; script evidence).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { BrainTierTerms } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { planResidentRound, postRoundAdvanceMs } from '../roundSchedule';
import { digest } from '../jsonCommitments';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../types';
import { brainTierPolicyFromTerms, brainTierPolicyOf } from './policy';
import { readBrainLedger } from './ledger';
import { auditBrainLedger } from './recompute';
import {
  brainRoutingId,
  modelForAssignment,
  parseBrainTierRouting,
  uniformBrainTierRouting,
} from './routing';
import { significantEventsOf } from './significance';
import {
  assignBrainTiers,
  brainTierOf,
  brainTierSeats,
  migrantBrainTier,
  tierAKeepers,
  type BrainTierHistory,
} from './tier';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const BRAIN_TERMS: BrainTierTerms = {
  version: 'heterogeneous-brain-v1',
  tierAShareCapBps: 1000,
  significantEventWindowHours: 24,
  tierCQuietDays: 1,
  largeTradeShareBps: 2000,
  healthThreshold: 30,
  organisationSeatEmployees: 3,
  tierBInterruptLatencyMinutes: 60,
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function lifeManifest(count: number, terms?: BrainTierTerms): OpenSocietyManifest {
  const created = createTownManifest({
    profile: 'town-v2',
    count,
    initialization: 'settled',
    ...townV2LifeFeatures(1),
    publicRegistries: true,
    marketStreet: true,
    journalGroupCommit: true,
  });
  return terms === undefined
    ? created
    : { ...created, policy: { ...created.policy, brainTiers: brainTierPolicyFromTerms(terms) } };
}

function openTown(manifest: OpenSocietyManifest) {
  const root = mkdtempSync(join(tmpdir(), 'brain-tier-'));
  roots.push(root);
  return { root, runtime: new OpenSocietyRuntime(root, manifest) };
}

let seededId = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++seededId).padStart(12, '0')}`;

/**
 * The scale bench's scripted residents, shortened: everyone due begins, observes, moves or sleeps
 * and finishes; the first resident keeps a sleep routine (an own inertia). Returns every commit.
 */
function driveTown(
  runtime: OpenSocietyRuntime,
  until: number,
  options: {
    readonly withRoutine?: string;
    readonly onRound?: (runtime: OpenSocietyRuntime) => void;
  } = {},
) {
  const ids = Object.keys(runtime.state.residents).sort();
  const places = Object.keys(runtime.manifest.initialWorld.locations);
  let turn = 0;
  let routineSet = false;
  while (runtime.state.world.clock.now < until) {
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, ids.length);
    if (plan.kind === 'idle') break;
    if (plan.kind === 'advance') {
      const advanced = runtime.advanceTime(plan.deltaMs, nextId());
      if (!advanced.ok) throw new Error(advanced.error);
      continue;
    }
    if (plan.kind !== 'round') break;
    runtime.runInCommitGroup(() => {
      for (const actorId of plan.actorIds) runtime.beginTurn(actorId);
      for (const actorId of plan.actorIds) {
        turn++;
        const call = (name: string, args: Record<string, unknown>) =>
          runtime.invoke(actorId, { name, arguments: args, requestId: nextId() });
        if (options.withRoutine === actorId && !routineSet) {
          const set = call('routines.set', {
            kind: 'sleep',
            triggerAt: '22:00',
            until: '06:00',
            travelMode: 'walk',
          });
          routineSet = set.ok;
        }
        call('world.observe', { view: 'self' });
        const hour = Math.floor((runtime.state.world.clock.now % DAY) / HOUR);
        if (hour >= 22 || hour < 6) call('world.sleep', { durationSeconds: 6 * 3600 });
        else call('world.move', { targetLocationId: places[turn % places.length] });
      }
      for (const actorId of plan.actorIds) runtime.finishTurn(actorId, { summary: 'scripted' });
    });
    options.onRound?.(runtime);
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) runtime.advanceTime(cadence, nextId());
  }
  return runtime;
}

/** The resident's last wake-rule tier in the operator ledger. */
const lastTier = (root: string, residentId: string) =>
  readBrainLedger(root)
    .filter(
      (line) =>
        (line.kind === undefined || line.kind === 'tier') &&
        line.residentId === residentId &&
        line.basis !== 'routing',
    )
    .map((line) => ('to' in line ? line.to : undefined))
    .at(-1);
const commitsOf = (runtime: OpenSocietyRuntime): OpenSocietyCommit[] =>
  runtime.journal.readCommits(1, runtime.journal.commitCount);
/** A commit without its chain fields: what it decided, independent of the manifest hash root. */
const bodyOf = (commit: OpenSocietyCommit) => {
  const { hash, previousHash, ...body } = commit;
  void hash;
  void previousHash;
  return body;
};

describe('policy seam', () => {
  test('a town gets brainTiers only when its manifest enabled the key and the definition has terms', () => {
    expect(brainTierPolicyOf({})).toBeUndefined();
    expect(
      brainTierPolicyOf({ enabledW4Features: ['heterogeneous-brain-v1'], definition: {} }),
    ).toBeUndefined();
    expect(
      brainTierPolicyOf({ definition: { w4: { brain: { brainTiers: BRAIN_TERMS } } } }),
    ).toBeUndefined();
    expect(
      brainTierPolicyOf({
        enabledW4Features: ['heterogeneous-brain-v1'],
        definition: { w4: { brain: { brainTiers: BRAIN_TERMS } } },
      }),
    ).toEqual({
      version: 'heterogeneous-brain-v1',
      tierAShareCapBps: 1000,
      significantEventWindowHours: 24,
      tierCQuietDays: 1,
      tierBInterruptLatencyMs: HOUR,
      largeTradeShareBps: 2000,
      healthThreshold: 30,
      organisationSeatEmployees: 3,
    });
  });

  test('tiers without the interrupt hook are refused at open (interrupt-filter-v1 dependency)', () => {
    const created = createTownManifest({ profile: 'town-v2', count: 2, initialization: 'settled' });
    const manifest = {
      ...created,
      policy: { ...created.policy, brainTiers: brainTierPolicyFromTerms(BRAIN_TERMS) },
    };
    const root = mkdtempSync(join(tmpdir(), 'brain-tier-'));
    roots.push(root);
    expect(() => new OpenSocietyRuntime(root, manifest)).toThrow('invalid-open-agent-policy');
  });
});

describe('the tier function', () => {
  const policy = brainTierPolicyFromTerms(BRAIN_TERMS);
  const base = (): OpenSocietyState => {
    const { runtime } = openTown(lifeManifest(12));
    const state = runtime.state;
    runtime.close();
    return state;
  };
  const history = (entries: [string, number][] = [], townStartAt = 0): BrainTierHistory => ({
    lastSignificantAt: new Map(entries),
    townStartAt,
  });

  test('without a policy every resident is B default (the historical rule)', () => {
    const state = base();
    expect(brainTierOf({ residentId: 'resident-0001', policy: undefined, at: 0, state })).toEqual({
      residentId: 'resident-0001',
      tier: 'B',
      reason: 'default',
      at: 0,
    });
  });

  test('A for an organisational seat and for a significant event inside the window', () => {
    const state = base();
    const seated = {
      ...state,
      world: {
        ...state.world,
        enterprises: {
          ...state.world.enterprises,
          'e-brain-test': {
            enterpriseId: 'e-brain-test',
            status: 'active',
            ownerAgentId: 'resident-0002',
            employeeAgentIds: ['resident-0003', 'resident-0004', 'resident-0005'],
          },
        },
      },
    } as unknown as OpenSocietyState;
    expect(brainTierSeats(seated, policy).organisationSeat.has('resident-0002')).toBe(true);
    expect(
      brainTierOf({
        residentId: 'resident-0002',
        policy,
        at: 0,
        state: seated,
        history: history(),
      }),
    ).toMatchObject({ tier: 'A', reason: 'organisation-seat' });
    // Two employees are below the seat line.
    const small = {
      ...seated,
      world: {
        ...seated.world,
        enterprises: {
          ...seated.world.enterprises,
          'e-brain-test': {
            ...seated.world.enterprises['e-brain-test']!,
            employeeAgentIds: ['resident-0003', 'resident-0004'],
          },
        },
      },
    } as unknown as OpenSocietyState;
    expect(brainTierSeats(small, policy).organisationSeat.has('resident-0002')).toBe(false);
    const h = history([['resident-0006', 10 * HOUR]]);
    expect(
      brainTierOf({ residentId: 'resident-0006', policy, at: 20 * HOUR, state, history: h }),
    ).toMatchObject({ tier: 'A', reason: 'significant-event' });
    expect(
      brainTierOf({ residentId: 'resident-0006', policy, at: 35 * HOUR, state, history: h }),
    ).toMatchObject({ tier: 'B', reason: 'default' });
  });

  test('health below the threshold is A while it lasts and never C', () => {
    const state = base();
    const id = 'resident-0007';
    const sick: OpenSocietyState = {
      ...state,
      world: {
        ...state.world,
        agents: {
          ...state.world.agents,
          [id]: {
            ...state.world.agents[id]!,
            physiology: { ...state.world.agents[id]!.physiology, health: 10 },
          },
        },
      },
    };
    expect(
      brainTierOf({ residentId: id, policy, at: 5 * DAY, state: sick, history: history() }),
    ).toMatchObject({ tier: 'A', reason: 'significant-event' });
  });

  test('C needs an own inertia in force and the quiet days, counted from the town start at the earliest', () => {
    const state = base();
    const id = 'resident-0008';
    const routineKeeper: OpenSocietyState = {
      ...state,
      residents: {
        ...state.residents,
        [id]: {
          ...state.residents[id]!,
          body: { intent: { status: 'active' } } as never,
        },
      },
    };
    expect(
      brainTierOf({
        residentId: id,
        policy,
        at: 12 * HOUR,
        state: routineKeeper,
        history: history(),
      }),
    ).toMatchObject({ tier: 'B' });
    expect(
      brainTierOf({ residentId: id, policy, at: DAY, state: routineKeeper, history: history() }),
    ).toMatchObject({ tier: 'C', reason: 'quiet-routine' });
    expect(
      brainTierOf({
        residentId: id,
        policy,
        at: 2 * DAY,
        state: routineKeeper,
        history: history([[id, 1.5 * DAY]]),
      }),
    ).toMatchObject({ tier: 'A', reason: 'significant-event' });
    // Without the inertia the same quiet resident stays B.
    expect(
      brainTierOf({ residentId: id, policy, at: 9 * DAY, state, history: history() }),
    ).toMatchObject({ tier: 'B' });
  });

  test('the cap keeps office > bank > other seat > event and hashes ties; the overflow is marked', () => {
    const keepers = tierAKeepers(
      [
        { residentId: 'e1', reason: 'significant-event' },
        { residentId: 'o1', reason: 'organisation-seat' },
        { residentId: 'p1', reason: 'public-office' },
        { residentId: 'b1', reason: 'bank-seat' },
      ],
      20,
      policy,
    );
    expect([...keepers]).toEqual(['p1', 'b1']);
    const state = base();
    const lots = history(
      Object.keys(state.residents).map((id) => [id, 0] as [string, number]),
      0,
    );
    const assigned = assignBrainTiers({ state, policy, at: HOUR, history: lots });
    const a = [...assigned.values()].filter((x) => x.tier === 'A');
    expect(a).toHaveLength(12);
    expect(a.filter((x) => !x.overflow)).toHaveLength(1);
  });

  test('a migrant light session is always C', () => {
    expect(migrantBrainTier('visitor-1', 7)).toEqual({
      residentId: 'visitor-1',
      tier: 'C',
      reason: 'migrant-light-session',
      at: 7,
    });
  });
});

describe('significant events', () => {
  test('a named message, an ended job and a large trade are found; a small trade is not', () => {
    const { runtime } = openTown(lifeManifest(3));
    const state = runtime.state;
    runtime.close();
    const policy = brainTierPolicyFromTerms(BRAIN_TERMS);
    const cash = state.world.agents['resident-0002']!.balance;
    const event = (type: string, payload: unknown) => ({ type, payload, sequence: 1 }) as never;
    expect(
      significantEventsOf({
        before: state,
        policy,
        effects: {
          informationEvents: [
            { type: 'MessageSent', message: { id: 'm1', recipientId: 'resident-0001' } } as never,
          ],
          worldEvents: [
            event('EnterpriseEmployeeLaidOff', { agentId: 'resident-0003', enterpriseId: 'x' }),
            event('TradeExecuted', { agentId: 'resident-0002', currencyQuantity: cash * 0.5 }),
            event('TradeExecuted', { agentId: 'resident-0003', currencyQuantity: 0.01 }),
            event('TaxArrearsRecorded', { taxpayerId: 'resident-0003', outstanding: 5 }),
          ],
        },
      }),
    ).toEqual([
      { residentId: 'resident-0001', event: 'named-message-offer-or-summons' },
      { residentId: 'resident-0003', event: 'employment-ended' },
      { residentId: 'resident-0002', event: 'large-trade' },
      { residentId: 'resident-0003', event: 'own-tax-arrears' },
    ]);
  });
});

describe('routing (a run setting, AC7)', () => {
  test('parses the tiers file, routes the overflow to B and ids runs apart', () => {
    const routing = parseBrainTierRouting({
      version: 'brain-ledger-v2',
      models: { A: 'big', B: 'mid', C: 'small' },
    });
    expect(modelForAssignment(routing, { tier: 'A' })).toBe('big');
    expect(modelForAssignment(routing, { tier: 'A', overflow: true })).toBe('mid');
    expect(modelForAssignment(routing, { tier: 'C' })).toBe('small');
    const uniform = uniformBrainTierRouting('mid');
    expect(modelForAssignment(uniform, { tier: 'C' })).toBe('mid');
    expect(brainRoutingId(routing)).not.toBe(brainRoutingId(uniform));
    expect(() => parseBrainTierRouting({ version: 'brain-ledger-v2', models: { A: 'x' } })).toThrow(
      'invalid-brain-tiers:model:B',
    );
    expect(() =>
      parseBrainTierRouting({
        version: 'brain-ledger-v2',
        models: { A: 'a', B: 'b', C: 'c', D: 'd' },
      }),
    ).toThrow('invalid-brain-tiers:tier:D');
  });
});

describe('the runtime (scripted town-v2 life)', () => {
  test('AC6 zero drift: tiers on with nobody on C commit exactly what the tier-off town commits', () => {
    seededId = 0;
    const off = driveTown(openTown(lifeManifest(4)).runtime, 14 * HOUR);
    seededId = 0;
    const on = driveTown(
      openTown(lifeManifest(4, { ...BRAIN_TERMS, tierCQuietDays: 365 })).runtime,
      14 * HOUR,
    );
    const offCommits = commitsOf(off).map(bodyOf);
    const onCommits = commitsOf(on).map(bodyOf);
    expect(onCommits.length).toBe(offCommits.length);
    expect(digest(onCommits)).toBe(digest(offCommits));
    expect(digest(on.state)).toBe(digest(off.state));
    off.close();
    on.close();
  }, 60_000);

  test('a quiet routine keeper drops to C, waits for the daily check, and a named message promotes them (AC5); the ledger recomputes with 0 disagreements (AC6)', () => {
    seededId = 1000;
    const { root, runtime } = openTown(lifeManifest(4, BRAIN_TERMS));
    const keeper = 'resident-0001';
    const latency = HOUR;
    const promotions: { at: number; wakeAt: number }[] = [];
    driveTown(runtime, 1.4 * DAY, { withRoutine: keeper });
    const lines = readBrainLedger(root);
    const tiers = lines.filter((line) => line.kind === 'tier' && line.residentId === keeper);
    expect(tiers.map((line) => ('to' in line ? line.to : undefined))).toContain('C');
    // The keeper's own wake now sits at the daily check unless something brought it forward.
    const resident = runtime.state.residents[keeper]!;
    const now = runtime.state.world.clock.now;
    expect(lastTier(root, keeper)).toBe('C');
    if (resident.wakeReason !== 'turn-active') {
      // Another resident writes to the keeper: the next wake is within tier B's latency.
      const sender = 'resident-0002';
      runtime.runInCommitGroup(() => {
        runtime.beginTurn(sender);
        const sent = runtime.invoke(sender, {
          name: 'messages.send',
          arguments: { recipientId: keeper, content: 'Are you there?' },
          requestId: nextId(),
        });
        expect(sent.ok).toBe(true);
        runtime.finishTurn(sender, { summary: 'scripted' });
      });
      const after = runtime.state.residents[keeper]!;
      expect(after.nextWakeAt).toBeLessThanOrEqual(now + latency);
      promotions.push({ at: now, wakeAt: after.nextWakeAt });
    }
    // A resident never sees a tier (AC2): the context names no tier, ledger or routing.
    const context = JSON.stringify(runtime.context(keeper));
    for (const word of ['brain', 'tier-c', 'quiet-routine', 'brain-ledger'])
      expect(context).not.toContain(word);
    runtime.close();
    const audit = auditBrainLedger({ rootDir: root, manifest: runtime.manifest });
    expect(audit.significantMismatches).toBe(0);
    expect(audit.tierMismatches).toBe(0);
    expect(audit.tierLinesChecked).toBeGreaterThan(0);
    // Reopening reads the ledger back without a rebuild and keeps the history.
    const reopened = new OpenSocietyRuntime(root);
    expect(reopened.brainTierAssignment(keeper)?.residentId).toBe(keeper);
    reopened.close();
  }, 90_000);

  test('AC5 property: random named messages to tier-C residents never leave a wake beyond the B latency', () => {
    seededId = 5000;
    const { root, runtime } = openTown(lifeManifest(5, BRAIN_TERMS));
    let rng = 0x2545f491;
    const random = () => {
      rng = (rng * 1_103_515_245 + 12_345) >>> 0;
      return rng / 2 ** 32;
    };
    const ids = Object.keys(runtime.state.residents).sort();
    let checked = 0;
    driveTown(runtime, 1.6 * DAY, {
      withRoutine: ids[0]!,
      onRound: (r) => {
        if (r.state.world.clock.now < 1.05 * DAY || random() > 0.3) return;
        const sender = ids[1 + Math.floor(random() * (ids.length - 1))]!;
        const recipient = ids[0]!;
        const before = r.state.residents[recipient]!;
        if (
          before.wakeReason === 'turn-active' ||
          r.state.residents[sender]!.wakeReason === 'turn-active' ||
          lastTier(root, recipient) !== 'C'
        )
          return;
        const now = r.state.world.clock.now;
        r.runInCommitGroup(() => {
          r.beginTurn(sender);
          r.invoke(sender, {
            name: 'messages.send',
            arguments: { recipientId: recipient, content: 'hello' },
            requestId: nextId(),
          });
          r.finishTurn(sender, { summary: 'scripted' });
        });
        const after = r.state.residents[recipient]!;
        if (after.wakeReason !== 'turn-active') {
          expect(after.nextWakeAt).toBeLessThanOrEqual(now + HOUR);
          checked++;
        }
      },
    });
    expect(checked).toBeGreaterThan(0);
    expect(readBrainLedger(root).map((line) => line.kind ?? 'tier')).toContain('significant');
    runtime.close();
  }, 90_000);

  test('a message held by the sleep filter is promoted: the C keeper wakes within the B latency, recorded as a promotion', () => {
    seededId = 9000;
    const { root, runtime } = openTown(lifeManifest(4, BRAIN_TERMS));
    const keeper = 'resident-0001';
    driveTown(runtime, DAY + 23 * HOUR, { withRoutine: keeper });
    expect(lastTier(root, keeper)).toBe('C');
    const sender = 'resident-0002';
    const now = runtime.state.world.clock.now;
    const before = runtime.state.residents[keeper]!;
    expect(before.wakeReason).not.toBe('turn-active');
    runtime.runInCommitGroup(() => {
      runtime.beginTurn(sender);
      runtime.invoke(sender, {
        name: 'messages.send',
        arguments: { recipientId: keeper, content: 'Sorry to write so late.' },
        requestId: nextId(),
      });
      runtime.finishTurn(sender, { summary: 'scripted' });
    });
    const after = runtime.state.residents[keeper]!;
    expect(after.nextWakeAt).toBeLessThanOrEqual(now + HOUR);
    const promotions = readBrainLedger(root).filter((line) => line.kind === 'promotion');
    expect(before.nextWakeAt).toBeGreaterThan(now + HOUR);
    {
      expect(promotions.map((line) => line.residentId)).toContain(keeper);
      expect(after.wakeReason).toBe('interrupt:event:named-message-offer-or-summons');
      // AC2: the wake the resident sees names the event, never a tier or the brain mechanism.
      expect(JSON.stringify(runtime.context(keeper))).not.toMatch(
        /brain|quiet-routine|tier-[abc]\b/i,
      );
      const wakes = runtime.journal
        .readCommits(1, runtime.journal.commitCount)
        .filter((commit) => commit.capability === 'system.event-wake');
      expect(wakes.length).toBeGreaterThan(0);
      // AC4: a promotion only moves a wake. It carries resident wake records and nothing else: no
      // world event, no tool effect, no action taken for anyone.
      for (const commit of wakes) {
        expect(commit.worldEvents ?? []).toEqual([]);
        expect(
          (commit.residents ?? []).every(
            (resident) =>
              resident.wakeReason.startsWith('interrupt:event:') &&
              JSON.stringify({ ...resident, nextWakeAt: 0, wakeReason: '' }) ===
                JSON.stringify({ ...before, ...resident, nextWakeAt: 0, wakeReason: '' }),
          ),
        ).toBe(true);
      }
    }
    runtime.close();
    const audit = auditBrainLedger({ rootDir: root, manifest: runtime.manifest });
    expect([audit.significantMismatches, audit.tierMismatches]).toEqual([0, 0]);
  }, 90_000);
});
