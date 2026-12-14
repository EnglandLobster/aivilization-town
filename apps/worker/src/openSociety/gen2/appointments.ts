/**
 * appointed-governance-v1: how the county picks and reviews the town's officials. No ballots and
 * no model: it reads committed facts only, so every choice replays.
 *
 * Picking (a vacancy, or a holder dismissed at review): every living adult who is not already
 * serving is scored on rough, visible things: schooling, having served as a civil servant or run a
 * firm, being known in town, and a record clean of defaults and lost cases; a resident who applied
 * (stood in the 政务 menu) gets a bonus for being willing. Equal scores are split by a seeded draw,
 * so the same history picks the same person, and different seeds do not always pick the same kind.
 * A resident with two or more defaulted debts is not considered.
 *
 * Review (at the end of a term, and early for a plain neglect): the holder keeps the seat unless
 * the figures below fail. Limits scale with the town (see `reviewLimits`).
 */
import { createHash } from 'node:crypto';
import { publicReliefOn } from '@aivilization/society';
import { readStateOwnedState } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { openPetitionGroups } from './petitions';
import { townNumbers } from './townNumbers';

const DAY = 86_400_000;

export type AppointmentRule = {
  readonly officeId: string;
  readonly occupations: readonly string[];
};

const unit = (parts: readonly string[]) =>
  createHash('sha256').update(parts.join('|')).digest().readUInt32BE(0) / 2 ** 32;

function defaultedDebts(state: OpenSocietyState, id: string): number {
  return Object.values(state.agreements?.obligations ?? {}).filter(
    (o) => o.debtorId === id && o.status === 'defaulted',
  ).length;
}
function lostCases(state: OpenSocietyState, id: string): number {
  return Object.values(state.agreements?.cases ?? {}).filter(
    (c) =>
      c.status === 'ruled' &&
      (c.ruling?.remedies ?? []).some(
        (r) => (r.kind === 'transfer' || r.kind === 'fine') && r.from === id,
      ),
  ).length;
}
function knownBy(state: OpenSocietyState, id: string): number {
  const entries = (state.w2b?.families['contacts']?.['entries'] ?? {}) as Record<
    string,
    { readonly contactId: string }
  >;
  return Object.values(entries).filter((e) => e.contactId === id).length;
}

/** The county's rough read of one resident for an office; undefined when not to be considered. */
export function candidateScore(
  state: OpenSocietyState,
  id: string,
  rule: AppointmentRule,
  applied: boolean,
): number | undefined {
  const agent = state.world.agents[id];
  if (agent === undefined || state.residents[id]?.deceased !== undefined) return undefined;
  if (agent.lifeStage === 'child' || agent.lifeStage === 'teen') return undefined;
  const defaults = defaultedDebts(state, id);
  if (defaults >= 2) return undefined;
  const ownsFirm = Object.values(state.world.enterprises).some(
    (e) => e.ownerAgentId === id && e.status !== 'closed',
  );
  return (
    Math.min(4, Math.floor((agent.educationScore ?? 0) / 150)) +
    (agent.job !== null && rule.occupations.includes(agent.job) ? 2 : 0) +
    (ownsFirm ? 2 : 0) +
    Math.min(4, Math.floor(knownBy(state, id) / 3)) -
    3 * defaults -
    2 * lostCases(state, id) +
    (applied ? 3 : 0)
  );
}

/** Who the county puts in the seat: the best score, equal scores drawn by the town's seed. */
export function pickAppointee(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  rule: AppointmentRule,
  at: number,
  exclude: ReadonlySet<string>,
): string | undefined {
  const seat = state.world.publicGovernance?.authority.offices?.seats[rule.officeId];
  const serving = new Set(
    Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {}).flatMap((s) =>
      s.holder === undefined ? [] : [s.holder.residentId],
    ),
  );
  let best: { id: string; score: number } | undefined;
  for (const id of Object.keys(state.world.agents).sort()) {
    if (exclude.has(id) || serving.has(id)) continue;
    const base = candidateScore(state, id, rule, Object.hasOwn(seat?.candidates ?? {}, id));
    if (base === undefined) continue;
    const score = base + unit([manifest.seed, rule.officeId, String(at), id]);
    if (best === undefined || score > best.score) best = { id, score };
  }
  return best?.id;
}

