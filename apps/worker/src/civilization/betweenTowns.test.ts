/**
 * What passes between two real towns: an order's money, goods and road time; a town that stops
 * between its commits and the ledger's checkpoint, and mail that comes twice; somebody who moves for
 * good. Every town's own books must close at the end, each cent under its name.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CIVILIZATION_2024_G2_ID, civilizationOf } from '@aivilization/content/civilization2024G2';
import { holdersOf } from '@aivilization/enterprise';
import {
  firmBookOf,
  isResidentPresent,
  readCivMigration,
  readCivPresence,
  readInterTownTradeState,
  settlingElsewhereBlocker,
  tradesOf,
  type InterTownTradeState,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { canMessage } from '../openSociety/communicationTools';
import { familyOf, lineageOf } from '../openSociety/household/family';
import { guardianOfWard } from '../openSociety/household/wardCare';
import { legalCapacityOf } from '../openSociety/lifeCourse/legalCapacity';
import { affairsElsewhereLines } from '../openSociety/migration/affairsElsewhere';
import { createTownManifest, townLifeFeatures } from '../openSociety/runProfile';
import { OpenSocietyRuntime } from '../openSociety/runtime';
import { residentStanding } from '../openSociety/standing/residentStanding';
import { auditTown } from '../openSociety/townAudit';
import { resultsToTell } from '../openSociety/toldResults';
import { civLedgerEnvelopes, openCivLedger, type CivLedger } from './civLedger';
import {
  recoverCivCoordinator,
  runCivEpoch,
  type CivCoordinatorState,
  type CivTownHandle,
} from './epochLoop';
import { openSocietyTownHandle } from './townHandle';

const HOUR = 3_600_000;
const SELLER = 'lingkou';
const BUYER = 'chengguan';
/** Thousands of bricks, two and a half tonnes each. */
const BRICKS = 4;
const PRICE_CENTS = BRICKS * 1_000;
const SHELF = 20;
const { definition, towns } = civilizationOf(CIVILIZATION_2024_G2_ID, {
  seed: 'd',
  residentsPerTown: 40,
});
const clock = { startsAt: definition.startsAt, epochMs: definition.epochMs };

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanup.splice(0).reverse()) undo();
});

class County {
  readonly root = mkdtempSync(join(tmpdir(), 'between-towns-'));
  readonly runtimes: Record<string, OpenSocietyRuntime> = {};
  ledger: CivLedger;
  state: CivCoordinatorState;
  private calls = 0;
  constructor() {
    cleanup.push(() => {
      for (const runtime of Object.values(this.runtimes)) runtime.close();
      rmSync(this.root, { recursive: true, force: true });
    });
    for (const [id, town] of Object.entries(towns))
      this.runtimes[id] = new OpenSocietyRuntime(
        join(this.root, id),
        // Founded whole, as `civ init` founds its members: with their families.
        createTownManifest({ definition: town, ...townLifeFeatures(), vitality: true }),
      );
    this.ledger = this.openLedger();
    this.state = recoverCivCoordinator(this.ledger.records(), Object.keys(towns));
  }
  private openLedger = () =>
    openCivLedger({ genesisHash: 'between-towns', path: join(this.root, 'ledger.jsonl') });
  private handles = (wrap: (handle: CivTownHandle) => CivTownHandle = (one) => one) =>
    Object.entries(this.runtimes).map(([townId, runtime]) =>
      wrap(openSocietyTownHandle({ townId, runtime })),
    );

  town = (id: string) => this.runtimes[id]!;
  now = () => this.state.epoch * HOUR;
  trade = (id: string): InterTownTradeState => readInterTownTradeState(this.town(id).state.world)!;

  async until(hour: number): Promise<void> {
    while (this.state.epoch < hour)
      ({ state: this.state } = await runCivEpoch({
        clock,
        towns: this.handles(),
        ledger: this.ledger,
        state: this.state,
      }));
  }

