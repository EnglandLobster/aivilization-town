import type { OpenSocietyCommit } from './types';

/**
 * What drives the town (SOCIETY_ARCHITECTURE §1.1): every committed world event classified by who
 * or what started it. Read from journal facts only, deterministic, never fed back to residents.
 *
 * - resident: in a commit a resident made (a call, or a step of their own action plan).
 * - authorised: the system carrying out something residents set up or agreed: elections and office
 *   salaries, enacted relief, court cases lapsing at the pending limit residents set (town-courts-v1;
 *   filing, answering and a judge's ruling are resident commits), a public budget residents enacted (each allocation it pays, every
 *   cadence until they change it, attributed in `attributedTo` to the decision or office act whose
 *   budget is in force), recruitment cycles resolving residents' own applications under public
 *   employment rules residents amend (set-employment), a resident's own scheduled program, an
 *   employer's wage under a job the worker took, interest and defaults on deposits and loans they
 *   made.
 * - physics: time, bodies, rest and study running their course, production and construction
 *   finishing, wear, regrowth, death and its estate; the upkeep of a home held, paid to the
 *   outside (its rate is the housing rules in force); the land value index, a fact derived from
 *   where people are and the market's reserves that moves no money.
 * - outside: the outside market moving and its shocks, the reserve floors, who moves here.
 * - code: anything else the system starts on its own. Listed by type, so what still runs without
 *   a resident's decision is visible: the free-food safety net, a seeded public budget (one no
 *   resident decision set), the preset public employer's wages, exam cycles under the seeded
 *   education rules, recruitment without public employment rules, seeded taxes and subsidies, and
 *   records the system keeps for itself (price index, composition).
 *
 * town-logistics-v1 adds no system event: a parcel's arrival, the end of its holding period and its
 * return are instants recorded when it is sent, and nothing moves until someone collects it. Sending
 * and collecting (ResidentLogisticsCommitted) are a resident's commands, and a change of terms by vote
 * or office act is a resident's public commit, so all of it counts as `resident`.
 *
 * A compacted passive-time record (ResidentTimeSettled) counts once for each kind of passive event
 * it replaced (not once per cadence step), each classified by its own kind; so `changes` can exceed
 * `committedWorldEvents`, the raw count.
 *
 * v2: enacted budgets, recruitment under public employment rules, upkeep and land value
 * reclassified as above; `attributedTo` added.
 *
 * v3 (public-services-v1): public wages settling as time passes (PublicLaborCommitted at a time
 * advance) are authorised while the wages in force were set by a resident decision or office act
 * (`set-services`; attributed in `attributedTo`), code while they are the founding ones, as the
 * preset public employer's wages always were. Care admissions and their payment split are in the
 * patient's own commit (resident); a `set-services` act or vote is in the resident's commit too.
 *
 * v3 also classifies town-transit-v1: a booked ride is the rider's own
 * commit (resident); a parameter change by vote or act is a resident commit too. The departures
 * due at an instant (system.transit: fares to the treasury, operating costs paid, riders boarding
 * as journeys, cancellations and refunds) are authorised: the system carrying out the service on
 * the terms residents set, attributed in `attributedTo` to the decision or act whose terms were in
 * force, like an enacted budget. Under the founding terms no resident has set, they are physics:
 * infrastructure the code keeps running (SOCIETY_ARCHITECTURE §4.1), its cost paid to the outside
 * like the upkeep of a home. A rider's arrival is a journey ending, physics, as for walking.
 */
const SOCIETY_DRIVERS_VERSION = 'society-drivers-v3';
type Driver = 'resident' | 'authorised' | 'physics' | 'outside' | 'code';
const DRIVERS: readonly Driver[] = ['resident', 'authorised', 'physics', 'outside', 'code'];

