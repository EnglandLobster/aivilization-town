import { stableJson } from './journal';
import { asLocationId } from '@aivilization/sim-core';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { ACTION_PLAN_HINT, parseActionPlanStep } from './actionPlans';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { parseCapabilityFlags, parseResidentCommand } from './commandGrammar';
import { createSocietyMetrics } from './societyMetrics';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

const V1 = 'resident-action-plans-v1';
function town(actionPlans: boolean | 'resident-action-plans-v2' = true) {
  const root = mkdtempSync(join(tmpdir(), 'action-plans-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createOpenSocietyManifest({
    count: 2,
    continuity: true,
    physicalProduction: true,
    actionPlans,
    initialization: 'newcomers',
  });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          residentialTier: 1,
          physiology: { energy: 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const [a, b] = m.residents.map((x) => x.id) as [string, string];
  let n = 0;
  const turn = (actor: string, calls: [string, Record<string, unknown>][]) => {
    r.beginTurn(actor);
    const results = calls.map(([name, args]) =>
      r.invoke(actor, { name, arguments: args, requestId: `ap${++n}` }),
    );
    r.finishTurn(actor, { summary: 'test' });
    return results;
  };
  // Advance to the next time anything is due, as a scheduler would.
  const advanceToNext = () => {
    const now = r.state.world.clock.now;
    const next = Math.min(
      ...[
        ...Object.values(r.state.residents).map((x) => x.nextWakeAt),
        ...Object.values(r.state.world.activityTimeByAgent).map((x) => x.availableAt),
      ].filter((at) => at > now),
    );
    expect(r.advanceTime(Math.max(1, next - now), `adv${++n}`).ok).toBe(true);
  };
  return { root, r, m, a, b, turn, advanceToNext };
}

test('plans are off unless enabled, and only own actions in town syntax can be queued', () => {
  const off = town(false);
  const [refused] = off.turn(off.a, [
    [
      'schedule.plan',
      { id: 'p', note: 'x', steps: ['town travel go --target-location-id school'] },
    ],
  ]);
  expect(refused?.error).toBe('action-plans-not-enabled');

  expect(parseActionPlanStep('town travel go --target-location-id school', V1)).toMatchObject({
    capability: 'world.move',
    arguments: { targetLocationId: 'school' },
  });
  expect(() => parseActionPlanStep('town offers publish --id o --commodity Bread', V1)).toThrow(
    'plan-step-not-plannable',
  );
  expect(() => parseActionPlanStep('town nothing here', V1)).toThrow('plan-step-unknown-command');
  expect(() => parseActionPlanStep('rm -rf /', V1)).toThrow('plan-step-unparseable');
  expect(() =>
    parseActionPlanStep(
      'town travel go --target-location-id school --expected-revision current',
      V1,
    ),
  ).toThrow('plan-step-invalid');
});

test("a group's own commands accept the id flag spelled the way other commands name it", () => {
  const read = OPEN_SOCIETY_TOOLS.find((tool) => tool.name === 'stocks.read')!;
  expect(parseCapabilityFlags(read, ['--stock-id', 'shed'], { validate: true })).toEqual({
    id: 'shed',
  });
  expect(parseCapabilityFlags(read, ['--id', 'shed'], { validate: true })).toEqual({ id: 'shed' });
  expect(() => parseCapabilityFlags(read, ['--order-id', 'shed'])).toThrow('unknown-flag');
  // A command that already has its own `--stock-id` keeps it.
  const gather = OPEN_SOCIETY_TOOLS.find((tool) => tool.name === 'production.gather')!;
  expect(parseCapabilityFlags(gather, ['--stock-id', 'shed'], { validate: false }).stockId).toBe(
    'shed',
  );
});

test('the context hint is valid schedule.plan syntax whose example steps are plannable', () => {
  const t = town();
  expect(t.r.context(t.a)).toMatchObject({ plan: null, planWith: ACTION_PLAN_HINT });
  const argv = parseResidentCommand(ACTION_PLAN_HINT.split(' — ')[0]!);
  expect(argv.slice(0, 2)).toEqual(['schedule', 'plan']);
  const definition = OPEN_SOCIETY_TOOLS.find((tool) => tool.name === 'schedule.plan')!;
  const args = parseCapabilityFlags(definition, argv.slice(2), { validate: true });
  expect(args.steps).toHaveLength(2);
  expect((args.steps as string[]).map((step) => parseActionPlanStep(step, V1).capability)).toEqual([
    'world.move',
    'world.work',
  ]);
});

test('a queued production chain runs step by step and wakes the resident only when it is done', () => {
  const t = town();
  const step = (command: string) => command.replaceAll('$A', t.a);
  t.turn(t.a, [
    ['stocks.create', { id: 'shed', locationId: 'workshop', title: '我的棚子' }],
    [
      'schedule.plan',
      {
        id: 'bread-start',
        note: '先把小麦变成面粉',
        steps: [
          step(
            'town production gather --id g1 --stock-id shed --expected-revision current --source-id source-wheat --source-revision current --quantity 1 --product-name 麦 --description 采 --workers $A',
          ),
          'town production start --id g1 --expected-revision current --until complete',
          step(
            'town production create --id f1 --stock-id shed --expected-revision current --recipe-id flour --quantity 1 --product-name 面 --description 磨 --workers $A',
          ),
          'town production start --id f1 --expected-revision current --until complete',
        ],
      },
    ],
  ]);
  const turnsBefore = Object.keys(t.r.state.turns).length;
  // The plan already started after the opportunity: gathering is under way.
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'active', next: 2 });
  expect(t.r.state.residents[t.a]!.wakeReason).toBe('plan-step');
  for (let i = 0; i < 6 && t.r.state.residents[t.a]!.plan!.status === 'active'; i++)
    t.advanceToNext();
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'completed', next: 4 });
  // Every step has been carried out; the resident is woken when the last one's work ends.
  const wakeAt = t.r.state.residents[t.a]!.nextWakeAt;
  expect(wakeAt).toBe(t.r.state.world.activityTimeByAgent[t.a]!.availableAt);
  while (t.r.state.world.clock.now < wakeAt) t.advanceToNext();
  const resident = t.r.state.residents[t.a]!;
  expect(resident.nextWakeAt).toBeLessThanOrEqual(t.r.state.world.clock.now);
  expect(t.r.state.world.materials!.stocks.shed!.inventory).toEqual({ Flour: 1 });
  // No model opportunity was needed between steps.
  expect(Object.keys(t.r.state.turns).length).toBe(turnsBefore);
  expect(t.r.context(t.a)).toMatchObject({ plan: { status: 'completed' } });
  // Metrics keep steps the world ran apart from calls the resident made in the opportunity.
  const metrics = createSocietyMetrics(t.m);
  for (const commit of t.r.journal.commits) metrics.add(commit);
  const { attention, agency } = metrics.result();
  expect(attention.plans).toEqual({
    created: 1,
    stepsRun: 4,
    stepRefusals: 0,
    stepsByCapability: { 'production.gather': 1, 'production.create': 1, 'production.start': 2 },
    endings: { completed: 1 },
    stopReasons: {},
  });
  expect(agency.residentCalls).toBe(2);

  const before = structuredClone(t.r.state),
    bytes = readFileSync(join(t.root, 'journal.jsonl'));
  t.r.close();
  const next = new OpenSocietyRuntime(t.root);
  clean.push(() => next.close());
  expect(next.state).toEqual(before);
  expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
});

