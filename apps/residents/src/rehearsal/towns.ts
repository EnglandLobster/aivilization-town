/**
 * Several towns of a civilization rehearsed side by side: each played as `rehearsal.ts` plays one,
 * all under the coordinator of `civ run`. Beyond their own living their people have two things to
 * do with the neighbours: shops restock where it lands cheapest and somebody orders from a counter
 * over there, and some people go: one for good, owing a relative who stays, another by bus for half
 * a day and back. At the end every town is looked over by itself and the ledger between them whole.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  civHistoryFailures,
  civilizationPaths,
  civilizationPreset,
  civLedgerGenesisHash,
  canMessage,
  familyOf,
  legalCapacityOf,
  openCivLedger,
  OpenSocietyRuntime,
  openSocietyTownHandle,
  recoverCivCoordinator,
  runCivEpoch,
  townOutboxFromJournal,
} from '@aivilization/worker';
import {
  countersNextDoor,
  isResidentPresent,
  livesInTown,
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
const LOAN_YUAN = 200;

export type TownsReport = {
  readonly towns: Readonly<Record<string, RehearsalReport>>;
  /** What each town dealt with its neighbours, from its own books. */
  readonly trade: Readonly<Record<string, Pick<InterTownTradeState, 'flows' | 'refused'>>>;
  readonly moves: readonly string[];
  /** What whoever moved away still owed where they came from. */
  readonly debts: readonly string[];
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
      debts: Object.entries(runtimes).flatMap(([townId, { state: town }]) =>
        debtsLeftBehind(town).map((one) => `${townId}: ${one}`),
      ),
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

/** Whoever moved away for good, and what became of the debts they left with. */
const debtsLeftBehind = ({ world, agreements }: OpenSocietyRuntime['state']): readonly string[] =>
  Object.values(agreements?.obligations ?? {})
    .filter((one) => one.content.kind === 'money' && livesInTown(world, one.debtorId) !== undefined)
    .filter(({ createdAt }) => createdAt > 0)
    .map((one) => `${one.id}: ${one.debtorId} (${livesInTown(world, one.debtorId)}) ${one.status}`);

/**
 * Who moves: somebody who owes a relative who stays, for good, and from there writes home and sends
 * money; somebody without a firm for a while; and every guest goes home.
 */
