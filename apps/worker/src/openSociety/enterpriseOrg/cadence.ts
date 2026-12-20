/**
 * Batch B2 (`enterprise-org-v1`): runtime orchestration for:
 *   1. Piecework / output bonus settlement on `FactoryBatchCompleted` & `ResidentLaborCommitted`.
 *   2. Standing B2B supply contract periodic settlement & breach alert delivery.
 *   3. Delegated manager audit event helper.
 *
 * Pure money/inventory conservation: every payout and B2B payment uses a balanced
 * `createMoneyTransfer` (`@aivilization/economy`) with `moneySupplyDelta === 0`.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  decideStandingSupplyCycle,
  evaluatePieceworkBonus,
  type StandingSupplyContract,
} from '@aivilization/enterprise';
import type { InformationEvent } from '@aivilization/information';
import {
  applyWorldEvent,
  factoryStateOf,
  makeEnterpriseOrgEvent,
  readEnterprisePieceBonusSettled,
  readStandingSupplyContracts,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { centsToYuan } from '../aiNative/selfHeal';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const DEFAULT_DAY_MS = 86_400_000;

/** Earliest future `nextDueAt` among active standing B2B supply contracts. O(1) when absent. */
export function nextEnterpriseOrgBoundary(world: WorldProjection): number | undefined {
  const raw = (
    world as WorldProjection & {
      readonly standingSupplyContracts?: Readonly<Record<string, StandingSupplyContract>>;
    }
  ).standingSupplyContracts;
  if (raw === undefined) return undefined;
  const now = world.clock.now;
  let next: number | undefined;
  for (const key in raw) {
    const contract = raw[key];
    if (contract === undefined || contract.status !== 'active') continue;
    if (contract.nextDueAt > now && (next === undefined || contract.nextDueAt < next)) {
      next = contract.nextDueAt;
    }
  }
  return next;
}

/** Resolve unit reference price (cents) of a commodity from active counters or market pool. */
function referenceUnitPriceCents(world: WorldProjection, commodity: string): number {
  const activeOffer = Object.values(world.residentCommerce?.offers ?? {})
    .filter((o) => o.active && o.commodity === commodity && o.unitPrice > 0)
    .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
  if (activeOffer !== undefined) return activeOffer.unitPrice;
  const pool = world.marketPools[commodity];
  if (pool !== undefined && pool.commodityReserve > 0 && pool.currencyReserve > 0) {
    return Math.max(1, Math.round(pool.currencyReserve / pool.commodityReserve));
  }
  return 0;
}

/**
 * Compute deterministic base value (cents) for `pieceBonusBps`:
 * prefers active counter/market reference value of produced goods; falls back to prorated wage.
 */
