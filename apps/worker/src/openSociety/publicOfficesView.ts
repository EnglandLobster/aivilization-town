import type { PublicOfficeAct, PublicOfficesState } from '@aivilization/governance';
import type { WorldProjection } from '@aivilization/world';
import { ToolRefusal, pageItems } from './arguments';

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
    readWith: 'town governance offices [--section seats|candidates|acts]',
    note: 'Seats, holders, candidates and acts are public: read them when you want to. Elections and acts wake nobody.',
  };
}

/** The refusal for an office ID the town does not have: the ones it has. */
export function officeNotFound(o: PublicOfficesState) {
  return `public-office-not-found: the offices are ${o.offices.map((office) => office.id).join(', ')}`;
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
    const candidates = (id: string, seat: PublicOfficesState['seats'][string]) => ({
      office: id,
      electionClosesAt: seat.electionClosesAt,
      yourBallot: seat.ballots[actorId]?.candidateId ?? null,
      ...pageItems(
        Object.values(seat.candidates).sort((a, b) => a.order - b.order),
        args,
      ),
    });
    const note =
      'Ballot counts are published when the election closes (lastElection in governance offices).';
    // Without an office: every seat's candidates, in the order of the offices.
    if (args.office === undefined)
      return {
        seats: o.offices.map((office) => candidates(office.id, o.seats[office.id]!)),
        note,
      };
    const id = typeof args.office === 'string' ? args.office : '';
    const seat = Object.hasOwn(o.seats, id) ? o.seats[id] : undefined;
    if (!seat) throw new ToolRefusal(officeNotFound(o));
    return { ...candidates(id, seat), note };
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
      notice:
        'public-offices-v4: a setting act and a large payment are published as pending-notice and take effect at effectiveAt unless reversed meanwhile (lapsed records the reason); a new holder is elect until seatsAt and may be removed before taking the seat',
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
        elect: seat.elect ?? null,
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
