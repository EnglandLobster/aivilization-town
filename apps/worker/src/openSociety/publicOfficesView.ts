import type {
  PublicOfficeAct,
  PublicOfficeCandidate,
  PublicOfficesState,
} from '@aivilization/governance';
import type { WorldProjection } from '@aivilization/world';
import { ToolRefusal, pageItems } from './arguments';

/** Candidates named per seat in the context; the rest are counted and listed on demand. */
const CONTEXT_CANDIDATES = 3;
const CONTEXT_ACTS = 3;
const READ_ACTS = 5;
const TALLY_PREVIEW = 10;

const offices = (w: WorldProjection) => w.publicGovernance?.authority.offices;
/** The newest acts first, read by id from the newest: O(n), never a scan of all acts. */
function latestActs(o: PublicOfficesState, n: number, from = 0): PublicOfficeAct[] {
  const acts: PublicOfficeAct[] = [];
  for (let i = o.actCount - from; i >= 1 && acts.length < n; i--) {
    const act = o.acts[`office-act-${i}`];
    if (act) acts.push(act);
  }
  return acts;
}
const actLine = (a: PublicOfficeAct) => ({
  id: a.id,
  office: a.officeId,
  holder: a.holderId,
  at: a.at,
  kind: a.action.kind,
  status: a.status,
  ...(a.invalidatedByProposal ? { invalidatedBy: a.invalidatedByProposal } : {}),
});
/** The `n` earliest candidacies, one pass over the seat's candidates. */
function earliest(candidates: Readonly<Record<string, PublicOfficeCandidate>>, n: number) {
  const best: PublicOfficeCandidate[] = [];
  for (const c of Object.values(candidates)) {
    best.push(c);
    best.sort((a, b) => a.order - b.order);
    if (best.length > n) best.pop();
  }
  return best;
}

/**
 * The offices as facts for one resident's context: every seat (holder, term end, election close,
 * how many stand and the first few, your ballot), the office you hold and the latest acts. Size is
 * bounded by the number of offices, whatever the population.
 */
export function publicOfficesContext(w: WorldProjection, actorId: string) {
  const o = offices(w);
  if (!o) return undefined;
  return {
    version: o.policy.version,
    seats: o.offices.map((office) => {
      const seat = o.seats[office.id]!;
      const mine = seat.ballots[actorId];
      return {
        office: office.id,
        title: office.title,
        powers: office.actions,
        salaryPerDay: office.salaryPerDay,
        holder: seat.holder ? seat.holder.residentId : null,
        termEndsAt: seat.holder ? seat.holder.until : null,
        electionClosesAt: seat.electionClosesAt,
        candidates: seat.candidateCount,
        firstCandidates: earliest(seat.candidates, CONTEXT_CANDIDATES).map((c) => c.residentId),
        youStand: Object.hasOwn(seat.candidates, actorId),
        yourBallot:
          mine && Object.hasOwn(seat.candidates, mine.candidateId) ? mine.candidateId : null,
      };
    }),
    youHold: o.offices.find((x) => o.seats[x.id]!.holder?.residentId === actorId)?.id ?? null,
    latestActs: latestActs(o, CONTEXT_ACTS).map(actLine),
    actsTotal: o.actCount,
    candidatesWith: 'town governance offices --section candidates --office OFFICE',
    actsWith: 'town governance offices --section acts',
    note: 'Facts only. Standing, voting and acting are optional; elections and acts wake nobody.',
  };
}

