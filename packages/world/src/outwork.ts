import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  asAgentId,
  asLocationId,
  createEventEnvelope,
  isCents,
  type AgentId,
  type CommandEnvelope,
} from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { rejectCommand } from './handlers/shared';

type WorldProjectionWithOutwork = WorldProjection & {
  readonly outworkByAgent?: Readonly<Record<string, OutworkRecord>>;
};

export function readOutworkByAgent(
  projection: WorldProjection,
): Readonly<Record<string, OutworkRecord>> | undefined {
  return (projection as WorldProjectionWithOutwork).outworkByAgent;
}

export function writeOutworkByAgent(
  projection: WorldProjection,
  outworkByAgent: Readonly<Record<string, OutworkRecord>>,
): WorldProjection {
  return { ...projection, outworkByAgent } as WorldProjectionWithOutwork;
}

/**
 * Gen2 out-of-town migrant work.
 *
 * `outwork-v1` (old archives, kept for replay): daily net wages accrue on a separate outside
 * ledger (`outsideBalanceCents`), remittances use a dedicated `remit` action with a fee, and the
 * remaining outside balance is brought home on return.
 *
 * `outwork-v2` (new gen2 towns, default): the daily net wage (wage minus outside room and board)
 * is paid straight into the resident's own account (`external` -> `agent`), the outbound and
 * return fares are ordinary external transport payments from the resident's account, and sending
 * money home is just the normal payment transfer. There is no outside pocket, no dedicated
 * remittance action, no remittance fee and no brought-home balance.
 *
 * Domestic `moneySupply` changes only on explicit external boundary crossings, each through a
 * balanced `AccountingTransaction`: fares (`agent` -> `external`), daily net wages (`external` ->
 * `agent`), and in v1 only remittances and brought-home savings.
 */
export const OUTWORK_V1_VERSION = 'outwork-v1' as const;
export const OUTWORK_VERSION = 'outwork-v2' as const;
export const OUTWORK_VERSIONS = [OUTWORK_V1_VERSION, OUTWORK_VERSION] as const;
export type OutworkVersion = (typeof OUTWORK_VERSIONS)[number];

const DAY_MS = 86_400_000;

export type OutworkDestination = {
  readonly id: string;
  readonly name: string;
  readonly distanceKm: number;
  readonly oneWayTravelMs: number;
  readonly oneWayFareCents: number;
  readonly dailyWageCents: number;
  readonly dailyLivingCostCents: number;
  readonly minStayDays: number;
  readonly maxStayDays: number;
  /** outwork-v1 only: fee charged on a dedicated remittance; absent in outwork-v2. */
  readonly remitFeeCents?: number;
};

export type OutworkTerms = {
  readonly version: OutworkVersion;
  readonly gatewayLocationId: string;
  readonly destinations: readonly OutworkDestination[];
};

export type OutworkPhase =
  | 'departing'
  | 'working'
  | 'returning'
  /** outwork-v2 only: on the way home for a temporary visit (outside job kept). */
  | 'homeward'
  /** outwork-v2 only: staying in town temporarily; outside job record kept open. */
  | 'on-leave'
  /** outwork-v2 only: on the way back to the outside job after the visit. */
  | 'returning-to-work';

export type OutworkRecord = {
  readonly agentId: AgentId;
  readonly destinationId: string;
  readonly destinationName: string;
  readonly gatewayLocationId: string;
  readonly phase: OutworkPhase;
  readonly departedAt: number;
  readonly arrivedOutsideAt: number;
  readonly plannedReturnDepartAt: number;
  readonly returningAt?: number;
  readonly returnsAt?: number;
  /** outwork-v2 temporary home leave: when the visit's trip home started and arrives. */
  readonly homeLeaveStartedAt?: number;
  readonly arrivesHomeAt?: number;
  /** outwork-v2: trip back to the outside job after a temporary visit. */
  readonly returnToWorkStartedAt?: number;
  readonly returnsToWorkAt?: number;
  /**
   * outwork-v2: start of the current working segment and days already settled before it. Absent
   * on the first segment (old records and initial departure), where the first segment starts at
   * `arrivedOutsideAt` with zero settled days.
   */
  readonly workSegmentStartedAt?: number;
  readonly settledDaysBeforeSegment?: number;
  readonly stayDays: number;
  readonly oneWayTravelMs: number;
  readonly oneWayFareCents: number;
  readonly dailyWageCents: number;
  readonly dailyLivingCostCents: number;
  readonly settledDays: number;
  readonly totalEarnedCents: number;
  readonly totalLivingCostCents: number;
  /** `outwork-v2` marker; old archived records omit it and replay as v1. */
  readonly version?: typeof OUTWORK_VERSION;
  /** outwork-v1 only: remittance fee; outside daily balance; total remitted home. */
  readonly remitFeeCents?: number;
  readonly outsideBalanceCents?: number;
  readonly totalRemittedCents?: number;
};

/** True when a record was written by `outwork-v2` (old archived records are v1). */
export function isOutworkV2Record(record: OutworkRecord): boolean {
  return record.version === OUTWORK_VERSION;
}

export type AgentOutworkPayload =
  | {
      readonly action: 'depart';
      readonly destinationId: string;
      readonly days: number;
    }
  | {
      readonly action: 'remit';
      readonly recipientId: string;
      readonly amount: number;
    }
  | {
      readonly action: 'return';
    }
  | {
      readonly action: 'leave';
    }
  | {
      readonly action: 'return-to-work';
    }
  | {
      readonly action: 'stay';
    };

export type ResidentOutworkDepartedPayload = {
  readonly agentId: AgentId;
  readonly record: OutworkRecord;
  readonly fareCents: number;
  readonly transaction?: AccountingTransaction;
};

export type ResidentOutworkArrivedOutsidePayload = {
  readonly agentId: AgentId;
  readonly destinationId: string;
  readonly at: number;
};