function computePieceworkBaseCents(input: {
  readonly world: WorldProjection;
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly produced: Readonly<Record<string, number>>;
  readonly durationMs: number;
  readonly dayLengthMs: number;
}): number {
  const { world, enterpriseId, workerId, produced, durationMs, dayLengthMs } = input;
  let goodsValueCents = 0;
  for (const [commodity, qty] of Object.entries(produced)) {
    if (!(qty > 0)) continue;
    const unitPrice = referenceUnitPriceCents(world, commodity);
    if (unitPrice > 0) goodsValueCents += Math.round(unitPrice * qty);
  }
  if (goodsValueCents > 0) return goodsValueCents;
  const enterprise = world.enterprises[enterpriseId];
  const dailyWageCents =
    enterprise?.employeeWageOffers?.[workerId] ?? enterprise?.jobPosting?.wageOffer ?? 0;
  if (dailyWageCents <= 0 || durationMs <= 0) return 0;
  return Math.max(1, Math.round((dailyWageCents * durationMs) / Math.max(1, dayLengthMs)));
}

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
  readonly dayLengthMs?: number;
}): {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly nextSequence: number;
} {
  const startIndex = input.emittedStartIndex ?? 0;
  if (startIndex >= input.emittedEvents.length) {
    return { world: input.world, events: [], nextSequence: input.nextSequence };
  }
  const dayLengthMs = input.dayLengthMs ?? DEFAULT_DAY_MS;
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
    readonly produced: Readonly<Record<string, number>>;
    readonly durationMs: number;
    readonly at: number;
  }) => {
    if (params.completedBatches <= 0) return;
    const enterprise = working.enterprises[params.enterpriseId];
    if (enterprise === undefined) return;
    const policy = enterprise.operatingPolicy;
    if (
      policy === undefined ||
      ((policy.pieceBonusBps ?? 0) <= 0 && (policy.pieceBonusPerBatchCents ?? 0) <= 0)
    ) {
      return;
    }
    const worker = working.agents[params.workerId];
    if (worker === undefined) return;
    if (enterprise.status !== 'active' && enterprise.status !== 'insolvent') return;
    // Owners capture residual profit rather than paying themselves piecework bonuses.
    if (String(enterprise.ownerAgentId) === params.workerId) return;
    if (seenSources === undefined) {
      seenSources = new Set<string>(readEnterprisePieceBonusSettled(working));
    }
    if (seenSources.has(params.sourceId)) return;
    const baseAmountCents = computePieceworkBaseCents({
      world: working,
      enterpriseId: params.enterpriseId,
      workerId: params.workerId,
      produced: params.produced,
      durationMs: params.durationMs,
      dayLengthMs,
    });
    const quote = evaluatePieceworkBonus({
      policy,
      baseAmountCents,
      completedBatches: params.completedBatches,
      enterpriseCashCents: enterprise.balance,
    });
    if (quote.payableBonusCents <= 0) return;
    const bonusCents = quote.payableBonusCents;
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
        baseAmountCents,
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
    if (event.type === 'FactoryBatchCompleted') {
      const payload = event.payload as {
        readonly sessionId: string;
        readonly completedAt: number;
      };
      const session = factoryStateOf(working).sessions[payload.sessionId];
      if (session === undefined) continue;
      const produced: Record<string, number> =
        session.evaluation.kind === 'recipe'
          ? { ...session.evaluation.produced }
          : {
              [session.source.kind === 'definition' ? session.source.definitionId : 'product']:
                session.evaluation.evaluation.output.quantity,
            };
      tryPayBonus({
        enterpriseId: session.enterpriseId,
        workerId: session.workerId,
        sourceType: 'factory-batch',
        sourceId: `factory:${session.sessionId}`,
        completedBatches: Math.max(1, Math.floor(session.evaluation.batches)),
        produced,
        durationMs: Math.max(0, session.endsAt - session.startedAt),
        at: payload.completedAt,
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
        produced: payload.made.produced,
        durationMs: Math.max(0, payload.labor.session.settledAt - payload.labor.session.startedAt),
        at: payload.labor.session.settledAt,
      });
    }
  }

  return { world: working, events: outEvents ?? [], nextSequence: seq };
}

/**
 * Advance all due standing B2B supply contracts strictly inside `(from, now]` (boundary by boundary)
 * AND settle piecework bonuses for any production completions emitted in this step.
 * Strict O(1) zero-allocation no-op when there are no active contracts and no eligible production events.
 */
