import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { townV2LifeFeatures } from '../../runProfile';
import { OpenSocietyRuntime } from '../../runtime';
import {
  readObservationFacts,
  taxDebitSectorOf,
  readObservationFactsV2,
  readObservationFactsV3,
  readObservationFactsV4,
  exactTimeSettlementFlows,
} from './translate';
import { computeVitalityReport } from '@aivilization/observability/vitality';
import { buildW2aLayer } from './w2aView';
import { W2B_EVENT_TYPES } from '@aivilization/world';
import { parseObservationFactStreamV4 } from '@aivilization/observability';
import { translateW2bEvent } from './w2b';
import { type BoundaryFlow } from '@aivilization/economy';
import { financialAccountOfFlows, financialSubjectOf } from './moneyFlow';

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

/**
 * v1/v2 compatibility on a historical (v0) town: the v2 contract adds facts, it never changes one.
 *
 * The fixture is the pinned v0 journal under `openSociety/testFixtures/v0TownCents`. Reading it must not
 * write a single byte, the v2 stream's facts must equal the v1 stream's facts, and a town that
 * records no process output must keep the seventh vitality sign at `insufficient-data`.
 */
describe('translateV2', () => {
  const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0TownCents');
  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function copyTown(): string {
    const root = mkdtempSync(join(tmpdir(), 'observation-facts-v2-'));
    roots.push(root);
    for (const file of readdirSync(FIXTURE))
      if (statSync(join(FIXTURE, file)).isFile())
        copyFileSync(join(FIXTURE, file), join(root, file));
    return root;
  }

  /** A deterministic digest of every file's relative path and bytes under one directory. */
  function directoryDigest(root: string): string {
    const hash = createHash('sha256');
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        const path = join(directory, entry.name);
        hash.update(`${relative(root, path)}\0`);
        if (entry.isDirectory()) walk(path);
        else hash.update(readFileSync(path));
      }
    };
    walk(root);
    return hash.digest('hex');
  }

  describe('observation-facts-v2 on a historical town', () => {
    test('opens read-only: the directory bytes are identical before and after', () => {
      const root = copyTown();
      const before = directoryDigest(root);
      readObservationFacts(root);
      readObservationFactsV2(root);
      expect(directoryDigest(root)).toBe(before);
    });

    test('the v2 stream keeps every v1 fact unchanged', () => {
      const root = copyTown();
      const v1 = readObservationFacts(root);
      const v2 = readObservationFactsV2(root);
      expect(v2.stream.contract).toBe('observation-facts-v2');
      expect(v2.stream.facts).toEqual(v1.stream.facts);
      expect(v2.stream.untranslated).toEqual(v1.stream.untranslated);
      expect(v2.stream.window).toEqual(v1.stream.window);
      expect(v2.stream.source).toEqual(v1.stream.source);
      expect(v2.context.localProduction).toBeUndefined();
      // The v1 output keeps its own contract and context shape.
      expect(v1.stream.contract).toBe('observation-facts-v1');
      expect('localProduction' in v1.context).toBe(false);
    });

    test('the read is deterministic', () => {
      const root = copyTown();
      expect(JSON.stringify(readObservationFactsV2(root))).toBe(
        JSON.stringify(readObservationFactsV2(root)),
      );
    });

    test('sign 7 stays insufficient-data on the historical town', () => {
      const root = copyTown();
      const result = readObservationFactsV2(root);
      const dayLengthMs = 24 * 60 * 60 * 1_000;
      const report = computeVitalityReport({
        source: {
          townId: result.stream.source.simulationId,
          seed: result.stream.source.seed,
          manifestDigest: result.stream.source.manifestDigest,
          simulationTime: result.stream.window.to,
          residentDays: result.context.population,
        },
        window: result.stream.window,
        facts: result.stream,
        currency: result.context.currency,
        population: result.context.population,
        dayLengthMs,
        simulatedDays: (result.stream.window.to - result.stream.window.from) / dayLengthMs,
        evidence: 'script',
        ...(result.context.localProduction === undefined
          ? {}
          : { localProduction: result.context.localProduction }),
        wealth: result.context.wealth,
        employment: result.context.employment,
      });
      const sign = report.indicators.find((entry) => entry.id === 'import-substitution')!;
      expect(sign.measurement).toEqual({
        status: 'insufficient-data',
        reason: 'local-production-quantities-not-supplied',
      });
    });
  });
});

/**
 * `observation-facts-v3` on a historical (v0) town: the new contract adds W2a facts, it never
 * changes a v1/v2 fact and never writes a byte.
 */
