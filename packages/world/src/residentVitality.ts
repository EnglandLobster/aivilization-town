import {
  asAgentId,
  createEventEnvelope,
  RefusedError,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  assertResidentVitalityPolicy,
  residentBodyDead,
  residentDeathCause,
  type ResidentDeathCause,
  type ResidentVitalityPolicy,
} from '@aivilization/society';
import { partnerGone } from '@aivilization/enterprise';
import { commerceEscrowBalance, type CommerceCommand } from '@aivilization/commerce';
import { estateCashBalance } from '@aivilization/economy';
import type { WorldEvent } from './events';
import { applyWorldEvent, resolveAgentAgeAnchorMs, type WorldProjection } from './projection';
import { workPutDownEvents } from './making';
import { residentCommerceEvent } from './residentCommerce';
import { prepareResidentEmploymentDeparture } from './residentEmploymentDeparture';
import type { ResidentPopulationDeparture } from './residentExitCapture';

/** World side of resident-vitality-v1 (rates and rules: `RESIDENT_VITALITY_POLICY`). */
type Context = {
  readonly firmReserves?: Readonly<Record<string, number>>;
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

export function enableResidentVitalityEvent(
  input: Context & { readonly policy: ResidentVitalityPolicy },
): WorldEvent {
  if (input.projection.residentVitality) throw Error('resident-vitality-already-enabled');
  if (!input.projection.residentExits) throw Error('resident-vitality-requires-exit-preservation');
  assertResidentVitalityPolicy(input.policy);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'ResidentVitalityEnabled' as const,
    payload: { policy: structuredClone(input.policy) },
  });
}

export function applyResidentVitalityProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentVitalityEnabled') return undefined;
  assertResidentVitalityPolicy(e.payload.policy);
  if (w.residentVitality || !w.residentExits || e.occurredAt !== w.clock.now)
    throw Error('invalid-resident-vitality-activation');
  return { ...w, residentVitality: { policy: structuredClone(e.payload.policy) } };
}

