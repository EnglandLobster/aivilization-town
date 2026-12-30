/**
 * Several towns of a civilization rehearsed side by side: each played as `rehearsal.ts` plays one,
 * all under the coordinator of `civ run`. Beyond their own living their people have two things to
 * do with the neighbours: shops restock where it lands cheapest and somebody orders from a counter
 * over there, and some people go: one for good, owing a relative who stays, another by bus for half
 * a day and back. At the end every town is looked over by itself and the ledger between them whole.
 */
import {
  canMessage,
  familyOf,
  legalCapacityOf,
  type OpenSocietyRuntime,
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
import { County, HOUR_MS } from '../county';
import { waitForPendingConsolidations } from '../memory/consolidationScheduler';
import { withBuildings } from './builders';
import { isAt, type Deal, type Step } from './dealers';
import type { FollowerState } from './follower';
import {
  playerOf,
  type RehearsalOptions,
  type RehearsalReport,
  type TownPlayer,
} from './rehearsal';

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
  options: RehearsalOptions & {
    readonly towns: number;
    /** The directory of `civ init` to live on in; without it they are founded and thrown away. */
    readonly at?: string;
  },
): Promise<TownsReport> {
  const started = Date.now();
  const { seed, towns, residents = 40, hours } = options;
  const county =
    options.at === undefined
      ? County.found({
          seed,
          towns,
          residents,
          opening: (manifest) => (options.living === true ? manifest : withBuildings(manifest)),
        })
      : County.open(options.at);
  const each = <T>(what: (runtime: OpenSocietyRuntime, town: string) => T): Record<string, T> =>
    Object.fromEntries(county.names.map((town) => [town, what(county.town(town), town)]));
  try {
    // Whoever minds their living goes to the neighbours by themselves (`affairs.ts`).
    const followers = new Map<string, FollowerState>();
    const read = new Set<string>();
    const players = each((runtime, town) =>
      playerOf(
        runtime,
        county.directory(town),
        options,
        options.living === true ? [] : [moversOf(runtime)],
        { followers, read, towns: county.names.map((one) => county.town(one)) },
      ),
    );
    const live = (hour: number) =>
      county.until(hour, (town, untilMs) => players[town]!.live(untilMs / HOUR_MS));
    if (options.asleep !== undefined) {
      const [from, to] = options.asleep;
      await live(from);
      await county.until(to);
      for (const player of Object.values(players)) player.sleepUntil(to);
    }
    await live(hours);
    const moves = each(({ state }, town) =>
      Object.values(readCivMigration(state.world)?.journeys ?? {}).map(
        ({ journey, status }) =>
          `${town}: ${journey.actorId} ${journey.fromTown}→${journey.toTown} ${journey.returning ? 'return' : journey.mode} ${status}, ${journey.cashCents / 100} yuan`,
      ),
    );
    const debts = each(({ state }, town) => debtsLeftBehind(state).map((one) => `${town}: ${one}`));
    return {
      towns: each((_runtime, town) => players[town]!.report(started)),
      trade: each(({ state }) => {
        const { flows, refused } = readInterTownTradeState(state.world)!;
        return { flows, refused };
      }),
      moves: Object.values(moves).flat(),
      debts: Object.values(debts).flat(),
      ledgerFaults: county.ledgerFaults(),
      elapsedMs: Date.now() - started,
    };
  } finally {
    await waitForPendingConsolidations();
    county.close();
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
      // A child who came along pays nobody by letter.
      if (legalCapacityOf(state, who) !== 'full') continue;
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
                template: 'lend',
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
