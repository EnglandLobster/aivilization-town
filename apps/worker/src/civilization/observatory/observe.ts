/**
 * `civilization-observatory-v1` (W5 block Ⅱ, RFC W5 §5): a read-only comparison of the towns of
 * one civilization directory. Zero world side effects: it opens no town (no writer lock, no
 * journal handle that could write), only reads files: each town's manifest and committed records
 * (`forEachCommittedRecord`, the lock-free reader), the town's `observation-facts-v7` stream from
 * those same records, and the civilization ledger when one exists.
 *
 * Three sources stay three layers and never merge into one table (AGENTS §3): `towns` (each town's
 * own committed facts), `ledger` (the civilization ledger: envelopes and checkpoints) and
 * `operations` (what this read itself saw: files, counts). Absence is `no-data`, never zero.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJsonDigest, type CivLedgerRecord } from '@aivilization/sim-core';
import { computeInternalCirculationShare, computeOutsideValveScale } from '@aivilization/world';
import { journeyCashFailures, type MigrationJourney } from '@aivilization/society';
import type { TownGazette } from '@aivilization/governance';
import { forEachCommittedRecord } from '../../openSociety/journal';
// The observatory is itself read-side (civilization-observatory-v1, listed among the worker's
// read-side directories in `eslint.config.js`): it never writes and never flows back into a town.
import { observationFactsV7OfCommits } from '../../openSociety/observation/facts/translate';
import type { OpenSocietyCommit, OpenSocietyManifest } from '../../openSociety/types';
import {
  CIVILIZATION_LEDGER_FILE,
  CIVILIZATION_MANIFEST_FILE,
  CIVILIZATION_TOWNS_DIR,
} from '../civManifest';
import { migrationCustodyAt } from '../conservation/migration';
import { civScorecard, type CivScorecard } from './scorecard';

export const CIVILIZATION_OBSERVATORY_VERSION = 'civilization-observatory-v1' as const;

type Counts = { count: number; quantity: number; amountCents: number };

export type CivTownDay = {
  readonly day: number;
  /** The gazette this town published that day (its own public statistics), or `no-data`. */
  readonly gazette: TownGazette['values'] | 'no-data';
  /** People who arrived, by how they came; people who left, by how they left. */
  readonly arrivals: { settle: number; sojourn: number; returning: number };
  readonly departures: { settle: number; sojourn: number; returning: number };
  readonly turnedBack: number;
  readonly enterprisesFounded: number;
  /** Inter-town facts by counterpart town and `kind:change` (block Ⅰ's trade facts included). */
  readonly withTowns: Readonly<Record<string, Readonly<Record<string, Counts>>>>;
};

export type CivTownObservation = {
  readonly townId: string;
  readonly manifestDigest: string;
  readonly commits: number;
  readonly population: number;
  readonly m0Cents: { readonly initial: number; readonly final: number };
  readonly untranslated: number;
  readonly unattributed: number;
  readonly days: readonly CivTownDay[];
};

export type CivLamp = 'ok' | 'fail' | 'no-data';

export type CivObservation = {
  readonly version: typeof CIVILIZATION_OBSERVATORY_VERSION;
  readonly civilization: {
    readonly definitionId?: string;
    readonly definitionDigest?: string;
    readonly townCount?: number;
    readonly outsideValveScale?: number;
  };
  readonly circulation?: {
    readonly interTownTradeVolumeCents: number;
    readonly externalTradeVolumeCents: number;
    readonly totalCrossBoundaryVolumeCents: number;
    readonly internalCirculationShare: number | 'no-data';
  };
  readonly towns: readonly CivTownObservation[];
  readonly ledger:
    | 'no-data'
    | {
        readonly records: number;
        readonly checkpoints: number;
        readonly lastEndsAt?: number;
        readonly custody: ReturnType<typeof migrationCustodyAt> | 'no-data';
      };
  readonly lamps: Readonly<Record<'CV1' | 'CV2' | 'CV3' | 'CV4' | 'CV5', CivLamp>>;
  readonly details: Readonly<Record<string, readonly string[]>>;
  readonly scorecard?: CivScorecard;
  readonly operations: { readonly filesRead: number; readonly sources: readonly string[] };
};

