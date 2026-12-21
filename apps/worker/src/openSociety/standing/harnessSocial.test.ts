import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { createOpenSocietyManifest, serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { TOWN_BODY_TERMS } from '../townBodyTerms';
import { TOWN_REPLY_WAKE } from '../townLifeTerms';
import { decideReplyWake, emptyReplyWakeLedger } from '../interrupts/replyWake';
import { socialWakeReport } from '../interrupts/socialWakeReport';
import { brainCostPanelOfLines } from '../observation/live/w4Layer';
import { SMALL_COUNTY_TEST_DEFINITION } from '../testFixtures/smallTownDefinition';

/**
 * resident-harness-v2, modules 3 and 4 (evidence grade: scripted). Person cards: the resident's own
 * page about someone reaches them when that person matters, never anyone else. Reply wakes: an
 * awake listener spoken to gets a short wake to answer after the words take their time; real costs
 * (pair window, crowd, hourly fuse, daily allowance) hold the rest for the next ordinary wake.
 * Baseline it answers (W3 150-resident soak): speech 0.8% of 4,485 calls, 3 of 358 notebook pages
 * about a named person.
 */
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function town(
  count = 3,
  replyWake = true,
  wakeStepGuardrail?: number,
  placeByIndex?: readonly string[],
) {
  const root = mkdtempSync(join(tmpdir(), 'harness-social-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count,
    seed: 'harness-social',
    simulationId: 'harness-social',
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    interrupts: replyWake
      ? { ...TOWN_BODY_TERMS.interrupts, replyWake: TOWN_REPLY_WAKE }
      : TOWN_BODY_TERMS.interrupts,
    publicRegistries: true,
    marketStreet: true,
    nearby: true,
    residentMemory: true,
    ...(wakeStepGuardrail === undefined ? {} : { wakeStepGuardrail }),
  });
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent], index) => [
        id,
        {
          ...agent,
          locationId: asLocationId(placeByIndex?.[index] ?? 'workshop'),
          job: null,
          physiology: { energy: 90, satiety: 90, health: 90 },
        },
      ]),
    ),
  };
  const runtime = new OpenSocietyRuntime(root, {
    ...base,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
  });
  runtimes.push(runtime);
  const ids = base.residents.map((resident) => resident.id);
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) =>
    runtime.invoke(actor, { name, arguments: args, requestId: `social-${++ordinal}` });
  const turn = <T>(actor: string, work: () => T): T => {
    runtime.beginTurn(actor);
    const out = work();
    runtime.finishTurn(actor, { summary: '' });
    return out;
  };
  return { runtime, ids, call, turn };
}

describe('person cards', () => {
  test('my page about someone reaches me when they write to me or are here; never them', () => {
    const t = town(3, true, undefined, ['county-home-1', 'county-transport', 'county-home-1']);
    const [a, b] = t.ids as [string, string];
    t.turn(a, () => {
      const written = t.call(a, 'cognition.update', {
        key: `person-${b}`,
        kind: 'note',
        statement: '王二：上次赊了我 5 元，说周三还。',
        evidenceIds: [],
        people: [b],
      });
      expect(written.ok, written.error).toBe(true);
    });
    t.turn(b, () => {
      const sent = t.call(b, 'messages.send', { recipientId: a, content: '周三还钱' });
      expect(sent.ok, sent.error).toBe(true);
      const moved = t.call(b, 'world.move', { targetLocationId: 'county-home-1' });
      expect(moved.ok, moved.error).toBe(true);
    });
    t.runtime.advanceTime(300_000, 'b-arrives');
    t.runtime.beginTurn(a);
    const cards = t.runtime.context(a).personCards;
    expect(cards[0]).toMatchObject({
      id: b,
      page: { key: `person-${b}`, text: '王二：上次赊了我 5 元，说周三还。', truncated: false },
    });
    expect(cards[0]!.why).toEqual(expect.arrayContaining(['unread-message', 'here']));
    expect(cards[0]!.facts[0]!.fact).toContain('周三还钱');
    // nearby.look and messages.read carry my own page about the people they name.
    const look = t.call(a, 'nearby.look').data as { yourPages?: { personId: string }[] };
    expect(look.yourPages).toEqual([expect.objectContaining({ personId: b })]);
    t.runtime.finishTurn(a, { summary: '' });
    // Privacy: b's own context and look never contain a's page.
    t.runtime.beginTurn(b);
    expect(JSON.stringify(t.runtime.context(b))).not.toContain('赊了我');
    expect(JSON.stringify(t.call(b, 'nearby.look').data)).not.toContain('赊了我');
    expect(JSON.stringify(t.call(b, 'cognition.list', { key: `person-${b}` }))).not.toContain(
      '赊了我',
    );
    t.runtime.finishTurn(b, { summary: '' });
  });
});