export function advanceEnterpriseOrgCadences(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
  readonly emittedEvents?: readonly WorldEvent[];
  readonly emittedStartIndex?: number;
  readonly dayLengthMs?: number;
}): OpenSocietyEffects | undefined {
  let working = input.state.world;
  const startIndex = input.emittedStartIndex ?? 0;
  const hasEmitted = input.emittedEvents !== undefined && startIndex < input.emittedEvents.length;
  const rawContracts = (
    working as WorldProjection & {
      readonly standingSupplyContracts?: Readonly<Record<string, StandingSupplyContract>>;
    }
  ).standingSupplyContracts;
  if (!hasEmitted && rawContracts === undefined) return undefined;

  let seq = input.state.worldSequence + 1;
  const worldEvents: WorldEvent[] = [];
  const informationEvents: InformationEvent[] = [];

  // 1. Settle piecework bonuses on production completion events from this step.
  if (hasEmitted && input.emittedEvents !== undefined) {
    const bonusOut = settlePieceworkBonusesForEvents({
      world: working,
      manifest: input.manifest,
      requestId: input.requestId,
      emittedEvents: input.emittedEvents,
      emittedStartIndex: startIndex,
      nextSequence: seq,
      ...(input.dayLengthMs === undefined ? {} : { dayLengthMs: input.dayLengthMs }),
    });
    if (bonusOut.events.length > 0) {
      working = bonusOut.world;
      seq = bonusOut.nextSequence;
      for (const ev of bonusOut.events) worldEvents.push(ev);
    }
  }

  // 2. Settle due standing B2B supply contracts strictly boundary-by-boundary.
  if (rawContracts === undefined) {
    return worldEvents.length === 0 ? undefined : { worldEvents };
  }
  const contractIds = Object.values(rawContracts)
    .filter((c) => c.status === 'active' && c.nextDueAt <= input.now)
    .sort((a, b) => a.nextDueAt - b.nextDueAt || a.contractId.localeCompare(b.contractId, 'en'))
    .map((c) => c.contractId);

  for (const contractId of contractIds) {
    let guard = 0;
    while (guard < 64) {
      guard += 1;
      const contract: StandingSupplyContract | undefined =
        readStandingSupplyContracts(working)[contractId];
      if (
        contract === undefined ||
        contract.status !== 'active' ||
        contract.nextDueAt > input.now
      ) {
        break;
      }
      const dueAt = contract.nextDueAt;
      const seller = working.enterprises[contract.sellerEnterpriseId];
      const buyer = working.enterprises[contract.buyerEnterpriseId];
      const decision = decideStandingSupplyCycle({ contract, seller, buyer });
      if (decision.outcome === 'settled') {
        const tx = createMoneyTransfer({
          transactionId: `${input.requestId}:supply:${contractId}:c${decision.cycleIndex}`,
          reason: `standing-supply:${contractId}:${contract.buyerEnterpriseId}->${contract.sellerEnterpriseId}`,
          from: economicAccount('enterprise', contract.buyerEnterpriseId),
          to: economicAccount('enterprise', contract.sellerEnterpriseId),
          amount: decision.amountCents,
        });
        const ev = makeEnterpriseOrgEvent({
          id: `${input.requestId}:supply-settled:${contractId}:c${decision.cycleIndex}:${seq}`,
          simulationId: input.manifest.simulationId,
          commandId: input.requestId,
          type: 'StandingSupplyContractSettled',
          occurredAt: dueAt,
          sequence: seq,
          payload: {
            contractId,
            sellerEnterpriseId: contract.sellerEnterpriseId,
            buyerEnterpriseId: contract.buyerEnterpriseId,
            commodity: decision.commodity,
            quantity: decision.quantity,
            amountCents: decision.amountCents,
            cycleIndex: decision.cycleIndex,
            sellerPreviousBalance: seller!.balance,
            sellerNextBalance: seller!.balance + decision.amountCents,
            buyerPreviousBalance: buyer!.balance,
            buyerNextBalance: buyer!.balance - decision.amountCents,
            transaction: tx,
            at: dueAt,
          },
        });
        worldEvents.push(ev);
        working = applyWorldEvent(working, ev);
        seq += 1;
      } else {
        const alertEv = makeEnterpriseOrgEvent({
          id: `${input.requestId}:supply-alert:${contractId}:c${decision.cycleIndex}:${seq}`,
          simulationId: input.manifest.simulationId,
          commandId: input.requestId,
          type: 'StandingSupplyContractAlerted',
          occurredAt: dueAt,
          sequence: seq,
          payload: {
            contractId,
            sellerEnterpriseId: contract.sellerEnterpriseId,
            buyerEnterpriseId: contract.buyerEnterpriseId,
            sellerActorId: contract.sellerActorId,
            buyerActorId: contract.buyerActorId,
            commodity: contract.commodity,
            reason: decision.reason,
            neededQty: decision.neededQty,
            availableQty: decision.availableQty,
            neededCents: decision.neededCents,
            availableCents: decision.availableCents,
            cycleIndex: decision.cycleIndex,
            at: dueAt,
          },
        });
        worldEvents.push(alertEv);
        working = applyWorldEvent(working, alertEv);
        seq += 1;

        const reasonLabel =
          decision.reason === 'seller-short-stock'
            ? `卖方库存不足（需 ${decision.neededQty}，现有 ${decision.availableQty}）`
            : decision.reason === 'buyer-insufficient-cash'
              ? `买方账户余额不足（需 ${centsToYuan(decision.neededCents)} 元，现有 ${centsToYuan(decision.availableCents)} 元）`
              : '一方企业已停业或不存在';
        const noticeText = `【长期供货契约违约告警】契约 ${contractId} 第 ${decision.cycleIndex} 期「${contract.commodity} × ${decision.neededQty}」（应付 ${centsToYuan(decision.neededCents)} 元）交割失败：${reasonLabel}。`;
        const recipients = [...new Set([contract.sellerActorId, contract.buyerActorId])];
        for (const [rIdx, recipientId] of recipients.entries()) {
          const senderId =
            recipientId === contract.sellerActorId ? contract.buyerActorId : contract.sellerActorId;
          informationEvents.push({
            type: 'MessageSent',
            message: {
              id: `msg-supply-alert-${contractId}-c${decision.cycleIndex}-${rIdx}`,
              senderId,
              recipientId,
              content: noticeText,
              sentAt: dueAt,
            },
          });
        }
      }
    }
  }

  if (worldEvents.length === 0 && informationEvents.length === 0) return undefined;
  return {
    ...(worldEvents.length === 0 ? {} : { worldEvents }),
    ...(informationEvents.length === 0 ? {} : { informationEvents }),
  };
}