const DAY_MS = 86_400_000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function readLedger(path: string): CivLedgerRecord[] | undefined {
  if (!existsSync(path)) return undefined;
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as CivLedgerRecord);
}

function townIdsOf(civRoot: string): string[] {
  const towns = join(civRoot, CIVILIZATION_TOWNS_DIR);
  if (!existsSync(towns)) return [];
  return readdirSync(towns, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(towns, entry.name, 'manifest.json')))
    .map((entry) => entry.name)
    .sort();
}

type TownRead = {
  readonly observation: CivTownObservation;
  readonly departures: { journeyId: string; cashCents: number; portableDigest: string }[];
  readonly credits: { journeyId: string; cashCents: number; portableDigest: string }[];
  readonly lateGazettes: string[];
  readonly founded: Record<number, number>;
  readonly present: Record<number, number>;
  readonly wages: Record<number, number>;
  readonly interTownTradeVolumeCents: number;
  readonly externalTradeVolumeCents: number;
};

function observeTown(townId: string, root: string): TownRead {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const commits: OpenSocietyCommit[] = [];
  forEachCommittedRecord(root, (commit) => commits.push(commit));
  const { stream, context } = observationFactsV7OfCommits(manifest, commits);
  const days = new Map<number, CivTownDay>();
  const day = (at: number): CivTownDay => {
    const index = Math.floor(at / DAY_MS);
    let row = days.get(index);
    if (row === undefined) {
      row = {
        day: index,
        gazette: 'no-data',
        arrivals: { settle: 0, sojourn: 0, returning: 0 },
        departures: { settle: 0, sojourn: 0, returning: 0 },
        turnedBack: 0,
        enterprisesFounded: 0,
        withTowns: {},
      };
      days.set(index, row);
    }
    return row;
  };
  const departures: TownRead['departures'] = [];
  const credits: TownRead['credits'] = [];
  const lateGazettes: string[] = [];
  const founded: Record<number, number> = {};
  const present: Record<number, number> = {};
  const wages: Record<number, number> = {};
  let interTownTradeVolumeCents = 0;
  let externalTradeVolumeCents = 0;
  for (const commit of commits)
    for (const event of commit.worldEvents ?? []) {
      const payload = event.payload as Record<string, unknown>;
      if (event.type === 'InterTownSettlementReceived') {
        const amt = payload['amountCents'];
        if (typeof amt === 'number' && Number.isFinite(amt) && amt > 0) {
          interTownTradeVolumeCents += Math.round(amt);
        }
      }
      if (event.type === 'PassersByServed') {
        const servings = payload['servings'];
        if (Array.isArray(servings)) {
          for (const s of servings) {
            const amt = isRecord(s) ? s['amount'] : undefined;
            if (typeof amt === 'number' && Number.isFinite(amt) && amt > 0) {
              externalTradeVolumeCents += Math.round(amt);
            }
          }
        }
      }
      const tx = isRecord(payload['accounting']) ? payload['accounting'] : undefined;
      if (tx !== undefined && Array.isArray(tx['entries'])) {
        const reason = typeof tx['reason'] === 'string' ? tx['reason'].toLowerCase() : '';
        if (
          reason.startsWith('external-trade-') ||
          reason === 'online-purchase' ||
          reason === 'online-sale' ||
          reason === 'housing-construction-material' ||
          reason === 'residential-tier-upgrade'
        ) {
          for (const leg of tx['entries']) {
            if (isRecord(leg) && leg['sector'] === 'external') {
              const amt = leg['amount'];
              if (typeof amt === 'number' && Number.isFinite(amt) && amt !== 0) {
                externalTradeVolumeCents += Math.round(Math.abs(amt));
              }
            }
          }
        }
      }
      if (event.type === 'TownGazettePublished') {
        const gazette = payload['gazette'] as TownGazette;
        (day(gazette.asOf) as { gazette: CivTownDay['gazette'] }).gazette = gazette.values;
        if (gazette.values.population !== undefined)
          present[gazette.day] = gazette.values.population;
        if (gazette.values.medianWageCents !== undefined)
          wages[gazette.day] = gazette.values.medianWageCents;
      }
      if (event.type === 'TownGazetteReceived') {
        const gazette = payload['gazette'] as TownGazette;
        if (commit.at - gazette.asOf < DAY_MS) lateGazettes.push(`${townId}:${gazette.gazetteId}`);
      }
      const journey = payload['journey'] as MigrationJourney | undefined;
      if (journey !== undefined && event.type === 'ResidentDepartedForTown')
        departures.push({
          journeyId: journey.journeyId,
          cashCents: journey.cashCents,
          portableDigest: journey.portableDigest,
        });
      if (journey !== undefined && event.type === 'ResidentArrivedFromTown')
        credits.push({
          journeyId: journey.journeyId,
          cashCents: journey.cashCents,
          portableDigest: journey.portableDigest,
        });
    }
  for (const fact of stream.facts) {
    const row = day(fact.simulationTime);
    if (
      fact.kind === 'enterprise-lifecycle' &&
      (fact as { change?: string }).change === 'founded'
    ) {
      (row as { enterprisesFounded: number }).enterprisesFounded += 1;
      founded[row.day] = (founded[row.day] ?? 0) + 1;
    }
    if (fact.kind === 'migration') {
      const way =
        fact.status === 'returning'
          ? 'returning'
          : fact.status === 'sojourn'
            ? 'sojourn'
            : 'settle';
      if (fact.change === 'arrived') row.arrivals[way] += 1;
      if (fact.change === 'departed') row.departures[way] += 1;
      if (fact.change === 'refused') (row as { turnedBack: number }).turnedBack += 1;
    }
    if (
      'counterpartTown' in fact &&
      typeof fact.counterpartTown === 'string' &&
      fact.kind !== 'migration' &&
      fact.kind !== 'gazette'
    ) {
      const key = `${fact.kind}:${fact.change ?? 'fact'}`;
      const byTown =
        (row.withTowns as Record<string, Record<string, Counts>>)[fact.counterpartTown] ??
        ((row.withTowns as Record<string, Record<string, Counts>>)[fact.counterpartTown] = {});
      const counts = (byTown[key] ??= { count: 0, quantity: 0, amountCents: 0 });
      counts.count += 1;
      counts.quantity += fact.quantity ?? 0;
      counts.amountCents += fact.amountCents ?? 0;
    }
  }
  return {
    observation: {
      townId,
      manifestDigest: context.manifestDigest,
      commits: commits.length,
      population: context.population,
      m0Cents: {
        initial: context.initialMoneySupply,
        final: context.finalMoneySupply,
      },
      untranslated: stream.untranslated.total,
      unattributed: context.unattributed.length,
      days: [...days.values()].sort((a, b) => a.day - b.day),
    },
    departures,
    credits,
    lateGazettes,
    founded,
    present,
    wages,
    interTownTradeVolumeCents,
    externalTradeVolumeCents,
  };
}