export type ResidentOutworkWageSettledPayload = {
  readonly agentId: AgentId;
  readonly dayNumber: number;
  readonly wageCents: number;
  readonly livingCostCents: number;
  readonly netCents: number;
  /** True when settled pro-rata upon early `outwork_return` rather than a full-day boundary. */
  readonly proRata?: true;
  /** Elapsed unsettled work time (ms) covered by a pro-rata settlement. */
  readonly elapsedMs?: number;
  /** outwork-v1 only: outside pocket after the day's net wage. */
  readonly outsideBalanceCents?: number;
  /** outwork-v2 only: daily net wage paid into the resident's own account. */
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

export type ResidentOutworkRemittedPayload = {
  readonly agentId: AgentId;
  readonly recipientId: AgentId;
  readonly amountCents: number;
  readonly feeCents: number;
  readonly outsideBalanceCents: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

export type ResidentOutworkReturnStartedPayload = {
  readonly agentId: AgentId;
  readonly returningAt: number;
  readonly returnsAt: number;
  /** outwork-v1 only: fare paid from outside balance and from the domestic account. */
  readonly fareFromOutsideCents?: number;
  readonly fareFromDomesticCents?: number;
  readonly outsideBalanceCents?: number;
  /** outwork-v2 only: full return fare paid from the resident's own account. */
  readonly fareCents?: number;
  readonly transaction?: AccountingTransaction;
};

export type ResidentOutworkReturnedPayload = {
  readonly agentId: AgentId;
  readonly gatewayLocationId: string;
  /** outwork-v1 only: savings brought home; absent in outwork-v2. */
  readonly broughtHomeCents?: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

export type ResidentOutworkHomeLeaveStartedPayload = {
  readonly agentId: AgentId;
  readonly homeLeaveStartedAt: number;
  readonly arrivesHomeAt: number;
  readonly fareCents: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

export type ResidentOutworkArrivedHomePayload = {
  readonly agentId: AgentId;
  readonly gatewayLocationId: string;
  readonly at: number;
};

export type ResidentOutworkReturnToWorkStartedPayload = {
  readonly agentId: AgentId;
  readonly returnToWorkStartedAt: number;
  readonly returnsToWorkAt: number;
  readonly fareCents: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

export type ResidentOutworkReturnedToWorkPayload = {
  readonly agentId: AgentId;
  readonly destinationId: string;
  readonly at: number;
};

export type ResidentOutworkStayedHomePayload = {
  readonly agentId: AgentId;
  readonly gatewayLocationId: string;
  readonly at: number;
};

const isInt = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && Number.isFinite(n);

export function assertOutworkTerms(
  terms: OutworkTerms,
  locationIds?: ReadonlySet<string>,
): OutworkTerms {
  const version: string = terms.version;
  if (version !== OUTWORK_V1_VERSION && version !== OUTWORK_VERSION)
    throw new Error(`outwork terms version must be ${OUTWORK_V1_VERSION} or ${OUTWORK_VERSION}`);
  if (typeof terms.gatewayLocationId !== 'string' || terms.gatewayLocationId.trim() === '')
    throw new Error('outwork.gatewayLocationId must be a non-empty string');
  if (locationIds !== undefined && !locationIds.has(terms.gatewayLocationId))
    throw new Error(`outwork.gatewayLocationId unknown: ${terms.gatewayLocationId}`);
  const rawDestinations: unknown = terms.destinations;
  if (!Array.isArray(rawDestinations) || terms.destinations.length === 0)
    throw new Error('outwork.destinations must be non-empty');
  const seen = new Set<string>();
  for (const dest of terms.destinations) {
    if (typeof dest.id !== 'string' || dest.id.trim() === '')
      throw new Error('outwork destination id must be non-empty');
    if (seen.has(dest.id)) throw new Error(`duplicate outwork destination id: ${dest.id}`);
    seen.add(dest.id);
    if (typeof dest.name !== 'string' || dest.name.trim() === '')
      throw new Error(`outwork destination ${dest.id} name must be non-empty`);
    if (
      typeof dest.distanceKm !== 'number' ||
      !Number.isFinite(dest.distanceKm) ||
      dest.distanceKm <= 0
    )
      throw new Error(`outwork destination ${dest.id} distanceKm must be positive`);
    if (!isInt(dest.oneWayTravelMs) || dest.oneWayTravelMs <= 0)
      throw new Error(`outwork destination ${dest.id} oneWayTravelMs must be a positive integer`);
    if (!isCents(dest.oneWayFareCents) || dest.oneWayFareCents < 0)
      throw new Error(`outwork destination ${dest.id} oneWayFareCents must be non-negative cents`);
    if (!isCents(dest.dailyWageCents) || dest.dailyWageCents <= 0)
      throw new Error(`outwork destination ${dest.id} dailyWageCents must be positive cents`);
    if (!isCents(dest.dailyLivingCostCents) || dest.dailyLivingCostCents < 0)
      throw new Error(
        `outwork destination ${dest.id} dailyLivingCostCents must be non-negative cents`,
      );
    if (dest.dailyWageCents < dest.dailyLivingCostCents)
      throw new Error(
        `outwork destination ${dest.id} dailyWageCents must cover dailyLivingCostCents`,
      );
    if (!isInt(dest.minStayDays) || dest.minStayDays < 1)
      throw new Error(`outwork destination ${dest.id} minStayDays must be >= 1`);
    if (!isInt(dest.maxStayDays) || dest.maxStayDays < dest.minStayDays)
      throw new Error(`outwork destination ${dest.id} maxStayDays must be >= minStayDays`);
    if (version === OUTWORK_V1_VERSION) {
      if (!isCents(dest.remitFeeCents) || dest.remitFeeCents < 0)
        throw new Error(`outwork destination ${dest.id} remitFeeCents must be non-negative cents`);
    } else if (dest.remitFeeCents !== undefined) {
      throw new Error(`outwork-v2 destination ${dest.id} must not carry remitFeeCents`);
    }
  }
  return terms;
}

export function assertAgentOutworkPayload(payload: unknown): AgentOutworkPayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    throw new Error('AgentOutwork payload must be an object');
  const raw = payload as Record<string, unknown>;
  if (raw.action === 'depart') {
    if (typeof raw.destinationId !== 'string' || raw.destinationId.trim() === '')
      throw new Error('AgentOutwork depart requires destinationId');
    if (!isInt(raw.days) || raw.days < 1 || raw.days > 365)
      throw new Error('AgentOutwork depart days must be an integer between 1 and 365');
    return { action: 'depart', destinationId: raw.destinationId.trim(), days: raw.days };
  }
  if (raw.action === 'remit') {
    if (typeof raw.recipientId !== 'string' || raw.recipientId.trim() === '')
      throw new Error('AgentOutwork remit requires recipientId');
    if (!isCents(raw.amount) || raw.amount <= 0)
      throw new Error('AgentOutwork remit amount must be positive integer cents');
    return { action: 'remit', recipientId: raw.recipientId.trim(), amount: raw.amount };
  }
  if (raw.action === 'return') return { action: 'return' };
  if (raw.action === 'leave') return { action: 'leave' };
  if (raw.action === 'return-to-work') return { action: 'return-to-work' };
  if (raw.action === 'stay') return { action: 'stay' };
  throw new Error(
    'AgentOutwork action must be depart, remit, return, leave, return-to-work, or stay',
  );
}

/**
 * True while the resident is physically away (leaving, working, coming back, or travelling to and
 * from a temporary visit). An `on-leave` resident is physically in town and acts normally; their
 * outside work record stays open until they either return to work or stay.
 */
export function isAgentOnOutwork(projection: WorldProjection, actorId: string): boolean {
  const record = readOutworkByAgent(projection)?.[actorId];
  return record !== undefined && record.phase !== 'on-leave';
}

export type OutworkMilestoneKind =
  | 'arrive'
  | 'wage'
  | 'start-return'
  | 'returned'
  | 'arrive-home'
  | 'returned-to-work';

const finiteOr = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? value : fallback;

/**
 * Pure total next-milestone selector for an active outwork record.
 *
 * Every non-`on-leave` phase always yields a finite milestone (deriving a deterministic fallback
 * only when a persisted timestamp is missing or non-finite), guaranteeing the state machine can
 * never stall in permanent limbo while remaining byte-identical on all valid historical records.
 */
export function outworkNextMilestone(
  rec: OutworkRecord,
): { readonly at: number; readonly kind: OutworkMilestoneKind } | undefined {
  const travelMs =
    Number.isFinite(rec.oneWayTravelMs) && rec.oneWayTravelMs >= 0 ? rec.oneWayTravelMs : 0;
  const baseDepartedAt = Number.isFinite(rec.departedAt) ? rec.departedAt : 0;
  if (rec.phase === 'departing') {
    return {
      at: finiteOr(rec.arrivedOutsideAt, baseDepartedAt + travelMs),
      kind: 'arrive',
    };
  }
  if (rec.phase === 'working') {
    if (rec.settledDays < rec.stayDays) {
      const segmentStart = finiteOr(
        rec.workSegmentStartedAt,
        finiteOr(rec.arrivedOutsideAt, baseDepartedAt + travelMs),
      );
      const baseSettled = rec.settledDaysBeforeSegment ?? 0;
      return {
        at: segmentStart + (rec.settledDays - baseSettled + 1) * DAY_MS,
        kind: 'wage',
      };
    }
    const segmentStart = finiteOr(
      rec.workSegmentStartedAt,
      finiteOr(rec.arrivedOutsideAt, baseDepartedAt + travelMs),
    );
    const remainingFromSegment = Math.max(0, rec.stayDays - (rec.settledDaysBeforeSegment ?? 0));
    return {
      at: finiteOr(rec.plannedReturnDepartAt, segmentStart + remainingFromSegment * DAY_MS),
      kind: 'start-return',
    };
  }
  if (rec.phase === 'returning') {
    return {
      at: finiteOr(
        rec.returnsAt,
        finiteOr(rec.returningAt, finiteOr(rec.plannedReturnDepartAt, baseDepartedAt)) + travelMs,
      ),
      kind: 'returned',
    };
  }
  if (rec.phase === 'homeward') {
    const fallbackAt = finiteOr(rec.homeLeaveStartedAt, baseDepartedAt) + travelMs;
    if (isOutworkV2Record(rec)) {
      return { at: finiteOr(rec.arrivesHomeAt, fallbackAt), kind: 'arrive-home' };
    }
    return { at: fallbackAt, kind: 'returned' };
  }
  if (rec.phase === 'returning-to-work') {
    const fallbackAt =
      finiteOr(rec.returnToWorkStartedAt, finiteOr(rec.arrivesHomeAt, baseDepartedAt)) + travelMs;
    if (isOutworkV2Record(rec)) {
      return { at: finiteOr(rec.returnsToWorkAt, fallbackAt), kind: 'returned-to-work' };
    }
    return { at: fallbackAt, kind: 'returned' };
  }
  return undefined;
}

/**
 * Expected completion timestamp for the resident's current outwork phase (`undefined` when
 * `on-leave` in town). Derived from the exact same milestone rules as `outworkCadenceFacts`.
 */
export function outworkPhaseEtaAt(rec: OutworkRecord): number | undefined {
  if (rec.phase === 'working') {
    return finiteOr(
      rec.plannedReturnDepartAt,
      finiteOr(rec.workSegmentStartedAt, finiteOr(rec.arrivedOutsideAt, rec.departedAt)) +
        Math.max(0, rec.stayDays - (rec.settledDaysBeforeSegment ?? 0)) * DAY_MS,
    );
  }
  return outworkNextMilestone(rec)?.at;
}

export type OutworkAccruedProgress = {
  /** Start timestamp of the current continuous working segment. */
  readonly segmentStartAt: number;
  /** Timestamp of the last settled full-day boundary (or `segmentStartAt`). */
  readonly lastSettledAt: number;
  /** Milliseconds worked since `lastSettledAt`, clamped to `[0, remainingStayMs]`. */
  readonly unsettledElapsedMs: number;
  /** Full unsettled work days contained in `unsettledElapsedMs`. */
  readonly unsettledFullDays: number;
  /** Exact integer-cent gross wage accrued during `unsettledElapsedMs`. */
  readonly unsettledWageCents: number;
  /** Exact integer-cent living cost accrued during `unsettledElapsedMs`. */
  readonly unsettledLivingCostCents: number;
  /** Exact integer-cent net wage (`wage - livingCost`, always >= 0) accrued during `unsettledElapsedMs`. */
  readonly unsettledNetCents: number;
  /** Net cents already settled in prior `ResidentOutworkWageSettled` events. */
  readonly settledNetCents: number;
  /** Remaining milliseconds until `plannedReturnDepartAt` (clamped >= 0). */
  readonly remainingWorkMs: number;
};

/**
 * Pure single-source-of-truth calculation of accrued and unsettled outwork progress at `now`.
 *
 * Used identically by early-return pro-rata settlement (`handleAgentOutworkCommand`), `live.work`
 * status refusals, and `outwork_return` receipts so displayed earnings always equal settled cents.
 */
export function outworkAccruedProgress(rec: OutworkRecord, now: number): OutworkAccruedProgress {
  const travelMs =
    Number.isFinite(rec.oneWayTravelMs) && rec.oneWayTravelMs >= 0 ? rec.oneWayTravelMs : 0;
  const baseDepartedAt = Number.isFinite(rec.departedAt) ? rec.departedAt : 0;
  const segmentStartAt = finiteOr(
    rec.workSegmentStartedAt,
    finiteOr(rec.arrivedOutsideAt, baseDepartedAt + travelMs),
  );
  const baseSettled = rec.settledDaysBeforeSegment ?? 0;
  const lastSettledAt = segmentStartAt + Math.max(0, rec.settledDays - baseSettled) * DAY_MS;
  const remainingStayDays = Math.max(0, rec.stayDays - rec.settledDays);
  const maxUnsettledMs = remainingStayDays * DAY_MS;
  const unsettledElapsedMs =
    rec.phase === 'working' && Number.isFinite(now)
      ? Math.max(0, Math.min(maxUnsettledMs, Math.floor(now - lastSettledAt)))
      : 0;
  const unsettledFullDays = Math.floor(unsettledElapsedMs / DAY_MS);
  const unsettledWageCents = Math.floor((rec.dailyWageCents * unsettledElapsedMs) / DAY_MS);
  const unsettledLivingCostCents = Math.floor(
    (rec.dailyLivingCostCents * unsettledElapsedMs) / DAY_MS,
  );
  const unsettledNetCents = Math.max(0, unsettledWageCents - unsettledLivingCostCents);
  const settledNetCents = Math.max(0, rec.totalEarnedCents - rec.totalLivingCostCents);
  const etaAt = outworkPhaseEtaAt(rec);
  const remainingWorkMs =
    rec.phase === 'working' && etaAt !== undefined && Number.isFinite(now)
      ? Math.max(0, etaAt - now)
      : 0;
  return {
    segmentStartAt,
    lastSettledAt,
    unsettledElapsedMs,
    unsettledFullDays,
    unsettledWageCents,
    unsettledLivingCostCents,
    unsettledNetCents,
    settledNetCents,
    remainingWorkMs,
  };
}

export function handleAgentOutworkCommand(input: {
  readonly command: CommandEnvelope<'AgentOutwork', unknown>;
  readonly projection: WorldProjection;
  readonly terms?: OutworkTerms;
  readonly nextSequence: number;
}): WorldEvent[] {
  const reject = (reason: string) => rejectCommand(input, 'AgentOutwork', reason);
  if (input.terms === undefined) return reject('outwork is not enabled in this town');
  const actorId = input.command.actorId;
  if (actorId === undefined) return reject('AgentOutwork requires an actorId');
  const agent = input.projection.agents[actorId];
  if (agent === undefined) return reject(`unknown agent: ${actorId}`);
  const v2 = input.terms.version === OUTWORK_VERSION;

  let parsed: AgentOutworkPayload;
  try {
    parsed = assertAgentOutworkPayload(input.command.payload);
  } catch (error) {
    return reject(error instanceof Error ? error.message : String(error));
  }

  const now = input.projection.clock.now;
  const existing = readOutworkByAgent(input.projection)?.[actorId];

  if (parsed.action === 'depart') {
    if (existing !== undefined) return reject('already away on outwork');
    if (input.projection.transitByAgent?.[actorId] !== undefined)
      return reject('cannot depart for outwork while in transit');
    const busy = input.projection.activityTimeByAgent[actorId];
    if (busy !== undefined && busy.availableAt > now)
      return reject('cannot depart for outwork while busy with an in-town activity');
    if (agent.job !== null)
      return reject('leave your local job before departing for out-of-town work');
    const dest = input.terms.destinations.find((d) => d.id === parsed.destinationId);
    if (dest === undefined) return reject(`unknown outwork destination: ${parsed.destinationId}`);
    if (parsed.days < dest.minStayDays || parsed.days > dest.maxStayDays)
      return reject(
        `outwork stay must be between ${dest.minStayDays} and ${dest.maxStayDays} days`,
      );
    if (agent.balance < dest.oneWayFareCents) return reject('insufficient funds for outwork fare');
    const arrivedOutsideAt = now + dest.oneWayTravelMs;
    const plannedReturnDepartAt = arrivedOutsideAt + parsed.days * DAY_MS;
    const common = {
      agentId: actorId,
      destinationId: dest.id,
      destinationName: dest.name,
      gatewayLocationId: input.terms.gatewayLocationId,
      phase: 'departing' as const,
      departedAt: now,
      arrivedOutsideAt,
      plannedReturnDepartAt,
      stayDays: parsed.days,
      oneWayTravelMs: dest.oneWayTravelMs,
      oneWayFareCents: dest.oneWayFareCents,
      dailyWageCents: dest.dailyWageCents,
      dailyLivingCostCents: dest.dailyLivingCostCents,
      settledDays: 0,
      totalEarnedCents: 0,
      totalLivingCostCents: 0,
    };
    const record: OutworkRecord = v2
      ? { ...common, version: OUTWORK_VERSION }
      : {
          ...common,
          remitFeeCents: dest.remitFeeCents ?? 0,
          outsideBalanceCents: 0,
          totalRemittedCents: 0,
        };
    const transaction =
      dest.oneWayFareCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:outwork-fare-out`,
            reason: 'outwork-outbound-fare',
            from: economicAccount('agent', actorId),
            to: economicAccount('external', 'outwork-transport'),
            amount: dest.oneWayFareCents,
          })
        : undefined;
    return [
      createEventEnvelope({
        id: `${input.command.id}:event:0`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkDeparted',
        occurredAt: now,
        sequence: input.nextSequence,
        payload: {
          agentId: actorId,
          record,
          fareCents: dest.oneWayFareCents,
          ...(transaction === undefined ? {} : { transaction }),
        },
      }),
    ];
  }

  if (parsed.action === 'remit') {
    if (v2)
      return reject('outwork-v2 has no dedicated remittance; use an ordinary payment transfer');
    if (existing === undefined) return reject('not currently away on outwork');
    if (existing.phase !== 'working')
      return reject('can only remit while working at the outside destination');
    const recipientId = asAgentId(parsed.recipientId);
    if (recipientId === actorId) return reject('cannot remit to yourself');
    if (input.projection.agents[recipientId] === undefined)
      return reject(`unknown recipient: ${recipientId}`);
    const outsideBalanceCents = existing.outsideBalanceCents ?? 0;
    const feeCents = existing.remitFeeCents ?? 0;
    const totalNeeded = parsed.amount + feeCents;
    if (outsideBalanceCents < totalNeeded)
      return reject('insufficient outside earnings for remittance and fee');
    const nextOutsideBalance = outsideBalanceCents - totalNeeded;
    const transaction = createMoneyTransfer({
      transactionId: `${input.command.id}:outwork-remit`,
      reason: 'outwork-remittance',
      from: economicAccount('external', 'outwork-remittance'),
      to: economicAccount('agent', recipientId),
      amount: parsed.amount,
    });
    return [
      createEventEnvelope({
        id: `${input.command.id}:event:0`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkRemitted',
        occurredAt: now,
        sequence: input.nextSequence,
        payload: {
          agentId: actorId,
          recipientId,
          amountCents: parsed.amount,
          feeCents,
          outsideBalanceCents: nextOutsideBalance,
          transaction,
          at: now,
        },
      }),
    ];
  }

  if (parsed.action === 'leave') {
    if (!v2) return reject('outwork-v1 has no temporary home leave; use return');
    if (existing === undefined) return reject('not currently away on outwork');
    if (existing.phase !== 'working')
      return reject('can only start home leave while working at the outside destination');
    const fareCents = existing.oneWayFareCents;
    if (agent.balance < fareCents) return reject('insufficient funds for home leave fare');
    const transaction =
      fareCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:outwork-fare-home`,
            reason: 'outwork-homebound-fare',
            from: economicAccount('agent', actorId),
            to: economicAccount('external', 'outwork-transport'),
            amount: fareCents,
          })
        : undefined;
    return [
      createEventEnvelope({
        id: `${input.command.id}:event:0`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkHomeLeaveStarted',
        occurredAt: now,
        sequence: input.nextSequence,
        payload: {
          agentId: actorId,
          homeLeaveStartedAt: now,
          arrivesHomeAt: now + existing.oneWayTravelMs,
          fareCents,
          ...(transaction === undefined ? {} : { transaction }),
          at: now,
        },
      }),
    ];
  }

  if (parsed.action === 'return-to-work') {
    if (!v2) return reject('outwork-v1 has no temporary home leave; use return');
    if (existing === undefined) return reject('not currently on home leave');
    if (existing.phase !== 'on-leave') return reject('can only return to work while on home leave');
    const fareCents = existing.oneWayFareCents;
    if (agent.balance < fareCents) return reject('insufficient funds for return-to-work fare');
    const transaction =
      fareCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:outwork-fare-return-to-work`,
            reason: 'outwork-return-to-work-fare',
            from: economicAccount('agent', actorId),
            to: economicAccount('external', 'outwork-transport'),
            amount: fareCents,
          })
        : undefined;
    return [
      createEventEnvelope({
        id: `${input.command.id}:event:0`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkReturnToWorkStarted',
        occurredAt: now,
        sequence: input.nextSequence,
        payload: {
          agentId: actorId,
          returnToWorkStartedAt: now,
          returnsToWorkAt: now + existing.oneWayTravelMs,
          fareCents,
          ...(transaction === undefined ? {} : { transaction }),
          at: now,
        },
      }),
    ];
  }

  if (parsed.action === 'stay') {
    if (!v2) return reject('outwork-v1 has no temporary home leave; use return');
    if (existing === undefined) return reject('not currently on home leave');
    if (existing.phase !== 'on-leave') return reject('can only stay in town while on home leave');
    return [
      createEventEnvelope({
        id: `${input.command.id}:event:0`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkStayedHome',
        occurredAt: now,
        sequence: input.nextSequence,
        payload: {
          agentId: actorId,
          gatewayLocationId: existing.gatewayLocationId,
          at: now,
        },
      }),
    ];
  }

  // action === 'return'
  if (existing === undefined) return reject('not currently away on outwork');
  if (existing.phase !== 'working')
    return reject('can only start early return while working at the outside destination');
  if (v2) {
    // Settle accrued pro-rata wages for elapsed unsettled work time through the exact same
    // Outside World Node 0 `external:outwork-employer -> agent` ledger path before charging the
    // return fare, so early return never forfeits earned work and BoP/conservation stay exact.
    const progress = outworkAccruedProgress(existing, now);
    const shouldSettleProRata = progress.unsettledNetCents > 0 || progress.unsettledFullDays > 0;
    const fareCents = existing.oneWayFareCents;
    const availableBalance = agent.balance + (shouldSettleProRata ? progress.unsettledNetCents : 0);
    if (availableBalance < fareCents) return reject('insufficient funds for return fare');

    const events: WorldEvent[] = [];
    let nextSeq = input.nextSequence;
    if (shouldSettleProRata) {
      const wageTx =
        progress.unsettledNetCents > 0
          ? createMoneyTransfer({
              transactionId: `${input.command.id}:outwork-wage-prorata`,
              reason: 'outwork-wage',
              from: economicAccount('external', 'outwork-employer'),
              to: economicAccount('agent', actorId),
              amount: progress.unsettledNetCents,
            })
          : undefined;
      events.push(
        createEventEnvelope({
          id: `${input.command.id}:event:${events.length}`,
          simulationId: input.command.simulationId,
          commandId: input.command.id,
          type: 'ResidentOutworkWageSettled',
          occurredAt: now,
          sequence: nextSeq++,
          payload: {
            agentId: actorId,
            dayNumber: existing.settledDays + progress.unsettledFullDays,
            wageCents: progress.unsettledWageCents,
            livingCostCents: progress.unsettledLivingCostCents,
            netCents: progress.unsettledNetCents,
            proRata: true as const,
            elapsedMs: progress.unsettledElapsedMs,
            ...(wageTx === undefined ? {} : { transaction: wageTx }),
            at: now,
          },
        }),
      );
    }
    const transaction =
      fareCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:outwork-fare-back`,
            reason: 'outwork-return-fare',
            from: economicAccount('agent', actorId),
            to: economicAccount('external', 'outwork-transport'),
            amount: fareCents,
          })
        : undefined;
    events.push(
      createEventEnvelope({
        id: `${input.command.id}:event:${events.length}`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'ResidentOutworkReturnStarted',
        occurredAt: now,
        sequence: nextSeq++,
        payload: {
          agentId: actorId,
          returningAt: now,
          returnsAt: now + existing.oneWayTravelMs,
          fareCents,
          ...(transaction === undefined ? {} : { transaction }),
        },
      }),
    );
    return events;
  }
  const outsideBalanceCents = existing.outsideBalanceCents ?? 0;
  const fareFromOutside = Math.min(outsideBalanceCents, existing.oneWayFareCents);
  const fareFromDomestic = existing.oneWayFareCents - fareFromOutside;
  if (agent.balance < fareFromDomestic) return reject('insufficient funds for return fare');
  const transaction =
    fareFromDomestic > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:outwork-fare-back`,
          reason: 'outwork-return-fare',
          from: economicAccount('agent', actorId),
          to: economicAccount('external', 'outwork-transport'),
          amount: fareFromDomestic,
        })
      : undefined;
  return [
    createEventEnvelope({
      id: `${input.command.id}:event:0`,
      simulationId: input.command.simulationId,
      commandId: input.command.id,
      type: 'ResidentOutworkReturnStarted',
      occurredAt: now,
      sequence: input.nextSequence,
      payload: {
        agentId: actorId,
        returningAt: now,
        returnsAt: now + existing.oneWayTravelMs,
        fareFromOutsideCents: fareFromOutside,
        fareFromDomesticCents: fareFromDomestic,
        outsideBalanceCents: outsideBalanceCents - fareFromOutside,
        ...(transaction === undefined ? {} : { transaction }),
      },
    }),
  ];
}

export function applyOutworkEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'ResidentOutworkDeparted': {
      const { agentId, record, fareCents, transaction } = event.payload;
      const agent = projection.agents[agentId];
      if (agent === undefined) return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [agentId]: {
              ...agent,
              balance: agent.balance - fareCents,
            },
          },
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        {
          ...(readOutworkByAgent(projection) ?? {}),
          [agentId]: record,
        },
      );
    }
    case 'ResidentOutworkArrivedOutside': {
      const { agentId } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      if (existing === undefined) return projection;
      return writeOutworkByAgent(projection, {
        ...outwork,
        [agentId]: {
          ...existing,
          phase: 'working',
        },
      });
    }
    case 'ResidentOutworkWageSettled': {
      const {
        agentId,
        dayNumber,
        wageCents,
        livingCostCents,
        netCents,
        outsideBalanceCents,
        transaction,
      } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      if (existing === undefined) return projection;
      if (isOutworkV2Record(existing)) {
        const agent = projection.agents[agentId];
        if (agent === undefined) return projection;
        const moneySupplyDelta =
          transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
        return writeOutworkByAgent(
          {
            ...projection,
            agents: {
              ...projection.agents,
              [agentId]: {
                ...agent,
                balance: agent.balance + netCents,
              },
            },
            moneySupply: projection.moneySupply + moneySupplyDelta,
          },
          {
            ...outwork,
            [agentId]: {
              ...existing,
              settledDays: dayNumber,
              totalEarnedCents: existing.totalEarnedCents + wageCents,
              totalLivingCostCents: existing.totalLivingCostCents + livingCostCents,
            },
          },
        );
      }
      return writeOutworkByAgent(projection, {
        ...outwork,
        [agentId]: {
          ...existing,
          settledDays: dayNumber,
          outsideBalanceCents: outsideBalanceCents ?? existing.outsideBalanceCents ?? 0,
          totalEarnedCents: existing.totalEarnedCents + wageCents,
          totalLivingCostCents: existing.totalLivingCostCents + livingCostCents,
        },
      });
    }
    case 'ResidentOutworkRemitted': {
      const { agentId, recipientId, amountCents, outsideBalanceCents, transaction } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const recipient = projection.agents[recipientId];
      if (existing === undefined || recipient === undefined) return projection;
      if (isOutworkV2Record(existing)) return projection;
      const moneySupplyDelta = calculateCirculatingMoneyDelta(transaction);
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [recipientId]: {
              ...recipient,
              balance: recipient.balance + amountCents,
            },
          },
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        {
          ...outwork,
          [agentId]: {
            ...existing,
            outsideBalanceCents,
            totalRemittedCents: (existing.totalRemittedCents ?? 0) + amountCents,
          },
        },
      );
    }
    case 'ResidentOutworkReturnStarted': {
      const {
        agentId,
        returningAt,
        returnsAt,
        fareFromDomesticCents,
        outsideBalanceCents,
        fareCents,
        transaction,
      } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const agent = projection.agents[agentId];
      if (existing === undefined || agent === undefined) return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      if (isOutworkV2Record(existing)) {
        const fare = fareCents ?? 0;
        return writeOutworkByAgent(
          {
            ...projection,
            agents:
              fare > 0
                ? {
                    ...projection.agents,
                    [agentId]: {
                      ...agent,
                      balance: agent.balance - fare,
                    },
                  }
                : projection.agents,
            moneySupply: projection.moneySupply + moneySupplyDelta,
          },
          {
            ...outwork,
            [agentId]: {
              ...existing,
              phase: 'returning',
              returningAt,
              returnsAt,
            },
          },
        );
      }
      const fareFromDomestic = fareFromDomesticCents ?? 0;
      return writeOutworkByAgent(
        {
          ...projection,
          agents:
            fareFromDomestic > 0
              ? {
                  ...projection.agents,
                  [agentId]: {
                    ...agent,
                    balance: agent.balance - fareFromDomestic,
                  },
                }
              : projection.agents,
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        {
          ...outwork,
          [agentId]: {
            ...existing,
            phase: 'returning',
            returningAt,
            returnsAt,
            outsideBalanceCents: outsideBalanceCents ?? existing.outsideBalanceCents ?? 0,
          },
        },
      );
    }
    case 'ResidentOutworkReturned': {
      const { agentId, gatewayLocationId, broughtHomeCents, transaction } = event.payload;
      const agent = projection.agents[agentId];
      if (agent === undefined) return projection;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const nextOutwork = { ...(outwork ?? {}) };
      delete nextOutwork[agentId];
      if (existing !== undefined && isOutworkV2Record(existing)) {
        return writeOutworkByAgent(
          {
            ...projection,
            agents: {
              ...projection.agents,
              [agentId]: {
                ...agent,
                locationId: asLocationId(gatewayLocationId),
              },
            },
          },
          nextOutwork,
        );
      }
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      const brought = broughtHomeCents ?? 0;
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [agentId]: {
              ...agent,
              balance: agent.balance + brought,
              locationId: asLocationId(gatewayLocationId),
            },
          },
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        nextOutwork,
      );
    }
    case 'ResidentOutworkHomeLeaveStarted': {
      const { agentId, homeLeaveStartedAt, arrivesHomeAt, fareCents, transaction } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const agent = projection.agents[agentId];
      if (existing === undefined || agent === undefined || !isOutworkV2Record(existing))
        return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      return writeOutworkByAgent(
        {
          ...projection,
          agents:
            fareCents > 0
              ? {
                  ...projection.agents,
                  [agentId]: { ...agent, balance: agent.balance - fareCents },
                }
              : projection.agents,
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        {
          ...outwork,
          [agentId]: {
            ...existing,
            phase: 'homeward',
            homeLeaveStartedAt,
            arrivesHomeAt,
          },
        },
      );
    }
    case 'ResidentOutworkArrivedHome': {
      const { agentId, gatewayLocationId, at } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const agent = projection.agents[agentId];
      if (existing === undefined || agent === undefined || !isOutworkV2Record(existing))
        return projection;
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [agentId]: { ...agent, locationId: asLocationId(gatewayLocationId) },
          },
        },
        {
          ...outwork,
          [agentId]: {
            ...existing,
            phase: 'on-leave',
            arrivesHomeAt: existing.arrivesHomeAt ?? at,
          },
        },
      );
    }
    case 'ResidentOutworkReturnToWorkStarted': {
      const { agentId, returnToWorkStartedAt, returnsToWorkAt, fareCents, transaction } =
        event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const agent = projection.agents[agentId];
      if (existing === undefined || agent === undefined || !isOutworkV2Record(existing))
        return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      return writeOutworkByAgent(
        {
          ...projection,
          agents:
            fareCents > 0
              ? {
                  ...projection.agents,
                  [agentId]: { ...agent, balance: agent.balance - fareCents },
                }
              : projection.agents,
          moneySupply: projection.moneySupply + moneySupplyDelta,
        },
        {
          ...outwork,
          [agentId]: {
            ...existing,
            phase: 'returning-to-work',
            returnToWorkStartedAt,
            returnsToWorkAt,
          },
        },
      );
    }
    case 'ResidentOutworkReturnedToWork': {
      const { agentId, at } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      if (existing === undefined || !isOutworkV2Record(existing)) return projection;
      const remainingDays = Math.max(0, existing.stayDays - existing.settledDays);
      return writeOutworkByAgent(projection, {
        ...outwork,
        [agentId]: {
          ...existing,
          phase: 'working',
          workSegmentStartedAt: at,
          settledDaysBeforeSegment: existing.settledDays,
          plannedReturnDepartAt: at + remainingDays * DAY_MS,
        },
      });
    }
    case 'ResidentOutworkStayedHome': {
      const { agentId, gatewayLocationId } = event.payload;
      const agent = projection.agents[agentId];
      if (agent === undefined) return projection;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      if (existing === undefined || !isOutworkV2Record(existing)) return projection;
      const nextOutwork = { ...outwork };
      delete nextOutwork[agentId];
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [agentId]: { ...agent, locationId: asLocationId(gatewayLocationId) },
          },
        },
        nextOutwork,
      );
    }
    default:
      return undefined;
  }
}

export type OutworkCadenceFact =
  | {
      readonly type: 'ResidentOutworkArrivedOutside';
      readonly payload: ResidentOutworkArrivedOutsidePayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'ResidentOutworkWageSettled';
      readonly payload: ResidentOutworkWageSettledPayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'ResidentOutworkReturnStarted';
      readonly payload: ResidentOutworkReturnStartedPayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'ResidentOutworkReturned';
      readonly payload: ResidentOutworkReturnedPayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'ResidentOutworkArrivedHome';
      readonly payload: ResidentOutworkArrivedHomePayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'ResidentOutworkReturnedToWork';
      readonly payload: ResidentOutworkReturnedToWorkPayload;
      readonly at: number;
      readonly key: string;
    };

/**
 * Pure chronological milestone settlement for every active outwork record in `(from, now]`.
 *
 * Processing each milestone in exact timestamp order guarantees segment-splitting invariance
 * (AGENTS.md §4): advancing `[0, 7d]` in one step or hour-by-hour produces the exact same events,
 * ids, timestamps and final projection, for both v1 and v2 records.
 */
export function outworkCadenceFacts(
  world: WorldProjection,
  from: number,
  now: number,
): readonly OutworkCadenceFact[] {
  const active = readOutworkByAgent(world);
  if (active === undefined || Object.keys(active).length === 0 || now <= from) return [];

  const facts: OutworkCadenceFact[] = [];
  // Clone mutable working view of outwork records & agent balances to step chronologically.
  const records = new Map<string, OutworkRecord>(
    Object.entries(active).map(([id, rec]) => [id, rec]),
  );
  const balances = new Map<string, number>(
    Object.entries(world.agents).map(([id, a]) => [id, a.balance]),
  );

  for (;;) {
    let nextAt = Infinity;
    let nextAgentId = '';
    let nextKind:
      | 'arrive'
      | 'wage'
      | 'start-return'
      | 'returned'
      | 'arrive-home'
      | 'returned-to-work'
      | undefined;

    for (const [agentId, rec] of records) {
      if (!balances.has(agentId)) continue;
      const milestone = outworkNextMilestone(rec);
      const candidateAt = milestone?.at ?? Infinity;
      const candidateKind = milestone?.kind;

      if (
        candidateKind !== undefined &&
        candidateAt <= now &&
        (candidateAt < nextAt || (candidateAt === nextAt && agentId < nextAgentId))
      ) {
        nextAt = candidateAt;
        nextAgentId = agentId;
        nextKind = candidateKind;
      }
    }

    if (nextKind === undefined || !Number.isFinite(nextAt)) break;
    const rec = records.get(nextAgentId)!;

    if (nextKind === 'arrive') {
      facts.push({
        type: 'ResidentOutworkArrivedOutside',
        payload: { agentId: rec.agentId, destinationId: rec.destinationId, at: nextAt },
        at: nextAt,
        key: `outwork:${rec.agentId}:arrive:${nextAt}`,
      });
      records.set(nextAgentId, { ...rec, phase: 'working' });
    } else if (nextKind === 'wage') {
      const dayNumber = rec.settledDays + 1;
      const netCents = rec.dailyWageCents - rec.dailyLivingCostCents;
      if (isOutworkV2Record(rec)) {
        const key = `outwork:${rec.agentId}:wage:${dayNumber}:${nextAt}`;
        const transaction =
          netCents > 0
            ? createMoneyTransfer({
                transactionId: `cadence:${key}:wage`,
                reason: 'outwork-wage',
                from: economicAccount('external', 'outwork-employer'),
                to: economicAccount('agent', rec.agentId),
                amount: netCents,
              })
            : undefined;
        facts.push({
          type: 'ResidentOutworkWageSettled',
          payload: {
            agentId: rec.agentId,
            dayNumber,
            wageCents: rec.dailyWageCents,
            livingCostCents: rec.dailyLivingCostCents,
            netCents,
            ...(transaction === undefined ? {} : { transaction }),
            at: nextAt,
          },
          at: nextAt,
          key,
        });
        balances.set(nextAgentId, (balances.get(nextAgentId) ?? 0) + netCents);
        records.set(nextAgentId, {
          ...rec,
          settledDays: dayNumber,
          totalEarnedCents: rec.totalEarnedCents + rec.dailyWageCents,
          totalLivingCostCents: rec.totalLivingCostCents + rec.dailyLivingCostCents,
        });
      } else {
        const nextOutsideBalance = (rec.outsideBalanceCents ?? 0) + netCents;
        facts.push({
          type: 'ResidentOutworkWageSettled',
          payload: {
            agentId: rec.agentId,
            dayNumber,
            wageCents: rec.dailyWageCents,
            livingCostCents: rec.dailyLivingCostCents,
            netCents,
            outsideBalanceCents: nextOutsideBalance,
            at: nextAt,
          },
          at: nextAt,
          key: `outwork:${rec.agentId}:wage:${dayNumber}:${nextAt}`,
        });
        records.set(nextAgentId, {
          ...rec,
          settledDays: dayNumber,
          outsideBalanceCents: nextOutsideBalance,
          totalEarnedCents: rec.totalEarnedCents + rec.dailyWageCents,
          totalLivingCostCents: rec.totalLivingCostCents + rec.dailyLivingCostCents,
        });
      }
    } else if (nextKind === 'start-return') {
      const key = `outwork:${rec.agentId}:return-start:${nextAt}`;
      const returnsAt = nextAt + rec.oneWayTravelMs;
      if (isOutworkV2Record(rec)) {
        const available = Math.max(0, Math.floor(balances.get(nextAgentId) ?? 0));
        const fareCents = Math.min(available, rec.oneWayFareCents);
        const transaction =
          fareCents > 0
            ? createMoneyTransfer({
                transactionId: `cadence:${key}:fare-back`,
                reason: 'outwork-return-fare',
                from: economicAccount('agent', rec.agentId),
                to: economicAccount('external', 'outwork-transport'),
                amount: fareCents,
              })
            : undefined;
        facts.push({
          type: 'ResidentOutworkReturnStarted',
          payload: {
            agentId: rec.agentId,
            returningAt: nextAt,
            returnsAt,
            fareCents,
            ...(transaction === undefined ? {} : { transaction }),
          },
          at: nextAt,
          key,
        });
        balances.set(nextAgentId, available - fareCents);
        records.set(nextAgentId, {
          ...rec,
          phase: 'returning',
          returningAt: nextAt,
          returnsAt,
        });
      } else {
        const outsideBalanceCents = rec.outsideBalanceCents ?? 0;
        const fareFromOutside = Math.min(outsideBalanceCents, rec.oneWayFareCents);
        const domesticBalance = Math.max(0, Math.floor(balances.get(nextAgentId) ?? 0));
        const fareFromDomestic = Math.min(domesticBalance, rec.oneWayFareCents - fareFromOutside);
        const transaction =
          fareFromDomestic > 0
            ? createMoneyTransfer({
                transactionId: `cadence:${key}:fare-back`,
                reason: 'outwork-return-fare',
                from: economicAccount('agent', rec.agentId),
                to: economicAccount('external', 'outwork-transport'),
                amount: fareFromDomestic,
              })
            : undefined;
        const nextOutsideBalance = outsideBalanceCents - fareFromOutside;
        facts.push({
          type: 'ResidentOutworkReturnStarted',
          payload: {
            agentId: rec.agentId,
            returningAt: nextAt,
            returnsAt,
            fareFromOutsideCents: fareFromOutside,
            fareFromDomesticCents: fareFromDomestic,
            outsideBalanceCents: nextOutsideBalance,
            ...(transaction === undefined ? {} : { transaction }),
          },
          at: nextAt,
          key,
        });
        balances.set(nextAgentId, (balances.get(nextAgentId) ?? 0) - fareFromDomestic);
        records.set(nextAgentId, {
          ...rec,
          phase: 'returning',
          returningAt: nextAt,
          returnsAt,
          outsideBalanceCents: nextOutsideBalance,
        });
      }
    } else if (nextKind === 'arrive-home') {
      facts.push({
        type: 'ResidentOutworkArrivedHome',
        payload: {
          agentId: rec.agentId,
          gatewayLocationId: rec.gatewayLocationId,
          at: nextAt,
        },
        at: nextAt,
        key: `outwork:${rec.agentId}:arrived-home:${nextAt}`,
      });
      records.set(nextAgentId, { ...rec, phase: 'on-leave' });
    } else if (nextKind === 'returned-to-work') {
      const remainingDays = Math.max(0, rec.stayDays - rec.settledDays);
      facts.push({
        type: 'ResidentOutworkReturnedToWork',
        payload: { agentId: rec.agentId, destinationId: rec.destinationId, at: nextAt },
        at: nextAt,
        key: `outwork:${rec.agentId}:returned-to-work:${nextAt}`,
      });
      records.set(nextAgentId, {
        ...rec,
        phase: 'working',
        workSegmentStartedAt: nextAt,
        settledDaysBeforeSegment: rec.settledDays,
        plannedReturnDepartAt: nextAt + remainingDays * DAY_MS,
      });
    } else if (isOutworkV2Record(rec)) {
      const key = `outwork:${rec.agentId}:returned:${nextAt}`;
      facts.push({
        type: 'ResidentOutworkReturned',
        payload: {
          agentId: rec.agentId,
          gatewayLocationId: rec.gatewayLocationId,
          at: nextAt,
        },
        at: nextAt,
        key,
      });
      records.delete(nextAgentId);
    } else {
      const broughtHomeCents = rec.outsideBalanceCents ?? 0;
      const key = `outwork:${rec.agentId}:returned:${nextAt}`;
      const transaction =
        broughtHomeCents > 0
          ? createMoneyTransfer({
              transactionId: `cadence:${key}:savings`,
              reason: 'outwork-savings-brought-home',
              from: economicAccount('external', 'outwork-savings'),
              to: economicAccount('agent', rec.agentId),
              amount: broughtHomeCents,
            })
          : undefined;
      facts.push({
        type: 'ResidentOutworkReturned',
        payload: {
          agentId: rec.agentId,
          gatewayLocationId: rec.gatewayLocationId,
          broughtHomeCents,
          ...(transaction === undefined ? {} : { transaction }),
          at: nextAt,
        },
        at: nextAt,
        key,
      });
      balances.set(nextAgentId, (balances.get(nextAgentId) ?? 0) + broughtHomeCents);
      records.delete(nextAgentId);
    }
  }

  return facts;
}