function moversOf(runtime: OpenSocietyRuntime): () => readonly Deal[] {
  const { federation, townId } = readInterTownTradeState(runtime.state.world)!;
  const station = federation.passengerStationId;
  /** The bus there is one call; whoever goes home comes back the same way. */
  const ride = (who: string, brings: string, town: string): Step[] => [
    {
      who,
      brings,
      reached: (state) => !isResidentPresent(state.world, who),
      call: () => ({ name: 'go_to', args: { destination: federation.townNames[town]! } }),
    },
  ];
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
  /** Chosen when the time has come: whoever has a house or a firm to see to does not go in a day. */
  const chosen = () => {
    const { state } = runtime;
    const free = Object.keys(state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(state, id) === 'full' &&
          isResidentPresent(state.world, id) &&
          // Whoever has only just come here has their own part to play (`newcomers.ts`).
          runtime.manifest.residents.some((one) => one.id === id) &&
          settlingElsewhereBlocker({ projection: state.world, residentId: id }) === undefined,
      );
    const family = (id: string) => familyOf(state, id).map((one) => one.id);
    const staysWith = (id: string) =>
      family(id).find(
        (one) =>
          legalCapacityOf(state, one) === 'full' &&
          canMessage(state, one, id) &&
          // They lend what they have in hand.
          state.world.agents[one]!.balance >= LOAN_YUAN * 100,
      );
    const settler = free.find((id) => staysWith(id) !== undefined);
    const relative = settler === undefined ? undefined : staysWith(settler);
    // Whoever has children needs somebody to look after them: this one has none.
    const visitor = free.find(
      (id) =>
        id !== settler &&
        id !== relative &&
        family(id).every((one) => legalCapacityOf(state, one) === 'full'),
    );
    return { settler, relative, visitor };
  };
  let movers: ReturnType<typeof chosen> | undefined;
  const hours = MOVING_FROM_HOUR + 30;
  const lentBy = (relative: string, state: OpenSocietyRuntime['state']) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      (one) => one.proposerId === relative && one.templateId === 'loan',
    );
  return () => {
    const { state } = runtime;
    const now = state.world.clock.now;
    if (now < MOVING_FROM_HOUR * HOUR_MS) return [];
    movers ??= chosen();
    const { settler, relative, visitor } = movers;
    for (const [id, { since, journeyId, homeTown }] of Object.entries(
      readCivMigration(state.world)?.sojourners ?? {},
    ))
      if (now >= since + STAY_HOURS * HOUR_MS)
        deal(`home:${journeyId}`, () => ({
          name: '出门的人回家',
          hours: since / HOUR_MS + STAY_HOURS + 30,
          steps: ride(id, '坐车回家', homeTown),
        }));
    for (const { journey, status, at } of Object.values(
      readCivMigration(state.world)?.journeys ?? {},
    )) {
      const { actorId: who } = journey;
      const home = familyOf(state, who).find(
        ({ id }) => livesInTown(state.world, id) !== undefined && canMessage(state, who, id),
      )?.id;
      if (status !== 'arrived' || journey.mode !== 'settle' || home === undefined) continue;
      const wrote = (current: OpenSocietyRuntime['state']) =>
        Object.values(current.information.messages).some(
          (one) => one.senderId === who && one.recipientId === home,
        );
      deal(`home from:${journey.journeyId}`, () => ({
        name: '搬走的人写信、汇钱回家',
        hours: at / HOUR_MS + 30,
        steps: [
          {
            who,
            brings: '写信回家',
            reached: wrote,
            call: () => ({ name: 'talk', args: { to_person: home, text: '我到了，都好。' } }),
          },
          {
            who,
            brings: '汇钱回家',
            reached: (current) =>
              Object.values(current.world.residentCommerce?.receipts ?? {}).some(
                (one) => one.fromId === who && one.toId === home,
              ),
            call: () => ({
              name: 'transfer_pay',
              args: { to_account: home, amount_yuan: 30, purpose: '给家里' },
            }),
          },
        ],
      }));
    }
    if (settler !== undefined && relative !== undefined)
      deal('settle', () => ({
        name: '借了钱的人迁去邻镇',
        hours,
        steps: [
          {
            who: relative,
            brings: '家里人提出借钱给他',
            reached: (current) => lentBy(relative, current) !== undefined,
            call: () => ({
              name: 'propose_agreement',
              args: {
                template: 'loan',
                to_person: settler,
                text: '借你两百做路费，明天还我。',
                amount_yuan: LOAN_YUAN,
                repay_yuan: LOAN_YUAN,
                due_time: '1 天后',
              },
            }),
          },
          {
            who: settler,
            brings: '他答应',
            reached: (current) => lentBy(relative, current)?.status === 'accepted',
            written: (current) =>
              new RegExp(`ref_id="${lentBy(relative, current)?.id}", answer="accept"`, 'u'),
          },
          ...leave(settler, '迁走', {
            to_town_id: toTown,
            with_children: true,
          }),
        ],
      }));
    if (visitor !== undefined)
      deal('visit', () => ({
        name: '坐车去邻镇',
        hours,
        steps: ride(visitor, '坐上去邻镇的车', toTown!),
      }));
    // Somebody who stays wants what a counter over there has.
    const ordersOf = (current: OpenSocietyRuntime['state'], who: string) =>
      Object.values(readInterTownTradeState(current.world)?.orders ?? {}).filter(
        (one) => one.side === 'buyer' && one.buyerId === who && one.buyerEnterpriseId === undefined,
      );
    if (relative !== undefined)
      deal('order', () => ({
        name: '买邻镇柜台上的货',
        hours,
        steps: [
          {
            who: relative,
            brings: '订了邻镇柜台上的货',
            reached: (current) => ordersOf(current, relative).length > 0,
            call: (current) => {
              const [cheapest] = countersNextDoor({
                projection: current.world,
                definition: runtime.townDefinition,
              });
              return cheapest === undefined
                ? { name: 'query_table', args: { topic: 'market' } }
                : { name: 'market_buy', args: { item_or_offer_id: cheapest.id, quantity: 1 } };
            },
          },
        ],
      }));
    return [...known.values()];
  };
}