/** Observe a civilization directory without writing anything. */
export function observeCivilization(
  civRoot: string,
  options: { readonly scorecard?: boolean } = {},
): CivObservation {
  const manifestPath = join(civRoot, CIVILIZATION_MANIFEST_FILE);
  const civ = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>)
    : undefined;
  const ledger = readLedger(join(civRoot, CIVILIZATION_LEDGER_FILE));
  const reads = townIdsOf(civRoot).map((townId) =>
    observeTown(townId, join(civRoot, CIVILIZATION_TOWNS_DIR, townId)),
  );
  const towns = reads.map((read) => read.observation);
  const checkpoints = (ledger ?? []).filter((record) => record.kind === 'epoch');
  const last = checkpoints.at(-1);
  const custody =
    ledger === undefined || last?.kind !== 'epoch'
      ? 'no-data'
      : migrationCustodyAt(ledger, last.endsAt);
  // CV4: every departure credited once with the same cash and bundle, except those still on the road.
  const travelling = new Set(
    (ledger ?? [])
      .filter(
        (record) =>
          record.kind === 'envelope' &&
          record.envelope.kind === 'migration.journey' &&
          last?.kind === 'epoch' &&
          record.envelope.deliverAt > last.endsAt,
      )
      .map((record) =>
        record.kind === 'envelope'
          ? String(
              (record.envelope.payload as { journey?: { journeyId?: string } }).journey?.journeyId,
            )
          : '',
      )
      .map((id) => id.replace(/:return$/u, '')),
  );
  const departures = reads.flatMap((read) => read.departures);
  const credits = reads.flatMap((read) => read.credits);
  const cv4 = journeyCashFailures({
    departures: departures.filter((entry) => !travelling.has(entry.journeyId)),
    credits,
  }).map((failure) => failure.detail);
  const unmatched = departures
    .filter((entry) => !travelling.has(entry.journeyId))
    .filter(
      (entry) =>
        !credits.some((credit) => credit.journeyId.replace(/:return$/u, '') === entry.journeyId),
    )
    .map((entry) => `uncredited:${entry.journeyId}`);
  const cv5 = [
    ...reads.flatMap((read) => read.lateGazettes.map((id) => `gazette-early:${id}`)),
    ...towns.filter((town) => town.untranslated > 0).map((town) => `untranslated:${town.townId}`),
  ];
  const lamp = (failures: readonly string[], hasData: boolean): CivLamp =>
    !hasData ? 'no-data' : failures.length === 0 ? 'ok' : 'fail';
  const filesRead = (civ ? 1 : 0) + (ledger ? 1 : 0) + towns.length;
  const townCount =
    isRecord(civ) && typeof civ['townCount'] === 'number'
      ? civ['townCount']
      : towns.length > 0
        ? towns.length
        : undefined;
  const outsideValveScale =
    isRecord(civ) && typeof civ['outsideValveScale'] === 'number'
      ? civ['outsideValveScale']
      : townCount !== undefined
        ? computeOutsideValveScale(townCount)
        : undefined;
  const interTownTradeVolumeCents = reads.reduce(
    (sum, read) => sum + read.interTownTradeVolumeCents,
    0,
  );
  const externalTradeVolumeCents = reads.reduce(
    (sum, read) => sum + read.externalTradeVolumeCents,
    0,
  );
  const totalCrossBoundaryVolumeCents = interTownTradeVolumeCents + externalTradeVolumeCents;
  const share = computeInternalCirculationShare({
    interTownVolumeCents: interTownTradeVolumeCents,
    externalVolumeCents: externalTradeVolumeCents,
  });
  return {
    version: CIVILIZATION_OBSERVATORY_VERSION,
    civilization: {
      ...(isRecord(civ) && typeof civ['definitionId'] === 'string'
        ? { definitionId: civ['definitionId'] }
        : {}),
      ...(isRecord(civ) && typeof civ['definitionDigest'] === 'string'
        ? { definitionDigest: civ['definitionDigest'] }
        : {}),
      ...(townCount === undefined ? {} : { townCount }),
      ...(outsideValveScale === undefined ? {} : { outsideValveScale }),
    },
    circulation: {
      interTownTradeVolumeCents,
      externalTradeVolumeCents,
      totalCrossBoundaryVolumeCents,
      internalCirculationShare: share ?? 'no-data',
    },
    towns,
    ledger:
      ledger === undefined
        ? 'no-data'
        : {
            records: ledger.length,
            checkpoints: checkpoints.length,
            ...(last?.kind === 'epoch' ? { lastEndsAt: last.endsAt } : {}),
            custody,
          },
    // CV1–CV3 are block Ⅰ's checks over the ledger (`civ verify`); the observatory reports them
    // only from what a checkpoint states, and never invents a lamp it cannot read.
    lamps: {
      CV1: 'no-data',
      CV2: 'no-data',
      CV3: 'no-data',
      CV4: lamp([...cv4, ...unmatched], towns.length > 0),
      CV5: lamp(cv5, towns.length > 0),
    },
    details: { CV4: [...cv4, ...unmatched], CV5: cv5 },
    ...(options.scorecard
      ? {
          scorecard: civScorecard({
            towns: reads.map((read) => ({
              townId: read.observation.townId,
              present: read.present,
              wages: read.wages,
              founded: read.founded,
              days: read.observation.days,
            })),
          }),
        }
      : {}),
    operations: {
      filesRead,
      sources: [
        'towns/*/manifest.json',
        'towns/*/journal (committed records)',
        'civilization-ledger.jsonl',
      ],
    },
  };
}

/** The observation's own digest (content-addressed, so two reads of one directory compare). */
export function civObservationDigest(observation: CivObservation): string {
  return canonicalJsonDigest(observation);
}
