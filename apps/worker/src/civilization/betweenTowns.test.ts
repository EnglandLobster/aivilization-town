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
  readCivPresence,
  readInterTownTradeState,
  type InterTownTradeState,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { legalCapacityOf } from '../openSociety/lifeCourse/legalCapacity';
import { createTownManifest } from '../openSociety/runProfile';
import { OpenSocietyRuntime } from '../openSociety/runtime';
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
        createTownManifest({ definition: town }),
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

/** The brickworks offers bricks; a day's first hours later the grocer over there buys them. */
async function ordered(quantity?: number): Promise<{ county: County; contractId: string }> {
  const county = new County();
  await county.until(9);
  const offered = county.call(
    SELLER,
    boss(county.town(SELLER), 'brickworks'),
    'port_or_intertown_trade',
    {
      action: 'intertown_sell',
      commodity: '砖',
      quantity: BRICKS,
      unit_price_yuan: 10,
      as_enterprise_id: 'brickworks',
    },
  );
  expect(offered, JSON.stringify(offered)).toMatchObject({ ok: true });
  await county.until(11);
  const bought = county.call(
    BUYER,
    boss(county.town(BUYER), 'grocery'),
    'port_or_intertown_trade',
    {
      action: 'intertown_buy',
      commodity: '砖',
      ...(quantity === undefined ? {} : { quantity }),
      as_enterprise_id: 'grocery',
    },
  );
  expect(bought, JSON.stringify(bought)).toMatchObject({ ok: true });
  const [contractId] = Object.keys(county.trade(BUYER).contracts);
  return { county, contractId: contractId! };
}
const audits = (county: County) =>
  Object.keys(towns).flatMap((id) => auditTown(county.town(id), join(county.root, id)));

