import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { townV2LifeFeatures } from '../../runProfile';
import { OpenSocietyRuntime } from '../../runtime';
import { readObservationFacts, taxDebitSectorOf } from './translate';

const HOUR = 3_600_000;
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function town() {
  const root = mkdtempSync(join(tmpdir(), 'observation-facts-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    count: 3,
    seed: 'observation-facts-test',
    simulationId: 'observation-facts-test',
    continuity: true,
    ...townV2LifeFeatures(1),
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    publicRegistries: true,
    marketStreet: true,
    vitality: true,
    publicGovernance: true,
  });
  const now = base.initialWorld.clock.now;
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: 'workshop',
          residenceLocationId: 'residential-block',
          job: null,
        },
      ]),
    ) as typeof base.initialWorld.agents,
    moodByAgent: Object.fromEntries(
      base.residents.map((resident) => [
        resident.id,
        {
          mood: 70,
          stress: 20,
          moodSettledAt: now,
          recentLaborMs: 0,
          laborBuckets: [],
          lastMeal: { at: now, dietTier: 2 },
        },
      ]),
    ),
  };
  const runtime = new OpenSocietyRuntime(root, { ...base, initialWorld: world });
  const ids = base.residents.map((resident) => resident.id);
  let ordinal = 0;
  const request = () => `facts-${++ordinal}`;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const active = runtime.state.residents[actor]!.activeTurnId;
    const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
    if (!running) runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: request() });
    if (!running) runtime.finishTurn(actor, { summary: 'observation facts test' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result;
  };
  return { root, runtime, ids, call, ok, request };
}

