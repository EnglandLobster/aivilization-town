/**
 * town-voice-v1 (gen2): the town's officials are chosen by its households, and the code only does
 * two things: check the county's hard conditions and count ballots. Whether an official did well is
 * for the households to judge, from facts they can read (`officialFacts`); nothing here scores a
 * person or removes one.
 *
 * - Standing (报名): an adult with no unpaid-debt, lost-case or fine on record may stand for mayor
 *   or judge (`officeRefusal`); the incumbent stands again like anyone else.
 * - One household, one ballot: a household's ballot is cast by its first living adult (`voterOf`);
 *   any adult of the household casts it. Offices count ballots at the term's end (the world's
 *   office election); a recall or an overturn is a proposal counted the same way.
 * - Petition (联名): a proposal sits quietly until the households that back it reach a share of the
 *   town (`proposalProgress`); only then does it ask every household to vote.
 * - A seat with no holder (a death, or the opening) gets a temporary acting holder from the county
 *   (`pickAppointee`) until the next vote.
 */
import { sitsHere } from '../agreements/agreementPolicy';
import { createHash } from 'node:crypto';
import { publicReliefOn } from '@aivilization/society';
import { mayVote } from '@aivilization/world';
import type { PublicProposal } from '@aivilization/governance';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { householdResolver, openPetitionGroups } from './petitions';
import { townNumbers } from './townNumbers';

const DAY = 86_400_000;

export type AppointmentRule = {
  readonly officeId: string;
  readonly occupations: readonly string[];
};

const unit = (parts: readonly string[]) =>
  createHash('sha256').update(parts.join('|')).digest().readUInt32BE(0) / 2 ** 32;

const isAdult = (state: OpenSocietyState, id: string): boolean => {
  const agent = state.world.agents[id];
  return (
    agent !== undefined &&
    state.residents[id]?.gone === undefined &&
    agent.lifeStage !== 'child' &&
    agent.lifeStage !== 'teen'
  );
};

/** One household's one ballot: the household of a resident, and who casts for it. */
export function householdVoting(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): {
  /** Who casts for the household of somebody who has the vote; undefined for whoever has not. */
  readonly voterOf: (residentId: string) => string | undefined;
  /** One of each household's voters, ascending: the electorate of a proposal opened now. */
  readonly voters: () => readonly string[];
} {
  const homeOf = householdResolver(manifest);
  const first = new Map<string, string>();
  const hasVote = (id: string) => isAdult(state, id) && mayVote(state.world, id);
  for (const id of Object.keys(state.world.agents).sort())
    if (hasVote(id)) {
      const home = homeOf(id);
      if (!first.has(home)) first.set(home, id);
    }
  return {
    voterOf: (id) => (hasVote(id) ? first.get(homeOf(id)) : undefined),
    voters: () => [...first.values()].sort(),
  };
}

/**
 * Whose name the count of a vote and the carrying out of its decision go by: its author's, and
 * another ballot-holder's once nobody of the author's household holds a ballot in it any more. The
 * vote belongs to the households asked, so it does not end with who proposed it. Undefined when
 * none of them is left.
 */
export function voteCounter(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  { authorId, procedure }: PublicProposal,
): string | undefined {
  const { voterOf } = householdVoting(state, manifest);
  return [authorId, ...procedure.electorate].find((id) => {
    const voter = voterOf(id);
    return voter !== undefined && procedure.electorate.includes(voter);
  });
}

function defaultedDebts(state: OpenSocietyState, id: string): number {
  return Object.values(state.agreements?.obligations ?? {}).filter(
    (o) => o.debtorId === id && o.status === 'defaulted',
  ).length;
}
/** Cases ruled against the resident: a fine (a breach of the law) or a payment they owed. */
function lostCases(state: OpenSocietyState, id: string): number {
  return Object.values(state.agreements?.cases ?? {}).filter(
    (c) =>
      c.status === 'ruled' &&
      (c.ruling?.remedies ?? []).some(
        (r) => (r.kind === 'transfer' || r.kind === 'fine') && r.from === id,
      ),
  ).length;
}

