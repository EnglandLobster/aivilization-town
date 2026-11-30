import type { OpenSocietyCommit } from './types';

/**
 * What drives the town (SOCIETY_ARCHITECTURE §1.1): every committed world event classified by who
 * or what started it. Read from journal facts only, deterministic, never fed back to residents.
 *
 * - resident: in a commit a resident made (a call, or a step of their own action plan).
 * - authorised: the system carrying out something residents set up or agreed: elections and office
 *   salaries, enacted relief, a resident's own scheduled program, an employer's wage under a job
 *   the worker took, interest and defaults on deposits and loans they made.
 * - physics: time, bodies, rest and study running their course, production and construction
 *   finishing, wear, regrowth, death and its estate.
 * - outside: the outside market moving and its shocks, the reserve floors, immigration.
 * - code: anything else the system starts on its own. Listed by type, so what still runs without
 *   a resident's decision is visible: the free-food safety net, the preset public employer and its
 *   wages, recruitment and exam cycles, seeded taxes, upkeep, budgets and subsidies, and records
 *   the system keeps for itself (price index, land value, composition).
 *
 * A compacted passive-time record (ResidentTimeSettled) counts once for each kind of passive event
 * it replaced (not once per cadence step), each classified by its own kind; so `changes` can exceed
 * `committedWorldEvents`, the raw count.
 */
export const SOCIETY_DRIVERS_VERSION = 'society-drivers-v1';
export type Driver = 'resident' | 'authorised' | 'physics' | 'outside' | 'code';
const DRIVERS: readonly Driver[] = ['resident', 'authorised', 'physics', 'outside', 'code'];

/** System commits whose every world event has one cause. */
const BY_CAPABILITY: Readonly<Record<string, Driver>> = {
  'system.offices': 'authorised',
  'system.relief': 'authorised',
  'system.immigration': 'outside',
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
  PublicOfficesSettled: 'authorised',
  PublicReliefSettled: 'authorised',
  ExternalMarketRebalanced: 'outside',
  ExternalTradeBalancesDecayed: 'outside',
  OutsideMarketSettled: 'outside',
  ResidentArrivalsEvaluated: 'outside',
  ResidentArrived: 'outside',
};
/** Steps of a resident's scheduled program carry its request ID (programExecution). */
const PROGRAM_EVENT = /^program-[0-9a-f]{32}/;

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
  const bump = (driver: Driver, type: string, n = 1) => {
    counts[driver] += n;
    byType[driver][type] = (byType[driver][type] ?? 0) + n;
  };
  const classify = (commit: OpenSocietyCommit, raw: unknown) => {
    const event = record(raw) ?? {};
    const type = typeof event.type === 'string' ? event.type : 'unknown';
    committed++;
    if (isResident(commit.actorId)) return bump('resident', type);
    const fixed = BY_CAPABILITY[commit.capability];
    if (fixed) return bump(fixed, type);
    if (commit.capability !== 'system.advance-time') return bump('code', type);
    if (typeof event.id === 'string' && PROGRAM_EVENT.test(event.id))
      return bump('authorised', type);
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
      for (const event of commit.worldEvents ?? []) classify(commit, event);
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
        note: 'Every committed world event is classified; a ResidentTimeSettled record counts once per kind of passive event it replaced. code lists what the system still starts on its own.',
      };
    },
  };
}