describe('observation facts ACL', () => {
  test('translates committed facts and reconciles money without writing', () => {
    const t = town();
    const [speaker, friend, partner] = t.ids;
    const cwd = process.cwd();
    void cwd;
    t.ok(speaker!, 'nearby.speak', {
      recipientIds: [friend!, partner!],
      content: '我去广场看看。',
    });
    t.ok(friend!, 'messages.send', { recipientId: speaker!, content: '好。' });
    t.ok(friend!, 'world.move', { targetLocationId: 'town-square' });
    t.runtime.advanceTime(30 * 60_000, t.request());

    // One public proposal, two independent votes, closed and executed.
    const procedure = t.runtime.state.world.publicGovernance!.authority.procedureRevision;
    t.ok(speaker!, 'governance.propose', {
      id: 'facts-proposal',
      text: '把贸易税提到两成。',
      action: {
        kind: 'set-tax',
        expectedRevision: t.runtime.state.world.governance?.revision ?? 0,
        terms: {
          neutralRate: 0.1,
          tradeTaxRate: 0.2,
          incomeTaxBrackets: [{ upToAmount: null, rate: 0.2 }],
        },
      },
      closesAt: t.runtime.state.world.clock.now + 2 * HOUR,
      expectedProcedureRevision: procedure,
    });
    const revision = () =>
      t.runtime.state.world.publicGovernance!.authority.proposals['facts-proposal']!.revision;
    t.ok(speaker!, 'governance.vote', {
      id: 'facts-proposal',
      expectedRevision: revision(),
      choice: 'yes',
    });
    t.ok(friend!, 'governance.vote', {
      id: 'facts-proposal',
      expectedRevision: revision(),
      choice: 'no',
    });
    t.runtime.advanceTime(2 * HOUR + 1_000, t.request());
    t.ok(partner!, 'governance.close', {
      id: 'facts-proposal',
      expectedRevision: revision(),
    });
    t.runtime.advanceTime(HOUR, t.request());

    const journalBefore = readFileSync(join(t.root, 'journal.jsonl'));
    const first = readObservationFacts(t.root);
    const second = readObservationFacts(t.root);
    const journalAfter = readFileSync(join(t.root, 'journal.jsonl'));
    expect(journalAfter.equals(journalBefore)).toBe(true);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));

    const kinds = new Set(first.stream.facts.map((fact) => fact.kind));
    expect(kinds.has('in-person-speech')).toBe(true);
    expect(kinds.has('direct-message')).toBe(true);
    expect(kinds.has('movement-arrival')).toBe(true);
    expect(kinds.has('activity-stage')).toBe(true);
    expect(kinds.has('proposal')).toBe(true);
    expect(kinds.has('vote')).toBe(true);
    expect(kinds.has('boundary-flow')).toBe(false);

    const counted = Object.values(first.stream.untranslated.byEventType).reduce(
      (total, count) => total + count,
      0,
    );
    expect(first.stream.untranslated.total).toBe(counted);
    expect(first.context.ignored.total).toBeGreaterThan(0);
    expect(first.context.moneyFlow.conservation.reconciled).toBe(true);
    expect(first.context.moneyFlow.sectors.map((sector) => sector.sector)).toEqual([
      'household',
      'enterprise',
      'treasury',
      'bank',
      'outside',
    ]);
    expect(first.stream.window.to).toBeGreaterThan(0);
    expect(first.context.wealth.start.length).toBe(3);
    expect(first.context.wealth.end.length).toBe(3);
    t.runtime.close();
  });

  test('an AM/outside trade is a trade fact and a boundary flow that reconciles', () => {
    const t = town();
    const ids = t.ids;
    const commodity = Object.values(t.runtime.state.world.marketPools)[0]?.commodity;
    if (commodity === undefined) {
      t.runtime.close();
      return;
    }
    t.ok(ids[1]!, 'world.import', { commodityName: commodity, quantity: 1 });
    t.runtime.advanceTime(15 * 60_000, t.request());
    const facts = readObservationFacts(t.root);
    const trade = facts.stream.facts.find(
      (fact) => fact.kind === 'trade' && fact.commodity === commodity,
    );
    expect(trade).toBeDefined();
    expect(facts.stream.facts.some((fact) => fact.kind === 'boundary-flow')).toBe(true);
    expect(facts.context.moneyFlow.conservation.reconciled).toBe(true);
    expect(facts.context.moneyFlow.monetaryAuthority.net).toBe(0);
    t.runtime.close();
  });

  test('a trade tax with an enterprise payer debits the enterprise sector', () => {
    const state = {
      world: {
        agents: { 'resident-1': {} },
        enterprises: { 'enterprise-1': {} },
      },
    } as never;
    expect(
      taxDebitSectorOf(state, { agentId: 'resident-1', enterpriseId: 'enterprise-1', amount: 5 }),
    ).toBe('enterprise');
    expect(taxDebitSectorOf(state, { agentId: 'resident-1', amount: 5 })).toBe('household');
  });

  test('an enterprise AMM trade and its tax stay in the enterprise sector', () => {
    const t = town();
    const owner = t.ids[0]!;
    const enterpriseId = 'resident-audit-enterprise';
    t.ok(owner, 'world.found_enterprise', {
      enterpriseId,
      name: 'Audit trading firm',
      occupationName: 'Trader',
      initialCapital: 400,
      maxEmployees: 2,
    });
    const commodity = Object.values(t.runtime.state.world.marketPools)[0]?.commodity;
    if (commodity === undefined) {
      t.runtime.close();
      return;
    }
    t.ok(owner, 'world.trade', {
      side: 'buy',
      commodityName: commodity,
      quantity: 2,
      enterpriseId,
    });
    t.runtime.advanceTime(15 * 60_000, t.request());
    t.ok(owner, 'world.trade', {
      side: 'sell',
      commodityName: commodity,
      quantity: 1,
      enterpriseId,
    });
    t.runtime.advanceTime(15 * 60_000, t.request());

    const facts = readObservationFacts(t.root);
    const trades = facts.stream.facts.filter(
      (fact) => fact.kind === 'trade' && fact.commodity === commodity,
    );
    expect(
      trades.some(
        (trade) =>
          trade.kind === 'trade' &&
          trade.buyer.sector === 'enterprise' &&
          trade.buyer.id === enterpriseId &&
          trade.seller.sector === 'outside',
      ),
    ).toBe(true);
    expect(
      trades.some(
        (trade) =>
          trade.kind === 'trade' &&
          trade.seller.sector === 'enterprise' &&
          trade.seller.id === enterpriseId &&
          trade.buyer.sector === 'outside',
      ),
    ).toBe(true);

    const flows = facts.context.moneyFlow.flows;
    expect(
      flows.some((flow) => flow.from === 'enterprise' && flow.to === 'outside' && flow.amount > 0),
    ).toBe(true);
    expect(
      flows.some((flow) => flow.from === 'outside' && flow.to === 'enterprise' && flow.amount > 0),
    ).toBe(true);
    expect(
      flows.some((flow) => flow.from === 'enterprise' && flow.to === 'treasury' && flow.amount > 0),
    ).toBe(true);
    expect(facts.context.moneyFlow.conservation.reconciled).toBe(true);
    t.runtime.close();
  });

  test('translates enterprise, employment, outside and medical events together', () => {
    const t = town();
    const [owner, worker, patient] = t.ids;
    const commodity = Object.values(t.runtime.state.world.marketPools)[0]?.commodity;
    t.ok(owner!, 'world.found_enterprise', {
      enterpriseId: 'audit-firm',
      name: 'Audit firm',
      occupationName: 'Trader',
      initialCapital: 100,
      maxEmployees: 2,
    });
    t.ok(owner!, 'world.post_job', { enterpriseId: 'audit-firm', wageOffer: 5, openSlots: 1 });
    t.ok(worker!, 'world.join_enterprise', { enterpriseId: 'audit-firm' });
    t.ok(owner!, 'world.layoff_employee', {
      enterpriseId: 'audit-firm',
      employeeAgentId: worker!,
    });
    if (commodity !== undefined) {
      t.ok(worker!, 'world.export', { commodityName: commodity, quantity: 1 });
      t.ok(worker!, 'world.import', { commodityName: commodity, quantity: 1 });
    }
    t.ok(patient!, 'world.doctor', { durationSeconds: 600 });
    t.runtime.advanceTime(60 * 60_000, t.request());

    const facts = readObservationFacts(t.root);
    const kinds = new Set(facts.stream.facts.map((fact) => fact.kind));
    expect(kinds.has('enterprise-lifecycle')).toBe(true);
    expect(kinds.has('employment-change')).toBe(true);
    expect(kinds.has('boundary-flow')).toBe(true);
    expect(facts.context.moneyFlow.conservation.reconciled).toBe(true);
    t.runtime.close();
  });

  test('the same journal produces byte-identical facts', () => {
    const t = town();
    t.ok(t.ids[0]!, 'messages.send', { recipientId: t.ids[1]!, content: '你好。' });
    t.runtime.advanceTime(5 * 60_000, t.request());
    const first = readObservationFacts(t.root);
    const second = readObservationFacts(t.root);
    expect(createHash('sha256').update(JSON.stringify(first)).digest('hex')).toBe(
      createHash('sha256').update(JSON.stringify(second)).digest('hex'),
    );
    t.runtime.close();
  });
});