test('a refused step stops the plan and wakes the resident with the real reason', () => {
  const t = town();
  t.turn(t.a, [
    [
      'schedule.plan',
      {
        id: 'bad',
        note: '试试',
        steps: [
          'town production start --id missing --expected-revision current --until complete',
          'town travel go --target-location-id school',
        ],
      },
    ],
  ]);
  const resident = t.r.state.residents[t.a]!;
  expect(resident.plan).toMatchObject({
    status: 'stopped',
    next: 0,
    lastResult: { ok: false, error: 'plan-resource-not-found' },
  });
  expect(resident.wakeReason).toBe('plan-stopped:plan-resource-not-found');
  const metrics = createSocietyMetrics(t.m);
  for (const commit of t.r.journal.commits) metrics.add(commit);
  expect(metrics.result().attention.plans).toMatchObject({
    stepsRun: 0,
    endings: { stopped: 1 },
    stopReasons: { 'plan-resource-not-found': 1 },
  });
  // The second step never ran.
  expect(t.r.state.world.transitByAgent?.[t.a]).toBeUndefined();
});

test('cancelling stops before the next step; the other resident is unaffected', () => {
  const t = town();
  t.turn(t.a, [
    [
      'schedule.plan',
      {
        id: 'walk',
        note: '散步',
        steps: [
          'town travel go --target-location-id school',
          'town travel go --target-location-id workshop',
        ],
      },
    ],
  ]);
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'active', next: 1 });
  const [cancelled] = t.turn(t.a, [['schedule.plan-cancel', {}]]);
  expect(cancelled?.ok).toBe(true);
  t.advanceToNext();
  expect(t.r.state.residents[t.a]!.plan!.status).toBe('cancelled');
  expect(t.r.state.residents[t.b]!.plan).toBeUndefined();
});

