/**
 * Batch B2 (`enterprise-org-v1`): runtime orchestration for:
 *   1. Piecework / output bonus settlement on `FactoryBatchCompleted` & `ResidentLaborCommitted`.
 *   2. What was made goes on the firm's counter.
 *   3. Delegated manager audit event helper.
 *
 * Pure money/inventory conservation: every payout and B2B payment uses a balanced
 * `createMoneyTransfer` (`@aivilization/economy`) with `moneySupplyDelta === 0`.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { evaluatePieceworkBonus } from '@aivilization/enterprise';
import {
  applyWorldEvent,
  factoryStateOf,
  makeEnterpriseOrgEvent,
  readEnterprisePieceBonusSettled,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { syncEnterpriseCounterShelvesNow } from '../enterprise/restockCadence';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

/** Build one `EnterpriseDelegatedActionRecorded` event for a delegated manager action. */
export function buildDelegatedActionEvent(input: {
  readonly world: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly action: string;
  readonly detail: string;
  readonly at?: number;
}): WorldEvent {
  const at = input.at ?? input.world.clock.now;
  return makeEnterpriseOrgEvent({
    id: `${input.requestId}:delegated-audit:${input.nextSequence}`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'EnterpriseDelegatedActionRecorded',
    occurredAt: at,
    sequence: input.nextSequence,
    payload: {
      enterpriseId: input.enterpriseId,
      actorId: input.actorId,
      action: input.action,
      detail: input.detail,
      at,
    },
  });
}

/**
 * Settle piecework / output bonuses for any `FactoryBatchCompleted` or `ResidentLaborCommitted`
 * (with `made.units > 0`) emitted during a step. Idempotent by `sourceId`.
 */
export function settlePieceworkBonusesForEvents(input: {
  readonly world: WorldProjection;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly emittedEvents: readonly WorldEvent[];
  readonly emittedStartIndex?: number;
  readonly nextSequence: number;
}): {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly nextSequence: number;
} {
  const startIndex = input.emittedStartIndex ?? 0;
  if (startIndex >= input.emittedEvents.length) {
    return { world: input.world, events: [], nextSequence: input.nextSequence };
  }
  let working = input.world;
  let seq = input.nextSequence;
  let outEvents: WorldEvent[] | undefined;
  // Lazy-allocated only when an eligible completion hits an enterprise with piecework bonus enabled.
  let seenSources: Set<string> | undefined;

  const tryPayBonus = (params: {
    readonly enterpriseId: string;
    readonly workerId: string;
    readonly sourceType: 'factory-batch' | 'labor-shift';
    readonly sourceId: string;
    readonly completedBatches: number;
    readonly at: number;
  }) => {
    if (params.completedBatches <= 0) return;
    const enterprise = working.enterprises[params.enterpriseId];
    if (enterprise === undefined) return;
    const perBatchCents = enterprise.operatingPolicy?.pieceBonusPerBatchCents ?? 0;
    if (perBatchCents <= 0) return;
    const worker = working.agents[params.workerId];
    if (worker === undefined) return;
    if (enterprise.status !== 'active' && enterprise.status !== 'insolvent') return;
    // Owners capture residual profit rather than paying themselves piecework bonuses.
    if (String(enterprise.ownerAgentId) === params.workerId) return;
    if (seenSources === undefined) {
      seenSources = new Set<string>(readEnterprisePieceBonusSettled(working));
    }
    if (seenSources.has(params.sourceId)) return;
    const { payableCents: bonusCents } = evaluatePieceworkBonus({
      perBatchCents,
      completedBatches: params.completedBatches,
      enterpriseCashCents: enterprise.balance,
    });
    if (bonusCents <= 0) return;
    const tx = createMoneyTransfer({
      transactionId: `${input.requestId}:piece-bonus:${params.sourceId}`,
      reason: `piecework-bonus:${params.enterpriseId}:${params.workerId}:${params.sourceId}`,
      from: economicAccount('enterprise', params.enterpriseId),
      to: economicAccount('agent', params.workerId),
      amount: bonusCents,
    });
    const ev = makeEnterpriseOrgEvent({
      id: `${input.requestId}:piece-bonus:${seq}`,
      simulationId: input.manifest.simulationId,
      commandId: input.requestId,
      type: 'EnterprisePieceBonusPaid',
      occurredAt: params.at,
      sequence: seq,
      payload: {
        enterpriseId: params.enterpriseId,
        workerId: params.workerId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        completedBatches: params.completedBatches,
        bonusCents,
        enterprisePreviousBalance: enterprise.balance,
        enterpriseNextBalance: enterprise.balance - bonusCents,
        workerPreviousBalance: worker.balance,
        workerNextBalance: worker.balance + bonusCents,
        transaction: tx,
        at: params.at,
      },
    });
    if (outEvents === undefined) outEvents = [];
    outEvents.push(ev);
    working = applyWorldEvent(working, ev);
    seenSources.add(params.sourceId);
    seq += 1;
  };

  for (let i = startIndex; i < input.emittedEvents.length; i += 1) {
    const event = input.emittedEvents[i]!;
    if (event.type === 'FactoryBatchCompleted' || event.type === 'FactoryBatchInterrupted') {
      const { payload } = event;
      const session = factoryStateOf(working).sessions[payload.sessionId];
      if (session === undefined) continue;
      tryPayBonus({
        enterpriseId: session.enterpriseId,
        workerId: session.workerId,
        sourceType: 'factory-batch',
        sourceId: `factory:${session.sessionId}`,
        completedBatches:
          'batches' in payload
            ? payload.batches
            : Math.max(1, Math.floor(session.evaluation.batches)),
        at: 'batches' in payload ? payload.interruptedAt : payload.completedAt,
      });
      continue;
    }
    if (event.type === 'ResidentLaborCommitted') {
      const payload = event.payload as {
        readonly enterpriseId: string;
        readonly sessionId: string;
        readonly labor?: {
          readonly session: {
            readonly actorId: string;
            readonly elapsedMs: number;
            readonly startedAt: number;
            readonly settledAt: number;
          };
        };
        readonly made?: {
          readonly units: number;
          readonly produced: Readonly<Record<string, number>>;
        };
      };
      if (payload.made === undefined || payload.made.units <= 0 || payload.labor === undefined) {
        continue;
      }
      tryPayBonus({
        enterpriseId: payload.enterpriseId,
        workerId: payload.labor.session.actorId,
        sourceType: 'labor-shift',
        sourceId: `labor:${payload.sessionId}:${payload.labor.session.elapsedMs}`,
        completedBatches: Math.floor(payload.made.units),
        at: payload.labor.session.settledAt,
      });
    }
  }

  return { world: working, events: outEvents ?? [], nextSequence: seq };
}