describe('translateV3', () => {
  const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0TownCents');
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function copyTown(): string {
    const root = mkdtempSync(join(tmpdir(), 'observation-facts-v3-'));
    roots.push(root);
    for (const file of readdirSync(FIXTURE))
      if (statSync(join(FIXTURE, file)).isFile())
        copyFileSync(join(FIXTURE, file), join(root, file));
    return root;
  }

  function directoryDigest(root: string): string {
    const hash = createHash('sha256');
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        const path = join(directory, entry.name);
        hash.update(`${relative(root, path)}\0`);
        if (entry.isDirectory()) walk(path);
        else hash.update(readFileSync(path));
      }
    };
    walk(root);
    return hash.digest('hex');
  }

  describe('observation-facts-v3 on a historical town', () => {
    test('opens read-only: the directory bytes are identical before and after', () => {
      const root = copyTown();
      const before = directoryDigest(root);
      readObservationFacts(root);
      readObservationFactsV2(root);
      readObservationFactsV3(root);
      expect(directoryDigest(root)).toBe(before);
    });

    test('the v3 stream keeps every v1/v2 fact and untranslated count unchanged', () => {
      const root = copyTown();
      const v1 = readObservationFacts(root);
      const v2 = readObservationFactsV2(root);
      const v3 = readObservationFactsV3(root);
      expect(v3.stream.contract).toBe('observation-facts-v3');
      expect(v3.stream.facts).toEqual(v2.stream.facts);
      expect(v3.stream.facts).toEqual(v1.stream.facts);
      expect(v3.stream.untranslated).toEqual(v2.stream.untranslated);
      expect(v3.stream.untranslated.total).toBe(0);
      expect(v3.context.localProduction).toEqual(v2.context.localProduction);
    });

    test('a town with no W2a fact yields no W2a layer, so the viewer hides the tabs', () => {
      const root = copyTown();
      const v3 = readObservationFactsV3(root);
      expect(
        buildW2aLayer({
          facts: v3.stream.facts,
          window: v3.stream.window,
          dayLengthMs: 86_400_000,
        }),
      ).toBeUndefined();
    });
  });
});

/**
 * `observation-facts-v4` on a historical town and over the whole W2b vocabulary (Track M1).
 *
 * The v1/v2/v3 readers and their facts are untouched; the v4 reader adds the W2b families and
 * counts anything it cannot translate instead of dropping it.
 */
