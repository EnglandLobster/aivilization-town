import type { WorldProjection } from '@aivilization/world';

/**
 * governance-roll-call-v1: before a public vote, an office election or a published office act
 * closes, wake the residents who are eligible, have not acted yet and are about to lose the
 * chance. This module decides only who to wake and when; it sends no message and changes no
 * domain state. Each item is called at most once, each resident has a daily cap, and an item with
 * more addressees than the cap is called for nobody (the same rule as addressed wake).
 */
export const GOVERNANCE_ROLL_CALL_VERSION = 'governance-roll-call-v1' as const;
export type GovernanceRollCallPolicy = {
  readonly version: typeof GOVERNANCE_ROLL_CALL_VERSION;
  /** Call this long before the item closes. Baseline six hours. */
  readonly callBeforeCloseMs: number;
  /** Do not call when less than this remains. Baseline fifteen minutes. */
  readonly minRemainingMs: number;
  /** At most this many calls per resident in any rolling day. Baseline three. */
  readonly maxCallsPerResidentPerDay: number;
  /** An item with more addressees than this is called for nobody. Baseline fifty. */
  readonly maxAddressees: number;
};
/** The baseline policy a town runs before its own terms are assembled. */
export const GOVERNANCE_ROLL_CALL_POLICY: GovernanceRollCallPolicy = {
  version: GOVERNANCE_ROLL_CALL_VERSION,
  callBeforeCloseMs: 6 * 3_600_000,
  minRemainingMs: 15 * 60_000,
  maxCallsPerResidentPerDay: 3,
  maxAddressees: 50,
};
const DAY_MS = 86_400_000;
export type GovernanceRollCallState = {
  /** Items already called, whether or not anyone was actually woken. */
  readonly called: Readonly<Record<string, true>>;
  /** Per resident, the times they were woken in the last day, ascending. */
  readonly recent: Readonly<Record<string, readonly number[]>>;
};
export type RollCallItem = {
  /** `vote:<proposalId>` | `election:<officeId>:<electionClosesAt>` | `notice:<actId>`. */
  readonly key: string;
  readonly kind: 'public-vote' | 'office-election' | 'office-notice';
  readonly id: string;
  /** The instant this item may first be called (`max(openedAt, closesAt - callBeforeCloseMs)`). */
  readonly callAt: number;
  readonly closesAt: number;
  /** Eligible residents still to act, ascending. */
  readonly to: readonly string[];
};
const residentsOf = (world: WorldProjection): readonly string[] => Object.keys(world.agents).sort();
const unvoted = (
  world: WorldProjection,
  electorate: readonly string[],
  voted: Readonly<Record<string, unknown>>,
): readonly string[] =>
  electorate
    .filter((id) => id !== '' && Object.hasOwn(world.agents, id) && !Object.hasOwn(voted, id))
    .sort();
/**
 * The items in progress now: open votes, open elections and published acts awaiting their
 * deadline. It reads the world only; `policy` supplies how early a call may happen (the baseline
 * when absent).
 */
