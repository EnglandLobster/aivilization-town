import { stableJson } from './journal';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  enableOpenLaborEvent,
  standingSetting,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { buildTownReference } from './townReference';

/**
 * open-labor-v1 through the resident command surface. Scripted mechanism evidence only: it says
 * nothing about whether model residents will found firms, hire, let go or apply.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const DAY = 86_400_000;
function town(openLabor: boolean, offices = false) {
  const root = mkdtempSync(join(tmpdir(), 'open-labor-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count: 4,
    initialization: 'newcomers',
    ...(openLabor ? { openLabor: true } : {}),
    ...(offices ? { publicPayments: true, publicOffices: true } : {}),
  });
  // resident-0001: housing tier 1 and education score 0, given the price of one upgrade; both
  // ends of the schooling range carry the goods some applications use up.
  const [low, mid, , high] = m.residents.map((x) => x.id) as [string, string, string, string];
  const agents = { ...m.initialWorld.agents };
  agents[low] = { ...agents[low]!, balance: agents[low]!.balance + 300, inventory: { Beef: 3 } };
  agents[high] = { ...agents[high]!, inventory: { Beef: 3 } };
  const initialWorld = {
    ...m.initialWorld,
    agents,
    moneySupply: m.initialWorld.moneySupply + 300,
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `ol${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, name).toBe(false);
    return v.error ?? '';
  };
  const replay = () => {
    const state = stableJson(r.state),
      bytes = readFileSync(join(root, 'journal.jsonl'));
    r.close();
    const reopened = new OpenSocietyRuntime(root);
    clean.push(() => reopened.close());
    expect(stableJson(reopened.state)).toBe(state);
    expect(readFileSync(join(root, 'journal.jsonl'))).toEqual(bytes);
  };
  const agent = (id: string) => r.state.world.agents[id]!;
  return { root, r, low, mid, high, call, ok, refused, replay, agent };
}
const firm = {
  enterpriseId: 'clinic-firm',
  name: 'Clinic',
  occupationName: 'Doctor',
  initialCapital: 100,
  maxEmployees: 2,
};
function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
}

test('a tier-1 resident with no schooling joins a catalog-occupation firm, is let go, applies for a public job and upgrades housing by paying', () => {
  const t = town(true);
  const { low, high } = t;
  expect(t.agent(low)).toMatchObject({ residentialTier: 1, educationScore: 0 });
  expect(t.r.manifest.provenance.openLabor).toBe('open-labor-v1');
  // Doctor is a tier-5 occupation with an education threshold; the firm's posting decides.
  t.ok(high, 'world.found_enterprise', firm);
  t.ok(high, 'world.post_job', { enterpriseId: firm.enterpriseId, wageOffer: 120, openSlots: 1 });
  t.ok(low, 'world.join_enterprise', { enterpriseId: firm.enterpriseId });
  expect(t.agent(low).job).toBe('Doctor');
  expect(t.r.state.world.enterprises[firm.enterpriseId]!.employeeAgentIds).toEqual([low]);
  // No prerequisite good is taken for joining a firm.
  expect(t.agent(low).inventory).toEqual({ Beef: 3 });
  // The employer lets the worker go; nobody else can.
  expect(
    t.refused(t.mid, 'world.layoff_employee', {
      enterpriseId: firm.enterpriseId,
      employeeAgentId: low,
    }),
  ).not.toBe('');
  t.ok(high, 'world.layoff_employee', { enterpriseId: firm.enterpriseId, employeeAgentId: low });
  expect(t.agent(low).job).toBeNull();
  expect(t.r.state.world.enterprises[firm.enterpriseId]!.employeeAgentIds).toEqual([]);

  // A tier-2 public job: no tier or education requirement; its prerequisite good is still spent.
  t.ok(low, 'world.apply_job', { occupationName: 'Stock Clerk' });
  expect(t.agent(low).inventory).toEqual({ Beef: 2 });
  // Housing: the price and the good, nothing else.
  const balance = t.agent(low).balance;
  t.ok(low, 'world.upgrade_home', { targetResidentialTier: 2 });
  expect(t.agent(low).residentialTier).toBe(2);
  expect(balance - t.agent(low).balance).toBe(200);
  expect(t.agent(low).inventory).toEqual({ Beef: 1 });
  t.replay();
});

test('public openings fill in order of application, not by knowledge or housing', () => {
  for (const openLabor of [true, false]) {
    const t = town(openLabor);
    const { mid, high } = t;
    expect(t.agent(mid).educationScore).toBeLessThan(t.agent(high).educationScore);
    // One Waiter opening this cycle (one district); the less schooled resident applies first.
    t.ok(mid, 'world.apply_job', { occupationName: 'Waiter' });
    t.ok(high, 'world.apply_job', { occupationName: 'Waiter' });
    expect(t.r.advanceTime(DAY - t.r.state.world.clock.now, 'cycle-end').ok).toBe(true);
    const winner = openLabor ? mid : high;
    expect(t.agent(winner).job).toBe('Waiter');
    expect(t.agent(winner === mid ? high : mid).job).toBeNull();
    if (openLabor) t.replay();
  }
});

test('the flat limit refuses a fourth application in a cycle with a clear reason', () => {
  const t = town(true);
  const { low, high } = t;
  for (const occupationName of ['Cleaner', 'Waiter', 'Stock Clerk'])
    t.ok(low, 'world.apply_job', { occupationName });
  expect(t.refused(low, 'world.apply_job', { occupationName: 'Security Guard' })).toContain(
    'application quota exceeded: allowed 3, used 3',
  );
  // The same for everyone, whatever their schooling.
  for (const occupationName of ['Cleaner', 'Waiter', 'Receptionist'])
    t.ok(high, 'world.apply_job', { occupationName });
  expect(t.refused(high, 'world.apply_job', { occupationName: 'Chef' })).toContain(
    'application quota exceeded: allowed 3, used 3',
  );
  // A new cycle gives everyone their applications again.
  expect(t.r.advanceTime(DAY - t.r.state.world.clock.now, 'cycle-end').ok).toBe(true);
  t.ok(high, 'world.apply_job', { occupationName: 'Security Guard' });
});

test('policy off: the old status gates still apply', () => {
  const t = town(false);
  const { low, high } = t;
  expect(t.r.state.world.openLabor).toBeUndefined();
  expect(t.r.manifest.provenance).not.toHaveProperty('openLabor');
  t.ok(high, 'world.found_enterprise', firm);
  t.ok(high, 'world.post_job', { enterpriseId: firm.enterpriseId, wageOffer: 120, openSlots: 1 });
  expect(t.refused(low, 'world.join_enterprise', { enterpriseId: firm.enterpriseId })).toContain(
    'residential-tier-too-low',
  );
  expect(t.refused(low, 'world.apply_job', { occupationName: 'Stock Clerk' })).toContain(
    'residential-tier-too-low',
  );
  t.ok(low, 'world.apply_job', { occupationName: 'Cleaner' });
  expect(t.refused(low, 'world.apply_job', { occupationName: 'Waiter' })).toContain(
    'application quota exceeded: allowed 1, used 1',
  );
  expect(t.refused(low, 'world.upgrade_home', { targetResidentialTier: 2 })).toContain(
    'educationScore requires 20',
  );
});

test('the open public terms stay amendable: the mayor sets employment', () => {
  const t = town(true, true);
  const { low, high } = t;
  t.ok(high, 'governance.stand', { office: 'mayor', statement: '镇长' });
  while (t.r.state.world.clock.now < DAY)
    expect(t.r.advanceTime(DAY - t.r.state.world.clock.now, 'election').ok).toBe(true);
  const employment = structuredClone(
    standingSetting(t.r.state.world, 'set-employment', policiesOf(t.r))!.action,
  ) as unknown as { terms: { quotaByResidentialTier: number[] } };
  expect(employment.terms.quotaByResidentialTier).toEqual([3]);
  employment.terms.quotaByResidentialTier = [5];
  const acted = t.call(high, 'governance.act', {
    office: 'mayor',
    action: employment,
    text: '我以职务发出这个决定。',
  });
  expect(acted.ok, acted.error).toBe(true);
  expect(t.r.state.world.publicEmployment!.revisions.at(-1)!.terms.quotaByResidentialTier).toEqual([
    5,
  ]);
  // From the next cycle.
  expect(t.r.advanceTime(DAY, 'next-cycle').ok).toBe(true);
  for (const occupationName of ['Cleaner', 'Waiter', 'Stock Clerk', 'Security Guard'])
    t.ok(low, 'world.apply_job', { occupationName });
});

test('the town reference states no tier or score rule while the terms have none', () => {
  const on = town(true).r;
  const text = buildTownReference(on.state.world, policiesOf(on)).text;
  expect(text).toContain('applications per cycle: 3 for everyone');
  expect(text).toContain('openings go in order of application');
  expect(text).toContain('Upgrading one tier costs only its price.');
  expect(text).not.toContain('minimum-housing-tier');
  expect(text).not.toContain('minimum education score');
  expect(text).not.toContain('eligibility share');
  const off = town(false).r;
  const old = buildTownReference(off.state.world, policiesOf(off)).text;
  expect(old).toContain('minimum-housing-tier');
  expect(old).toContain('minimum education score');
});

test('open labor is set before public employment and housing record their terms', () => {
  expect(() => createOpenSocietyManifest({ count: 2, openLabor: true })).toThrow(
    'open-labor-requires-public-employment',
  );
  const settled = createTownManifest({ count: 2 }).initialWorld;
  expect(() =>
    enableOpenLaborEvent({
      projection: settled,
      policy: TOWN_DEFINITION_V0.society.openLabor!,
      simulationId: 'late',
      requestId: 'late-open-labor',
      nextSequence: 1,
    }),
  ).toThrow('open-labor-precedes-public-employment-and-housing');
});
