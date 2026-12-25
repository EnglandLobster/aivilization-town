import {
  officeChecksOf,
  officeDayBaseline,
  officeParameterStepViolation,
  type PublicAction,
  type PublicOfficesState,
} from '@aivilization/governance';
import {
  standingSetting,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';
import { yuanForDisplay } from '@aivilization/economy';
import { isResidentMoneyPath } from './units/residentMoney';

const TITLES: Readonly<Record<string, string>> = { mayor: '镇长', judge: '法官' };
/** What people call an office. */
export const officeTitle = (officeId: string): string => TITLES[officeId] ?? officeId;

const offices = (w: WorldProjection) => w.publicGovernance?.authority.offices;
/**
 * The offices in one resident's context: only what concerns me (the seat I hold, where I stand,
 * whom I voted for) and signposts (the next close, how many acts exist, where to read). Who holds
 * the other seats, who stands and what officers did are public and pulled with `governance offices`;
 * the seats and their powers are in the town reference. Size is bounded by the number of offices.
 */
export function publicOfficesContext(w: WorldProjection, actorId: string) {
  const o = offices(w);
  if (!o) return undefined;
  let nextElectionClosesAt: number | null = null;
  let youHold: { office: string; until: number } | null = null;
  const yours: { office: string; youStand: boolean; yourBallot: string | null }[] = [];
  for (const office of o.offices) {
    const seat = o.seats[office.id]!;
    if (nextElectionClosesAt === null || seat.electionClosesAt < nextElectionClosesAt)
      nextElectionClosesAt = seat.electionClosesAt;
    if (seat.holder?.residentId === actorId)
      youHold = { office: office.id, until: seat.holder.until };
    const youStand = Object.hasOwn(seat.candidates, actorId);
    const mine = seat.ballots[actorId];
    const yourBallot =
      mine && Object.hasOwn(seat.candidates, mine.candidateId) ? mine.candidateId : null;
    if (youStand || yourBallot) yours.push({ office: office.id, youStand, yourBallot });
  }
  return {
    version: o.policy.version,
    youHold,
    yours,
    nextElectionClosesAt,
    actsTotal: o.actCount,
    note: 'Seats, holders, candidates and acts are public: read them when you want to. Elections and acts wake nobody.',
  };
}

/** The refusal for an office ID the town does not have: the ones it has. */
export function officeNotFound(o: PublicOfficesState) {
  return `public-office-not-found: the offices are ${o.offices.map((office) => office.id).join(', ')}`;
}

/** Values one office act may set, measured from `from`: none but `from` itself at 0 (no step leaves or crosses 0). */
export function officeStepRange(from: number, step: number) {
  if (from === 0) return { min: 0, max: 0 };
  const a = from / step,
    b = from * step;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}
const SEGMENT = /([^.[\]]+)|\[([^\]]+)\]/gu;
/**
 * The number a step path names in the terms it is measured on (`terms.x`, `terms.x[0].y`,
 * `terms.x[id=…].y`, `terms.x[service=…].y`); null when the path leads nowhere numeric.
 */
function valueAtPath(root: unknown, path: string): number | null {
  let at: unknown = root;
  for (const m of path.matchAll(SEGMENT)) {
    if (m[1] !== undefined) {
      if (at === null || typeof at !== 'object' || Array.isArray(at)) return null;
      at = (at as Record<string, unknown>)[m[1]];
      continue;
    }
    const seg = m[2]!;
    if (!Array.isArray(at)) return null;
    if (/^\d+$/u.test(seg)) {
      at = at[Number(seg)];
      continue;
    }
    const [key, value] = seg.split('=');
    if (value === undefined) return null;
    at = at.find(
      (v) => v !== null && typeof v === 'object' && (v as Record<string, unknown>)[key!] === value,
    );
  }
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}
/**
 * What to tell a holder whose act moved a standing setting too far in one day: the field, what it
 * is measured from, the band allowed now, and when that baseline moves on. The decision is the
 * world's (`residentPublicGovernance` / `offices`); this only explains it, and returns nothing when
 * the given action is within the step.
 */
export function officeStepAdvice(
  w: WorldProjection,
  policies: WorldCommandPolicies,
  action: PublicAction,
) {
  const o = w.publicGovernance?.authority.offices;
  if (!o) return undefined;
  const checks = officeChecksOf(o.policy);
  if (!checks) return undefined;
  const standing = standingSetting(w, action.kind, policies);
  if (!standing) return undefined;
  const at = w.clock.now,
    baseline = officeDayBaseline(o, action.kind, at) ?? standing.action,
    field = officeParameterStepViolation(baseline, action, checks.maxParameterStep);
  if (field === undefined) return undefined;
  if (!('terms' in baseline)) return undefined;
  const measuredFrom = valueAtPath({ terms: baseline.terms }, field),
    allowedNow =
      measuredFrom === null ? null : officeStepRange(measuredFrom, checks.maxParameterStep);
  // The day's baseline is the earliest act of the kind still inside the rolling window; it moves on
  // when that act falls out of the window.
  let changesAt: number | undefined;
  for (let n = 1; n <= o.actCount && changesAt === undefined; n++) {
    const act = o.acts[`office-act-${n}`];
    if (!act || act.at <= at - o.policy.dayMs) continue;
    if (act.action.kind === action.kind && act.replaced !== undefined)
      changesAt = act.at + o.policy.dayMs;
  }
  const h = changesAt === undefined ? 0 : Math.floor((changesAt - at) / 3_600_000),
    m = changesAt === undefined ? 0 : Math.floor(((changesAt - at) % 3_600_000) / 60_000);
  // money-cents-v1: a money setting is explained in the 元 its holder writes.
  const money = isResidentMoneyPath(field) ? (cents: number) => yuanForDisplay(cents) : undefined;
  return {
    field,
    measuredFrom: money && measuredFrom !== null ? money(measuredFrom) : measuredFrom,
    maxStep: checks.maxParameterStep,
    allowedNow:
      money && allowedNow !== null
        ? { min: money(allowedNow.min), max: money(allowedNow.max) }
        : allowedNow,
    ...(changesAt === undefined
      ? {}
      : { baselineChangesAt: changesAt, baselineChangesIn: `${h}h ${m}m` }),
    rule:
      measuredFrom === 0
        ? 'An office act cannot move a setting off 0 or across 0, by any step.'
        : 'Every act of this kind within a rolling day is measured from the setting before the first of them, not from the last act.',
  };
}
