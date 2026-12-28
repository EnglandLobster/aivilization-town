import {
  createAccountingTransaction,
  type AccountingEntry,
  type AccountingTransaction,
} from '@aivilization/economy';
import { studyAllocationAt, type PhysicalRestSource } from '@aivilization/society';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/**
 * Passive time in a resident town is still settled cadence by cadence with the unchanged domain
 * rules. What is recorded is the outcome: one event per advance with each changed body and the
 * exact resulting session, money and education values, instead of one event per resident, kind and
 * cadence. Discrete outcomes (illness, promotions, downgrades, enterprise decisions, arrivals,
 * phases, budgets, ...) remain ordinary events.
 */
export const RESIDENT_TIME_SETTLEMENT_VERSION = 'resident-time-settlement-v1' as const;

/** A nested partial projection: plain objects recurse, `$set` replaces, `$delete` removes. */
export type ResidentTimeChanges = { readonly [key: string]: unknown };
export type ResidentTimeSettledPayload = {
  readonly policyVersion: typeof RESIDENT_TIME_SETTLEMENT_VERSION;
  /** Clock when the advance began; the event occurs at its end. */
  readonly from: number;
  /** Changed bodies as [energy, satiety, health]. */
  readonly bodies: Readonly<Record<string, readonly [number, number, number]>>;
  /**
   * Exact resulting values of the other state the replaced events changed. Activity fields that
   * follow from `settledAt` (elapsed time, a course's earned allocation) are derived, not stored.
   */
  readonly changes: ResidentTimeChanges;
  /** Net money flows of the replaced events, for tracing. State comes from `changes`. */
  readonly transactions: readonly AccountingTransaction[];
  readonly upkeep: Readonly<Record<string, number>>;
  /** Roofs that set sleep recovery during the advance; sleep without one was unsheltered. */
  readonly shelter: Readonly<
    Record<string, readonly { readonly source: PhysicalRestSource; readonly multiplier: number }[]>
  >;
  /** How many per-cadence events of each type this event replaces. */
  readonly replaced: Readonly<Record<string, number>>;
};

/** Clock-driven progress the time advance records per resident and cadence. */
export function isPassiveResidentTimeEvent(e: WorldEvent): boolean {
  switch (e.type) {
    case 'PhysiologyChanged':
      // An illness wears the body down cadence by cadence too; falling ill and getting well are
      // events of their own.
      return e.payload.reason === 'elapsed-physiology' || e.payload.reason === 'illness';
    case 'ResidentRestSessionChanged':
      return !e.payload.departure;
    case 'ResidentStudyCommitted':
    case 'ResidentLaborCommitted':
    case 'PublicLaborCommitted':
      return (
        e.payload.actorId === 'system' &&
        !('departure' in e.payload && e.payload.departure) &&
        !('physiologyEventEmitted' in e.payload && e.payload.physiologyEventEmitted === true)
      );
    case 'ResidentialUpkeepCharged':
    case 'ResidentialUpkeepArrearsUpdated':
      return true;
    default:
      return false;
  }
}

const SLICES = new Set([
  'agents',
  'residentRest',
  'residentStudy',
  'residentLabor',
  'publicLabor',
  'enterprises',
  // What became of the hours people were at work (`firmBooks.ts`).
  'firmBooks',
  'activityTimeByAgent',
  'treasury',
  'socialInsurance',
  'moneySupply',
  'publicBudget',
]);
const AGENT_FIELDS = new Set(['balance', 'educationScore', 'upkeepArrears']);
type Plain = Record<string, unknown>;
const plain = (v: unknown): v is Plain =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
const operation = (v: unknown) =>
  plain(v) && (Object.hasOwn(v, '$set') || Object.hasOwn(v, '$delete'));
const SAME = Symbol('same');
class OutOfScope extends Error {}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!plain(a) || !plain(b)) return false;
  const keys = Object.keys(a).filter((k) => a[k] !== undefined);
  return (
    keys.length === Object.keys(b).filter((k) => b[k] !== undefined).length &&
    keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  );
}
/** JSON-faithful structural diff; unchanged subtrees are usually shared and cost nothing. */
function diff(a: unknown, b: unknown): unknown {
  if (same(a, b)) return SAME;
  if (!plain(a) || !plain(b))
    return plain(b) ? { $set: b } : b === undefined ? { $delete: true } : b;
  const out: Plain = {};
  for (const [k, v] of Object.entries(b)) {
    if (k.startsWith('$')) throw new OutOfScope();
    if (v === undefined) continue;
    const d = a[k] === undefined ? (plain(v) ? { $set: v } : v) : diff(a[k], v);
    if (d !== SAME) out[k] = d;
  }
  for (const [k, v] of Object.entries(a))
    if (v !== undefined && b[k] === undefined) out[k] = { $delete: true };
  return Object.keys(out).length ? out : SAME;
}
function patch(target: unknown, change: unknown): unknown {
  if (!plain(change)) return change;
  if (Object.hasOwn(change, '$set')) return change.$set;
  if (!plain(target)) throw Error('invalid-resident-time-change');
  const out: Plain = { ...target };
  for (const [k, v] of Object.entries(change)) {
    if (plain(v) && v.$delete === true) delete out[k];
    else out[k] = patch(target[k], v);
  }
  return out;
}

