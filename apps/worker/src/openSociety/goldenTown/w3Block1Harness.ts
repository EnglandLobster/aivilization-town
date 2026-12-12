import { residentFeaturePayload } from '../units/residentMoney';
import { matchingAcceptance } from '../agreements/agreedActHarness';
import { withAgreementsClause } from '../testFixtures/gen2Agreements';
/**
 * The scripted harness for W3 block Ⅰ on golden town v4 (evidence grade: scripted fixture).
 *
 * It founds a `county-v3` town (the definition that carries every block Ⅰ clause), adds the opening
 * slice the RFC names (an overdue enterprise and a second debtor, part of the slice, not behaviour),
 * and runs resident acts through the same `feature.invoke` operation functions the runtime
 * dispatches, committing each outcome through `applyOpenSocietyCommit` exactly as a journal commit
 * applies. Time advances by the world's own `SimulationTimeAdvanced` fact followed by the one W3
 * cadence call point. Every commit is kept, so the test replays the whole script from genesis.
 */
import { createEventEnvelope, canonicalJsonDigest } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import type { EnterpriseState } from '@aivilization/enterprise';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import { createTownManifest } from '../runProfile';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../state';
import { verifiedTownDefinition } from '../townDefinition';
import {
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyCommit,
  type OpenSocietyEffects,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '../types';
import type { FeatureOperationOutcome } from '../featureOperations';
import { runW3FeatureOperation } from '../w3FeatureOperations';
import { runW2bFeatureOperation, isW2bFeatureOperation } from '../w2bFeatureOperations';
import { isBatch4FeatureOperation, runBatch4FeatureOperation } from '../featureOperations';
import { advanceW3Cadences } from '../w3Cadences';

export const DAY = 86_400_000;

type OpeningEnterprise = Pick<
  EnterpriseState,
  | 'enterpriseId'
  | 'name'
  | 'ownerAgentId'
  | 'occupationName'
  | 'balance'
  | 'inventory'
  | 'employeeAgentIds'
> & { readonly wageArrears?: number };

/** Money every domestic account holds (residents, firms, treasury, bank, collectives, estates, public services; custody and land funds are in the public-services composition). */
function moneyHeld(state: OpenSocietyState): number {
  const composition = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: state.world.clock.now,
  }).composition;
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
}

/** The supply gap: held money minus the recorded supply (0 when conserved). */
export function moneyGap(state: OpenSocietyState): number {
  return moneyHeld(state) - state.world.moneySupply;
}

export function openingManifest(input: {
  readonly seed: string;
  /** The opening enterprises; their cash and wage arrears in yuan (written as a person would). */
  readonly enterprises: readonly OpeningEnterprise[];
  /** Cash a resident starts with on top, in yuan (written as a person would). */
  readonly topUps?: Readonly<Record<string, number>>;
}): OpenSocietyManifest {
  // gen2: the county-v3 town with the agreements clause, the one way two-party acts run.
  const base = withAgreementsClause(
    createTownManifest({ profile: 'county-v3', count: 150, seed: input.seed }),
  );
  const world = base.initialWorld;
  const enterprises = { ...world.enterprises };
  let added = 0;
  for (const opening of input.enterprises) {
    enterprises[opening.enterpriseId] = {
      ...opening,
      balance: opening.balance * 100,
      ...(opening.wageArrears === undefined ? {} : { wageArrears: opening.wageArrears * 100 }),
      maxEmployees: Math.max(4, opening.employeeAgentIds.length),
      status: 'active',
      foundedAt: 0,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
      ownershipShares: { [opening.ownerAgentId]: 1 },
    };
    added += opening.balance * 100;
  }
  const agents = { ...world.agents };
  for (const [agentId, amount] of Object.entries(input.topUps ?? {})) {
    const agent = agents[agentId];
    if (agent === undefined) throw new Error(`opening-unknown-agent:${agentId}`);
    agents[agentId] = { ...agent, balance: agent.balance + amount * 100 };
    added += amount * 100;
  }
  return {
    ...base,
    initialWorld: { ...world, agents, enterprises, moneySupply: world.moneySupply + added },
  };
}

type ScriptStep = {
  readonly actorId: string;
  readonly operation: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly committed: boolean;
};