  /** The epoch runs in every town, and everything stops before the ledger hears of it. */
  async stopsBeforeCheckpoint(): Promise<void> {
    const broken = new Error('power cut');
    await expect(
      runCivEpoch({
        clock,
        towns: this.handles((handle) => ({
          ...handle,
          reading: () => {
            throw broken;
          },
        })),
        ledger: this.ledger,
        state: this.state,
      }),
    ).rejects.toBe(broken);
    for (const [id, runtime] of Object.entries(this.runtimes)) {
      runtime.close();
      this.runtimes[id] = new OpenSocietyRuntime(join(this.root, id));
    }
    this.ledger = this.openLedger();
    this.state = recoverCivCoordinator(this.ledger.records(), Object.keys(towns));
  }

  call(town: string, actorId: string, name: string, args: Record<string, unknown>) {
    const runtime = this.town(town);
    runtime.beginTurn(actorId);
    const answer = runtime.invoke(actorId, {
      name,
      arguments: args,
      requestId: `call-${++this.calls}`,
    });
    if (runtime.state.residents[actorId]?.activeTurnId !== undefined)
      runtime.finishTurn(actorId, { summary: 'done' });
    return answer;
  }
}

const boss = (runtime: OpenSocietyRuntime, firm: string) =>
  String(runtime.state.world.enterprises[firm]!.ownerAgentId);

/** The brickworks asks ten yuan for a brick over its counter, and the others have heard of it. */
async function bricksOnTheCounter(): Promise<{ county: County; counterId: string }> {
  const county = new County();
  await county.until(9);
  const priced = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'set_shop_policy', {
    firm_id: 'brickworks',
    skus: [{ commodity: '砖', retail_price_yuan: 10, target_shelf: SHELF }],
  });
  expect(priced, JSON.stringify(priced)).toMatchObject({ ok: true });
  await county.until(12);
  const [counter] = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).filter(
    (one) => one.commodity === '砖',
  );
  expect(counter).toMatchObject({ unitPriceCents: 1_000, left: SHELF });
  return { county, counterId: `${SELLER}/${counter!.offerId}` };
}
const buys = (county: County, town: string, counterId: string, quantity: number) => {
  const bought = county.call(town, boss(county.town(town), 'grocery'), 'market_buy', {
    item_or_offer_id: counterId,
    quantity,
    as_enterprise_id: 'grocery',
  });
  expect(bought, JSON.stringify(bought)).toMatchObject({ ok: true });
};
const ordersOf = (county: County, town: string) => Object.values(county.trade(town).orders);
const audits = (county: County) =>
  Object.keys(towns).flatMap((id) => auditTown(county.town(id), join(county.root, id)));