test('typed {tool, arguments} steps run like command lines, mixed with them; live state is replay state', () => {
  const t = town();
  const typedChain = [
    {
      tool: 'production_gather',
      arguments: {
        id: 'g1',
        stockId: 'shed',
        expectedRevision: 'current',
        sourceId: 'source-wheat',
        sourceRevision: 'current',
        quantity: 1,
        productName: '麦',
        description: '采',
        workers: [t.a],
      },
    },
    // The capability name works as well as the function name.
    {
      tool: 'production.start',
      arguments: { id: 'g1', expectedRevision: 'current', until: 'complete' },
    },
    // A command line in the same plan.
    `town production create --id f1 --stock-id shed --expected-revision current --recipe-id flour --quantity 1 --product-name 面 --description 磨 --workers ${t.a}`,
    {
      tool: 'production_start',
      arguments: { id: 'f1', expectedRevision: 'current', until: 'complete' },
    },
  ];
  const [, queued] = t.turn(t.a, [
    ['stocks.create', { id: 'shed', locationId: 'workshop', title: '我的棚子' }],
    ['schedule.plan', { id: 'typed', note: '先把小麦变成面粉', steps: typedChain }],
  ]);
  expect(queued?.ok, queued?.error).toBe(true);
  const plan = t.r.state.residents[t.a]!.plan!;
  expect(plan.steps.map((s) => s.capability)).toEqual([
    'production.gather',
    'production.start',
    'production.create',
    'production.start',
  ]);
  // The resident's own words are kept: the typed call as written, the line as typed.
  expect(JSON.parse(plan.steps[0]!.command)).toEqual(typedChain[0]);
  expect(plan.steps[2]!.command).toBe(typedChain[2]);
  for (let i = 0; i < 8 && t.r.state.residents[t.a]!.plan!.status === 'active'; i++)
    t.advanceToNext();
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'completed', next: 4 });
  const wakeAt = t.r.state.residents[t.a]!.nextWakeAt;
  while (t.r.state.world.clock.now < wakeAt) t.advanceToNext();
  expect(t.r.state.world.materials!.stocks.shed!.inventory).toEqual({ Flour: 1 });

  // Refusals name the problem; nothing is queued.
  const refusals = t.turn(t.a, [
    ['schedule.plan', { id: 'x', note: 'x', steps: [{ tool: 'no_such', arguments: {} }] }],
    ['schedule.plan', { id: 'x', note: 'x', steps: [{ tool: 'offers_publish', arguments: {} }] }],
    [
      'schedule.plan',
      { id: 'x', note: 'x', steps: [{ tool: 'travel_go', arguments: { target: 'school' } }] },
    ],
    // A placeholder only where the step can resolve it.
    [
      'schedule.plan',
      {
        id: 'x',
        note: 'x',
        steps: [{ tool: 'life_eat', arguments: { commodityName: 'Bread', quantity: 'current' } }],
      },
    ],
    ['schedule.plan', { id: 'x', note: 'x', steps: [{ tool: 'travel_go' }] }],
  ]);
  expect(refusals.map((r) => r?.error)).toEqual([
    'plan-step-unknown-tool:no_such',
    expect.stringMatching(
      /^plan-step-not-plannable:offers_publish; plannable: travel_go, life_eat, /,
    ),
    'plan-step-invalid:missing-argument:targetLocationId',
    'plan-step-invalid:invalid-number:quantity',
    'invalid-array:steps',
  ]);
  expect(t.r.state.residents[t.a]!.plan!.id).toBe('typed');

  // The CLI accepts one typed step as a JSON object per --steps.
  const definition = OPEN_SOCIETY_TOOLS.find((tool) => tool.name === 'schedule.plan')!;
  const args = parseCapabilityFlags(definition, [
    '--id',
    'p',
    '--note',
    'n',
    '--steps',
    '{"tool":"travel_go","arguments":{"targetLocationId":"school"}}',
    '--steps',
    'town travel go --target-location-id workshop',
  ]);
  expect(args.steps).toEqual([
    { tool: 'travel_go', arguments: { targetLocationId: 'school' } },
    'town travel go --target-location-id workshop',
  ]);

  const before = stableJson(t.r.state),
    bytes = readFileSync(join(t.root, 'journal.jsonl'));
  t.r.close();
  const next = new OpenSocietyRuntime(t.root);
  clean.push(() => next.close());
  expect(stableJson(next.state)).toBe(before);
  expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(bytes);
});

