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
 * `outwork-v1` (gen2): temporary out-of-town migrant work.
 *
 * Residents decide whether to leave town for outside work, how many days to stay, how much of their
 * outside earnings to remit home, and whether to return early. The engine enforces only travel
 * time, fares, outside daily wages/living costs, away-from-town isolation, and conserved ledgers:
 *
 * - Domestic `moneySupply` changes ONLY on explicit external boundary crossings (AGENTS.md §5 #4):
 *   outbound/return ticket fares (`agent` -> `external`), remittances (`external` -> recipient
 *   `agent`), and savings brought home on return (`external` -> returning `agent`).
 * - While working outside, daily net wages accrue strictly on the outside ledger
 *   (`outsideBalanceCents`) without changing domestic `moneySupply`.
 */
export const OUTWORK_VERSION = 'outwork-v1' as const;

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
  readonly remitFeeCents: number;
};

export type OutworkTerms = {
  readonly version: typeof OUTWORK_VERSION;
  readonly gatewayLocationId: string;
  readonly destinations: readonly OutworkDestination[];
};

export type OutworkPhase = 'departing' | 'working' | 'returning';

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
  readonly stayDays: number;
  readonly oneWayTravelMs: number;
  readonly oneWayFareCents: number;
  readonly dailyWageCents: number;
  readonly dailyLivingCostCents: number;
  readonly remitFeeCents: number;
  readonly outsideBalanceCents: number;
  readonly settledDays: number;
  readonly totalEarnedCents: number;
  readonly totalLivingCostCents: number;
  readonly totalRemittedCents: number;
};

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
  readonly outsideBalanceCents: number;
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
  readonly fareFromOutsideCents: number;
  readonly fareFromDomesticCents: number;
  readonly outsideBalanceCents: number;
  readonly transaction?: AccountingTransaction;
};

