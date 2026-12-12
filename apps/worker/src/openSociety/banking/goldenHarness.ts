import { residentFeaturePayload } from '../units/residentMoney';
import { matchingAcceptance } from '../agreements/agreedActHarness';
import { withAgreementsClause } from '../testFixtures/gen2Agreements';
/**
 * The scripted harness for W4 block Ⅰ (evidence grade: scripted fixture, never a live town).
 *
 * It founds a `county-v3` town (the definition that carries the W3 insolvency procedure, custody,
 * the charter kernel and live cadences) whose definition gains the W4 banking part, through the
 * ordinary manifest founding (so `foundW4WorldSlices` charters the opening banks), and runs
 * resident acts through the same `feature.invoke` dispatch the runtime uses (W4 first, then W3),
 * committing each outcome through `applyOpenSocietyCommit` exactly as a journal commit applies.
 * Time advances by the world's own `SimulationTimeAdvanced` fact followed by the W3 and the W4
 * cadence call points. Every commit is kept, so the test replays the script from genesis.
 *
 * After every commit it reads the two-tier money invariants: BC1 (money held, every commercial
 * vault included, equals the recorded supply to the cent), BC2 (every bank balances to the cent)
 * and BC4 (the monetary aggregates fold passes its own identities).
 */
import { createEventEnvelope, canonicalJsonDigest } from '@aivilization/sim-core';
import {
  commercialBankSheet,
  commercialDepositTotals,
  w4BankingStateOf,
  type TownDefinition,
  type W4BankingTerms,
  type WorldEvent,
} from '@aivilization/world';
import { bankBalanceSheetGap } from '@aivilization/credit';
import { computeMonetaryAggregates, type MonetaryAggregates } from '@aivilization/economy';
import { countyTownV3DefinitionFor } from '@aivilization/content/countyTown2024V3';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import { createOpenSocietyManifest } from '../manifest';
import { COUNTY_V2_COMMERCE, TOWN_FEATURES } from '../runProfile';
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
import { runW4FeatureOperation } from '../w4FeatureOperations';
import { isBatch4FeatureOperation, runBatch4FeatureOperation } from '../featureOperations';
import { advanceW3Cadences } from '../w3Cadences';
import { advanceW4Cadences } from '../w4Cadences';

export const DAY = 86_400_000;

/**
 * Money every domestic account holds, every commercial bank vault included (BC1): since W4.F the
 * economic composition counts the vaults itself (inside `publicServices`'s sidecar sum).
 */
function moneyHeldWithBanks(state: OpenSocietyState): number {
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

/** BC1 in cents: held − supply (0 when conserved). */
function moneyGapCents(state: OpenSocietyState): number {
  return moneyHeldWithBanks(state) - state.world.moneySupply;
}

/** BC2: the largest per-bank imbalance in cents (0 when every bank balances). */
function worstBankGapCents(state: OpenSocietyState): number {
  let worst = 0;
  for (const bank of Object.values(w4BankingStateOf(state.world).banks))
    worst = Math.max(worst, Math.abs(bankBalanceSheetGap(commercialBankSheet(bank))));
  return worst;
}

/** BC4: the aggregates of the instant (the fold asserts its identities). */
export function monetaryAggregatesOf(state: OpenSocietyState): MonetaryAggregates {
  const totals = commercialDepositTotals(state.world);
  const publicReserves = state.world.bank?.balance ?? 0;
  return computeMonetaryAggregates({
    m0Cents: state.world.moneySupply,
    reservesCents: totals.reservesCents + publicReserves,
    demandDepositsCents: totals.demandCents,
    termDepositsCents: totals.termCents,
  });
}

type OpeningEnterprise = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: string;
  readonly balance: number;
  readonly employeeAgentIds?: readonly string[];
  readonly wageArrears?: number;
  readonly inventory?: Readonly<Record<string, number>>;
};

/** The county-v3 definition with a W4 banking part (a new definition id: the content changed). */
export function bankingDefinition(seed: string, banking: W4BankingTerms): TownDefinition {
  const base = countyTownV3DefinitionFor(150, seed);
  return { ...base, id: `${base.id}+w4-banking-golden`, w4: { banking } };
}