describe('reply wake', () => {
  test('an awake listener gets a 3-step wake after the words take their time; silence is legal', () => {
    const t = town();
    const [a, b] = t.ids as [string, string];
    t.turn(b, () => undefined); // b now has a wake of their own, later than the reply.
    const at = t.runtime.state.world.clock.now;
    const receipt = t.turn(a, () =>
      t.call(a, 'nearby.speak', { recipientIds: [b], content: '你好，借个火？' }),
    ).data as { listeners: { id: string; hears: string; canAnswerFrom?: number }[] };
    expect(receipt.listeners).toHaveLength(1);
    expect(receipt.listeners[0]).toMatchObject({ id: b, hears: 'now' });
    expect(typeof receipt.listeners[0]!.canAnswerFrom).toBe('number');
    const listener = t.runtime.state.residents[b]!;
    // The words take a minute; the wake grid (5 min) rounds it up: the clock moves.
    expect(listener.nextWakeAt).toBe(receipt.listeners[0]!.canAnswerFrom);
    expect(listener.nextWakeAt).toBeGreaterThan(at);
    expect(listener.wakeReason).toMatch(new RegExp(`^interrupt:in-person:speaker:${a}:spk-`, 'u'));
    expect(t.runtime.advanceTime(listener.nextWakeAt - at, 'to-reply').ok).toBe(true);
    const turn = t.runtime.beginTurn(b);
    expect(turn.replyWake).toEqual({ speakerId: a, maxSteps: 3 });
    const context = t.runtime.context(b);
    expect(context.replyWake).toEqual({ speakerId: a, maxSteps: 3 });
    // Every wake class uses the one guardrail (default 40), not the reply policy's old 3-step
    // reservation.
    expect(context.budget.maxCallsPerTurn).toBe(40);
    for (let i = 0; i < 40; i++) expect(t.call(b, 'nearby.look').ok).toBe(true);
    expect(t.call(b, 'nearby.look').error).toBe('turn-budget-exhausted');
    // Ending without a word is legal; the calls come out of the day's allowance.
    t.runtime.finishTurn(b, { summary: '' });
    expect(t.runtime.state.residents[b]!.attention?.replyWake?.steps).toBe(40);
  });

  test('the wake guardrail comes from the town policy and can be set at founding or run', () => {
    const t = town(2, false, 7);
    const [a] = t.ids as [string, string];
    const turn = t.runtime.beginTurn(a);
    expect(t.runtime.context(a).budget.maxCallsPerTurn).toBe(7);
    for (let i = 0; i < 7; i++) expect(t.call(a, 'nearby.look').ok).toBe(true);
    expect(t.call(a, 'nearby.look').error).toBe('turn-budget-exhausted');
    t.runtime.finishTurn(a, { summary: '' });
    expect(t.runtime.state.turns[turn.id]?.status).toBe('budget-exhausted');
  });

  test('a loop-stopped wake leaves a truthful line in the next wake brief', () => {
    const t = town(2, false);
    const [a] = t.ids as [string, string];
    t.runtime.beginTurn(a);
    t.runtime.finishTurn(a, {
      summary: '停了。',
      loopStopped: { tool: 'nearby.look', attempts: 3, error: 'unknown-place' },
    });
    t.runtime.beginTurn(a);
    const context = t.runtime.context(a) as { previousWakeNote?: string };
    expect(context.previousWakeNote).toContain('连续 3 次');
    expect(context.previousWakeNote).toContain('nearby.look');
    expect(context.previousWakeNote).toContain('loop-stopped');
    expect(context.previousWakeNote).toContain('unknown-place');
    t.runtime.finishTurn(a, { summary: '' });
  });

  test('a long back-and-forth, a crowd and a spent allowance wait for the next ordinary wake', () => {
    const t = town(5);
    const [a, b, c, d, e] = t.ids as [string, string, string, string, string];
    // Speech to three people wakes none of them; each is told "later".
    void e;
    t.turn(b, () => undefined);
    const crowd = t.turn(a, () =>
      t.call(a, 'nearby.speak', { recipientIds: [b, c, d], content: '大家好' }),
    ).data as { listeners: { hears: string }[]; note: string };
    expect(crowd.listeners.every((listener) => listener.hears === 'next-wake')).toBe(true);
    expect(crowd.note).toContain('对方现在没空，稍后会听到');
    expect(t.runtime.state.residents[b]!.wakeReason.startsWith('interrupt:in-person')).toBe(false);
    // The pure rule: a fifth line from one speaker within the hour, the fuse and the allowance.
    const base = {
      policy: TOWN_REPLY_WAKE,
      speakerId: a,
      listeners: 1,
      chars: 10,
      dayLengthMs: 86_400_000,
      quantumMs: 300_000,
      duty: false,
      exception: false,
    };
    let ledger = emptyReplyWakeLedger();
    const decisions: string[] = [];
    for (let line = 0; line < 5; line++) {
      const out = decideReplyWake({ ...base, ledger, at: 1_000 + line * 60_000 });
      ledger = out.ledger;
      decisions.push(out.decision.action === 'wake' ? 'wake' : out.decision.reason);
    }
    expect(decisions).toEqual(['wake', 'wake', 'wake', 'wake', 'pair-cooldown']);
    expect(ledger.held['pair-cooldown']).toBe(1);
    // A different speaker in the same hour meets the fuse.
    expect(decideReplyWake({ ...base, speakerId: c, ledger, at: 300_000 }).decision).toEqual({
      action: 'hold',
      reason: 'fuse',
    });
    // A spent allowance holds; a role holder's is larger; an exception-list speaker passes.
    const spent = { ...emptyReplyWakeLedger(), steps: 10 };
    expect(decideReplyWake({ ...base, ledger: spent, at: 1_000 }).decision).toEqual({
      action: 'hold',
      reason: 'budget',
    });
    expect(decideReplyWake({ ...base, duty: true, ledger: spent, at: 1_000 }).decision.action).toBe(
      'wake',
    );
    expect(
      decideReplyWake({ ...base, exception: true, ledger: spent, at: 1_000 }).decision.action,
    ).toBe('wake');
  });

  test('held words are delivered at the next ordinary wake; a town without the policy is unchanged', () => {
    const t = town(5);
    const [a, b, c, d] = t.ids as [string, string, string, string];
    t.turn(a, () => t.call(a, 'nearby.speak', { recipientIds: [b, c, d], content: '开会了' }));
    expect(t.runtime.state.residents[b]!.attention?.pending.map((s) => s.type)).toContain(
      'in-person',
    );
    t.runtime.beginTurn(b);
    expect(t.runtime.state.residents[b]!.attention?.pending ?? []).toHaveLength(0);
    t.runtime.finishTurn(b, { summary: '' });
    const plain = town(3, false);
    const [x, y] = plain.ids as [string, string];
    const receipt = plain.turn(x, () =>
      plain.call(x, 'nearby.speak', { recipientIds: [y], content: '你好' }),
    ).data as Record<string, unknown>;
    expect(receipt).not.toHaveProperty('listeners');
    plain.runtime.beginTurn(y);
    expect(plain.runtime.context(y)).not.toHaveProperty('replyWake');
    plain.runtime.finishTurn(y, { summary: '' });
  });
});