/** Living residents whose health has reached 0: due to die at the current instant, by ID. */
export function residentsDueToDie(w: WorldProjection): string[] {
  if (!w.residentVitality) return [];
  return Object.values(w.agents)
    .filter((a) => residentBodyDead(a.physiology.health))
    .map((a) => String(a.agentId))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Commerce a resident who is dying or leaving could end on their own, ended as they would: their offers are
 * withdrawn, their payment requests closed, orders not yet delivered cancelled (escrow back to the
 * buyer, held goods back to the seller) and deposits held for them returned to the payer. All of it
 * settles while the body still holds an account, so their share then passes into the estate with
 * the rest of their cash and goods. What would pay or return to another party who died before (not
 * yet settled), delivered or disputed orders and deposits they made for someone else stay held
 * until the settlement of the estate (`residentEstate.ts`).
 */
function commerceEndedByGoing(w: WorldProjection, id: string): CommerceCommand[] {
  const s = w.residentCommerce;
  if (!s) return [];
  const living = (other: string) => Object.hasOwn(w.agents, other);
  const byId = <T extends { id: string }>(table: Readonly<Record<string, T>>) =>
    Object.values(table).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [
    ...byId(s.offers)
      .filter(
        (o) =>
          o.active &&
          o.sellerId === id &&
          o.sellerAccount === undefined &&
          // A counter shelf goes through the estate (closeCommerceOfDeceased), which may be far
          // from the counter; the body need not be standing there to end.
          !(o.counter === true && (o.shelf ?? 0) > 0),
      )
      .map((o) => ({ type: 'offers.withdraw' as const, id: o.id, expectedRevision: o.revision })),
    ...byId(s.orders)
      .filter(
        (o) =>
          (o.buyerId === id || (o.sellerId === id && o.sellerAccount === undefined)) &&
          living(o.buyerId) &&
          (o.sellerAccount !== undefined || living(o.sellerId)) &&
          ['pending', 'accepted', 'paid'].includes(o.status),
      )
      .map((o) => ({ type: 'orders.cancel' as const, id: o.id, expectedRevision: o.revision })),
    ...byId(s.deposits)
      .filter((d) => d.status === 'held' && d.beneficiaryId === id && living(d.payerId))
      .map((d) => ({ type: 'deposits.release' as const, id: d.id, expectedRevision: d.revision })),
  ];
}

/**
 * The death of a resident whose health has reached 0, as one atomic batch at the current instant:
 * the commerce they could end alone, then the existing departure orchestration
 * (`prepareResidentEmploymentDeparture`: employment left, work, rest, study and construction
 * stopped at their settled boundary, cash and backpack captured into estate custody) ending with
 * AgentDied, which removes the body. The application settles the estate in the same commit right
 * after it (`prepareResidentEstateSettlement`, residentEstate.ts): nothing is deleted.
 */
export function prepareResidentDeath(
  input: Context & {
    readonly agentId: string;
    /** The town's exhaustion threshold (sleep deprivation), for the cause. */
    readonly exhaustionEnergyThreshold: number;
    /** What another town says they died of there: the body here is a record. */
    readonly diedElsewhereOf?: ResidentDeathCause;
    readonly homeTown?: string;
  },
): { readonly cause: ResidentDeathCause; readonly events: readonly WorldEvent[] } {
  const w = input.projection;
  const a = w.agents[input.agentId],
    policy = w.residentVitality?.policy;
  const elsewhere = input.diedElsewhereOf;
  if (!policy || !a || (elsewhere === undefined && !residentBodyDead(a.physiology.health)))
    throw Error('resident-not-due-to-die');
  const at = w.clock.now;
  const cause =
    elsewhere ?? a.deathCause ?? residentDeathCause(a.physiology, input.exhaustionEnergyThreshold);
  const going = prepareResidentGoing({
    ...input,
    departure: (sequence) =>
      createEventEnvelope({
        id: `${input.requestId}:died`,
        simulationId: input.simulationId,
        sequence,
        occurredAt: at,
        type: 'AgentDied' as const,
        payload: {
          agentId: asAgentId(input.agentId),
          cause,
          diedAt: at,
          // Ageing is not modelled; this is the time since the body entered the world.
          ageDays: (at - resolveAgentAgeAnchorMs(a)) / 86_400_000,
          retired: false,
          ...(input.homeTown === undefined ? {} : { homeTown: input.homeTown }),
          policyVersion: policy.version,
          estate: {
            burnedCurrency: 0,
            inventoryByCommodity: {},
            depositForfeited: 0,
            writtenOffLoanIds: [],
          },
        },
      }),
  });
  if (!going.accepted) throw new RefusedError(going.reason);
  return { cause, events: going.events };
}

/**
 * Somebody is gone from the town, dead or by their own decision: what they were making put down,
 * their open commerce ended, their job left and their activities stopped, then the body removed by
 * `departure`, with what they had in custody. The caller settles the custody in the same commit
 * (`prepareResidentEstateSettlement`).
 */
export function prepareResidentGoing(
  input: Context & {
    readonly agentId: string;
    readonly departure: (sequence: number) => ResidentPopulationDeparture;
  },
):
  | { readonly accepted: true; readonly events: readonly WorldEvent[] }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const ended = affairsEndedByGoing(input);
  if (!ended.accepted) return ended;
  const { handsFree } = ended;
  const w = ended.events.reduce(applyWorldEvent, input.projection);
  const left = prepareResidentEmploymentDeparture({
    projection: w,
    departure: input.departure(input.nextSequence + ended.events.length),
  });
  if (!left.accepted) return left;
  assertGoingConserves(handsFree, left.events.reduce(applyWorldEvent, w));
  return { accepted: true, events: [...ended.events, ...left.events] };
}