/** A deterministic script runner over one town's state and commit list. */
export function scriptRunner(manifest: OpenSocietyManifest) {
  const definition = verifiedTownDefinition(manifest);
  let state = initialOpenSocietyState(manifest);
  const genesis = state;
  const commits: OpenSocietyCommit[] = [];
  const gaps: number[] = [moneyGap(state)];
  const steps: ScriptStep[] = [];
  let n = 0;

  const commit = (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ): void => {
    const record = {
      ...effects,
      schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
      sequence: state.revision + 1,
      actorId,
      requestId,
      fingerprint: canonicalJsonDigest({ capability, requestId }),
      at: state.world.clock.now,
      capability,
      result: {
        ok: true,
        data,
        revision: state.revision + 1,
        simulationTime: state.world.clock.now,
      },
      previousHash: commits.at(-1)?.hash ?? 'genesis',
      hash: canonicalJsonDigest({ sequence: state.revision + 1, capability, requestId }),
    } as OpenSocietyCommit;
    state = applyOpenSocietyCommit(state, record);
    commits.push(record);
    gaps.push(moneyGap(state));
  };

  const outcomeFor = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown>,
    requestId: string,
  ) => {
    // A script writes its payloads as a resident does (元); the operations take cents.
    const context = {
      state,
      manifest,
      definition,
      actorId,
      requestId,
      payload: residentFeaturePayload(payload),
    };
    // gen2: the counterparty's matching call of a two-party act accepts the open offer.
    const accepted = matchingAcceptance({ ...context, operation });
    if (accepted !== undefined) return accepted;
    // Every W3 block's operation (W3.F): the same unified dispatch the runtime uses.
    const w3 = runW3FeatureOperation(operation, context);
    if (w3 !== undefined) return w3;
    if (isW2bFeatureOperation(operation)) return runW2bFeatureOperation(operation, context);
    if (isBatch4FeatureOperation(operation)) return runBatch4FeatureOperation(operation, context);
    return {
      kind: 'refused',
      reason: `feature-operation-not-wired:${operation}`,
    } as FeatureOperationOutcome;
  };

  /** One `feature.invoke`: a refusal commits nothing; a read commits nothing; a commit applies. */
  const invoke = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown> = {},
  ): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly data?: Record<string, unknown>;
  } => {
    const requestId = `w3b1-${++n}`;
    const before = state.revision;
    const outcome = outcomeFor(actorId, operation, payload, requestId);
    if (outcome.kind === 'refused') {
      steps.push({ actorId, operation, ok: false, reason: outcome.reason, committed: false });
      if (state.revision !== before) throw new Error('refusal-committed');
      return { ok: false, reason: outcome.reason };
    }
    if (outcome.kind === 'read') {
      steps.push({ actorId, operation, ok: true, committed: false });
      return { ok: true, data: outcome.data as Record<string, unknown> };
    }
    commit(actorId, requestId, outcome.capability, outcome.effects, outcome.data);
    steps.push({ actorId, operation, ok: true, committed: true });
    return { ok: true, data: outcome.data as Record<string, unknown> };
  };

  /** A scripted opening fact (part of the slice, applied before any resident act). */
  const openingFacts = (
    facts: readonly { readonly type: string; readonly payload: unknown }[],
  ): void => {
    const requestId = `w3b1-opening-${++n}`;
    const events = facts.map(
      (fact, index) =>
        createEventEnvelope({
          id: `${requestId}:${index}`,
          simulationId: manifest.simulationId,
          commandId: requestId,
          type: fact.type,
          occurredAt: state.world.clock.now,
          sequence: state.worldSequence + 1 + index,
          payload: fact.payload,
        }) as unknown as WorldEvent,
    );
    commit('script-opening', requestId, 'w3b1.opening', { worldEvents: events }, null);
  };

  /** Advance the clock by the world's own fact, then run the one W3 cadence call point. */
  const advance = (ms: number, segments = 1): void => {
    for (let index = 0; index < segments; index += 1) {
      const from = state.world.clock.now;
      const deltaMs = Math.floor(ms / segments);
      const requestId = `w3b1-advance-${++n}`;
      const event = createEventEnvelope({
        id: `${requestId}:time`,
        simulationId: manifest.simulationId,
        commandId: requestId,
        type: 'SimulationTimeAdvanced',
        occurredAt: from + deltaMs,
        sequence: state.worldSequence + 1,
        payload: {
          previous: state.world.clock,
          next: { ...state.world.clock, now: from + deltaMs },
          deltaMs,
          socialRelationDecayPolicyVersion: 'social-relation-decay-v1',
        },
      }) as unknown as WorldEvent;
      commit('system', requestId, 'w3b1.advance', { worldEvents: [event] }, null);
      const cadence = advanceW3Cadences({
        state,
        manifest,
        requestId: `${requestId}-cadence`,
        from,
        now: state.world.clock.now,
      });
      if (cadence !== undefined)
        commit('system', `${requestId}-cadence`, 'w3b1.cadence', cadence, null);
    }
  };

  return {
    get state() {
      return state;
    },
    manifest,
    genesis,
    commits,
    gaps,
    steps,
    definition,
    invoke,
    openingFacts,
    advance,
  };
}

/** Replay every commit from genesis through the same applier; returns the final state. */
export function replayFromGenesis(
  genesis: OpenSocietyState,
  commits: readonly OpenSocietyCommit[],
): OpenSocietyState {
  let state = genesis;
  for (const commit of commits)
    state = applyOpenSocietyCommit(state, JSON.parse(JSON.stringify(commit)) as OpenSocietyCommit);
  return state;
}