function mergeTransactions(id: string, events: readonly WorldEvent[]): AccountingTransaction[] {
  const merged = new Map<string, { reason: string; amounts: Map<string, AccountingEntry> }>();
  for (const e of events) {
    const transactions =
      'transactions' in e.payload && Array.isArray(e.payload.transactions)
        ? (e.payload.transactions as readonly AccountingTransaction[])
        : [];
    for (const t of transactions) {
      const accounts = t.entries.map((x) => `${x.account.sector}/${x.account.accountId}`).sort();
      const key = JSON.stringify([t.reason, accounts]);
      const flow = merged.get(key) ?? {
        reason: t.reason,
        amounts: new Map<string, AccountingEntry>(),
      };
      merged.set(key, flow);
      for (const x of t.entries) {
        const account = `${x.account.sector}/${x.account.accountId}`;
        const prior = flow.amounts.get(account)?.amount ?? 0;
        flow.amounts.set(account, { account: x.account, amount: prior + x.amount });
      }
    }
  }
  return [...merged.values()].flatMap((flow, index) => {
    const entries = [...flow.amounts.values()].filter((x) => x.amount !== 0);
    return entries.length < 2
      ? []
      : [{ transactionId: `${id}:flow-${index}`, reason: flow.reason, entries }];
  });
}

/**
 * The single event that replaces `passive` (already removed from the advance) given the projection
 * the remaining events produce (`stale`) and the one the per-cadence events produced (`settled`).
 * Undefined when the difference is not limited to passive resident state; the caller then keeps the
 * per-cadence events.
 */
export function residentTimeSettledEvent(input: {
  readonly stale: WorldProjection;
  readonly settled: WorldProjection;
  readonly passive: readonly WorldEvent[];
  readonly simulationId: string;
  readonly id: string;
  readonly sequence: number;
  readonly from: number;
}): WorldEvent | undefined {
  let changes: unknown;
  try {
    changes = diff(input.stale, input.settled);
  } catch (error) {
    if (error instanceof OutOfScope) return undefined;
    throw error;
  }
  if (changes === SAME || !plain(changes)) return undefined;
  if (Object.keys(changes).some((k) => !SLICES.has(k))) return undefined;
  const bodies: Record<string, readonly [number, number, number]> = {};
  const agents: Plain = {};
  if (changes.agents !== undefined) {
    if (!plain(changes.agents) || Object.hasOwn(changes.agents, '$set')) return undefined;
    for (const [agentId, change] of Object.entries(changes.agents)) {
      if (!plain(change) || Object.hasOwn(change, '$set') || Object.hasOwn(change, '$delete'))
        return undefined;
      const { physiology, ...rest } = change;
      if (Object.keys(rest).some((k) => !AGENT_FIELDS.has(k))) return undefined;
      if (physiology !== undefined) {
        const body = input.settled.agents[agentId]!.physiology;
        bodies[agentId] = [body.energy, body.satiety, body.health];
      }
      if (Object.keys(rest).length) agents[agentId] = rest;
    }
  }
  const { agents: _agents, ...others } = changes;
  void _agents;
  for (const path of ACTIVITY_PATHS) {
    const sessions = path.reduce<unknown>((v, k) => (plain(v) ? v[k] : undefined), others);
    for (const change of plain(sessions) ? Object.values(sessions) : []) {
      if (!plain(change) || Object.hasOwn(change, '$set') || Object.hasOwn(change, '$delete'))
        return undefined;
      delete change.elapsedMs;
      if (path[0] === 'residentStudy') delete change.applied;
    }
  }
  const shelter: Record<string, { source: PhysicalRestSource; multiplier: number }[]> = {};
  const replaced: Record<string, number> = {};
  const upkeep: Record<string, number> = {};
  for (const e of input.passive) {
    replaced[e.type] = (replaced[e.type] ?? 0) + 1;
    if (e.type === 'ResidentialUpkeepCharged' && e.payload.amount > 0)
      upkeep[e.payload.agentId] = (upkeep[e.payload.agentId] ?? 0) + e.payload.amount;
    const evidence =
      e.type === 'PhysiologyChanged' ? e.payload.elapsed?.physicalHousing : undefined;
    if (e.type === 'PhysiologyChanged' && evidence && evidence.source.kind !== 'unsheltered') {
      const roof = { source: evidence.source, multiplier: evidence.multiplier };
      const list = (shelter[e.payload.agentId] ??= []);
      if (!list.some((x) => same(x, roof))) list.push(roof);
    }
  }
  return createEventEnvelope({
    id: `${input.id}:resident-time`,
    simulationId: input.simulationId,
    sequence: input.sequence,
    occurredAt: input.settled.clock.now,
    type: 'ResidentTimeSettled',
    payload: {
      policyVersion: RESIDENT_TIME_SETTLEMENT_VERSION,
      from: input.from,
      bodies,
      changes: { ...others, ...(Object.keys(agents).length ? { agents } : {}) },
      transactions: mergeTransactions(`${input.id}:resident-time`, input.passive),
      upkeep,
      shelter,
      replaced,
    },
  });
}