/** The work in their hands put down, their shares paid out to them, the trade only they had ended. */
export function affairsEndedByGoing(input: Context & { readonly agentId: string }):
  | {
      readonly accepted: true;
      readonly events: readonly WorldEvent[];
      /** The town once they had put their work down: from here on nothing is made or used up. */
      readonly handsFree: WorldProjection;
    }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const events: WorldEvent[] = [
    ...workPutDownEvents({ ...input, at: input.projection.clock.now }, input.agentId),
  ];
  const handsFree = events.reduce(applyWorldEvent, input.projection);
  const started = events.length;
  // What they held of a firm with others comes to them first, and goes the way of all they have.
  events.push(...sharesTakenOut(handsFree, input, events.length));
  let w = events.slice(started).reduce(applyWorldEvent, handsFree);
  for (const command of commerceEndedByGoing(w, input.agentId)) {
    const d = residentCommerceEvent({
      projection: w,
      actorId: input.agentId,
      command,
      requestId: `${input.requestId}:commerce:${events.length}`,
      simulationId: input.simulationId,
      nextSequence: input.nextSequence + events.length,
    });
    if (!d.accepted) return d;
    for (const e of d.events) {
      w = applyWorldEvent(w, e);
      events.push(e);
    }
  }
  return { accepted: true, events, handsFree };
}

function sharesTakenOut(
  w: WorldProjection,
  input: Context & { readonly agentId: string },
  offset: number,
): readonly WorldEvent[] {
  return Object.values(w.enterprises)
    .sort((a, b) => (a.enterpriseId < b.enterpriseId ? -1 : 1))
    .flatMap((firm) => {
      const change = partnerGone(firm, input.agentId, input.firmReserves?.[firm.enterpriseId]);
      return change === undefined ? [] : [{ enterpriseId: firm.enterpriseId, ...change }];
    })
    .map(({ type, ...payload }, index) =>
      createEventEnvelope({
        id: `${input.requestId}:partner:${payload.enterpriseId}`,
        simulationId: input.simulationId,
        sequence: input.nextSequence + offset + index,
        occurredAt: w.clock.now,
        type,
        payload,
      }),
    );
}

/**
 * Going moves money and goods into custody, it never creates or destroys them: the money supply is unchanged,
 * and the money and the goods held by residents, enterprises, the treasury, commerce escrow and
 * estate custody add up to the same totals before and after.
 */
function assertGoingConserves(before: WorldProjection, after: WorldProjection) {
  const money = (w: WorldProjection) =>
    Object.values(w.agents).reduce((n, a) => n + a.balance, 0) +
    Object.values(w.enterprises).reduce((n, e) => n + e.balance, 0) +
    (w.treasury ?? 0) +
    (w.residentCommerce ? commerceEscrowBalance(w.residentCommerce) : 0) +
    estateCashBalance(w.residentExits?.cash);
  const goods = (w: WorldProjection) => {
    const totals = new Map<string, number>();
    const add = (items: Readonly<Record<string, number>>) => {
      for (const [k, v] of Object.entries(items)) totals.set(k, (totals.get(k) ?? 0) + v);
    };
    for (const a of Object.values(w.agents)) add(a.inventory);
    for (const e of Object.values(w.enterprises)) add(e.inventory);
    for (const o of Object.values(w.residentCommerce?.orders ?? {}))
      if (o.stockHeld > 0) add({ [o.commodity]: o.stockHeld });
    for (const r of Object.values(w.residentExits?.materials.records ?? {})) add(r.held);
    return totals;
  };
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
  const [g0, g1] = [goods(before), goods(after)];
  if (
    before.moneySupply !== after.moneySupply ||
    !close(money(before), money(after)) ||
    [...new Set([...g0.keys(), ...g1.keys()])].some((k) => !close(g0.get(k) ?? 0, g1.get(k) ?? 0))
  )
    throw Error('resident-going-must-conserve-money-and-goods');
}
