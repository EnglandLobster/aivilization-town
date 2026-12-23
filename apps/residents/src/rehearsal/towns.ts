/**
 * Several towns of a civilization rehearsed side by side: each played as `rehearsal.ts` plays one,
 * all under the coordinator of `civ run`. Beyond their own living their people have two things to
 * do with the neighbours: firms sell what they can spare and buy what lands cheaper than at the port
 * (`livelihood.ts`), and some people move: a partner of a firm for good, somebody without a firm for
 * half a day and back. At the end every town is looked over by itself and the ledger between them whole.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  civHistoryFailures,
  civilizationPaths,
  civilizationPreset,
  civLedgerGenesisHash,
  legalCapacityOf,
  openCivLedger,
  OpenSocietyRuntime,
  openSocietyTownHandle,
  recoverCivCoordinator,
  runCivEpoch,
  townOutboxFromJournal,
} from '@aivilization/worker';
import {
  isResidentPresent,
  readCivMigration,
  readInterTownTradeState,
  settlingElsewhereBlocker,
  type InterTownTradeState,
} from '@aivilization/world';
import { civMemberManifest } from '../civilization/civInit';
import { waitForPendingConsolidations } from '../memory/consolidationScheduler';
import type { OperatorValues } from '../operator/options';
import { isAt, type Deal, type Step } from './dealers';
import {
  playerOf,
  type RehearsalOptions,
  type RehearsalReport,
  type TownPlayer,
} from './rehearsal';

const HOUR_MS = 3_600_000;
/** A day of trade and wages first: there is something to settle by then. */
const MOVING_FROM_HOUR = 26;
const STAY_HOURS = 12;

export type TownsReport = {
  readonly towns: Readonly<Record<string, RehearsalReport>>;
  /** What each town dealt with its neighbours, from its own books. */
  readonly trade: Readonly<Record<string, Pick<InterTownTradeState, 'flows' | 'refused'>>>;
  readonly moves: readonly string[];
  /** What the ledger between the towns says that is not so. */
  readonly ledgerFaults: readonly string[];
  readonly elapsedMs: number;
};