describe('an order between two towns', () => {
  test('pays price and freight once, takes the road its time, and closes every town’s books', async () => {
    const { county, contractId } = await ordered();
    const route = definition.routes.find(({ towns: ends }) =>
      [SELLER, BUYER].every((town) => ends.includes(town)),
    )!;
    const contract = county.trade(BUYER).contracts[contractId]!;
    const kg = towns[SELLER]!.w1!.port.goods.find((good) => good.commodity === '砖')!.unitWeightKg;
    expect(contract.escrowCents).toBe(PRICE_CENTS);
    expect(contract.freightCents).toBe(
      Math.round(BRICKS * kg * route.distanceKm * route.freight.feePerKgKm),
    );
    // Ordered at 11, heard of at 12, on the lorry of 14:00, there at the road's own speed.
    const drive = (route.distanceKm / route.freight.speedKmPerHour) * HOUR;
    const bricks = () =>
      county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    await county.until(14);
    expect(bricks()).toBe(0);
    await county.until(Math.floor((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(0);
    const paidBefore = county.town(SELLER).state.world.enterprises['brickworks']!.balance;
    await county.until(Math.ceil((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(BRICKS);
    await county.until(county.state.epoch + 2);
    expect(county.trade(SELLER).contracts[contractId]!.status).toBe('settled');
    expect(
      county.town(SELLER).state.world.enterprises['brickworks']!.balance - paidBefore,
    ).toBeGreaterThanOrEqual(contract.escrowCents);
    // Both hear of it, once each.
    const told = (town: string, firm: string) =>
      resultsToTell(county.town(town).state, boss(county.town(town), firm)).filter(
        ({ kind }) => kind === 'with-town',
      );
    expect(told(BUYER, 'grocery')).toMatchObject([{ came: 'goods', quantity: BRICKS }]);
    expect(told(SELLER, 'brickworks')).toMatchObject([{ came: 'money', cents: PRICE_CENTS }]);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('a stop before the checkpoint and mail sent again settle nothing twice', async () => {
    const { county, contractId } = await ordered();
    while (county.trade(SELLER).contracts[contractId]?.status !== 'settled') {
      expect(county.state.epoch).toBeLessThan(24);
      await county.stopsBeforeCheckpoint();
      await county.until(county.state.epoch + 1);
    }
    const before = Object.values(county.runtimes).map(({ journal }) => journal.headHash);
    for (const envelope of civLedgerEnvelopes(county.ledger.records()).filter(
      ({ deliverAt }) => deliverAt <= county.now(),
    ))
      for (const receipt of county.town(envelope.toTown).receiveFederationEnvelopes([envelope]))
        expect(receipt).toMatchObject({
          ok: false,
          error: expect.stringContaining('civ-envelope-duplicate') as string,
        });
    expect(Object.values(county.runtimes).map(({ journal }) => journal.headHash)).toEqual(before);
    expect(county.trade(BUYER).flows[SELLER]).toMatchObject({
      arrived: { 砖: BRICKS },
      escrowPaidCents: PRICE_CENTS,
      refundsCents: 0,
    });
    expect(county.trade(SELLER).flows[BUYER]).toMatchObject({
      dispatched: { 砖: BRICKS },
      settlementsCents: PRICE_CENTS,
    });
    expect(audits(county)).toEqual([]);
  }, 60_000);
});

describe('an offer to other towns', () => {
  const THIRD = Object.keys(towns).find((id) => id !== SELLER && id !== BUYER)!;
  const trade = (county: County, town: string, firm: string, args: Record<string, unknown>) =>
    county.call(town, boss(county.town(town), firm), 'port_or_intertown_trade', args);

  test('is sold by the piece, and every town hears what is left', async () => {
    const { county, contractId } = await ordered(1);
    const [offerId] = Object.keys(county.trade(SELLER).offers);
    const left = (town: string) => county.trade(town).board[offerId!]!.left;
    expect(left(BUYER)).toBe(BRICKS - 1);
    expect(left(THIRD)).toBe(BRICKS);
    // The third town wants all of them before the news is there: what is not left comes back.
    const greedy = trade(county, THIRD, 'grocery', { action: 'intertown_buy', commodity: '砖' });
    expect(greedy, JSON.stringify(greedy)).toMatchObject({ ok: true });
    await county.until(county.state.epoch + 4);
    expect(county.trade(SELLER).contracts[contractId]!.status).toBe('dispatched');
    expect(Object.values(county.trade(THIRD).contracts)).toMatchObject([{ status: 'refunded' }]);
    expect(left(THIRD)).toBe(BRICKS - 1);
    // Taken back, there is nothing left anywhere.
    const back = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'market_sell', {
      action: 'withdraw',
      offer_id: offerId,
    });
    expect(back, JSON.stringify(back)).toMatchObject({ ok: true });
    await county.until(county.state.epoch + 2);
    expect([left(BUYER), left(THIRD)]).toEqual([0, 0]);
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('a shop fills up there by itself when it lands cheaper than at the port', async () => {
    const county = new County();
    await county.until(9);
    const offered = trade(county, SELLER, 'brickworks', {
      action: 'intertown_sell',
      commodity: '砖',
      quantity: BRICKS,
      unit_price_yuan: 10,
      as_enterprise_id: 'brickworks',
    });
    expect(offered, JSON.stringify(offered)).toMatchObject({ ok: true });
    await county.until(11);
    const HAS = 8;
    const keep = (units: number) =>
      county.call(BUYER, boss(county.town(BUYER), 'grocery'), 'set_shop_policy', {
        firm_id: 'grocery',
        auto_restock: true,
        buy_from: 'cheapest',
        skus: [{ commodity: '砖', retail_price_yuan: 900, target_shelf: 0, target_stock: units }],
      });
    const stock = () => county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    const orders = () => Object.values(county.trade(BUYER).contracts);
    // An empty shelf is filled where goods are at hand, but for what it sells after the lorry came.
    expect(keep(HAS)).toMatchObject({ ok: true });
    await county.until(13);
    expect([stock(), orders().map((one) => one.quantity)]).toEqual([HAS - 1, [1]]);
    // What it is short of later can wait for the lorry; once ordered it is not ordered again.
    expect(keep(HAS + BRICKS - 1)).toMatchObject({ ok: true });
    await county.until(36);
    expect([stock(), orders().map((one) => one.quantity)]).toEqual([
      HAS + BRICKS - 1,
      [1, BRICKS - 1],
    ]);
    expect(audits(county)).toEqual([]);
  }, 60_000);
});

describe('moving to a neighbour town', () => {
  /** Whoever holds part of the noodle shop without running it. */
  const partnerOf = (runtime: OpenSocietyRuntime) =>
    holdersOf(runtime.state.world.enterprises['noodle-shop']!).find(
      (id) => id !== boss(runtime, 'noodle-shop'),
    )!;
  const settle = { action: 'migrate', move_kind: 'settle', to_town_id: SELLER };

  test('for good: job, share and home end here, and everything they have goes along', async () => {
    const county = new County();
    await county.until(9);
    const { town } = county;
    const mover = partnerOf(town(BUYER));
    const station = towns[BUYER]!.civ!.trade!.federation!.passengerStationId;
    expect(county.call(BUYER, mover, 'leave_town', settle)).toMatchObject({ ok: false });
    county.call(BUYER, mover, 'go_to', { destination: station });
    await county.until(11);
    const left = county.call(BUYER, mover, 'leave_town', settle);
    expect(left, JSON.stringify(left)).toMatchObject({ ok: true });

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
    const journey = Object.values(here.world.agents).find((agent) => agent.agentId === mover)!;
    expect(journey.balance).toBeGreaterThan(0);
    expect(journey.residenceLocationId).not.toBeNull();
    expect(legalCapacityOf(here, mover)).toBe('full');
    expect(here.lifeCourse!.residents[mover]).toBeDefined();
    expect(audits(county)).toEqual([]);
  }, 60_000);

  test('whoever runs a firm alone, or has a child in their care, is told what holds them', async () => {
    const county = new County();
    await county.until(9);
    const runtime = county.town(BUYER);
    const owner = boss(runtime, 'grocery');
    const refused = county.call(BUYER, owner, 'leave_town', settle);
    expect(refused).toMatchObject({ ok: false });
    expect(JSON.stringify(refused)).toMatch(/监护|企业|房产/u);
    expect(readCivPresence(runtime.state.world)?.residents[owner]).toBeUndefined();
  }, 60_000);
});