const ACTIVITY_PATHS = [
  ['residentRest', 'sessions'],
  ['residentStudy', 'process', 'sessions'],
  ['residentLabor', 'process', 'sessions'],
  ['publicLabor', 'process', 'sessions'],
] as const;
type Session = {
  readonly startedAt: number;
  readonly until: number;
  readonly settledAt: number;
  readonly elapsedMs: number;
  readonly revision: number;
  readonly terms?: { readonly allocation: Parameters<typeof studyAllocationAt>[0] };
};
const PROGRESS_FIELDS = new Set([
  'settledAt',
  'elapsedMs',
  'revision',
  'status',
  'endReason',
  'applied',
  'earnedCents',
  'paidCents',
  'withheldCents',
  'refundedCents',
]);
/**
 * Derives what follows from each changed activity's `settledAt` and checks that time only moved it
 * forward: no activity is created, rewritten or rewound by the passage of time.
 */
function settleActivities(before: WorldProjection, after: WorldProjection): WorldProjection {
  let next = after;
  for (const path of ACTIVITY_PATHS) {
    const at = (w: WorldProjection) =>
      path.reduce<unknown>((v, k) => (plain(v) ? v[k] : undefined), w) as
        | Readonly<Record<string, Session>>
        | undefined;
    const old = at(before),
      current = at(next);
    if (!current || current === old) continue;
    const sessions: Record<string, Session> = { ...current };
    for (const [id, changed] of Object.entries(current)) {
      const prior = old?.[id];
      if (prior === changed) continue;
      const elapsedMs = changed.settledAt - changed.startedAt;
      const s: Session = {
        ...changed,
        elapsedMs,
        ...(path[0] === 'residentStudy' && changed.terms
          ? {
              applied: studyAllocationAt(
                changed.terms.allocation,
                elapsedMs,
                changed.until - changed.startedAt,
              ),
            }
          : {}),
      };
      if (
        !prior ||
        Object.keys({ ...prior, ...s }).some(
          (k) => !PROGRESS_FIELDS.has(k) && !same(prior[k as keyof Session], s[k as keyof Session]),
        ) ||
        !Number.isSafeInteger(s.settledAt) ||
        s.settledAt < prior.settledAt ||
        s.settledAt > Math.min(s.until, before.clock.now) ||
        !Number.isSafeInteger(s.revision) ||
        s.revision <= prior.revision
      )
        throw Error('invalid-resident-time-activity');
      sessions[id] = s;
    }
    let change: unknown = { $set: sessions };
    for (const key of [...path].reverse()) change = { [key]: change };
    next = patch(next, change) as WorldProjection;
  }
  return next;
}

/** Replay applies the recorded outcome and checks its scope; it never re-integrates time. */
export function applyResidentTimeSettlement(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentTimeSettled') return undefined;
  const p = e.payload;
  if (
    p.policyVersion !== RESIDENT_TIME_SETTLEMENT_VERSION ||
    !w.residentRest ||
    e.occurredAt !== w.clock.now ||
    !Number.isSafeInteger(p.from) ||
    p.from > w.clock.now ||
    !plain(p.changes) ||
    // Time moves values inside a slice; it never replaces or removes a slice or a part of one.
    Object.entries(p.changes).some(
      ([k, v]) => !SLICES.has(k) || operation(v) || (plain(v) && Object.values(v).some(operation)),
    ) ||
    Object.entries(plain(p.changes.agents) ? p.changes.agents : {}).some(
      ([id, change]) =>
        !w.agents[id] || !plain(change) || Object.keys(change).some((k) => !AGENT_FIELDS.has(k)),
    ) ||
    Object.entries(p.upkeep).some(
      ([id, amount]) => !w.agents[id] || !Number.isFinite(amount) || amount <= 0,
    ) ||
    Object.entries(p.bodies).some(
      ([id, body]) =>
        !w.agents[id] ||
        body.length !== 3 ||
        body.some((value) => !Number.isFinite(value) || value < 0),
    )
  )
    throw Error('invalid-resident-time-settlement');
  for (const t of p.transactions) createAccountingTransaction(t);
  const changed = patch(w, p.changes) as WorldProjection;
  const agents = { ...changed.agents };
  for (const [id, [energy, satiety, health]] of Object.entries(p.bodies))
    agents[id] = { ...agents[id]!, physiology: { energy, satiety, health } };
  const next = settleActivities(w, { ...changed, agents });
  for (const value of [next.moneySupply, next.treasury ?? 0])
    if (!Number.isFinite(value)) throw Error('invalid-resident-time-settlement');
  for (const id of Object.keys(plain(p.changes.agents) ? p.changes.agents : {}))
    if (!Number.isFinite(next.agents[id]!.balance)) throw Error('invalid-resident-time-settlement');
  return next;
}