describe('translateV4', () => {
  const FIXTURE = join(import.meta.dirname, '..', '..', 'testFixtures', 'v0TownCents');
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function copyTown(): string {
    const root = mkdtempSync(join(tmpdir(), 'observation-facts-v4-'));
    roots.push(root);
    for (const file of readdirSync(FIXTURE))
      if (statSync(join(FIXTURE, file)).isFile())
        copyFileSync(join(FIXTURE, file), join(root, file));
    return root;
  }

  function directoryDigest(root: string): string {
    const hash = createHash('sha256');
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        const path = join(directory, entry.name);
        hash.update(`${relative(root, path)}\0`);
        if (entry.isDirectory()) walk(path);
        else hash.update(readFileSync(path));
      }
    };
    walk(root);
    return hash.digest('hex');
  }

  /** One structurally complete payload for every frozen W2b type. */
  function payloadFor(type: string): Record<string, unknown> {
    const at = 1_000;
    switch (type) {
      case 'StatisticsPublished':
        return {
          publication: {
            releaseId: 'release-1',
            period: '2024-01',
            priceIndex: 1.02,
            rows: [],
          },
        };
      case 'HazardSettled':
        return {
          observations: [{ entityId: 'b-1', kind: 'fire', ratePpm: 20, drawPpm: 5 }],
        };
      case 'LossRecorded':
        return {
          loss: {
            lossId: 'loss-1',
            subjectId: 'b-1',
            cause: 'fire',
            at,
            replacementValue: 1_000,
            premises: [{ buildingId: 'b-1', parcelId: 'p-1' }],
            inventory: [],
            injuries: [],
          },
        };
      case 'InsurancePolicyIssued':
        return { subjectId: 'b-1', kind: 'direct', premium: 100 };
      case 'InsuranceClaimSettled':
        return { claimantId: 'r-1', policyId: 'policy-1', amount: 500, lossFactIds: ['loss-1'] };
      case 'InsuranceClaimRefused':
        return { policyId: 'policy-1', reason: 'below-attachment' };
      case 'AdjudicationOpened':
      case 'AdjudicationNotified':
      case 'AdjudicationDecided':
      case 'AdjudicationAppealed':
      case 'AdjudicationEnforced':
      case 'AdjudicationSuperseded':
        return { adjudicationId: 'adj-1', status: 'decided' };
      case 'AttestationIssued':
        return {
          subjectId: 'r-1',
          issuerId: 'r-2',
          polarity: 'negative',
          factRefs: ['loss-1'],
          caseIds: [],
        };
      case 'AttestationRevoked':
        return { attestationId: 'a-1', by: 'r-2' };
      case 'AttestationReplied':
        return { attestationId: 'a-1', authorId: 'r-1' };
      case 'ResearchTrialStarted':
        return {
          setting: {
            trialId: 't-1',
            researcherId: 'r-1',
            parentArtifactId: 'artifact-root',
          },
        };
      case 'ResearchTrialCompleted':
        return {
          trialId: 't-1',
          researcherId: 'r-1',
          parentArtifactId: 'artifact-root',
          quantity: 3,
          outputCommodity: 'grain',
        };
      case 'InventionRegistered':
        return {
          record: {
            artifactId: 'artifact-1',
            registrantId: 'r-1',
            secrecy: 'public',
          },
        };
      case 'InventionRegistrationRefused':
        return { contentHash: 'hash-1', registrantId: 'r-1', reason: 'duplicate' };
      case 'MasterySettled':
        return {
          period: '2024-01',
          readings: [{ residentId: 'r-1', occupation: 'cook', tier: 'general', mastery: 0.6 }],
        };
      case 'MasteryTierAdvanced':
        return { residentId: 'r-1', occupation: 'cook', toTier: 'skilled', mastery: 0.7 };
      case 'KnowledgeTransferred':
        return {
          copy: {
            artifactId: 'artifact-1',
            holderId: 'r-2',
            copyId: 'copy-1',
            channel: 'teaching',
          },
        };
      case 'KnowledgeLicenseGranted':
        return { artifactId: 'artifact-1', holderId: 'r-2', licenseId: 'lic-1', fee: 10 };
      case 'NaturalStockSettled':
        return { parcelId: 'pond-1', commodity: 'fish', stock: 40 };
      case 'NaturalStockSurveyed':
        return {
          survey: { parcelId: 'pond-1', commodity: 'fish', stock: 40, surveyedBy: 'r-1' },
        };
      case 'MeteredAccessLicensed':
        return {
          license: { parcelId: 'pond-1', holderId: 'r-1', licenseId: 'ml-1', quota: 10, fee: 2 },
        };
      case 'MeteredAccessMeasured':
        return {
          measurement: { licenseId: 'ml-1', measuredQuantity: 12 },
          overQuota: true,
        };
      case 'ContactAdded':
        return { ownerId: 'r-1', contactId: 'r-2', source: 'face-to-face' };
      case 'ContactRemoved':
        return { ownerId: 'r-1', contactId: 'r-2' };
      case 'IntroductionProposed':
        return { introductionId: 'intro-1', introducerId: 'r-1', factRefs: ['f-1'] };
      case 'IntroductionAccepted':
        return { introductionId: 'intro-1' };
      case 'PlaceNoticePosted':
        return { noticeId: 'n-1', placeId: 'square', authorId: 'r-1' };
      case 'PlaceNoticeWithdrawn':
        return { noticeId: 'n-1', withdrawnBy: 'r-1' };
      case 'EncounterRecorded':
        return { residentId: 'r-1', otherId: 'r-2', placeId: 'square' };
      default:
        return {};
    }
  }

  describe('observation-facts-v4 translation', () => {
    test('translates every frozen W2b event type without an untranslated count', () => {
      expect(W2B_EVENT_TYPES).toHaveLength(28);
      for (const type of W2B_EVENT_TYPES) {
        const result = translateW2bEvent({
          type,
          payload: payloadFor(type),
          at: 1_000,
          eventIndex: 0,
        });
        expect(result.recognized, type).toBe(true);
        expect(result.untranslated, type).toBeUndefined();
        expect(result.facts.length, type).toBeGreaterThan(0);
      }
    });

    test('the emitted facts validate under the frozen v4 contract', () => {
      const facts = W2B_EVENT_TYPES.flatMap((type, index) =>
        translateW2bEvent({
          type,
          payload: payloadFor(type),
          at: 1_000 + index,
          eventIndex: index,
        }).facts.map((fact, ordinal) => ({
          ...fact,
          factId: `fact-${type}-${ordinal}`,
          simulationTime: 1_000 + index,
          origin: { commit: 1, eventIndex: index, eventType: type },
        })),
      );
      const stream = parseObservationFactStreamV4({
        contract: 'observation-facts-v4',
        source: { simulationId: 's', seed: 'seed', manifestDigest: 'digest' },
        window: { from: 0, to: 2_000 },
        facts,
        untranslated: { total: 0, byEventType: {} },
      });
      expect(stream.facts.length).toBe(facts.length);
    });
  });

  describe('observation-facts-v4 on a historical town', () => {
    test('opens read-only: the directory bytes are identical before and after', () => {
      const root = copyTown();
      const before = directoryDigest(root);
      readObservationFacts(root);
      readObservationFactsV2(root);
      readObservationFactsV3(root);
      readObservationFactsV4(root);
      expect(directoryDigest(root)).toBe(before);
    });

    test('keeps every v1/v2/v3 fact unchanged and adds no untranslated type', () => {
      const root = copyTown();
      const v3 = readObservationFactsV3(root);
      const v4 = readObservationFactsV4(root);
      expect(v4.stream.contract).toBe('observation-facts-v4');
      expect(v4.stream.facts).toEqual(v3.stream.facts);
      expect(v4.stream.untranslated).toEqual(v3.stream.untranslated);
      expect(v4.context.localProduction).toEqual(v3.context.localProduction);
    });
  });
});