test('a plan re-queued under the same id at the same time runs its own steps', () => {
  const t = town();
  // The first plan fails at once (no such job), so the resident is woken at the same time and
  // queues a corrected plan under the same ID. Its steps must not collide with the first plan's.
  t.turn(t.a, [
    [
      'schedule.plan',
      {
        id: 'p',
        note: '试试',
        steps: ['town production start --id missing --expected-revision current --until complete'],
      },
    ],
  ]);
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'stopped' });
  const at = t.r.state.world.clock.now;
  t.turn(t.a, [
    [
      'schedule.plan',
      { id: 'p', note: '去学校', steps: ['town travel go --target-location-id school'] },
    ],
  ]);
  expect(t.r.state.world.clock.now).toBe(at);
  expect(t.r.state.residents[t.a]!.plan).toMatchObject({ status: 'completed', next: 1 });
  expect(t.r.state.world.transitByAgent?.[t.a]).toBeDefined();

  const before = structuredClone(t.r.state);
  t.r.close();
  const next = new OpenSocietyRuntime(t.root);
  clean.push(() => next.close());
  expect(next.state).toEqual(before);
});

test('v2 also lets residents plan using goods they own; v1 towns keep the v1 set', () => {
  const consume = 'town life consume --commodity-name Apple --quantity 1';
  expect(() => parseActionPlanStep(consume, V1)).toThrow('plan-step-not-plannable:life consume');
  expect(parseActionPlanStep(consume, 'resident-action-plans-v2')).toMatchObject({
    capability: 'world.consume',
    arguments: { commodityName: 'Apple', quantity: 1 },
  });
  const v1 = town(),
    v2 = town('resident-action-plans-v2');
  const plannable = (t: typeof v1) =>
    (t.r.context(t.a) as unknown as { plannable: string[] }).plannable;
  expect(plannable(v1)).not.toContain('life consume');
  expect(plannable(v2)).toEqual([...plannable(v1), 'life consume']);
  expect(v2.r.state.actionPlans?.version).toBe('resident-action-plans-v2');
  const [queued] = v2.turn(v2.a, [
    ['schedule.plan', { id: 'snack', note: '吃个苹果', steps: [consume] }],
  ]);
  expect(queued).toMatchObject({
    ok: true,
    data: { plan: { version: 'resident-action-plans-v2' } },
  });
});

test('a step outside the plannable set is refused with the set, in the form it was written', () => {
  const create = 'town stocks create --id s1 --title Larder --location-id workshop';
  const exam = { tool: 'education_apply-exam', arguments: { targetLevel: 1 } };
  const v2 = 'resident-action-plans-v2';
  expect(() => parseActionPlanStep(create, v2)).toThrow(
    /^plan-step-not-plannable:stocks create; plannable: travel go, life eat, .*life consume\. Production gather and stocks deposit make your own stock when you leave its ID out\.$/,
  );
  expect(() => parseActionPlanStep(exam, v2)).toThrow(
    /^plan-step-not-plannable:education_apply-exam; plannable: travel_go, .*life_consume$/,
  );
});