export async function rehearseTowns(
  options: RehearsalOptions & { readonly towns: number },
): Promise<TownsReport> {
  const started = Date.now();
  const root = mkdtempSync(join(tmpdir(), 'rehearsal-towns-'));
  const paths = civilizationPaths(root);
  const preset = civilizationPreset(
    options.towns === 3 ? 'civilization-2024-g2' : 'civilization-ntown-g2',
    {
      count: options.residents ?? 40,
      seed: options.seed,
      ...(options.towns === 3 ? {} : { townCount: options.towns }),
    },
  );
  const { definition } = preset;
  const runtimes: Record<string, OpenSocietyRuntime> = {};
  const players: Record<string, TownPlayer> = {};
  const moves: string[] = [];
  try {
    for (const [townId, town] of Object.entries(preset.towns)) {
      const runtime = new OpenSocietyRuntime(
        paths.town(townId),
        civMemberManifest(definition.id, townId, town, { seed: options.seed } as OperatorValues),
      );
      runtimes[townId] = runtime;
      players[townId] = playerOf(runtime, paths.town(townId), options, [moversOf(runtime)]);
    }
    const ledger = openCivLedger({
      genesisHash: civLedgerGenesisHash(preset.digest),
      path: paths.ledger,
    });
    const handles = Object.entries(runtimes).map(([townId, runtime]) =>
      openSocietyTownHandle({
        townId,
        runtime,
        drive: (_town, untilMs) => players[townId]!.live(untilMs / HOUR_MS),
      }),
    );
    let state = recoverCivCoordinator(ledger.records(), Object.keys(runtimes));
    const clock = { startsAt: definition.startsAt, epochMs: definition.epochMs };
    while ((state.epoch + 1) * clock.epochMs <= options.hours * HOUR_MS) {
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
    }
    for (const [townId, { state: town }] of Object.entries(runtimes))
      for (const { journey, status } of Object.values(readCivMigration(town.world)?.journeys ?? {}))
        moves.push(
          `${townId}: ${journey.actorId} ${journey.fromTown}→${journey.toTown} ${journey.returning ? 'return' : journey.mode} ${status}, ${journey.cashCents / 100} yuan`,
        );
    return {
      towns: Object.fromEntries(
        Object.entries(players).map(([townId, player]) => [townId, player.report(started)]),
      ),
      trade: Object.fromEntries(
        Object.entries(runtimes).map(([townId, { state: town }]) => {
          const { flows, refused } = readInterTownTradeState(town.world)!;
          return [townId, { flows, refused }];
        }),
      ),
      moves,
      ledgerFaults: civHistoryFailures({
        epochMs: clock.epochMs,
        records: ledger.records(),
        townOutboxes: Object.fromEntries(
          Object.keys(runtimes).map((townId) => [
            townId,
            townOutboxFromJournal(paths.town(townId)),
          ]),
        ),
      }),
      elapsedMs: Date.now() - started,
    };
  } finally {
    await waitForPendingConsolidations();
    for (const runtime of Object.values(runtimes)) runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const wardsOf = (state: OpenSocietyRuntime['state'], id: string) =>
  Object.values(state.lifeCourse?.guardianships.records ?? {}).flatMap((one) =>
    one.guardianId === id ? [one.wardId] : [],
  );

/** Who moves: a partner for good, somebody without a firm for a while; and every guest goes home. */
function moversOf(runtime: OpenSocietyRuntime): () => readonly Deal[] {
  const { federation, townId } = readInterTownTradeState(runtime.state.world)!;
  const station = federation.passengerStationId;
  const [toTown] = federation.routes.flatMap(({ towns }) => towns.filter((one) => one !== townId));
  const leave = (who: string, brings: string, args: Readonly<Record<string, unknown>>): Step[] => [
    {
      who,
      brings: `${who} 到客运站`,
      reached: (state) => isAt(state, who, station) || !isResidentPresent(state.world, who),
      call: () => ({ name: 'go_to', args: { destination: station } }),
    },
    {
      who,
      brings,
      reached: (state) => !isResidentPresent(state.world, who),
      call: () => ({ name: 'leave_town', args: { action: 'migrate', ...args } }),
    },
  ];
  const known = new Map<string, Deal>();
  const deal = (key: string, make: () => Omit<Deal, 'fills'>): Deal => {
    let one = known.get(key);
    if (one === undefined) known.set(key, (one = { ...make(), fills: {} }));
    return one;
  };
  const { world } = runtime.state;
  const owners = new Set(Object.values(world.enterprises).map((firm) => String(firm.ownerAgentId)));
  const holders = Object.values(world.enterprises).flatMap((firm) =>
    Object.keys(firm.ownershipShares ?? {}),
  );
  // Whoever has a child, a house or a firm to see to first does not go in a day.
  const free = (id: string) =>
    !owners.has(id) &&
    legalCapacityOf(runtime.state, id) === 'full' &&
    settlingElsewhereBlocker({
      projection: world,
      residentId: id,
      wardIds: wardsOf(runtime.state, id),
    }) === undefined;
  const [partner] = holders.filter(free).sort();
  const [visitor] = Object.keys(world.agents)
    .sort()
    .filter((id) => id !== partner && free(id));
  const hours = MOVING_FROM_HOUR + 30;
  return () => {
    const { state } = runtime;
    const now = state.world.clock.now;
    if (now < MOVING_FROM_HOUR * HOUR_MS) return [];
    for (const [id, { since, journeyId }] of Object.entries(
      readCivMigration(state.world)?.sojourners ?? {},
    ))
      if (now >= since + STAY_HOURS * HOUR_MS)
        deal(`home:${journeyId}`, () => ({
          name: '暂住的人回家',
          hours: since / HOUR_MS + STAY_HOURS + 30,
          steps: leave(id, '启程回家', { move_kind: 'return', amount_yuan: 50 }),
        }));
    if (partner !== undefined)
      deal('settle', () => ({
        name: '合伙人迁去邻镇',
        hours,
        steps: leave(partner, '迁走', { move_kind: 'settle', to_town_id: toTown }),
      }));
    if (visitor !== undefined)
      deal('visit', () => ({
        name: '去邻镇暂住',
        hours,
        steps: leave(visitor, '去暂住', {
          move_kind: 'sojourn',
          to_town_id: toTown,
          amount_yuan: 100,
        }),
      }));
    return [...known.values()];
  };
}