/** Found the town through the ordinary manifest path, then add the opening slice (genesis only). */
export function bankingManifest(input: {
  readonly seed: string;
  readonly definition: TownDefinition;
  readonly enterprises?: readonly OpeningEnterprise[];
  /** Cash a resident starts with on top, in yuan (written as a person would). */
  readonly topUps?: Readonly<Record<string, number>>;
}): OpenSocietyManifest {
  const founded = createOpenSocietyManifest({
    count: 150,
    seed: input.seed,
    definition: input.definition,
    ...TOWN_FEATURES,
    ...COUNTY_V2_COMMERCE,
  });
  // gen2: with the agreements clause, the one way two-party acts run on the main line.
  const base = withAgreementsClause({
    ...founded,
    provenance: { ...founded.provenance, runProfile: 'county-v3' },
  });
  const world = base.initialWorld;
  const enterprises = { ...world.enterprises };
  let added = 0;
  for (const opening of input.enterprises ?? []) {
    enterprises[opening.enterpriseId] = {
      enterpriseId: opening.enterpriseId,
      name: opening.name,
      ownerAgentId: opening.ownerAgentId as never,
      occupationName: 'banking',
      balance: opening.balance,
      inventory: { ...(opening.inventory ?? {}) },
      maxEmployees: 4,
      employeeAgentIds: [...(opening.employeeAgentIds ?? [])] as never,
      ...(opening.wageArrears === undefined ? {} : { wageArrears: opening.wageArrears }),
      status: 'active',
      foundedAt: 0,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
      ownershipShares: { [opening.ownerAgentId]: 1 },
    };
    added += opening.balance;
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

/** The electorate of a founded county-v3 town, sorted (stable roles for a script). */
export function electorateOf(manifest: OpenSocietyManifest): string[] {
  const residents = manifest.initialWorld.publicGovernance?.authority.grant.residents ?? [];
  return [...residents].sort();
}

type BankingCheck = {
  readonly revision: number;
  readonly moneyGapCents: number;
  readonly bankGapCents: number;
  readonly m2Cents: number;
};

/** A deterministic script runner over one town's state and commit list. */
export function bankingScriptRunner(manifest: OpenSocietyManifest) {
  const definition = verifiedTownDefinition(manifest);
  let state = initialOpenSocietyState(manifest);
  const genesis = state;
  const commits: OpenSocietyCommit[] = [];
  const checks: BankingCheck[] = [];
  let n = 0;

  const check = () => {
    checks.push({
      revision: state.revision,
      moneyGapCents: moneyGapCents(state),
      bankGapCents: worstBankGapCents(state),
      m2Cents: monetaryAggregatesOf(state).m2Cents,
    });
  };
  check();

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
    check();
  };

  const outcomeFor = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown>,
    requestId: string,
  ): FeatureOperationOutcome => {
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
    const outcome =
      matchingAcceptance({ ...context, operation }) ??
      runW4FeatureOperation(operation, context) ??
      runW3FeatureOperation(operation, context);
    if (outcome !== undefined) return outcome;
    if (isBatch4FeatureOperation(operation)) return runBatch4FeatureOperation(operation, context);
    return { kind: 'refused', reason: `feature-operation-not-wired:${operation}` };
  };

  /** One `feature.invoke`: a refusal or a read commits nothing; a commit applies. */
  const invoke = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown> = {},
  ): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly data?: Record<string, unknown>;
  } => {
    const requestId = `w4b1-${++n}`;
    const before = state.revision;
    const outcome = outcomeFor(actorId, operation, payload, requestId);
    if (outcome.kind === 'refused') {
      if (state.revision !== before) throw new Error('refusal-committed');
      return { ok: false, reason: outcome.reason };
    }
    if (outcome.kind === 'read') return { ok: true, data: outcome.data as Record<string, unknown> };
    commit(actorId, requestId, outcome.capability, outcome.effects, outcome.data);
    return { ok: true, data: outcome.data as Record<string, unknown> };
  };

  /** A scripted opening fact (part of the slice, applied before any resident act). */
  const openingFacts = (facts: readonly { readonly type: string; readonly payload: unknown }[]) => {
    const requestId = `w4b1-opening-${++n}`;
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
    commit('script-opening', requestId, 'w4b1.opening', { worldEvents: events }, null);
  };

  /** Advance the clock by the world's own fact, then the W3 and the W4 cadence call points. */
  const advance = (ms: number, segments = 1): void => {
    for (let index = 0; index < segments; index += 1) {
      const from = state.world.clock.now;
      const deltaMs = Math.floor(ms / segments);
      const requestId = `w4b1-advance-${++n}`;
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
      commit('system', requestId, 'w4b1.advance', { worldEvents: [event] }, null);
      const w3 = advanceW3Cadences({
        state,
        manifest,
        requestId: `${requestId}-w3`,
        from,
        now: state.world.clock.now,
      });
      if (w3 !== undefined) commit('system', `${requestId}-w3`, 'w4b1.w3-cadence', w3, null);
      const w4 = advanceW4Cadences({
        state,
        manifest,
        requestId: `${requestId}-w4`,
        from,
        now: state.world.clock.now,
      });
      if (w4 !== undefined) commit('system', `${requestId}-w4`, 'w4b1.w4-cadence', w4, null);
    }
  };

  return {
    get state() {
      return state;
    },
    manifest,
    definition,
    genesis,
    commits,
    checks,
    invoke,
    openingFacts,
    advance,
  };
}

/** Replay every commit from genesis through the same applier; returns the final state. */
export function replayBankingFromGenesis(
  genesis: OpenSocietyState,
  commits: readonly OpenSocietyCommit[],
): OpenSocietyState {
  let state = genesis;
  for (const commit of commits)
    state = applyOpenSocietyCommit(state, JSON.parse(JSON.stringify(commit)) as OpenSocietyCommit);
  return state;
}
