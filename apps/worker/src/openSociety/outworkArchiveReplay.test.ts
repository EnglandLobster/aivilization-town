/**
 * Old archives replay on the new trunk: a town founded with `outwork-v1` keeps its recorded
 * definition (outside pocket, dedicated remittance and remittance fee) and replays unchanged,
 * while a new gen2 town defaults to `outwork-v2`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  OUTWORK_V1_VERSION,
  readOutworkByAgent,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import { digest } from './jsonCommitments';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { balanceOfPaymentsOfTown } from './boundary/offline';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const HOUR_MS = 3_600_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function legacyOutworkManifest() {
  const current = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'outwork-archive-replay',
  });
  const definition = current.townDefinition;
  if (definition?.gen2?.outwork === undefined) throw new Error('expected county-g2 outwork');
  const oldOutwork = {
    ...definition.gen2.outwork,
    version: OUTWORK_V1_VERSION,
    destinations: definition.gen2.outwork.destinations.map((dest, index) => ({
      ...dest,
      remitFeeCents: index === 0 ? 0 : 500,
    })),
  };
  const oldDefinition: TownDefinition = {
    ...definition,
    gen2: { ...definition.gen2, outwork: oldOutwork },
  };
  return {
    ...current,
    townDefinition: oldDefinition,
    provenance: {
      ...current.provenance,
      townDefinition: townDefinitionReference(oldDefinition),
    },
  };
}

function advance(runtime: OpenSocietyRuntime, minutes: number, tag: string): void {
  let remaining = minutes * 60_000;
  let seq = 0;
  while (remaining > 0) {
    const step = Math.min(remaining, HOUR_MS);
    const result = runtime.advanceTime(step, `${tag}-${++seq}`);
    expect(result.ok, result.error).toBe(true);
    remaining -= step;
  }
}

describe('outwork archive compatibility', () => {
  test('a town founded on outwork-v1 keeps the outside pocket, dedicated remittance and replay', () => {
    const root = mkdtempSync(join(tmpdir(), 'outwork-archive-replay-'));
    roots.push(root);
    const manifest = legacyOutworkManifest();
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const terms = runtime.manifest.townDefinition?.gen2?.outwork;
    expect(terms?.version).toBe(OUTWORK_V1_VERSION);
    const dest = terms?.destinations.find((entry) => entry.id === 'prefecture-factory');
    if (terms === undefined || dest === undefined) throw new Error('missing old outwork terms');
    const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
    const agents = Object.values(runtime.state.world.agents);
    const agreements = runtime.state.agreements;
    const hasOpenDebt = (id: string) =>
      Object.values(agreements?.obligations ?? {}).some(
        (obligation) => obligation.debtorId === id && obligation.status === 'open',
      );
    const owners = new Set(
      Object.values(runtime.state.world.enterprises).map((enterprise) => enterprise.ownerAgentId),
    );
    const actor = agents
      .filter(
        (agent) =>
          agent.job === null &&
          agent.balance >= dest.oneWayFareCents &&
          legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
          runtime.state.lifeCourse?.residents[agent.agentId]?.stage === 'adult' &&
          !hasOpenDebt(agent.agentId) &&
          !owners.has(agent.agentId),
      )
      .sort((a, b) => a.agentId.localeCompare(b.agentId))[0];
    if (actor === undefined) throw new Error('no eligible outwork actor');
    const recipient = agents
      .sort((a, b) => a.agentId.localeCompare(b.agentId))
      .find((agent) => agent.agentId !== actor.agentId);
    if (recipient === undefined) throw new Error('no remittance recipient');
    const actorId = actor.agentId;
    const recipientId = recipient.agentId;
    const startBalance = actor.balance;
    const call = (arguments_: Record<string, unknown>, requestId: string) => {
      runtime.beginTurn(actorId);
      try {
        return runtime.invoke(actorId, { name: 'world.outwork', arguments: arguments_, requestId });
      } finally {
        runtime.finishTurn(actorId, { summary: 'old outwork' });
      }
    };

    const depart = call(
      { action: 'depart', destinationId: dest.id, days: 5 },
      'old-outwork-depart',
    );
    expect(depart.ok, depart.error).toBe(true);
    advance(runtime, 72 * 60, 'old-outwork-work');
    const recWorking = runtime.state.world as {
      outworkByAgent?: Record<
        string,
        { version?: string; outsideBalanceCents?: number; settledDays: number }
      >;
    };
    const working = recWorking.outworkByAgent?.[actorId];
    expect(working?.version).toBeUndefined();
    expect(working?.outsideBalanceCents).toBe(2 * netDaily);
    expect(working?.settledDays).toBe(2);

    const recipientBefore = runtime.state.world.agents[recipientId]!.balance;
    const supplyBefore = runtime.state.world.moneySupply;
    const remit = call({ action: 'remit', recipientId, amount: 100 }, 'old-outwork-remit');
    expect(remit.ok, remit.error).toBe(true);
    expect(runtime.state.world.agents[recipientId]!.balance - recipientBefore).toBe(10_000);
    expect(runtime.state.world.moneySupply - supplyBefore).toBe(10_000);
    expect(
      (runtime.state.world as typeof recWorking).outworkByAgent?.[actorId]?.outsideBalanceCents,
    ).toBe(2 * netDaily - 10_000);

    // Advance past the planned return and travel: outside savings are brought home and recorded
    // on the old ledger, not left as an unclosed v1 record.
    advance(runtime, 3 * 24 * 60 + 5 * 60, 'old-outwork-return');
    expect((runtime.state.world as typeof recWorking).outworkByAgent?.[actorId]).toBeUndefined();
    expect(runtime.state.world.agents[actorId]!.locationId).toBe(terms.gatewayLocationId);
    const broughtHome = 5 * netDaily - 10_000 - dest.oneWayFareCents;
    expect(runtime.state.world.agents[actorId]!.balance - startBalance).toBe(
      broughtHome - dest.oneWayFareCents,
    );
    const outworkEvents = runtime.journal
      .readCommits(1, runtime.journal.commitCount)
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter((event) => event.type.startsWith('ResidentOutwork'))
      .map((event) => event.type);
    expect(outworkEvents).toContain('ResidentOutworkDeparted');
    expect(outworkEvents).toContain('ResidentOutworkArrivedOutside');
    expect(outworkEvents.filter((type) => type === 'ResidentOutworkWageSettled')).toHaveLength(5);
    expect(outworkEvents).toContain('ResidentOutworkRemitted');
    expect(outworkEvents).toContain('ResidentOutworkReturnStarted');
    expect(outworkEvents).toContain('ResidentOutworkReturned');
    const live = digest(runtime.state);
    runtime.close();
    runtimes.length = 0;
    const reopened = new OpenSocietyRuntime(root);
    runtimes.push(reopened);
    expect(digest(reopened.state)).toBe(live);
    expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
  }, 60_000);

  test('a new gen2 town defaults to outwork-v2', () => {
    const root = mkdtempSync(join(tmpdir(), 'outwork-v2-default-'));
    roots.push(root);
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'outwork-v2-default',
    });
    expect(manifest.townDefinition?.gen2?.outwork?.version).toBe('outwork-v2');
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    expect(runtime.manifest.townDefinition?.gen2?.outwork?.version).toBe('outwork-v2');
  }, 60_000);

  test('150 residents over 7 days with an outworker conserve money, balance BoP and replay', () => {
    const root = mkdtempSync(join(tmpdir(), 'outwork-v2-150-7d-'));
    roots.push(root);
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 150,
      seed: 'outwork-v2-150-7d',
    });
    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const terms = runtime.manifest.townDefinition?.gen2?.outwork;
    if (terms === undefined) throw new Error('missing outwork terms');
    const dest = terms.destinations.find((entry) => entry.id === 'prefecture-factory');
    if (dest === undefined) throw new Error('missing outwork destination');
    const agreements = runtime.state.agreements;
    const hasOpenDebt = (id: string) =>
      Object.values(agreements?.obligations ?? {}).some(
        (obligation) => obligation.debtorId === id && obligation.status === 'open',
      );
    const owners = new Set(
      Object.values(runtime.state.world.enterprises).map((enterprise) => enterprise.ownerAgentId),
    );
    const actor = Object.values(runtime.state.world.agents)
      .filter(
        (agent) =>
          agent.job === null &&
          agent.balance >= dest.oneWayFareCents &&
          legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
          runtime.state.lifeCourse?.residents[agent.agentId]?.stage === 'adult' &&
          !hasOpenDebt(agent.agentId) &&
          !owners.has(agent.agentId),
      )
      .sort((a, b) => a.agentId.localeCompare(b.agentId))[0];
    if (actor === undefined) throw new Error('no eligible outwork actor');
    const startMoney = runtime.state.world.moneySupply;
    const startSequence = runtime.state.revision;
    runtime.beginTurn(actor.agentId);
    let departed;
    try {
      departed = runtime.invoke(actor.agentId, {
        name: 'world.outwork',
        arguments: { action: 'depart', destinationId: dest.id, days: 5 },
        requestId: 'outwork-150-7d-depart',
      });
    } finally {
      runtime.finishTurn(actor.agentId, { summary: '去外地打工' });
    }
    expect(departed.ok, departed.error).toBe(true);

    const hourMs = 3_600_000;
    const endAt = runtime.state.world.clock.now + 7 * 24 * hourMs;
    let seq = 0;
    while (runtime.state.world.clock.now < endAt) {
      const remaining = endAt - runtime.state.world.clock.now;
      const step = Math.min(remaining, 6 * hourMs);
      const outcome = runtime.advanceTime(step, `outwork-150-7d-${++seq}`);
      expect(outcome.ok, outcome.error).toBe(true);
    }

    expect(runtime.state.world.clock.now).toBe(endAt);
    expect(readOutworkByAgent(runtime.state.world)?.[actor.agentId]).toBeUndefined();
    expect(runtime.state.world.agents[actor.agentId]!.locationId).toBe(terms.gatewayLocationId);

    const { composition } = createEconomicCompositionPayload({
      projection: runtime.state.world,
      recordedAt: runtime.state.world.clock.now,
    });
    const domesticMoney =
      composition.agents +
      composition.enterprises +
      composition.treasury +
      composition.bank +
      (composition.collectives ?? 0) +
      (composition.estates ?? 0) +
      (composition.publicServices ?? 0);
    expect(domesticMoney).toBe(runtime.state.world.moneySupply);

    const outworkEvents = runtime.journal
      .readCommits(1, runtime.journal.commitCount)
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter(
        (event) => event.sequence > startSequence && event.type.startsWith('ResidentOutwork'),
      );
    expect(
      outworkEvents.filter((event) => event.type === 'ResidentOutworkWageSettled'),
    ).toHaveLength(5);
    expect(outworkEvents.filter((event) => event.type === 'ResidentOutworkReturned')).toHaveLength(
      1,
    );

    const moneyDelta = runtime.state.world.moneySupply - startMoney;
    const bop = balanceOfPaymentsOfTown(root);
    expect(bop.reconciliation.reconciled).toBe(true);
    expect(bop.reconciliation.residual).toBe(0);
    expect(bop.reconciliation.moneySupplyChange).toBe(moneyDelta);
    expect(bop.reconciliation.boundaryNet).toBe(moneyDelta);
    expect(bop.monetaryAuthority.net).toBe(0);
    expect(bop.unclassified.count).toBe(0);
    expect(bop.unclassified.amount).toBe(0);

    const live = digest(runtime.state);
    runtime.close();
    runtimes.length = 0;
    const reopened = new OpenSocietyRuntime(root);
    runtimes.push(reopened);
    expect(digest(reopened.state)).toBe(live);
    expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
  }, 180_000);
});