/** System commits whose every world event has one cause. */
const BY_CAPABILITY: Readonly<Record<string, Driver>> = {
  'system.offices': 'authorised',
  'system.relief': 'authorised',
  'system.courts': 'authorised',
  // order-settlement-v2: the confirmation window the seller named and the buyer ordered under.
  'system.orders': 'authorised',
  'system.outsider-answer': 'outside',
  'system.voting-standings': 'authorised',
  'system.outside-market': 'outside',
  'system.death': 'physics',
};
/** World events the system starts while time passes, by type. Unlisted types are `code`. */
const BY_TYPE: Readonly<Record<string, Driver>> = {
  SimulationTimeAdvanced: 'physics',
  TownDayPhaseChanged: 'physics',
  WeatherChanged: 'physics',
  PhysiologyChanged: 'physics',
  PhysiologicalDistressChanged: 'physics',
  WellbeingChanged: 'physics',
  AgentAged: 'physics',
  AgentTimeEffectsSettled: 'physics',
  AgentDied: 'physics',
  ResidentEstateSettled: 'physics',
  ResidentRestSessionChanged: 'physics',
  ResidentStudyCommitted: 'physics',
  ResidentMaterialsCommitted: 'physics',
  ResidentPremisesCommitted: 'physics',
  AgentLocationChanged: 'physics',
  RenewableResourceRegenerated: 'physics',
  DurableGoodExpired: 'physics',
  ShortTermMemoryRecorded: 'physics',
  ResidentialUpkeepCharged: 'physics',
  ResidentialUpkeepArrearsUpdated: 'physics',
  RegionalLandValueUpdated: 'physics',
  ResidentLaborCommitted: 'authorised',
  ResidentProductiveWagePaid: 'authorised',
  WagePaid: 'authorised',
  EnterpriseWageArrearsUpdated: 'authorised',
  EnterpriseInsolvencyStarted: 'authorised',
  EnterpriseSolvencyRestored: 'authorised',
  EnterpriseBankruptcyDeclared: 'authorised',
  EnterpriseDividendPaid: 'authorised',
  DepositInterestPaid: 'authorised',
  BankInterestCredited: 'authorised',
  LoanDefaulted: 'authorised',
  // credit-v2: installments, set-offs and time-weighted interest on loans and deposits residents made.
  LoanInstallmentCollected: 'authorised',
  DefaultedDebtSetOff: 'authorised',
  TimeWeightedDepositInterestPaid: 'authorised',
  PublicOfficesSettled: 'authorised',
  PublicReliefSettled: 'authorised',
  PublicTransitRideCancelled: 'resident',
  PublicCourtsSettled: 'authorised',
  ExternalMarketRebalanced: 'outside',
  ExternalTradeBalancesDecayed: 'outside',
  OutsideMarketSettled: 'outside',
  OutsiderAnswered: 'outside',
  ResidentMovedIn: 'outside',
  VotingStandingsCounted: 'authorised',
};
/** Steps of a resident's scheduled program carry its request ID (programExecution). */
const PROGRAM_EVENT = /^program-[0-9a-f]{32}/;
/** A recruitment cycle's events; authorised when it ran under public employment rules. */
const RECRUITMENT = new Set(['JobApplicationResolved', 'JobAssigned', 'RecruitmentCycleCompleted']);

/**
 * Who set the public budget a recorded change put in force: the decision or office act (its ID),
 * or a residents' petition; undefined for a seeded or operator setting. Undefined when the event
 * changes no budget.
 */