/**
 * The county's hard conditions for standing: an adult in town with no defaulted debt and no ruling
 * or fine against them. Undefined when they may stand; else the reason. Nothing softer is judged.
 */
export function officeRefusal(state: OpenSocietyState, id: string): string | undefined {
  if (!isAdult(state, id)) return '未成年或已不在镇上';
  if (defaultedDebts(state, id) > 0) return '有赖账记录';
  if (lostCases(state, id) > 0) return '有违法或败诉记录';
  return undefined;
}

function knownBy(state: OpenSocietyState, id: string): number {
  const entries = (state.w2b?.families['contacts']?.['entries'] ?? {}) as Record<
    string,
    { readonly contactId: string }
  >;
  return Object.values(entries).filter((e) => e.contactId === id).length;
}

/** The county's rough read of one resident for an acting seat; undefined when ineligible. */
function actingScore(
  state: OpenSocietyState,
  id: string,
  rule: AppointmentRule,
): number | undefined {
  if (officeRefusal(state, id) !== undefined || !sitsHere(state.world, id)) return undefined;
  const agent = state.world.agents[id]!;
  const ownsFirm = Object.values(state.world.enterprises).some(
    (e) => e.ownerAgentId === id && e.status !== 'closed',
  );
  return (
    Math.min(4, Math.floor((agent.educationScore ?? 0) / 150)) +
    (agent.job !== null && rule.occupations.includes(agent.job) ? 2 : 0) +
    (ownsFirm ? 2 : 0) +
    Math.min(4, Math.floor(knownBy(state, id) / 3))
  );
}

/**
 * Who the county puts in an empty seat until the next vote: the best rough score among the
 * eligible, equal scores drawn by the town's seed so the same history picks the same person.
 */
export function pickAppointee(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  rule: AppointmentRule,
  at: number,
  exclude: ReadonlySet<string>,
): string | undefined {
  const offices = state.world.publicGovernance?.authority.offices?.seats ?? {};
  const serving = new Set(
    Object.values(offices).flatMap((s) => [
      ...(s.holder === undefined ? [] : [s.holder.residentId]),
      ...(s.elect === undefined ? [] : [s.elect.residentId]),
    ]),
  );
  let best: { id: string; score: number } | undefined;
  for (const id of Object.keys(state.world.agents).sort()) {
    if (exclude.has(id) || serving.has(id)) continue;
    const base = actingScore(state, id, rule);
    if (base === undefined) continue;
    const score = base + unit([manifest.seed, rule.officeId, String(at), id]);
    if (best === undefined || score > best.score) best = { id, score };
  }
  return best?.id;
}

/** Residents the town's households have voted out of this office (to leave out of the acting pick). */
export function recalledFrom(state: OpenSocietyState, officeId: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const p of Object.values(state.world.publicGovernance?.authority.proposals ?? {}))
    if (
      p.status === 'executed' &&
      p.action.kind === 'remove-officer' &&
      p.action.officeId === officeId
    )
      out.add(p.action.holderId);
  return out;
}

/** The ballot's window and the petition's share, from the definition's `gen2.governance`. */
export function voiceTerms(manifest: OpenSocietyManifest): {
  readonly petitionShare: number;
  readonly ballotWindowMs: number;
} {
  const g = manifest.townDefinition?.gen2?.governance;
  return { petitionShare: g?.petitionShare ?? 1 / 3, ballotWindowMs: g?.ballotWindowMs ?? DAY };
}

/** An election is asking households only inside its window, once someone stands. */
export function ballotOpen(
  seat: { readonly electionClosesAt: number; readonly candidates: object },
  now: number,
  windowMs: number,
): boolean {
  return (
    seat.electionClosesAt > now &&
    seat.electionClosesAt - now <= windowMs &&
    Object.keys(seat.candidates).length > 0
  );
}