test('brain cost: wake reasons, conversation lengths, reply wakes and held lines are reported', () => {
  const t = town();
  const [a, b] = t.ids as [string, string];
  t.turn(b, () => undefined);
  t.turn(a, () => t.call(a, 'nearby.speak', { recipientIds: [b], content: '在吗' }));
  const at = t.runtime.state.world.clock.now;
  expect(t.runtime.advanceTime(t.runtime.state.residents[b]!.nextWakeAt - at, 'reply').ok).toBe(
    true,
  );
  t.turn(b, () => t.call(b, 'nearby.speak', { recipientIds: [a], content: '在' }));
  const report = socialWakeReport(t.runtime.state, t.runtime.turnHistory());
  expect(report.byReason).toEqual(
    expect.arrayContaining([expect.objectContaining({ reason: 'reply-wake', wakes: 1 })]),
  );
  expect(report.conversations).toEqual({ count: 1, linesMedian: 2, linesP99: 2 });
  expect(report.replyWakes).toEqual({ wakes: 1, meanCalls: 1 });
  const panel = brainCostPanelOfLines([
    { kind: 'wake', tier: 'A', reason: 'reply-wake', promptTokens: 900 },
    { kind: 'wake', tier: 'A', reason: 'reply-wake', promptTokens: 1_100 },
    { kind: 'wake', tier: 'B', reason: 'free-activity', promptTokens: 5_000 },
  ]);
  expect(panel.replyWakes).toEqual({ wakes: 2, meanPromptTokens: 1_000 });
  expect(panel.byReason?.[0]).toEqual({ reason: 'reply-wake', wakes: 2, promptTokens: 2_000 });
});