function budgetChange(
  type: string,
  payload: Record<string, unknown> | undefined,
): { source: string | undefined } | undefined {
  const change =
    type === 'GovernancePolicyChanged'
      ? payload
      : type === 'ResidentPublicGovernanceCommitted'
        ? record(payload?.policyChange)
        : undefined;
  if (change?.policyKind !== 'public-budget') return undefined;
  const authority = record(change.authority);
  if (authority?.kind === 'public-procedure' && typeof authority.proposalId === 'string')
    return { source: authority.proposalId };
  if (authority?.kind === 'threshold-petition' && typeof authority.petitionId === 'string')
    return { source: `petition:${authority.petitionId}` };
  return { source: undefined };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
export function createSocietyDrivers(isResident: (actorId: string) => boolean) {
  let committed = 0;
  const counts: Record<Driver, number> = {
    resident: 0,
    authorised: 0,
    physics: 0,
    outside: 0,
    code: 0,
  };
  const byType: Record<Driver, Record<string, number>> = {
    resident: {},
    authorised: {},
    physics: {},
    outside: {},
    code: {},
  };
  // Spending under an enacted budget, by the decision or act whose budget was in force.
  const attributedTo: Record<string, Record<string, number>> = {};
  // The public budget in force was set by this decision or act; undefined: seeded (no decision).
  let budgetSource: string | undefined;
  // public-services-v1: the public wages in force were set by this decision or act; undefined: founding.
  let servicesSource: string | undefined;
  const bump = (driver: Driver, type: string, n = 1) => {
    counts[driver] += n;
    byType[driver][type] = (byType[driver][type] ?? 0) + n;
  };
  const classify = (
    commit: OpenSocietyCommit,
    raw: unknown,
    employmentRules: boolean,
    transitSource: string | null | undefined,
  ) => {
    const event = record(raw) ?? {};
    const type = typeof event.type === 'string' ? event.type : 'unknown';
    committed++;
    const budget = budgetChange(type, record(event.payload));
    if (budget) budgetSource = budget.source;
    const services = record(record(record(event.payload)?.servicesChange)?.next)?.source;
    if (type === 'ResidentPublicGovernanceCommitted' && services !== undefined) {
      const s = record(services);
      servicesSource =
        s?.kind === 'public-decision' && typeof s.proposalId === 'string'
          ? s.proposalId
          : undefined;
    }
    if (isResident(commit.actorId)) return bump('resident', type);
    if (commit.capability === 'system.transit') {
      if (!transitSource) return bump('physics', type);
      const by = (attributedTo[type] ??= {});
      by[transitSource] = (by[transitSource] ?? 0) + 1;
      return bump('authorised', type);
    }
    const fixed = BY_CAPABILITY[commit.capability];
    if (fixed) return bump(fixed, type);
    if (commit.capability !== 'system.advance-time') return bump('code', type);
    if (typeof event.id === 'string' && PROGRAM_EVENT.test(event.id))
      return bump('authorised', type);
    if (type === 'PublicBudgetSpent') {
      if (budgetSource === undefined) return bump('code', type);
      const by = (attributedTo[type] ??= {});
      by[budgetSource] = (by[budgetSource] ?? 0) + 1;
      return bump('authorised', type);
    }
    if (RECRUITMENT.has(type)) return bump(employmentRules ? 'authorised' : 'code', type);
    if (type === 'PublicLaborCommitted' && servicesSource !== undefined) {
      const by = (attributedTo[type] ??= {});
      by[servicesSource] = (by[servicesSource] ?? 0) + 1;
      return bump('authorised', type);
    }
    const replaced = record(record(event.payload)?.replaced);
    if (type === 'ResidentTimeSettled' && replaced && Object.keys(replaced).length) {
      for (const [inner, n] of Object.entries(replaced))
        if (typeof n === 'number' && n > 0) bump(BY_TYPE[inner] ?? 'code', inner);
      return;
    }
    bump(BY_TYPE[type] ?? 'code', type);
  };
  return {
    add(commit: OpenSocietyCommit) {
      const events = commit.worldEvents ?? [];
      // Cycles of one advance share the town's employment institution; each carries its revision.
      const employmentRules = events.some(
        (e) =>
          e.type === 'RecruitmentCycleCompleted' &&
          e.payload.publicEmploymentRevision !== undefined,
      );
      // town-transit-v1: the decision or act whose terms the departures ran under; null: founding.
      const settled = events.find((e) => e.type === 'PublicTransitDeparturesSettled');
      const source =
        settled?.type === 'PublicTransitDeparturesSettled'
          ? settled.payload.settlement.source
          : undefined;
      const transitSource = source && (source.kind === 'founding' ? null : source.proposalId);
      for (const event of events) classify(commit, event, employmentRules, transitSource);
    },
    result() {
      const total = DRIVERS.reduce((a, d) => a + counts[d], 0);
      const sorted = (bag: Record<string, number>) =>
        Object.fromEntries(Object.entries(bag).sort(([a], [b]) => a.localeCompare(b, 'en')));
      return {
        version: SOCIETY_DRIVERS_VERSION,
        committedWorldEvents: committed,
        changes: total,
        counts: { ...counts },
        shares: Object.fromEntries(
          DRIVERS.map((d) => [d, total ? Math.round((counts[d] / total) * 1000) / 1000 : 0]),
        ) as Record<Driver, number>,
        byType: Object.fromEntries(DRIVERS.map((d) => [d, sorted(byType[d])])) as Record<
          Driver,
          Record<string, number>
        >,
        attributedTo: Object.fromEntries(
          Object.entries(attributedTo)
            .sort(([a], [b]) => a.localeCompare(b, 'en'))
            .map(([type, by]) => [type, sorted(by)]),
        ),
        note: 'Every committed world event is classified; a ResidentTimeSettled record counts once per kind of passive event it replaced. code lists what the system still starts on its own; attributedTo names the decision or act whose budget (or public wages, or transit terms) each authorised payment, transit departure settlement or boarding ran under.',
      };
    },
  };
}