export type PetitionProgress = {
  /** Households (ballot-holders still in town) in the town. */
  readonly households: number;
  /** Households backing it so far (yes). */
  readonly signed: number;
  /** Households that must back it before it asks everyone. */
  readonly needed: number;
  /** True from the moment backing reaches `needed`: every household is now asked to vote. */
  readonly ballotOpen: boolean;
};
/** How far a recall or an overturn has got: quiet until a share of households back it. */
export function proposalProgress(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  p: PublicProposal,
): PetitionProgress {
  const alive = (id: string) => state.world.agents[id] !== undefined;
  const households = p.procedure.electorate.filter(alive).length;
  const signed = Object.values(p.votes).filter(
    (v) => v.choice === 'yes' && alive(v.actorId),
  ).length;
  const needed = Math.max(2, Math.ceil(households * voiceTerms(manifest).petitionShare));
  return { households, signed, needed, ballotOpen: signed >= needed };
}

export type OfficialFacts = {
  /** Households that petitioned them during the term, and households still without an answer. */
  readonly petitions: number;
  readonly unanswered: number;
  /** People who starved in town during the term. */
  readonly starved: number;
  readonly hungryHouseholds: number;
  readonly reliefOn: boolean;
  /** What the town has paid out in relief since it began (cents). */
  readonly reliefPaidCents: number;
  /** Their acts in office, and (judge) court cases ruled in the term and still waiting. */
  readonly acts: number;
  readonly casesRuled: number;
  readonly casesWaiting: number;
};

/** What an official actually did in office, read from committed records only. No score, no verdict. */
export function officialFacts(
  state: OpenSocietyState,
  holder: { readonly residentId: string; readonly since: number },
  householdOf: (residentId: string) => string,
): OfficialFacts {
  const w = state.world;
  const homes = new Set<string>();
  for (const m of Object.values(state.information.messages))
    if (
      m.recipientId === holder.residentId &&
      m.sentAt >= holder.since &&
      m.content.startsWith('【信访·')
    )
      homes.add(householdOf(m.senderId));
  const cases = Object.values(state.agreements?.cases ?? {}).filter((c) => c.judgeKind === 'court');
  return {
    petitions: homes.size,
    unanswered: openPetitionGroups(state, holder.residentId, householdOf).reduce(
      (sum, g) => sum + g.households,
      0,
    ),
    starved: Object.values(state.residents).filter(
      (r) => r.gone !== undefined && r.gone.cause === 'starvation' && r.gone.at >= holder.since,
    ).length,
    hungryHouseholds: townNumbers(state, householdOf).hungryHouseholds,
    reliefOn: w.publicRelief !== undefined && publicReliefOn(w.publicRelief.current.terms),
    reliefPaidCents: Math.round(w.publicRelief?.paid ?? 0),
    acts: Object.values(w.publicGovernance?.authority.offices?.acts ?? {}).filter(
      (a) => a.holderId === holder.residentId && a.at >= holder.since,
    ).length,
    casesRuled: cases.filter((c) => c.status === 'ruled' && (c.ruling?.at ?? 0) >= holder.since)
      .length,
    casesWaiting: cases.filter((c) => c.status === 'open').length,
  };
}

/** The facts as one line a voter reads: the record of a sitting official, in plain words. */
export function factsLine(
  officeId: string,
  f: OfficialFacts,
  yuan: (cents: number) => string,
): string {
  return officeId === 'judge'
    ? `任内判了 ${f.casesRuled} 件案子，现在还有 ${f.casesWaiting} 件在等；收到 ${f.petitions} 户反映、${f.unanswered} 户没答复；任内 ${f.starved} 人饿死`
    : `任内收到 ${f.petitions} 户反映、${f.unanswered} 户没答复；办了 ${f.acts} 件公事，镇上累计发救济 ${yuan(f.reliefPaidCents)} 元（现在救济${f.reliefOn ? '开着' : '没开'}）；任内 ${f.starved} 人饿死，现在 ${f.hungryHouseholds} 户断粮`;
}
