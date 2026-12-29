/**
 * Phase 2 lane B: the world's read-only pre-commit check. The action is classified as the town
 * would run it; only the four guarded decisions with a counterparty are checked; nothing is
 * written; an authority refusal is left to the world and reads no facts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { largePaymentThreshold } from './highRiskAction';
import { createTownManifest } from '../testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function town(): { runtime: OpenSocietyRuntime; a: string; b: string; c: string } {
  const root = mkdtempSync(join(tmpdir(), 'high-risk-check-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ count: 150, ...townLifeFeatures() }),
  );
  runtimes.push(runtime);
  const adults = Object.keys(runtime.state.residents)
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
    .sort();
  return { runtime, a: adults[0]!, b: adults[1]!, c: adults[2]! };
}

const request = (name: string, args: Record<string, unknown>) => ({
  name,
  arguments: args,
  requestId: 'memory-action-check',
});

test('guarded decisions are classified as the town would run them, with the counterparty facts', () => {
  const { runtime, a, b, c } = town();
  runtime.beginTurn(a);
  const offered = runtime.invoke(a, {
    name: 'agreements.propose',
    arguments: {
      to: [b],
      text: '借你 500 元，三天后还 520 元',
      template: 'loan',
      values: { amount: '500 元', repay: '520 元', due: '3 天后' },
    },
    requestId: 'loan-offer',
  });
  expect(offered.ok, offered.error).toBe(true);
  const ref = (offered.data as { proposed: string }).proposed;
  runtime.finishTurn(a, { summary: 'offered' });
  const revision = runtime.state.revision;

  // A second loan proposal to the same person: a loan, about them, with their open offer as a fact.
  const loan = runtime.highRiskActionCheck(
    a,
    request('agreements.propose', { to: [b], text: '再借', template: 'loan', values: {} }),
  );
  expect(loan.action).toMatchObject({ decisionType: '借入借出', counterpartyIds: [b] });
  expect(loan.counterparties[0]!.facts.items.some((i) => i.counterpartyRelated)).toBe(true);

  // Saying yes to the offer binds; saying no binds nobody.
  const yes = runtime.highRiskActionCheck(
    b,
    request('agreements.respond', { ref, answer: 'accept' }),
  );
  expect(yes.action).toMatchObject({ decisionType: '借入借出', counterpartyIds: [a] });
  const no = runtime.highRiskActionCheck(
    b,
    request('agreements.respond', { ref, answer: 'decline' }),
  );
  expect(no.action).toBeUndefined();

  // Applying for a job through the town's template is hiring/applying; a table between three is checked for both others.
  const apply = runtime.highRiskActionCheck(
    a,
    request('agreements.propose', {
      to: [b],
      text: '应聘',
      template: 'employ',
      side: 'provide',
      values: {},
    }),
  );
  expect(apply.action?.decisionType).toBe('雇人应聘');
  const shared = runtime.highRiskActionCheck(
    a,
    request('agreements.propose', {
      to: [b, c],
      text: '三个人分摊',
      payments: [
        { from: a, to: b, amount: 10, due: '3 天后' },
        { from: c, to: a, amount: 5, due: '3 天后' },
      ],
    }),
  );
  expect(shared.action).toMatchObject({ counterpartyIds: [b, c] });

  // Browsing is never checked, and no check wrote anything.
  expect(runtime.highRiskActionCheck(a, request('messages.list', {})).action).toBeUndefined();
  expect(runtime.state.revision).toBe(revision);
});

test('large is relative to the resident: small gifts pass, a day of income or wages is large', () => {
  const { runtime, a, b } = town();
  const small = runtime.highRiskActionCheck(
    a,
    request('payments.transfer', { targetId: b, amount: 1, note: 'x' }),
  );
  expect(small.action).toBeUndefined();
  expect(small.skipped).toBe('below-large-threshold');
  expect(small.threshold?.cents).toBeGreaterThan(100);

  const large = runtime.highRiskActionCheck(
    a,
    request('payments.transfer', { targetId: b, amount: 100_000, note: 'x' }),
  );
  expect(large.action).toMatchObject({
    decisionType: '大额付款转账',
    counterpartyIds: [b],
    amountCents: 10_000_000,
  });

  // The resident's own one-day income wins over configured wages.
  const own = runtime.highRiskActionCheck(
    a,
    request('payments.transfer', { targetId: b, amount: 1, note: 'x' }),
    { residentDailyIncomeCents: 50 },
  );
  expect(own.threshold).toEqual({ cents: 50, source: 'resident-daily-income' });
  expect(own.action?.decisionType).toBe('大额付款转账');

  // With no wage configured anywhere the threshold is a recorded gap, never a treasury share.
  const bare = {
    ...runtime.manifest,
    townDefinition: { ...runtime.manifest.townDefinition!, society: undefined },
  } as unknown as typeof runtime.manifest;
  expect(largePaymentThreshold(runtime.state, bare, a, undefined)).toBeUndefined();
  const configured = largePaymentThreshold(runtime.state, runtime.manifest, a, undefined);
  expect(['occupation-base-wage', 'town-base-wage-median']).toContain(configured?.source);
});

test('a firm the actor cannot act for is left to the world, and no facts are read for it', () => {
  const { runtime, a, b } = town();
  const firm = Object.values(runtime.state.world.enterprises).find(
    (e) =>
      e.status === 'active' &&
      String(e.ownerAgentId) !== a &&
      !e.employeeAgentIds.some((id) => String(id) === a),
  );
  expect(firm).toBeDefined();
  const refused = runtime.highRiskActionCheck(
    a,
    request('payments.transfer', {
      targetId: b,
      amount: 100_000,
      note: 'x',
      asEnterpriseId: firm!.enterpriseId,
    }),
  );
  expect(refused.skipped).toBe('authority-refused');
  expect(refused.counterparties).toEqual([]);
  // An unknown capability produces no guarded action.
  expect(runtime.highRiskActionCheck(a, request('unknown.capability', {})).action).toBeUndefined();
});
