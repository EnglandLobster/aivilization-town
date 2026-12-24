/**
 * Somebody who moves to a neighbour town for good, and what they owe and leave behind. Every
 * town's own books must close at the end, each cent under its name.
 */
import { join } from 'node:path';
import { holdersOf } from '@aivilization/enterprise';
import { readCivPresence, settlingElsewhereBlocker, tradesOf } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { canMessage } from '../openSociety/communicationTools';
import { familyOf, lineageOf } from '../openSociety/household/family';
import { guardianOfWard } from '../openSociety/household/wardCare';
import { legalCapacityOf } from '../openSociety/lifeCourse/legalCapacity';
import { affairsElsewhereLines } from '../openSociety/migration/affairsElsewhere';
import { OpenSocietyRuntime } from '../openSociety/runtime';
import { resultsToTell } from '../openSociety/toldResults';
import { civLedgerEnvelopes } from './civLedger';
import { HOUR, SELLER, BUYER, boss, audits, County, towns, closeCounties } from './countyFixture';

afterEach(closeCounties);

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
  });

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
  });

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
    // A day's payment falls due at midnight: the first and the second are alike.
    await county.until(26);
    const paid = borrowed - loan().principal;
    expect(paid).toBeGreaterThan(0);
    await county.until(50);
    expect(loan()).toMatchObject({ status: 'active', missedPayments: 0 });
    expect(borrowed - loan().principal).toBe(2 * paid);
    expect(inHand(county, BUYER, mover)).toBe(0);
    expect(audits(county)).toEqual([]);
  });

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
  });

  test('whoever runs a firm alone is told what holds them', async () => {
    const county = new County();
    await county.until(9);
    const runtime = county.town(BUYER);
    const owner = boss(runtime, 'grocery');
    const refused = county.call(BUYER, owner, 'leave_town', settle);
    expect(refused).toMatchObject({ ok: false });
    expect(JSON.stringify(refused)).toMatch(/企业|房产/u);
    expect(readCivPresence(runtime.state.world)?.residents[owner]).toBeUndefined();
  });
});