/** The piecework bonuses for the production of this step, and its goods put on the counter. */
export function advanceEnterpriseOrgCadences(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly emittedEvents: readonly WorldEvent[];
  readonly emittedStartIndex?: number;
}): OpenSocietyEffects | undefined {
  const bonuses = settlePieceworkBonusesForEvents({
    world: input.state.world,
    manifest: input.manifest,
    requestId: input.requestId,
    emittedEvents: input.emittedEvents,
    ...(input.emittedStartIndex === undefined
      ? {}
      : { emittedStartIndex: input.emittedStartIndex }),
    nextSequence: input.state.worldSequence + 1,
  });
  const events = [...bonuses.events];
  let { world, nextSequence } = bonuses;
  // What a firm has just made goes on its counter, up to what its owner wants there.
  const madeAt = new Set(
    input.emittedEvents
      .slice(input.emittedStartIndex ?? 0)
      .flatMap((event) =>
        event.type === 'FactoryBatchesDone' ||
        event.type === 'FactoryBatchCompleted' ||
        event.type === 'FactoryBatchInterrupted'
          ? [event.payload.sessionId]
          : [],
      ),
  );
  for (const sessionId of madeAt) {
    const session = factoryStateOf(world).sessions[sessionId];
    if (session?.source.kind !== 'recipe') continue;
    const wanted = world.enterprises[session.enterpriseId]?.operatingPolicy?.skus ?? {};
    const { outputs } = session.source;
    const shelved = syncEnterpriseCounterShelvesNow({
      world,
      simulationId: input.manifest.simulationId,
      enterpriseId: session.enterpriseId,
      skus: Object.fromEntries(
        Object.entries(wanted).filter(([good]) => Object.hasOwn(outputs, good)),
      ),
      at: world.clock.now,
      nextSequence,
      requestId: `${input.requestId}:made:${sessionId}`,
    });
    events.push(...shelved.events);
    ({ world, nextSequence } = shelved);
  }
  return events.length === 0 ? undefined : { worldEvents: events };
}
