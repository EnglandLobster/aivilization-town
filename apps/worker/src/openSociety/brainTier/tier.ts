/**
 * The tier function (RFC W4 §4 "档位函数", D15, AC3–AC6).
 *
 * Pure: the inputs are committed state, the significant-event history folded from committed
 * commits, the `w4.brainTiers` policy and the instant. Nothing here is written to the world: a tier
 * decides only when a tier-C resident's planned wake falls and which model a wake runs on.
 *
 * - **A**: in public office; an organisational seat (a chartered `bank.*` grant, or the controller
 *   of an enterprise with at least `organisationSeatEmployees` employees); or a significant event
 *   within the window (health below the threshold counts while it lasts). At most
 *   `tierAShareCapBps` of the living population holds A; candidates are ranked office > bank seat >
 *   other seat > event, ties by a stable hash of the id. The overflow keeps A's wake rules (which
 *   are B's) and runs B's model.
 * - **C**: an own inertia in force (an active routine, action plan or body intent), no significant
 *   event for `tierCQuietDays` simulated days (counted from the town's first instant at the
 *   earliest), and no A duty.
 * - **B**: everyone else.
 */
import { createHash } from 'node:crypto';
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';
import type { BrainTier, BrainTierAssignment, BrainTierReason } from './contracts';
import { healthBelowThreshold } from './significance';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** What the tier function reads besides committed state: history folded from the journal. */
export type BrainTierHistory = {
  /** The latest significant event per resident (simulated ms). */
  readonly lastSignificantAt: ReadonlyMap<string, number>;
  /** The town's first instant: quiet days are never counted from before it. */
  readonly townStartAt: number;
};

export type BrainTierInput = {
  readonly residentId: string;
  readonly policy: OpenAgentBrainTiersPolicy | undefined;
  readonly at: number;
  readonly state?: OpenSocietyState;
  readonly history?: BrainTierHistory;
  /** Seats computed once for this state (`brainTierSeats`); computed here when absent. */
  readonly seats?: BrainTierSeats;
};

/** Who holds an A duty on one committed state. */
export type BrainTierSeats = {
  readonly publicOffice: ReadonlySet<string>;
  readonly bankSeat: ReadonlySet<string>;
  readonly organisationSeat: ReadonlySet<string>;
};

type Loose = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Loose =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The seat holders on one committed state (public offices, chartered bank grants, employers). */
export function brainTierSeats(
  state: OpenSocietyState,
  policy: OpenAgentBrainTiersPolicy,
): BrainTierSeats {
  const publicOffice = new Set<string>();
  const offices = state.world.publicGovernance?.authority.offices;
  if (offices !== undefined)
    for (const seat of Object.values(offices.seats)) {
      const holder = seat.holder?.residentId;
      if (holder !== undefined) publicOffice.add(holder);
    }
  const bankSeat = new Set<string>();
  const organisationSeat = new Set<string>();
  // charter-kernel-v1's committed grants (W2a Track G): a `bank.*` grant in force is a bank seat.
  const charter = (state.world as unknown as Loose)['w2aCharter'];
  const grants = isRecord(charter) && isRecord(charter['grants']) ? charter['grants'] : {};
  for (const grant of Object.values(grants)) {
    if (!isRecord(grant) || grant['status'] !== 'active') continue;
    const actorId = grant['actorId'];
    const operations = grant['operationIds'];
    if (typeof actorId !== 'string' || !Array.isArray(operations)) continue;
    if (operations.some((op) => typeof op === 'string' && op.startsWith('bank.')))
      bankSeat.add(actorId);
  }
  for (const enterprise of Object.values(state.world.enterprises)) {
    if (enterprise.status !== 'active' && enterprise.status !== 'insolvent') continue;
    if (enterprise.employeeAgentIds.length < policy.organisationSeatEmployees) continue;
    const control = (enterprise as unknown as Loose)['control'];
    const controller =
      isRecord(control) &&
      isRecord(control['controller']) &&
      control['controller']['kind'] === 'resident'
        ? control['controller']['id']
        : enterprise.ownerAgentId;
    if (typeof controller === 'string') organisationSeat.add(controller);
  }
  return { publicOffice, bankSeat, organisationSeat };
}

/** Whether the resident's own inertia is in force: an active routine, plan or body intent. */
export function ownInertiaInForce(state: OpenSocietyState, residentId: string): boolean {
  const resident = state.residents[residentId];
  if (resident === undefined) return false;
  if (resident.routines?.some((routine) => routine.status === 'active')) return true;
  if (resident.plan?.status === 'active') return true;
  return resident.body?.intent?.status === 'active';
}

const A_RANK: Readonly<Partial<Record<BrainTierReason, number>>> = {
  'public-office': 0,
  'bank-seat': 1,
  'organisation-seat': 2,
  'significant-event': 3,
};