/**
 * `observation-facts-v6` (RFC W4 §5, block Ⅲ): a strict superset of v5 that reads
 * `ResidentTimeSettled` exactly (no sub-cent `unclassified` flow, the W3 base debt) and reads the
 * financial-account subjects; the v5 read of the same journal is unchanged.
 */
describe('translateV6', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  describe('ResidentTimeSettled read exactly', () => {
    const flow = (amount: number, id: string, direction: 'in' | 'out' = 'out'): BoundaryFlow => ({
      at: 1,
      transactionId: id,
      direction,
      amount,
      category: 'services',
      accountId: 'external:housing-maintenance',
      sector: 'external',
      reason: 'residential-upkeep',
    });

    test('the sub-cent residual goes to the largest flow; the whole equals the committed change', () => {
      const residual = {
        ...flow(0.0004, 'e:residual'),
        category: 'unclassified',
      } as BoundaryFlow;
      const flows = [flow(2, 'e:upkeep:a'), flow(5, 'e:upkeep:b'), residual];
      const exact = exactTimeSettlementFlows(flows, { changes: { moneySupply: 100 - 7.0004 } }, {
        moneySupply: 100,
      } as never);
      expect(exact.map((f) => f.transactionId)).toEqual(['e:upkeep:a', 'e:upkeep:b']);
      expect(exact.every((f) => f.category === 'services')).toBe(true);
      const net = exact.reduce((sum, f) => sum + (f.direction === 'in' ? f.amount : -f.amount), 0);
      expect(net).toBeCloseTo(-7.0004, 12);
      expect(exact[0]!.amount).toBe(2);
    });

    test('a change with no recorded entry becomes one services flow; no change, no flow', () => {
      expect(exactTimeSettlementFlows([], { changes: {} }, { moneySupply: 3 } as never)).toEqual(
        [],
      );
      const one = exactTimeSettlementFlows([], { changes: { moneySupply: 2.5 } }, {
        moneySupply: 3,
      } as never);
      expect(one).toHaveLength(1);
      expect(one[0]).toMatchObject({ direction: 'out', amount: 0.5, category: 'services' });
    });
  });

  describe('financial-account subjects', () => {
    test('public debt, the lender of last resort and deposit insurance are read apart', () => {
      expect(financialSubjectOf({ reason: 'public-debt-subscription' })).toBe(
        'financial:public-debt',
      );
      expect(financialSubjectOf({ accountId: 'external:lender-of-last-resort' })).toBe(
        'financial:lender-of-last-resort',
      );
      expect(financialSubjectOf({ reason: 'deposit-insurance-premium' })).toBe(
        'financial:deposit-insurance',
      );
      expect(financialSubjectOf({ reason: 'trade' })).toBeUndefined();
      const account = financialAccountOfFlows([
        {
          kind: 'boundary-flow',
          direction: 'in',
          amount: 100,
          category: 'transfers',
          reason: 'public-debt:issue',
        },
        {
          kind: 'boundary-flow',
          direction: 'out',
          amount: 30,
          category: 'transfers',
          reason: 'public-debt:coupon',
        },
        { kind: 'boundary-flow', direction: 'out', amount: 7, category: 'goods', reason: 'trade' },
      ]);
      expect(account.subjects['financial:public-debt']).toEqual({
        inflow: 100,
        outflow: 30,
        net: 70,
        count: 2,
      });
      expect(account.reclassifiedFromTransfers).toBe(130);
    });
  });
});