export function governanceRollCallItems(
  world: WorldProjection,
  policy: GovernanceRollCallPolicy = GOVERNANCE_ROLL_CALL_POLICY,
): readonly RollCallItem[] {
  const s = world.publicGovernance?.authority;
  if (!s) return [];
  const now = world.clock.now;
  const lead = policy.callBeforeCloseMs;
  const items: RollCallItem[] = [];
  for (const p of Object.values(s.proposals)) {
    if (p.status !== 'voting' || p.closesAt <= now) continue;
    items.push({
      key: `vote:${p.id}`,
      kind: 'public-vote',
      id: p.id,
      callAt: Math.max(p.createdAt, p.closesAt - lead),
      closesAt: p.closesAt,
      to: unvoted(world, p.procedure.electorate, p.votes),
    });
  }
  const offices = s.offices;
  if (offices) {
    const residents = residentsOf(world);
    for (const o of offices.offices) {
      const seat = offices.seats[o.id]!;
      if (seat.electionClosesAt <= now) continue;
      const hasCandidates = Object.keys(seat.candidates).length > 0;
      const openedAt = seat.lastElection?.at ?? offices.foundedAt;
      items.push({
        key: `election:${o.id}:${seat.electionClosesAt}`,
        kind: 'office-election',
        id: o.id,
        callAt: Math.max(openedAt, seat.electionClosesAt - lead),
        closesAt: seat.electionClosesAt,
        to: hasCandidates ? unvoted(world, residents, seat.ballots) : residents,
      });
    }
    for (const act of Object.values(offices.acts)) {
      if (act.status !== 'pending-notice' || act.effectiveAt === undefined) continue;
      if (act.effectiveAt <= now) continue;
      items.push({
        key: `notice:${act.id}`,
        kind: 'office-notice',
        id: act.id,
        callAt: Math.max(act.at, act.effectiveAt - lead),
        closesAt: act.effectiveAt,
        to: residents.filter((id) => id !== act.holderId),
      });
    }
  }
  return items.sort((a, b) => a.callAt - b.callAt || a.key.localeCompare(b.key, 'en'));
}
/**
 * When the next call is due: the earliest `callAt` of an uncalled item that still leaves
 * `minRemainingMs` after it. Undefined when nothing remains. May be at or before now, which means
 * the call should happen at once.
 */
export function nextGovernanceRollCallAt(
  world: WorldProjection,
  state: GovernanceRollCallState,
  policy: GovernanceRollCallPolicy,
): number | undefined {
  let next: number | undefined;
  for (const item of governanceRollCallItems(world, policy)) {
    if (Object.hasOwn(state.called, item.key)) continue;
    if (item.closesAt - policy.minRemainingMs <= item.callAt) continue;
    next = next === undefined ? item.callAt : Math.min(next, item.callAt);
  }
  return next;
}
/**
 * The calls due at `at`: every due item is consumed whether or not anyone is woken, nobody past
 * their daily cap is woken, and an item over `maxAddressees` is consumed without calls. `recent`
 * is pruned to the last day. Deterministic: items by callAt then key, people ascending.
 */
export function decideGovernanceRollCall(
  world: WorldProjection,
  state: GovernanceRollCallState,
  policy: GovernanceRollCallPolicy,
  at: number,
): {
  readonly calls: readonly { readonly residentId: string; readonly reason: string }[];
  readonly next: GovernanceRollCallState;
} {
  const called: Record<string, true> = { ...state.called };
  const recent: Record<string, number[]> = {};
  for (const [id, times] of Object.entries(state.recent)) {
    const kept = times.filter((t) => t > at - DAY_MS);
    if (kept.length) recent[id] = kept;
  }
  const items = governanceRollCallItems(world, policy);
  // Deterministic cleanup: a key that names no item in progress can never be called again.
  const liveKeys = new Set(items.map((item) => item.key));
  for (const key of Object.keys(called)) if (!liveKeys.has(key)) delete called[key];
  const calls: { residentId: string; reason: string }[] = [];
  const due = items
    .filter((item) => !Object.hasOwn(called, item.key) && item.callAt <= at)
    .sort((a, b) => a.callAt - b.callAt || a.key.localeCompare(b.key, 'en'));
  for (const item of due) {
    called[item.key] = true;
    // Use the actual processing instant: a late call with less than the minimum left is consumed
    // without waking anybody, so time never stalls on it.
    if (item.closesAt - at < policy.minRemainingMs) continue;
    if (item.to.length > policy.maxAddressees) continue;
    for (const residentId of item.to) {
      const history = recent[residentId] ?? [];
      if (history.length >= policy.maxCallsPerResidentPerDay) continue;
      recent[residentId] = [...history, at].sort((a, b) => a - b);
      calls.push({ residentId, reason: `addressed-${item.kind}:${item.id}` });
    }
  }
  return { calls, next: { called, recent } };
}