describe('an order at a counter in another town', () => {
  const THIRD = Object.keys(towns).find((id) => id !== SELLER && id !== BUYER)!;

  test('pays price and freight once, is a sale like any other there, and takes the road its time', async () => {
    const { county, counterId } = await bricksOnTheCounter();
    buys(county, BUYER, counterId, BRICKS);
    const route = definition.routes.find(({ towns: ends }) =>
      [SELLER, BUYER].every((town) => ends.includes(town)),
    )!;
    const [order] = ordersOf(county, BUYER);
    const kg = towns[SELLER]!.w1!.port.goods.find((good) => good.commodity === '砖')!.unitWeightKg;
    expect(order).toMatchObject({
      goodsCents: PRICE_CENTS,
      freightCents: Math.round(BRICKS * kg * route.distanceKm * route.freight.feePerKgKm),
    });
    // Ordered at 12, heard of at 13, on the lorry of 14:00, there at the road's own speed.
    const drive = (route.distanceKm / route.freight.speedKmPerHour) * HOUR;
    const bricks = () =>
      county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    const before = county.town(SELLER).state.world.enterprises['brickworks']!.balance;
    await county.until(14);
    expect(
      county.town(SELLER).state.world.enterprises['brickworks']!.balance - before,
    ).toBeGreaterThanOrEqual(PRICE_CENTS);
    await county.until(Math.floor((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(0);
    await county.until(Math.ceil((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(BRICKS);
    // Both hear of it, once each.
    const told = (town: string, firm: string) =>
      resultsToTell(county.town(town).state, boss(county.town(town), firm)).filter(
        ({ kind }) => kind === 'with-town',
      );
    expect(told(BUYER, 'grocery')).toMatchObject([{ came: 'goods', quantity: BRICKS }]);
    expect(told(SELLER, 'brickworks')).toMatchObject([{ came: 'money', cents: PRICE_CENTS }]);
    // Its books have it beside what it sold at home.
    const books = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'query_table', {
      topic: 'business',
      filter: 'brickworks',
    });
    const [, sold] = /"sold_for_yuan":([\d.]+)/u.exec(JSON.stringify(books))!;
    expect(Number(sold) * 100).toBeGreaterThanOrEqual(PRICE_CENTS);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('what the counter cannot serve any more comes back, freight and all', async () => {
    const { county } = await bricksOnTheCounter();
    const heard = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).find(
      (one) => one.commodity === '五金件',
    )!;
    const counterId = `${SELLER}/${heard.offerId}`;
    const most = heard.left;
    const purse = () => county.town(THIRD).state.world.enterprises['grocery']!.balance;
    // Both want all of them before either town can hear of the other.
    buys(county, BUYER, counterId, most);
    const had = purse();
    buys(county, THIRD, counterId, most);
    expect(purse()).toBeLessThan(had);
    await county.until(16);
    const fates = [BUYER, THIRD].map((town) => ordersOf(county, town)[0]!.status);
    expect(fates.filter((one) => one === 'refunded')).toHaveLength(1);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('a shop fills up there by itself when it lands cheaper than at the port', async () => {
    const { county } = await bricksOnTheCounter();
    const HAS = 8;
    const keep = (units: number) =>
      county.call(BUYER, boss(county.town(BUYER), 'grocery'), 'set_shop_policy', {
        firm_id: 'grocery',
        auto_restock: true,
        buy_from: 'cheapest',
        skus: [{ commodity: '砖', retail_price_yuan: 900, target_shelf: 0, target_stock: units }],
      });
    const orders = () => ordersOf(county, BUYER).filter((one) => one.commodity === '砖');
    const stock = () => county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    // An empty shelf is filled where goods are at hand.
    expect(keep(HAS)).toMatchObject({ ok: true });
    await county.until(19);
    expect([stock(), orders()]).toEqual([HAS, []]);
    // What it is short of later can wait for the lorry; once ordered it is not ordered again.
    expect(keep(HAS + BRICKS)).toMatchObject({ ok: true });
    await county.until(48);
    expect(orders().map((one) => one.quantity)).toEqual([BRICKS]);
    expect(stock()).toBe(HAS + BRICKS);
    expect(audits(county)).toEqual([]);
  }, 60_000);
});

describe('what a town has open to everybody', () => {
  test('a post is read next door, a notice on a wall is not', async () => {
    const county = new County();
    await county.until(9);
    const writer = boss(county.town(SELLER), 'brickworks');
    for (const args of [
      { action: 'post', board_id: 'app-shops', title: '卖砖', text: '网上说的砖' },
      { action: 'notice', text: '墙上贴的砖' },
    ])
      expect(county.call(SELLER, writer, 'post_public', args)).toMatchObject({ ok: true });
    await county.until(12);
    const read = JSON.stringify(
      county.call(BUYER, boss(county.town(BUYER), 'grocery'), 'query_table', { topic: 'board' }),
    );
    expect(read).toContain('网上说的砖');
    expect(read).not.toContain('墙上贴的砖');
    expect(audits(county)).toEqual([]);
  }, 60_000);
});

describe('a good somebody made', () => {
  test('is bought and known by its name in a town that never saw it', async () => {
    const county = new County();
    await county.until(9);
    const cook = boss(county.town(SELLER), 'noodle-shop');
    const does = (town: string, who: string, name: string, args: Record<string, unknown>) => {
      const answer = county.call(town, who, name, args);
      expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true });
      return JSON.stringify(answer);
    };
    const { placeId } = county.town(SELLER).state.world.enterprises['noodle-shop']!;
    if (county.town(SELLER).state.world.agents[cook]!.locationId !== placeId)
      does(SELLER, cook, 'go_to', { destination: placeId });
    await county.until(10);
    does(SELLER, cook, 'cook_or_craft', {
      action: 'try',
      recipe_name: '肉酱',
      method: 'heat',
      materials: [
        { commodity: '猪肉', quantity: 4 },
        { commodity: '蔬菜', quantity: 2 },
      ],
      firm_id: 'noodle-shop',
    });
    await county.until(14);
    // The shop's book has it as made, not as there before.
    const page = firmBookOf(county.town(SELLER).state.world, 'noodle-shop')!.today;
    const [sauce] = Object.keys(page.made).filter((one) => one.startsWith('肉酱'));
    expect(page.opened[sauce!]).toBe(0);
    does(SELLER, cook, 'set_shop_policy', {
      firm_id: 'noodle-shop',
      skus: [{ commodity: '肉酱', retail_price_yuan: 20, target_shelf: 2 }],
    });
    await county.until(17);
    const buyer = boss(county.town(BUYER), 'grocery');
    const heard = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).find((one) =>
      one.commodity.startsWith('肉酱'),
    )!;
    does(BUYER, buyer, 'market_buy', {
      item_or_offer_id: `${SELLER}/${heard.offerId}`,
      quantity: 2,
      as_enterprise_id: 'grocery',
    });
    await county.until(30);
    const { inventory } = county.town(BUYER).state.world.enterprises['grocery']!;
    const [good] = Object.keys(inventory).filter((one) => one.startsWith('肉酱'));
    expect(inventory[good!]).toBe(2);
    // It is sold on by the name people call it, and what it was made of is told with it.
    does(BUYER, buyer, 'market_sell', {
      action: 'list',
      commodity: '肉酱',
      quantity: 2,
      unit_price_yuan: 30,
      as_enterprise_id: 'grocery',
    });
    expect(does(BUYER, buyer, 'query_table', { topic: 'market', filter: '肉酱' })).toContain(
      '猪肉、蔬菜',
    );
    expect(audits(county)).toEqual([]);
  }, 60_000);
});

describe('a visit to another town', () => {
  const adultsAlone = ({ state }: OpenSocietyRuntime) =>
    Object.keys(state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(state, id) === 'full' &&
          familyOf(state, id).every((one) => legalCapacityOf(state, one.id) === 'full') &&
          state.world.agents[id]!.balance > 50_000,
      );
  const isThere = (county: County, town: string, id: string) =>
    county.town(town).state.residents[id] !== undefined &&
    isResidentPresent(county.town(town).state.world, id);
  const placeOf = (county: County, town: string, id: string) =>
    readCivPresence(county.town(town).state.world)?.residents[id]?.status ?? 'present';

  test('there and back by go_to, with an order on the road, through twenty-five power cuts', async () => {
    const { county, counterId } = await bricksOnTheCounter();
    const [visitor] = adultsAlone(county.town(BUYER)) as [string];
    const home = county.town(BUYER).state.world.agents[visitor]!;
    const total = home.balance;
    const residence = home.residenceLocationId;
    buys(county, BUYER, counterId, BRICKS);
    await county.until(13);
    const gone = county.call(BUYER, visitor, 'go_to', { destination: '岭口镇', mode: 'transit' });
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    let back: unknown;
    let letter: string | undefined;
    const lettersHome = () =>
      Object.values(county.town(BUYER).state.information.messages).filter(
        (one) => one.recipientId === visitor && one.content === '路上小心。',
      );
    for (let cuts = 0; cuts < 25; cuts += 1) {
      await county.stopsBeforeCheckpoint();
      await county.until(county.state.epoch + 1);
      // Written while they are on the bus home already: it goes there, and after them back.
      if (back !== undefined && letter === undefined && !isThere(county, SELLER, visitor)) {
        adultsAlone(county.town(BUYER)).find(
          (id) =>
            id !== visitor &&
            county.call(BUYER, id, 'talk', { to_person: visitor, text: '路上小心。' }).ok,
        );
        letter = lettersHome()[0]?.id;
      }
      if (back === undefined && isThere(county, SELLER, visitor)) {
        expect(placeOf(county, BUYER, visitor)).toBe('away');
        // They read of what they have at home as theirs still, not as lost.
        const there = county.town(SELLER);
        const { visiting } = residentStanding(
          there.state,
          there.manifest,
          visitor,
          there['policies'](),
        );
        expect(visiting).toMatchObject({
          homeTown: '城关镇（chengguan）',
          residence: county.town(BUYER).state.world.locations[residence!]!.name,
        });
        expect(resultsToTell(there.state, visitor)).toEqual([]);
        const answer = county.call(SELLER, visitor, 'go_to', { destination: '城关镇' });
        // After the last bus it says when the next one goes, and they stay.
        if (answer.ok) back = answer;
        else expect(JSON.stringify(answer)).toContain('下一班');
      }
    }
    expect(back).toBeDefined();
    await county.until(county.state.epoch + 6);
    expect(placeOf(county, BUYER, visitor)).toBe('present');
    expect(letter).toBeDefined();
    expect(lettersHome().map((one) => one.id)).toEqual([letter]);
    expect(county.town(BUYER).state.residents[visitor]!.unreadMessageIds).toContain(letter);
    const { fares, returned } = Object.values(
      readCivMigration(county.town(BUYER).state.world)!.journeys,
    ).reduce(
      (sum, { journey, status }) => ({
        fares: sum.fares + journey.fareCents,
        returned: sum.returned + (journey.returning && status === 'arrived' ? 1 : 0),
      }),
      { fares: 0, returned: 0 },
    );
    expect(returned).toBe(1);
    expect(fares).toBeGreaterThan(0);
    const now = county.town(BUYER).state.world.agents[visitor]!;
    expect(now.residenceLocationId).toBe(residence);
    expect(now.balance).toBeLessThanOrEqual(total);
    expect(county.trade(BUYER).flows[SELLER]).toMatchObject({
      arrived: { 砖: BRICKS },
      escrowPaidCents: PRICE_CENTS,
      refundsCents: 0,
    });
    expect(county.trade(SELLER).flows[BUYER]).toMatchObject({
      dispatched: { 砖: BRICKS },
      settlementsCents: PRICE_CENTS,
    });
    // Mail that comes again settles nothing twice.
    const heads = Object.values(county.runtimes).map(({ journal }) => journal.headHash);
    for (const envelope of civLedgerEnvelopes(county.ledger.records()).filter(
      ({ deliverAt }) => deliverAt <= county.now(),
    ))
      for (const receipt of county.town(envelope.toTown).receiveFederationEnvelopes([envelope]))
        expect(receipt).toMatchObject({
          ok: false,
          error: expect.stringContaining('civ-envelope-duplicate') as string,
        });
    expect(Object.values(county.runtimes).map(({ journal }) => journal.headHash)).toEqual(heads);
    expect(audits(county)).toEqual([]);
  }, 120_000);

  test('what stands in the way is said before they set off', async () => {
    const county = new County();
    await county.until(19);
    const runtime = county.town(BUYER);
    const [visitor] = adultsAlone(runtime) as [string];
    const late = county.call(BUYER, visitor, 'go_to', { destination: 'lingkou' });
    expect(JSON.stringify(late)).toMatch(/last-bus-gone.*第 2 天 07:30/u);
    await county.until(31);
    const short = county.call(BUYER, visitor, 'go_to', {
      destination: 'lingkou',
      cash_yuan: 10_000_000,
    });
    expect(JSON.stringify(short)).toContain('migration:fare-short');
    expect(runtime.state.residents[visitor]!.body?.intent?.status).not.toBe('active');
  }, 60_000);
});

describe('families of the county', () => {
  test('are known, called what they are, and in reach in both towns from the start', () => {
    const county = new County();
    for (const [id, town] of Object.entries(towns)) {
      const { state } = county.town(id);
      const { people, parentsOf } = town.civ!.migration!.relatives!;
      expect(Object.keys(parentsOf)).toHaveLength(2);
      for (const [child, parents] of Object.entries(parentsOf))
        for (const parent of parents) {
          const there = county.town(people.find((one) => one.id === parent)!.townId).state;
          const relation = (of: typeof state, from: string, to: string) =>
            familyOf(of, from).find((one) => one.id === to)?.relation;
          expect(relation(state, child, parent)).toMatch(/^(父亲|母亲)，\d+ 岁，住在/u);
          expect(relation(there, parent, child)).toMatch(/^(儿子|女儿)，\d+ 岁，住在/u);
          expect([canMessage(state, child, parent), canMessage(there, parent, child)]).toEqual([
            true,
            true,
          ]);
        }
    }
  });
});

describe('moving to a neighbour town', () => {
  /** Whoever holds part of the noodle shop without running it. */
  const partnerOf = (runtime: OpenSocietyRuntime) =>
    holdersOf(runtime.state.world.enterprises['noodle-shop']!).find(
      (id) => id !== boss(runtime, 'noodle-shop'),
    )!;
  /** Somebody grown who may move, has work, and leaves a grown relative behind. */
  const relativesOf = ({ state }: OpenSocietyRuntime, id: string) =>
    familyOf(state, id)
      .map((one) => one.id)
      .filter((one) => legalCapacityOf(state, one) === 'full' && canMessage(state, one, id));
  const freeToMove = ({ state }: OpenSocietyRuntime): readonly string[] =>
    Object.keys(state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(state, id) === 'full' &&
          settlingElsewhereBlocker({ projection: state.world, residentId: id }) === undefined,
      );
  const wardsOf = ({ state, townDefinition }: OpenSocietyRuntime, id: string) =>
    Object.keys(state.world.agents).filter(
      (one) =>
        legalCapacityOf(state, one) !== 'full' &&
        guardianOfWard(state, townDefinition, one)?.guardianId === id,
    );
  const relativeWhoMoves = (runtime: OpenSocietyRuntime) =>
    freeToMove(runtime).find(
      (id) =>
        relativesOf(runtime, id).length > 0 &&
        wardsOf(runtime, id).length === 0 &&
        tradesOf(runtime.state.world, id).length > 0,
    )!;
  const settle = { action: 'migrate', to_town_id: SELLER };

  /** The partner is at the station and sets off for good. */
  async function moves(county: County, mover: string, more: Record<string, unknown> = {}) {
    const station = towns[BUYER]!.civ!.trade!.federation!.passengerStationId;
    county.call(BUYER, mover, 'go_to', { destination: station });
    await county.until(county.state.epoch + 2);
    const left = county.call(BUYER, mover, 'leave_town', { ...settle, ...more });
    expect(left, JSON.stringify(left)).toMatchObject({ ok: true });
  }
  const inHand = (county: County, town: string, id: string) =>
    county.town(town).state.world.agents[id]!.balance;

  test('for good: job, share and home end here, and who they are goes along', async () => {
    const county = new County();
    await county.until(9);
    const { town } = county;
    const mover = partnerOf(town(BUYER));
    expect(county.call(BUYER, mover, 'leave_town', settle)).toMatchObject({ ok: false });
    const before = town(BUYER).state;
    const family = familyOf(before, mover).map((one) => one.id);
    const hours = tradesOf(before.world, mover);
    await moves(county, mover);

    const { world } = town(BUYER).state;
    expect(holdersOf(world.enterprises['noodle-shop']!)).toEqual([
      boss(town(BUYER), 'noodle-shop'),
    ]);
    expect(world.enterprises['noodle-shop']!.employeeAgentIds).not.toContain(mover);
    expect(world.agents[mover]).toMatchObject({
      balance: 0,
      job: null,
      residenceLocationId: null,
      inventory: {},
    });
    expect(readCivPresence(world)!.residents[mover]).toMatchObject({ status: 'departed' });
    await county.until(18);
    const here = town(SELLER).state;
    expect(inHand(county, SELLER, mover)).toBeGreaterThan(0);
    // They come without a home, like anybody who moves here, and look for one.
    expect(here.world.agents[mover]!.residenceLocationId).toBeNull();
    expect(legalCapacityOf(here, mover)).toBe('full');
    expect(lineageOf(here).genderOf(mover)).toBe(lineageOf(before).genderOf(mover));
    expect(
      familyOf(here, mover)
        .map((one) => one.id)
        .sort(),
    ).toEqual([...family].sort());
    expect(tradesOf(here.world, mover)).toEqual(hours);
    // They leave the county from there: where they come from hears of it, once.
    const gate = towns[SELLER]!.w3!.outsideCandidates!.arrivalPlaceId;
    county.call(SELLER, mover, 'go_to', { destination: gate });
    await county.until(21);
    const gone = county.call(SELLER, mover, 'leave_town', { action: 'leave_for_good' });
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    expect(town(BUYER).state.residents[mover]!.gone!.cause).toBe('lives-elsewhere');
    await county.until(27);
    expect(town(BUYER).state.residents[mover]!.gone!.cause).toBe('left-town');
    const heard = civLedgerEnvelopes(county.ledger.records()).filter(
      (one) => one.kind === 'people.gone',
    );
    expect(heard).toHaveLength(2);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('what they borrowed is paid when it falls due, and letters and money go both ways', async () => {
    const county = new County();
    await county.until(9);
    const mover = relativeWhoMoves(county.town(BUYER));
    const [lender] = relativesOf(county.town(BUYER), mover) as [string];
    const home = county.town(BUYER).state;
    const family = familyOf(home, mover).map((one) => one.id);
    const lent = county.call(BUYER, lender, 'propose_agreement', {
      template: 'loan',
      to_person: mover,
      text: '借你三百，明天还我三百。',
      amount_yuan: 300,
      repay_yuan: 300,
      due_time: '1 天后',
    });
    expect(lent, JSON.stringify(lent)).toMatchObject({ ok: true });
    const [offer] = Object.values(county.town(BUYER).state.agreements!.agreements).filter(
      (one) => one.proposerId === lender && one.status === 'open',
    );
    const signed = county.call(BUYER, mover, 'respond_agreement', {
      ref_id: offer!.id,
      answer: 'accept',
    });
    expect(signed, JSON.stringify(signed)).toMatchObject({ ok: true });
    const debtOf = () =>
      Object.values(county.town(BUYER).state.agreements!.obligations).find(
        (one) => one.debtorId === mover && one.creditorId === lender,
      )!;
    expect(debtOf().status).toBe('open');
    await moves(county, mover);
    // Given to them while they are on the road: it waits for them there.
    const after = county.call(BUYER, lender, 'transfer_pay', { to_account: mover, amount_yuan: 7 });
    expect(after, JSON.stringify(after)).toMatchObject({ ok: true });
    await county.until(18);
    expect(
      county
        .town(SELLER)
        .state.resultsToTell![mover]!.filter((one) => one.kind === 'purse-elsewhere'),
    ).toMatchObject([{ cents: 700, paidBy: [{ id: lender, amountCents: 700 }] }]);
    expect(debtOf().status).toBe('open');
    const { state } = county.town(SELLER);
    expect(
      familyOf(state, mover)
        .map((one) => one.id)
        .sort(),
    ).toEqual([...family].sort());
    expect(tradesOf(state.world, mover)).toEqual(tradesOf(home.world, mover));
    expect(affairsElsewhereLines(state, mover, 24 * HOUR).join('\n')).toContain('300 元');

    const said = county.call(SELLER, mover, 'talk', { to_person: lender, text: '我到了，都好。' });
    expect(said, JSON.stringify(said)).toMatchObject({ ok: true });
    const paid = county.call(SELLER, mover, 'transfer_pay', {
      to_account: lender,
      amount_yuan: 50,
      purpose: '给家里',
    });
    expect(paid, JSON.stringify(paid)).toMatchObject({ ok: true });
    const lenderHad = inHand(county, BUYER, lender);
    await county.until(21);
    const heard = Object.values(county.town(BUYER).state.information.messages).filter(
      (one) => one.senderId === mover && one.recipientId === lender,
    );
    expect(heard).toMatchObject([{ content: '我到了，都好。' }]);
    expect(inHand(county, BUYER, lender) - lenderHad).toBe(5_000);
    const answered = county.call(BUYER, lender, 'talk', { to_person: mover, text: '钱收到了。' });
    expect(answered, JSON.stringify(answered)).toMatchObject({ ok: true });
    const moverHad = inHand(county, SELLER, mover);
    const back = county.call(BUYER, lender, 'transfer_pay', { to_account: mover, amount_yuan: 20 });
    expect(back, JSON.stringify(back)).toMatchObject({ ok: true });
    await county.until(24);
    expect(inHand(county, SELLER, mover) - moverHad).toBe(2_000);
    expect(
      Object.values(county.town(SELLER).state.information.messages).some(
        (one) => one.recipientId === mover && one.content === '钱收到了。',
      ),
    ).toBe(true);
    // Due at nine and a bit the next day: the money is there by then, and there is no default.
    await county.stopsBeforeCheckpoint();
    await county.until(35);
    expect(debtOf()).toMatchObject({ status: 'fulfilled' });
    expect(debtOf().defaultedAt).toBeUndefined();
    await county.until(37);
    expect(
      affairsElsewhereLines(county.town(SELLER).state, mover, 24 * HOUR).join('\n'),
    ).not.toContain('300 元');
    expect(inHand(county, BUYER, mover)).toBe(0);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('a bank loan runs on, paid a day at a time out of the purse they live on', async () => {
    const county = new County();
    await county.until(9);
    const mover = relativeWhoMoves(county.town(BUYER));
    const lent = county.call(BUYER, mover, 'bank_account', { action: 'borrow', amount_yuan: 200 });
    expect(lent, JSON.stringify(lent)).toMatchObject({ ok: true });
    const loan = () =>
      Object.values(county.town(BUYER).state.world.bank!.loans).find(
        (one) => one.borrowerAgentId === mover,
      )!;
    const borrowed = loan().principal;
    await moves(county, mover);
    await county.until(76);
    expect(loan()).toMatchObject({ status: 'active', missedPayments: 0 });
    expect(loan().principal).toBeLessThan(borrowed);
    expect(inHand(county, BUYER, mover)).toBe(0);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('the children in their care come along when they say so', async () => {
    const county = new County();
    await county.until(9);
    const runtime = county.town(BUYER);
    const parent = freeToMove(runtime).find((id) => wardsOf(runtime, id).length > 0)!;
    const wards = wardsOf(runtime, parent);
    const unsaid = county.call(BUYER, parent, 'leave_town', settle);
    expect(JSON.stringify(unsaid)).toContain('with_children');
    await moves(county, parent, { with_children: true });
    await county.until(18);
    const here = county.town(SELLER).state;
    for (const ward of wards) {
      expect(here.world.agents[ward]?.locationId).toBeTruthy();
      expect(here.lifeCourse!.guardianships.records[ward]).toMatchObject({ guardianId: parent });
      expect(readCivPresence(runtime.state.world)!.residents[ward]).toMatchObject({
        status: 'departed',
        townId: SELLER,
      });
    }
    await county.until(30);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('whoever runs a firm alone is told what holds them', async () => {
    const county = new County();
    await county.until(9);
    const runtime = county.town(BUYER);
    const owner = boss(runtime, 'grocery');
    const refused = county.call(BUYER, owner, 'leave_town', settle);
    expect(refused).toMatchObject({ ok: false });
    expect(JSON.stringify(refused)).toMatch(/企业|房产/u);
    expect(readCivPresence(runtime.state.world)?.residents[owner]).toBeUndefined();
  }, 60_000);
});