/** The A reason a resident holds on this state, before the cap; undefined for none. */
export function tierAReason(
  state: OpenSocietyState,
  residentId: string,
  policy: OpenAgentBrainTiersPolicy,
  at: number,
  history: BrainTierHistory,
  seats: BrainTierSeats,
): BrainTierReason | undefined {
  if (seats.publicOffice.has(residentId)) return 'public-office';
  if (seats.bankSeat.has(residentId)) return 'bank-seat';
  if (seats.organisationSeat.has(residentId)) return 'organisation-seat';
  const last = history.lastSignificantAt.get(residentId);
  if (last !== undefined && at - last < policy.significantEventWindowHours * HOUR_MS)
    return 'significant-event';
  if (healthBelowThreshold(state, residentId, policy)) return 'significant-event';
  return undefined;
}

/** Whether a resident without an A duty may drop to C on this state at `at`. */
export function quietRoutineKeeper(
  state: OpenSocietyState,
  residentId: string,
  policy: OpenAgentBrainTiersPolicy,
  at: number,
  history: BrainTierHistory,
): boolean {
  if (!ownInertiaInForce(state, residentId)) return false;
  const since = Math.max(
    history.lastSignificantAt.get(residentId) ?? -Infinity,
    history.townStartAt,
  );
  return at - since >= policy.tierCQuietDays * DAY_MS;
}

/** A stable tie-break between equally ranked A candidates. */
export function stableActorHash(actorId: string): string {
  return createHash('sha256').update(actorId).digest('hex').slice(0, 16);
}

/**
 * The cap: the A candidates who keep A's model, ranked office > bank > other seat > event, then
 * by stable hash and id. `living` is the living population the share is taken of.
 */
export function tierAKeepers(
  candidates: readonly { readonly residentId: string; readonly reason: BrainTierReason }[],
  living: number,
  policy: OpenAgentBrainTiersPolicy,
): ReadonlySet<string> {
  const limit = Math.floor((living * policy.tierAShareCapBps) / 10_000);
  const ranked = [...candidates].sort(
    (x, y) =>
      (A_RANK[x.reason] ?? 9) - (A_RANK[y.reason] ?? 9) ||
      (stableActorHash(x.residentId) < stableActorHash(y.residentId) ? -1 : 1) ||
      (x.residentId < y.residentId ? -1 : 1),
  );
  return new Set(ranked.slice(0, limit).map((candidate) => candidate.residentId));
}

const EMPTY_HISTORY = (state: OpenSocietyState | undefined): BrainTierHistory => ({
  lastSignificantAt: new Map(),
  townStartAt: state?.world.clock.now ?? 0,
});

/**
 * One resident's tier without the cap (the wake rule): A, C or B with its reason. Without a policy
 * or a state this is the historical answer, B `default`, for everyone.
 */
export function brainTierOf(input: BrainTierInput): BrainTierAssignment {
  const { residentId, policy, at, state } = input;
  if (policy === undefined || state === undefined)
    return { residentId, tier: 'B', reason: 'default', at };
  const history = input.history ?? EMPTY_HISTORY(state);
  const seats = input.seats ?? brainTierSeats(state, policy);
  const a = tierAReason(state, residentId, policy, at, history, seats);
  if (a !== undefined) return { residentId, tier: 'A', reason: a, at };
  if (quietRoutineKeeper(state, residentId, policy, at, history))
    return { residentId, tier: 'C', reason: 'quiet-routine', at };
  return { residentId, tier: 'B', reason: 'default', at };
}

/**
 * Every living resident's assignment with the cap applied (routing). Residents are visited in id
 * order; the result is a pure function of its inputs.
 */
export function assignBrainTiers(input: {
  readonly state: OpenSocietyState;
  readonly policy: OpenAgentBrainTiersPolicy;
  readonly at: number;
  readonly history: BrainTierHistory;
}): ReadonlyMap<string, BrainTierAssignment> {
  const { state, policy, at, history } = input;
  const seats = brainTierSeats(state, policy);
  const ids = Object.keys(state.residents)
    .filter((id) => state.world.agents[id] !== undefined && !state.residents[id]?.deceased)
    .sort();
  const base = ids.map((residentId) =>
    brainTierOf({ residentId, policy, at, state, history, seats }),
  );
  const keepers = tierAKeepers(
    base.filter((assignment) => assignment.tier === 'A'),
    ids.length,
    policy,
  );
  return new Map(
    base.map((assignment) => [
      assignment.residentId,
      assignment.tier === 'A' && !keepers.has(assignment.residentId)
        ? { ...assignment, overflow: true as const }
        : assignment,
    ]),
  );
}

/** One resident's routing assignment (cap applied); `undefined` for a resident not living. */
export function routedBrainTierOf(input: {
  readonly residentId: string;
  readonly state: OpenSocietyState;
  readonly policy: OpenAgentBrainTiersPolicy;
  readonly at: number;
  readonly history: BrainTierHistory;
}): BrainTierAssignment | undefined {
  return assignBrainTiers(input).get(input.residentId);
}

/** A migrant's light session: always C (RFC W4 §4), whatever the town's state. */
export function migrantBrainTier(visitorId: string, at: number): BrainTierAssignment {
  return { residentId: visitorId, tier: 'C', reason: 'migrant-light-session', at };
}

/** Which tiers wake by the historical rule: A and B. */
export function wakesByHistoricalRule(tier: BrainTier): boolean {
  return tier !== 'C';
}