export type ReviewLimits = {
  /** Open petitions (households) a holder may leave unanswered at the end of a term. */
  readonly unanswered: number;
  /** Households short of food that, with no relief on and money in the treasury, count as neglect. */
  readonly hungry: number;
  /** Court cases open longer than `caseDays` days that a judge may leave. */
  readonly cases: number;
  readonly caseDays: number;
};
/** Scaled to the town: about 1.5% / 2% of residents, at least 2 households; 3 cases over 3 days. */
export function reviewLimits(population: number): ReviewLimits {
  return {
    unanswered: Math.max(2, Math.ceil(population * 0.015)),
    hungry: Math.max(2, Math.ceil(population * 0.02)),
    cases: 3,
    caseDays: 3,
  };
}

export type Review = {
  readonly petitions: number;
  readonly unanswered: number;
  readonly starved: number;
  readonly hungryHouseholds: number;
  readonly reliefOn: boolean;
  readonly overdrawn: boolean;
  readonly staleCases: number;
  readonly failures: readonly string[];
};

/** The figures a holder is judged on for the term so far, and what fails. */
export function reviewOffice(
  state: OpenSocietyState,
  officeId: string,
  holder: { readonly residentId: string; readonly since: number },
  householdOf: (residentId: string) => string,
  at: number,
): Review {
  const w = state.world;
  const limits = reviewLimits(Object.keys(w.agents).length);
  const homes = new Set<string>();
  for (const m of Object.values(state.information.messages))
    if (
      m.recipientId === holder.residentId &&
      m.sentAt >= holder.since &&
      m.content.startsWith('【信访·')
    )
      homes.add(householdOf(m.senderId));
  const unanswered = openPetitionGroups(state, holder.residentId, householdOf).reduce(
    (sum, g) => sum + g.households,
    0,
  );
  const starved = Object.values(state.residents).filter(
    (r) =>
      r.deceased !== undefined &&
      r.deceased.cause === 'starvation' &&
      r.deceased.at >= holder.since,
  ).length;
  const numbers = townNumbers(state, householdOf);
  const reliefOn = w.publicRelief !== undefined && publicReliefOn(w.publicRelief.current.terms);
  const overdrawn = Object.values(readStateOwnedState(w)?.enterprises ?? {}).some(
    (e) => e.unpaidSubsidyCents > 0,
  );
  const staleCases = Object.values(state.agreements?.cases ?? {}).filter(
    (c) => c.status === 'open' && c.judgeKind === 'court' && at - c.filedAt > limits.caseDays * DAY,
  ).length;
  const failures: string[] = [];
  if (unanswered >= limits.unanswered) failures.push(`${unanswered} 户反映没有答复`);
  if (starved > 0) failures.push(`任内有 ${starved} 人饿死`);
  if (officeId === 'mayor') {
    if (numbers.hungryHouseholds >= limits.hungry && !reliefOn && numbers.treasuryCents > 0)
      failures.push(`${numbers.hungryHouseholds} 户断粮、财政有钱却没发救济`);
    if (overdrawn) failures.push('国营水电补贴欠着，财政透支');
  } else if (staleCases >= limits.cases) failures.push(`${staleCases} 件案子拖着不判`);
  return {
    petitions: homes.size,
    unanswered,
    starved,
    hungryHouseholds: numbers.hungryHouseholds,
    reliefOn,
    overdrawn,
    staleCases,
    failures,
  };
}

/** Neglect so plain that the county does not wait for the term to end (checked daily). */
export function earlyRemoval(
  state: OpenSocietyState,
  officeId: string,
  review: Review,
  servedMs: number,
): boolean {
  if (servedMs < 2 * DAY) return false;
  const limits = reviewLimits(Object.keys(state.world.agents).length);
  if (review.starved >= 2) return true;
  return (
    officeId === 'mayor' &&
    review.hungryHouseholds >= 2 * limits.hungry &&
    !review.reliefOn &&
    (state.world.treasury ?? 0) > 0
  );
}
