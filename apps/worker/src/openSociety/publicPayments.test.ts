import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const HOUR = 3_600_000;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'public-payments-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
/** Every unit of money wherever it is held: residents, enterprises, public accounts, collectives, escrow. */
function totalMoney(s: OpenSocietyState) {
  const c = createEconomicCompositionPayload({
    projection: s.world,
    recordedAt: s.world.clock.now,
  }).composition;
  return (
    c.agents +
    c.enterprises +
    c.treasury +
    c.bank +
    (c.collectives ?? 0) +
    (c.estates ?? 0) +
    (c.publicServices ?? 0)
  );
}
function town(publicPayments: boolean) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 8,
    ...(publicPayments ? { publicPayments: true } : {}),
  });
  const r = new OpenSocietyRuntime(root, m, STORAGE);
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  let n = 0;
  /** Every resident command, so the cost of one enacted payment can be counted. */
  const commands: { actor: string; name: string }[] = [];
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    commands.push({ actor, name });
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `pp${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const rev = (id: string) => gov().proposals[id]!.revision;
  const propose = (actor: string, id: string, action: Record<string, unknown>) =>
    call(actor, 'governance.propose', {
      id,
      text: '我提议把这笔公共的钱付给这里写明的收款方。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
  /** Propose, the minimum yes ballots, close after the shortest voting period: approved, not executed. */
  const approve = (id: string, action: Record<string, unknown>) => {
    const proposed = propose(ids[0], id, action);
    expect(proposed.ok, proposed.error).toBe(true);
    for (const voter of ids.slice(0, gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    expect(r.advanceTime(gov().procedure.minimumVotingMs, `close-${id}`).ok).toBe(true);
    ok(ids[6], 'governance.close', { id, expectedRevision: rev(id) });
    expect(gov().proposals[id]!.status).toBe('approved');
  };
  const execute = (id: string) =>
    call(ids[7], 'governance.execute', { id, expectedRevision: rev(id) });
  return { root, r, ids, call, ok, approve, execute, propose, commands, gov };
}
const budget = (s: OpenSocietyState, service: string) =>
  s.world.publicBudget!.serviceBalances[service]!;

test('residents enact public payments from budget accounts to a resident, an enterprise, a common account and the treasury; money is conserved and shown', () => {
  const t = town(true);
  const { r, ids, ok } = t;
  const [a, b, , , , , , h] = ids;
  // Money the public budget allocated accumulates in its accounts and is otherwise never spent.
  expect(r.advanceTime(2 * HOUR, 'allocate').ok).toBe(true);
  for (const service of ['education', 'healthcare', 'infrastructure'])
    expect(budget(r.state, service)).toBeGreaterThanOrEqual(20);
  ok(h, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'Workshop',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 2,
  });
  ok(a, 'collectives.create', {
    id: 'club',
    configuration: {
      title: '我们自己的社团',
      terms: '两人共同决定',
      members: [a, b],
      voters: [a, b],
      threshold: 2,
      quorum: 2,
      timing: 'early',
      revote: true,
    },
    expiresAt: r.state.world.clock.now + 100000,
  });
  ok(b, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
  ok(a, 'funds.open', { id: 'pool', collectiveId: 'club', title: '社团共同账户' });

  // The cost of one payment under the default procedure in an 8-resident town.
  const start = t.commands.length;
  const startAt = r.state.world.clock.now;
  const pay = (service: string, recipient: Record<string, unknown>, amount: number) => ({
    kind: 'pay',
    source: { kind: 'budget', service },
    recipient,
    amount,
    purpose: '付给写明的收款方，用途由我们自己决定。',
  });
  t.approve('to-resident', pay('education', { kind: 'resident', id: h }, 10));
  const enacted = (id: string) => {
    const before = structuredClone(r.state);
    const executed = t.execute(id);
    expect(executed.ok, executed.error).toBe(true);
    expect(totalMoney(r.state)).toBeCloseTo(totalMoney(before), 9);
    expect(r.state.world.moneySupply).toBe(before.world.moneySupply);
    expect(r.state.world.clock.now).toBe(before.world.clock.now);
    return before;
  };
  let before = enacted('to-resident');
  const cost = t.commands.slice(start);
  expect(cost).toHaveLength(8);
  expect(new Set(cost.map((c) => c.actor)).size).toBe(7);
  expect(r.state.world.clock.now - startAt).toBe(60000);
  expect(r.state.world.agents[h]!.balance - before.world.agents[h]!.balance).toBeCloseTo(10, 9);
  expect(budget(before, 'education') - budget(r.state, 'education')).toBeCloseTo(10, 9);

  t.approve('to-firm', pay('healthcare', { kind: 'enterprise', id: 'firm' }, 10));
  before = enacted('to-firm');
  expect(
    r.state.world.enterprises.firm!.balance - before.world.enterprises.firm!.balance,
  ).toBeCloseTo(10, 9);
  expect(budget(before, 'healthcare') - budget(r.state, 'healthcare')).toBeCloseTo(10, 9);

  t.approve('to-pool', pay('infrastructure', { kind: 'common-account', id: 'pool' }, 10));
  before = enacted('to-pool');
  expect(r.state.world.commonAccounts!.accounts.pool!.balance).toBeCloseTo(10, 9);
  expect(budget(before, 'infrastructure') - budget(r.state, 'infrastructure')).toBeCloseTo(10, 9);
  // Members see where the money came from in their own ledger.
  expect(JSON.stringify(ok(a, 'funds.ledger', { id: 'pool' }))).toContain('"operation":"receive"');

  t.approve('to-treasury', pay('education', { kind: 'treasury' }, 5));
  before = enacted('to-treasury');
  expect(r.state.world.treasury! - before.world.treasury!).toBeCloseTo(5, 9);

  // More than the source holds: refused at execution, nothing moves, the decision stays unused.
  t.approve('too-much', pay('infrastructure', { kind: 'resident', id: h }, 1_000_000));
  before = structuredClone(r.state);
  const refused = t.execute('too-much');
  expect(refused.ok).toBe(false);
  expect(refused.error).toBe('public-payment-source-insufficient');
  expect(r.state.world.agents).toEqual(before.world.agents);
  expect(r.state.world.publicBudget).toEqual(before.world.publicBudget);
  expect(r.state.world.treasury).toBe(before.world.treasury);
  expect(totalMoney(r.state)).toBe(totalMoney(before));
  expect(t.gov().proposals['too-much']!.status).toBe('approved');
  // Recorded like any refused execution: a committed attempt with its reason and no world events.
  const attempt = r.journal.commits.at(-2)!;
  expect(attempt).toMatchObject({
    capability: 'governance.execute',
    actorId: ids[7],
    result: { ok: false, error: 'public-payment-source-insufficient' },
  });
  expect(attempt.worldEvents ?? []).toEqual([]);

  // The fiscal read and governance status show every public account and what was paid.
  const fiscal = ok(a, 'world.observe', { view: 'fiscal' });
  const publicMoney = fiscal.publicMoney as {
    accounts: { account: { kind: string; service?: string }; balance: number }[];
    recentPayments: { proposalId: string; amount: number; recipient: { kind: string } }[];
    paymentsExecuted: number;
  };
  expect(publicMoney.accounts[0]).toEqual({
    account: { kind: 'treasury' },
    balance: r.state.world.treasury,
  });
  expect(publicMoney.accounts.slice(1)).toEqual(
    Object.entries(r.state.world.publicBudget!.serviceBalances)
      .sort(([x], [y]) => x.localeCompare(y, 'en'))
      .map(([service, balance]) => ({ account: { kind: 'budget', service }, balance })),
  );
  expect(publicMoney.paymentsExecuted).toBe(4);
  expect(publicMoney.recentPayments.map((p) => p.proposalId).sort()).toEqual(
    ['to-firm', 'to-pool', 'to-resident', 'to-treasury'].sort(),
  );
  expect(ok(b, 'governance.status').publicMoney).toEqual(publicMoney);

  // Metrics attribute the payment to its public source; balances reconcile.
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(Object.keys(result.coverage.unattributedMoney)).not.toContain(
    'unclassified:governance.execute',
  );
  expect(JSON.stringify(result.economy)).toContain('public-service:public-payment');

  // Replay and reopen-from-snapshot reach the same town.
  const state = digest(r.state);
  r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyJournal(t.root);
  clean.push(() => reopened.close());
  expect(reopened.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(state);
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyRuntime(copy);
  clean.push(() => replayed.close());
  expect(digest(replayed.state)).toBe(state);
});

test('a payment is checked at proposal: unknown fields, self-transfer and non-positive amounts are refused', () => {
  const t = town(true);
  const bad = [
    {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'treasury' },
      amount: 1,
      purpose: 'x',
    },
    {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: t.ids[1] },
      amount: 0,
      purpose: 'x',
    },
    {
      kind: 'pay',
      source: { kind: 'resident', id: t.ids[0] },
      recipient: { kind: 'treasury' },
      amount: 1,
      purpose: 'x',
    },
    {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: t.ids[1] },
      amount: 1,
      purpose: 'x',
      expectedRevision: 0,
    },
    {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: t.ids[1] },
      amount: 1,
      purpose: ' ',
    },
  ];
  for (const action of bad)
    expect(t.propose(t.ids[0], 'bad', action).error).toBe('public-action-outside-grant-or-invalid');
  expect(t.gov().proposals.bad).toBeUndefined();
});

test('policy off: no payment grant, the action is refused and the fiscal read is unchanged', () => {
  const t = town(false);
  expect(t.r.manifest.provenance).not.toHaveProperty('publicPayments');
  expect(t.gov().grant.actions).not.toContain('pay');
  expect(t.gov().grant).not.toHaveProperty('payments');
  expect(
    t.propose(t.ids[0], 'p', {
      kind: 'pay',
      source: { kind: 'treasury' },
      recipient: { kind: 'resident', id: t.ids[1] },
      amount: 1,
      purpose: '付款',
    }).error,
  ).toBe('public-action-outside-grant-or-invalid');
  expect(t.ok(t.ids[0], 'world.observe', { view: 'fiscal' })).not.toHaveProperty('publicMoney');
  expect(t.ok(t.ids[0], 'governance.status')).not.toHaveProperty('publicMoney');
});