export type ResidentOutworkReturnedPayload = {
  readonly agentId: AgentId;
  readonly gatewayLocationId: string;
  readonly broughtHomeCents: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

const isInt = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && Number.isFinite(n);

export function assertOutworkTerms(
  terms: OutworkTerms,
  locationIds?: ReadonlySet<string>,
): OutworkTerms {
  const version: string = terms.version;
  if (version !== OUTWORK_VERSION)
    throw new Error(`outwork terms version must be ${OUTWORK_VERSION}`);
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
    if (!isCents(dest.remitFeeCents) || dest.remitFeeCents < 0)
      throw new Error(`outwork destination ${dest.id} remitFeeCents must be non-negative cents`);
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
  throw new Error('AgentOutwork action must be depart, remit, or return');
}

export function isAgentOnOutwork(projection: WorldProjection, actorId: string): boolean {
  return readOutworkByAgent(projection)?.[actorId] !== undefined;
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
    const record: OutworkRecord = {
      agentId: actorId,
      destinationId: dest.id,
      destinationName: dest.name,
      gatewayLocationId: input.terms.gatewayLocationId,
      phase: 'departing',
      departedAt: now,
      arrivedOutsideAt,
      plannedReturnDepartAt,
      stayDays: parsed.days,
      oneWayTravelMs: dest.oneWayTravelMs,
      oneWayFareCents: dest.oneWayFareCents,
      dailyWageCents: dest.dailyWageCents,
      dailyLivingCostCents: dest.dailyLivingCostCents,
      remitFeeCents: dest.remitFeeCents,
      outsideBalanceCents: 0,
      settledDays: 0,
      totalEarnedCents: 0,
      totalLivingCostCents: 0,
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
    if (existing === undefined) return reject('not currently away on outwork');
    if (existing.phase !== 'working')
      return reject('can only remit while working at the outside destination');
    const recipientId = asAgentId(parsed.recipientId);
    if (recipientId === actorId) return reject('cannot remit to yourself');
    if (input.projection.agents[recipientId] === undefined)
      return reject(`unknown recipient: ${recipientId}`);
    const totalNeeded = parsed.amount + existing.remitFeeCents;
    if (existing.outsideBalanceCents < totalNeeded)
      return reject('insufficient outside earnings for remittance and fee');
    const nextOutsideBalance = existing.outsideBalanceCents - totalNeeded;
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
          feeCents: existing.remitFeeCents,
          outsideBalanceCents: nextOutsideBalance,
          transaction,
          at: now,
        },
      }),
    ];
  }

  // action === 'return'
  if (existing === undefined) return reject('not currently away on outwork');
  if (existing.phase !== 'working')
    return reject('can only start early return while working at the outside destination');
  const fareFromOutside = Math.min(existing.outsideBalanceCents, existing.oneWayFareCents);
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
        outsideBalanceCents: existing.outsideBalanceCents - fareFromOutside,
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
      const { agentId, dayNumber, wageCents, livingCostCents, outsideBalanceCents } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      if (existing === undefined) return projection;
      return writeOutworkByAgent(projection, {
        ...outwork,
        [agentId]: {
          ...existing,
          settledDays: dayNumber,
          outsideBalanceCents,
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
            totalRemittedCents: existing.totalRemittedCents + amountCents,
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
        transaction,
      } = event.payload;
      const outwork = readOutworkByAgent(projection);
      const existing = outwork?.[agentId];
      const agent = projection.agents[agentId];
      if (existing === undefined || agent === undefined) return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      return writeOutworkByAgent(
        {
          ...projection,
          agents:
            fareFromDomesticCents > 0
              ? {
                  ...projection.agents,
                  [agentId]: {
                    ...agent,
                    balance: agent.balance - fareFromDomesticCents,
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
            outsideBalanceCents,
          },
        },
      );
    }
    case 'ResidentOutworkReturned': {
      const { agentId, gatewayLocationId, broughtHomeCents, transaction } = event.payload;
      const agent = projection.agents[agentId];
      if (agent === undefined) return projection;
      const moneySupplyDelta =
        transaction === undefined ? 0 : calculateCirculatingMoneyDelta(transaction);
      const nextOutwork = { ...(readOutworkByAgent(projection) ?? {}) };
      delete nextOutwork[agentId];
      return writeOutworkByAgent(
        {
          ...projection,
          agents: {
            ...projection.agents,
            [agentId]: {
              ...agent,
              balance: agent.balance + broughtHomeCents,
              locationId: asLocationId(gatewayLocationId),
            },
          },
          moneySupply: projection.moneySupply + moneySupplyDelta,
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
    };

/**
 * Pure chronological milestone settlement for every active outwork record in `(from, now]`.
 *
 * Processing each milestone in exact timestamp order guarantees segment-splitting invariance
 * (AGENTS.md §4): advancing `[0, 7d]` in one step or hour-by-hour produces the exact same events,
 * ids, timestamps and final projection.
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
    let nextKind: 'arrive' | 'wage' | 'start-return' | 'returned' | undefined;

    for (const [agentId, rec] of records) {
      if (!balances.has(agentId)) continue;
      let candidateAt = Infinity;
      let candidateKind: typeof nextKind;

      if (rec.phase === 'departing') {
        candidateAt = rec.arrivedOutsideAt;
        candidateKind = 'arrive';
      } else if (rec.phase === 'working') {
        if (rec.settledDays < rec.stayDays) {
          candidateAt = rec.arrivedOutsideAt + (rec.settledDays + 1) * DAY_MS;
          candidateKind = 'wage';
        } else {
          candidateAt = rec.plannedReturnDepartAt;
          candidateKind = 'start-return';
        }
      } else if (rec.phase === 'returning' && rec.returnsAt !== undefined) {
        candidateAt = rec.returnsAt;
        candidateKind = 'returned';
      }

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
      const nextOutsideBalance = rec.outsideBalanceCents + netCents;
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
    } else if (nextKind === 'start-return') {
      const fareFromOutside = Math.min(rec.outsideBalanceCents, rec.oneWayFareCents);
      const domesticBalance = Math.max(0, Math.floor(balances.get(nextAgentId) ?? 0));
      const fareFromDomestic = Math.min(domesticBalance, rec.oneWayFareCents - fareFromOutside);
      const key = `outwork:${rec.agentId}:return-start:${nextAt}`;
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
      const returnsAt = nextAt + rec.oneWayTravelMs;
      const nextOutsideBalance = rec.outsideBalanceCents - fareFromOutside;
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
    } else {
      const broughtHomeCents = rec.outsideBalanceCents;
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