/** `governance offices`: seats in full, one seat's candidates, or the acts, newest first. */
export function publicOfficesQuery(
  w: WorldProjection,
  actorId: string,
  args: Readonly<Record<string, unknown>>,
) {
  const o = offices(w);
  if (!o) throw new ToolRefusal('public-offices-not-enabled');
  const section = args.section ?? 'seats';
  if (section === 'acts') {
    const offset = typeof args.offset === 'number' ? args.offset : 0;
    const limit = Math.min(typeof args.limit === 'number' ? args.limit : 10, 30);
    return {
      items: latestActs(o, limit, offset),
      total: o.actCount,
      nextOffset: offset + limit < o.actCount ? offset + limit : null,
      reverseWith:
        'town governance propose with action {"kind":"invalidate-decision","proposalId":ACT_ID,"expectedRevision":ACT_REVISION,"reason":"..."}',
    };
  }
  if (section === 'candidates') {
    const id = typeof args.office === 'string' ? args.office : '';
    const seat = Object.hasOwn(o.seats, id) ? o.seats[id] : undefined;
    if (!seat) throw new ToolRefusal('public-office-not-found');
    return {
      office: id,
      electionClosesAt: seat.electionClosesAt,
      yourBallot: seat.ballots[actorId]?.candidateId ?? null,
      ...pageItems(
        Object.values(seat.candidates).sort((a, b) => a.order - b.order),
        args,
      ),
      note: 'Ballot counts are published when the election closes (lastElection in governance offices).',
    };
  }
  return {
    version: o.policy.version,
    rules: {
      firstElection: 'every seat elects at the end of the first simulated day',
      termAndElections:
        'a seat elects again when its term ends; a seat without a holder (nobody stood, removal, death) elects one simulated day later',
      count:
        'no quorum: most valid ballots wins, the earlier candidacy breaks a tie; ballots of the dead and for withdrawn candidates do not count',
      oneSeatEach:
        'seats closing together are filled in order of the winner’s share of that seat’s ballots; a resident seated once, or holding a seat that continues, is passed over',
      salary:
        'paid from the treasury to the holder pro rata at each daily settlement and at each close; what the treasury cannot pay lapses (no debt)',
      reversal:
        'residents reverse an act by a direct invalidate-decision naming its id: a standing setting returns to what the act replaced if nothing changed it since; a payment already made is not clawed back. remove-officer vacates a seat.',
      bounds:
        'every act passes the same checks as a voted decision; an office holder cannot pay themself',
    },
    seats: o.offices.map((office) => {
      const seat = o.seats[office.id]!;
      const last = seat.lastElection;
      return {
        office: office.id,
        title: office.title,
        powers: office.actions,
        termMs: office.termMs,
        salaryPerDay: office.salaryPerDay,
        holder: seat.holder ?? null,
        electionClosesAt: seat.electionClosesAt,
        candidates: seat.candidateCount,
        youStand: Object.hasOwn(seat.candidates, actorId),
        yourBallot: seat.ballots[actorId]?.candidateId ?? null,
        salaryPaid: seat.salaryPaid,
        salaryLapsed: seat.salaryLapsed,
        lastElection: last
          ? {
              at: last.at,
              winnerId: last.winnerId,
              validBallots: last.validBallots,
              tally: last.tally.slice(0, TALLY_PREVIEW),
              candidates: last.tally.length,
              passedOver: last.passedOver.slice(0, TALLY_PREVIEW),
            }
          : null,
      };
    }),
    latestActs: latestActs(o, READ_ACTS),
    actsTotal: o.actCount,
    bank: w.publicBank ?? null,
    immigrationLimits: w.residentImmigration
      ? {
          current: w.residentImmigration.limits ?? null,
          foundingCap: w.residentImmigration.policy.maxPopulation,
          founding: {
            maxArrivalsPerInterval: w.residentImmigration.policy.maxArrivalsPerInterval,
            maxPopulation: w.residentImmigration.policy.maxPopulation,
          },
        }
      : null,
    commands: {
      stand: 'town governance stand --office OFFICE --statement "..."',
      withdraw: 'town governance withdraw-candidacy --office OFFICE',
      elect: 'town governance elect --office OFFICE --candidate RESIDENT',
      act: "town governance act --office OFFICE --action '{...}'",
    },
  };
}
