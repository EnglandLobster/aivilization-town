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
  async function moves(county: County, mover: string) {
    const station = towns[BUYER]!.civ!.trade!.federation!.passengerStationId;
    county.call(BUYER, mover, 'go_to', { destination: station });
    await county.until(county.state.epoch + 2);
    const left = county.call(BUYER, mover, 'leave_town', settle);
    expect(left, JSON.stringify(left)).toMatchObject({ ok: true });
  }
  const inHand = (county: County, town: string, id: string) =>
    county.town(town).state.world.agents[id]!.balance;

  test('for good: job, share and home end here, and who they are goes along', async () => {
    const county = new County([SELLER, BUYER]);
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

  test('debts to people and to the bank are paid from there, children come along, letters and money go both ways', async () => {
    const county = new County([SELLER, BUYER]);
    await county.until(9);
    const mover = relativeWhoMoves(county.town(BUYER));
    const [lender] = relativesOf(county.town(BUYER), mover) as [string];
    // A firm holds whoever runs it alone.
    const owner = boss(county.town(BUYER), 'grocery');
    const refused = county.call(BUYER, owner, 'leave_town', settle);
    expect(JSON.stringify(refused)).toMatch(/"ok":false.*(企业|房产)/u);
    expect(readCivPresence(county.town(BUYER).state.world)?.residents[owner]).toBeUndefined();
    // Somebody with children in their care borrows of the bank, and takes them along once they say so.
    const parent = freeToMove(county.town(BUYER)).find(
      (id) => id !== mover && id !== lender && wardsOf(county.town(BUYER), id).length > 0,
    )!;
    const wards = wardsOf(county.town(BUYER), parent);
    const borrowed = county.call(BUYER, parent, 'bank_account', {
      action: 'borrow',
      amount_yuan: 200,
    });
    expect(borrowed, JSON.stringify(borrowed)).toMatchObject({ ok: true });
    const loan = () =>
      Object.values(county.town(BUYER).state.world.bank!.loans).find(
        (one) => one.borrowerAgentId === parent,
      )!;
    const principal = loan().principal;
    const unsaid = county.call(BUYER, parent, 'leave_town', settle);
    expect(JSON.stringify(unsaid)).toContain('with_children');

    const home = county.town(BUYER).state;
    const family = familyOf(home, mover).map((one) => one.id);
    const lent = county.call(BUYER, lender, 'propose_agreement', {
      template: 'lend',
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
    const station = towns[BUYER]!.civ!.trade!.federation!.passengerStationId;
    county.call(BUYER, parent, 'go_to', { destination: station });
    await moves(county, mover);
    const alongside = county.call(BUYER, parent, 'leave_town', { ...settle, with_children: true });
    expect(alongside, JSON.stringify(alongside)).toMatchObject({ ok: true });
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
    for (const ward of wards) {
      expect(state.world.agents[ward]?.locationId).toBeTruthy();
      expect(state.lifeCourse!.guardianships.records[ward]).toMatchObject({ guardianId: parent });
      expect(readCivPresence(county.town(BUYER).state.world)!.residents[ward]).toMatchObject({
        status: 'departed',
        townId: SELLER,
      });
    }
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
      for_id: 'none',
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
    // A day's payment to the bank falls due at midnight: the first and the second are alike.
    await county.until(26);
    const paidBank = principal - loan().principal;
    expect(paidBank).toBeGreaterThan(0);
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
});
